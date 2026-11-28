-- ============================================================================
-- FASE 1A — MULTI-TENANCIA (aditiva, segura)
-- Fecha: 2026-11-28 · Portal Propulsa (ex RealtyPlus Nexus)
--
-- Qué hace (todo reversible y sin romper lo existente):
--   1. Crea `organizations` y `organization_members` (con RLS).
--   2. Crea helpers SECURITY DEFINER: current_org_ids(), has_org_role(), is_platform_admin().
--   3. Agrega `organization_id` (NULL-able) a TODAS las tablas de negocio existentes.
--   4. Crea la organización #1 (Plus Sur SL, plan pro, activa) y hace backfill de todo.
--   5. Índices por organization_id.
--   6. Trigger BEFORE INSERT: si n8n/automation inserta sin organization_id,
--      asigna la org por defecto (org #1) — mantiene la automatización viva.
--
-- NO toca políticas RLS existentes (eso es Fase 1B, después del test de aislamiento).
-- Ejecutar en SQL Editor de Supabase, en UNA sola transacción (todo el bloque).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. ORGANIZACIONES
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre                 text NOT NULL,
  slug                   text NOT NULL UNIQUE,
  plan                   text NOT NULL DEFAULT 'starter' CHECK (plan IN ('starter', 'pro')),
  status                 text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'past_due', 'canceled')),
  trial_ends_at          timestamptz,
  pais                   text DEFAULT 'CL',
  stripe_customer_id     text,
  stripe_subscription_id text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. MEMBRESÍAS (rol DENTRO de la organización: owner/admin/agente)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organization_members (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role            text NOT NULL DEFAULT 'agente' CHECK (role IN ('owner', 'admin', 'agente')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. HELPERS (SECURITY DEFINER para evitar recursión de RLS)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_org_ids()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT organization_id FROM public.organization_members WHERE user_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.has_org_role(org uuid, roles text[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE organization_id = org AND user_id = auth.uid() AND role = ANY (roles)
  );
$$;

-- admin global (Mario / plataforma) — soporte y transición
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'admin'
  );
$$;

-- Organización activa del usuario (la primera membresía; multi-org viene después)
CREATE OR REPLACE FUNCTION public.current_organization()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT organization_id FROM public.organization_members
  WHERE user_id = auth.uid()
  ORDER BY created_at
  LIMIT 1;
$$;

-- Org por defecto para automatizaciones (n8n) mientras tienen webhook global.
-- Fase 6 reemplaza esto por resolución por-lead (teléfono -> lead -> org).
CREATE OR REPLACE FUNCTION public.default_org_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM public.organizations ORDER BY created_at LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- 4. POLÍTICAS RLS de las tablas nuevas
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "org_members_select_own" ON public.organizations;
CREATE POLICY "org_members_select_own" ON public.organizations
  FOR SELECT TO authenticated
  USING (id IN (SELECT public.current_org_ids()) OR public.is_platform_admin());

DROP POLICY IF EXISTS "org_owner_update_own" ON public.organizations;
CREATE POLICY "org_owner_update_own" ON public.organizations
  FOR UPDATE TO authenticated
  USING (public.has_org_role(id, ARRAY['owner', 'admin']) OR public.is_platform_admin());

DROP POLICY IF EXISTS "members_select_own_org" ON public.organization_members;
CREATE POLICY "members_select_own_org" ON public.organization_members
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR organization_id IN (SELECT public.current_org_ids()) OR public.is_platform_admin());

DROP POLICY IF EXISTS "org_admin_manage_members" ON public.organization_members;
CREATE POLICY "org_admin_manage_members" ON public.organization_members
  FOR ALL TO authenticated
  USING (organization_id IN (SELECT public.current_org_ids()) AND public.has_org_role(organization_id, ARRAY['owner', 'admin']))
  WITH CHECK (organization_id IN (SELECT public.current_org_ids()) AND public.has_org_role(organization_id, ARRAY['owner', 'admin']));

-- ---------------------------------------------------------------------------
-- 5. AGREGAR organization_id A TODAS LAS TABLAS DE NEGOCIO (guardas seguras)
--    Las tablas core (leads_campana, mensajes_*) se crearon por SQL Editor
--    fuera del repo: por eso IF EXISTS/to_regclass en cada paso.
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
        'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id)',
        t
      );
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 6. ORGANIZACIÓN #1 + BACKFILL COMPLETO
-- ---------------------------------------------------------------------------
INSERT INTO public.organizations (nombre, slug, plan, status, pais)
VALUES
  ('Servicios Inmobiliarios Plus Sur SL', 'plus-sur', 'pro', 'active', 'ES')
ON CONFLICT (slug) DO NOTHING;

DO $$
DECLARE
  t text;
  org1 uuid;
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
  SELECT id INTO org1 FROM public.organizations WHERE slug = 'plus-sur';

  -- Todos los usuarios existentes quedan como miembros de la org #1.
  -- owner para los admin globales, admin para el resto.
  INSERT INTO public.organization_members (organization_id, user_id, role)
  SELECT org1, u.id, CASE WHEN r.role = 'admin' THEN 'owner' ELSE 'admin' END
  FROM (SELECT DISTINCT id FROM auth.users) u
  LEFT JOIN public.user_roles r ON r.user_id = u.id
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  -- Backfill: todo dato existente pertenece a la org #1
  FOREACH t IN ARRAY tablas LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'UPDATE public.%I SET organization_id = %L WHERE organization_id IS NULL',
        t, org1
      );
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 7. ÍNDICES por organización (rendimiento de las políticas RLS)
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
        'CREATE INDEX IF NOT EXISTS idx_%s_org ON public.%I (organization_id)',
        t, t
      );
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_org_members_user ON public.organization_members (user_id);

-- ---------------------------------------------------------------------------
-- 8. TRIGGER default-org para inserts sin organization_id (n8n, Edge Functions)
--    Mientras los webhooks sean globales, todo insert nuevo cae en la org #1.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_default_org()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.organization_id IS NULL THEN
    NEW.organization_id := public.default_org_id();
  END IF;
  RETURN NEW;
END;
$$;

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
      EXECUTE format('DROP TRIGGER IF EXISTS trg_set_default_org ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER trg_set_default_org BEFORE INSERT ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.set_default_org()',
        t
      );
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- VERIFICACIÓN RÁPIDA (correr aparte):
--   SELECT * FROM public.organizations;
--   SELECT count(*) FROM public.leads_campana WHERE organization_id IS NULL;      -- debe dar 0
--   SELECT count(*) FROM public.mensajes_whatsapp WHERE organization_id IS NULL;  -- debe dar 0
-- ============================================================================
