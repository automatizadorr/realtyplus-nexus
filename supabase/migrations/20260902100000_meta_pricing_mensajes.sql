-- =====================================================================
-- Fase 1 · Capturar lo que Meta ya nos manda en cada webhook de status.
--
-- Contexto: desde el 01-jul-2025 Meta cobra POR MENSAJE ENTREGADO y cada
-- webhook de status trae { conversation: { id, origin }, pricing: {
-- billable, pricing_model, category } }. Hoy el workflow de Sofía recibe
-- esos datos y los DESCARTA (rama "free_customer_service" en blanco), asi
-- que el medidor de consumo no se puede reconciliar con la factura real.
--
-- Este cambio:
--   1) agrega las 4 columnas de pricing a las dos tablas de mensajes
--      (mensajes_automatizacion = bots actuales, mensajes_whatsapp =
--      canal historico; ambas reciben wamid),
--   2) crea una RPC unica para registrar el acuse/status: cierra la
--      brecha P0-3 (los acuses hoy solo actualizan mensajes_automatizacion)
--      y guarda ademas el pricing que llega con el status.
--
-- Detalle del analisis: docs/whatsapp-api-analisis.md
-- =====================================================================

ALTER TABLE public.mensajes_automatizacion
  ADD COLUMN IF NOT EXISTS conversation_id text,
  ADD COLUMN IF NOT EXISTS pricing_category text,
  ADD COLUMN IF NOT EXISTS pricing_model text,
  ADD COLUMN IF NOT EXISTS billable boolean;

ALTER TABLE public.mensajes_whatsapp
  ADD COLUMN IF NOT EXISTS conversation_id text,
  ADD COLUMN IF NOT EXISTS pricing_category text,
  ADD COLUMN IF NOT EXISTS pricing_model text,
  ADD COLUMN IF NOT EXISTS billable boolean;

-- El acuse llega por wamid: sin indice el update escanea la tabla.
CREATE INDEX IF NOT EXISTS mensajes_automatizacion_wamid_idx
  ON public.mensajes_automatizacion (wamid);
CREATE INDEX IF NOT EXISTS mensajes_whatsapp_wamid_idx
  ON public.mensajes_whatsapp (wamid);

-- ---------------------------------------------------------------------
-- RPC unica de acuse: n8n la llama con cada `statuses[]` del webhook.
-- Un solo punto de verdad en vez de dos nodos Supabase desincronizados.
--   p_estado:  'sent' | 'delivered' | 'read' | 'failed'
--   p_pricing: el objeto `pricing` + `conversation` del status (jsonb),
--              o NULL cuando Meta no lo adjunta.
-- Devuelve en cuantas tablas se actualizo el wamid (0 = mensaje viejo o
-- de otro canal; no es error, Meta a veces manda statuses de campañas
-- antiguas).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.meta_registrar_acuse(
  p_wamid  text,
  p_estado text,
  p_pricing jsonb DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  filas integer := 0;
  f integer;
  v_conversation_id text;
  v_category text;
  v_model text;
  v_billable boolean;
BEGIN
  IF p_pricing IS NOT NULL THEN
    v_conversation_id := p_pricing #>> '{conversation,id}';
    v_category        := p_pricing #>> '{pricing,category}';
    v_model           := p_pricing #>> '{pricing,pricing_model}';
    v_billable        := NULLIF(p_pricing #>> '{pricing,billable}', '')::boolean;
  END IF;

  UPDATE public.mensajes_automatizacion
     SET estado_envio     = p_estado,
         leido            = CASE WHEN p_estado = 'read' THEN true ELSE leido END,
         conversation_id  = COALESCE(v_conversation_id, conversation_id),
         pricing_category = COALESCE(v_category, pricing_category),
         pricing_model    = COALESCE(v_model, pricing_model),
         billable         = COALESCE(v_billable, billable)
   WHERE wamid = p_wamid;
  GET DIAGNOSTICS f = ROW_COUNT;
  filas := filas + f;

  UPDATE public.mensajes_whatsapp
     SET estado_envio     = p_estado,
         leido            = CASE WHEN p_estado = 'read' THEN true ELSE leido END,
         conversation_id  = COALESCE(v_conversation_id, conversation_id),
         pricing_category = COALESCE(v_category, pricing_category),
         pricing_model    = COALESCE(v_model, pricing_model),
         billable         = COALESCE(v_billable, billable)
   WHERE wamid = p_wamid;
  GET DIAGNOSTICS f = ROW_COUNT;
  filas := filas + f;

  RETURN filas;
END;
$$;

-- n8n entra con la service key; el panel podria algun dia consultar resmenes.
REVOKE ALL ON FUNCTION public.meta_registrar_acuse(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.meta_registrar_acuse(text, text, jsonb)
  TO service_role;

COMMENT ON FUNCTION public.meta_registrar_acuse IS
  'Registra el status de Meta (sent/delivered/read/failed) y el pricing del webhook en AMBAS tablas de mensajes por wamid. Cierra la brecha P0-3 y habilita reconciliar el medidor con la factura real de Meta. docs/whatsapp-api-analisis.md';
