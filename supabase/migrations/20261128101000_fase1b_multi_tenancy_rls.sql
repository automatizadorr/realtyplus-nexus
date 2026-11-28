-- ============================================================================
-- FASE 1B — MULTI-TENANCIA: ENFORCEMENT RLS POR ORGANIZACIÓN
-- Fecha: 2026-11-28 · Portal Propulsa
--
-- ⚠️⚠️⚠️ APLICAR SOLO DESPUÉS DE:
--   1. Haber aplicado 20261128100000_fase1a_multi_tenancy_aditiva.sql
--   2. Haber corrido docs/sql/fase1-test-aislamiento.sql con 2 orgs de prueba
--      y confirmado que NO hay fuga de datos.
--
-- Qué hace:
--   1. En CADA tabla de negocio: elimina las políticas RLS viejas (globales
--      por rol admin) y crea políticas estándar por organización:
--        SELECT/INSERT/UPDATE/DELETE para miembros de la org,
--        acceso total para platform admin (soporte/transición).
--   2. Pone las vistas (vista_*) en security_invoker = on para que respeten
--      el RLS de las tablas base.
--   3. Deja NOT NULL organization_id (el trigger de Fase 1A ya rellena los
--      inserts de automatización).
--
-- ROLLBACK: los datos no se pierden; para volver atrás basta re-aplicar las
-- políticas previas (están en las migraciones históricas del repo).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. REGENERAR POLÍTICAS por tabla (drop-all + estándar org)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  pol record;
  tablas text[] := ARRAY[
    'leads_campana', 'leads_escaner', 'mensajes_whatsapp', 'mensajes_automatizacion',
    'lead_tags', 'lead_notes', 'quick_replies', 'correo_envios',
    'secuencias_correo', 'secuencias_correo_pasos', 'secuencia_envios_programados',
    'plantillas_email', 'plantillas_whatsapp', 'plantilla_favoritos',
    'prospeccion_busquedas', 'prospeccion_leads', 'contactos_log', 'logs_expansion',
    'agendamientos', 'recordatorios_envios', 'recordatorios_config', 'recordatorio_plantillas',
    'calentamiento_config', 'calentamiento_envios', 'calentamiento_piezas',
    'notificaciones', 'leads_sheet', 'leads_campana_etapa_log',
    'vendedores', 'equipo_miembros', 'equipo_paises', 'equipos_venta', 'vendedor_paises',
    'cuenta_usuarios', 'cuentas', 'voice_llamadas'
  ];
BEGIN
  FOREACH t IN ARRAY tablas LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      -- borrar todas las políticas previas de la tabla
      FOR pol IN
        SELECT policyname FROM pg_policies
        WHERE schemaname = 'public' AND tablename = t
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, t);
      END LOOP;

      -- SELECT: miembros de la org o platform admin
      EXECUTE format($f$
        CREATE POLICY org_select ON public.%I
        FOR SELECT TO authenticated
        USING (organization_id IN (SELECT public.current_org_ids()) OR public.is_platform_admin())
      $f$, t);

      -- INSERT: solo orgs activas o en trial (un trial vencido no inserta)
      EXECUTE format($f$
        CREATE POLICY org_insert ON public.%I
        FOR INSERT TO authenticated
        WITH CHECK (
          organization_id IN (SELECT public.current_org_ids())
          AND EXISTS (
            SELECT 1 FROM public.organizations o
            WHERE o.id = organization_id
              AND o.status IN ('trial', 'active', 'past_due')
              AND (o.status <> 'trial' OR o.trial_ends_at IS NULL OR o.trial_ends_at > now())
          )
        )
      $f$, t);

      -- UPDATE: miembros; con CHECK que no cambien la organización del registro
      EXECUTE format($f$
        CREATE POLICY org_update ON public.%I
        FOR UPDATE TO authenticated
        USING (organization_id IN (SELECT public.current_org_ids()) OR public.is_platform_admin())
        WITH CHECK (organization_id IN (SELECT public.current_org_ids()) OR public.is_platform_admin())
      $f$, t);

      -- DELETE: solo owner/admin de la org (agentes no borran leads/historial)
      EXECUTE format($f$
        CREATE POLICY org_delete ON public.%I
        FOR DELETE TO authenticated
        USING (
          public.has_org_role(organization_id, ARRAY['owner', 'admin'])
          OR public.is_platform_admin()
        )
      $f$, t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. VISTAS: security_invoker para que respeten RLS de las tablas base
--    (si alguna vista usa funciones SECURITY DEFINER internas puede necesitar
--     ajuste: si algo se rompe, revertir con ALTER VIEW ... SET (security_invoker=off))
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v text;
  vistas text[] := ARRAY[
    'vista_inbox_automatizacion', 'vista_inbox_join_normalizado',
    'vista_inbox_orden_ultimo_mensaje', 'vista_inbox_contactos_senal',
    'vista_mensajes_whatsapp_normalizada', 'vista_mensajes_whatsapp_estado_envio',
    'vista_mensajes_automatizacion_normalizada'
  ];
BEGIN
  FOREACH v IN ARRAY vistas LOOP
    IF to_regclass('public.' || v) IS NOT NULL THEN
      EXECUTE format('ALTER VIEW public.%I SET (security_invoker = on)', v);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. NOT NULL en organization_id (el trigger de 1A garantiza el fill)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  tablas text[] := ARRAY[
    'leads_campana', 'leads_escaner', 'mensajes_whatsapp', 'mensajes_automatizacion',
    'lead_tags', 'lead_notes', 'quick_replies', 'correo_envios',
    'secuencias_correo', 'secuencias_correo_pasos', 'secuencia_envios_programados',
    'plantillas_email', 'plantillas_whatsapp', 'plantilla_favoritos',
    'prospeccion_busquedas', 'prospeccion_leads', 'contactos_log', 'logs_expansion',
    'agendamientos', 'recordatorios_envios', 'recordatorios_config', 'recordatorio_plantillas',
    'calentamiento_config', 'calentamiento_envios', 'calentamiento_piezas',
    'notificaciones', 'leads_sheet', 'leads_campana_etapa_log',
    'vendedores', 'equipo_miembros', 'equipo_paises', 'equipos_venta', 'vendedor_paises',
    'cuenta_usuarios', 'cuentas', 'voice_llamadas'
  ];
BEGIN
  FOREACH t IN ARRAY tablas LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN organization_id SET NOT NULL',
        t
      );
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- VERIFICACIÓN:
--   -- todas las tablas con NOT NULL org
--   SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
--   WHERE n.nspname='public' AND c.relname IN ('leads_campana','mensajes_whatsapp')
--   ;
--   SELECT policyname, tablename FROM pg_policies
--   WHERE schemaname='public' AND tablename='leads_campana';
-- ============================================================================
