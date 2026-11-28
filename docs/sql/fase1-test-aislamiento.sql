-- ============================================================================
-- FASE 1 — TEST DE AISLAMIENTO (OBLIGATORIO antes de Fase 1B)
-- Fecha: 2026-11-28 · Portal Propulsa
--
-- Correr DESPUÉS de aplicar 20261128100000_fase1a (y ANTES de 1b).
-- Simula dos organizaciones de prueba y verifica que una NO puede ver ni una
-- fila de la otra.
--
-- IMPORTANTE: para ejecutar las queries "como usuario" se necesita una sesión
-- autenticada real (JWT). Este script deja preparado TODO y verifica la parte
-- que se puede automatizar en SQL puro; el paso 4 se ejecuta desde el portal
-- con dos usuarios de prueba (o desde supabase-js con sus JWT).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. CREAR DOS ORGANIZACIONES DE PRUEBA + un lead en cada una
-- ---------------------------------------------------------------------------
INSERT INTO public.organizations (nombre, slug, plan, status)
VALUES ('ORG TEST A', 'test-a', 'starter', 'active')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.organizations (nombre, slug, plan, status)
VALUES ('ORG TEST B', 'test-b', 'starter', 'active')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.leads_campana (nombre, telefono, organization_id)
SELECT 'LEAD-TEST-A-NO-VISIBLE-PARA-B', '+56900000000A', id
FROM public.organizations WHERE slug = 'test-a'
AND NOT EXISTS (
  SELECT 1 FROM public.leads_campana WHERE nombre = 'LEAD-TEST-A-NO-VISIBLE-PARA-B'
);

INSERT INTO public.leads_campana (nombre, telefono, organization_id)
SELECT 'LEAD-TEST-B-NO-VISIBLE-PARA-A', '+56900000000B', id
FROM public.organizations WHERE slug = 'test-b'
AND NOT EXISTS (
  SELECT 1 FROM public.leads_campana WHERE nombre = 'LEAD-TEST-B-NO-VISIBLE-PARA-A'
);

-- ---------------------------------------------------------------------------
-- 2. VERIFICACIONES AUTOMÁTICAS (deben dar las tres OK)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  failes int := 0;
  a uuid; b uuid;
  rows_a int; rows_b int;
  nulls int;
BEGIN
  SELECT id INTO a FROM public.organizations WHERE slug = 'test-a';
  SELECT id INTO b FROM public.organizations WHERE slug = 'test-b';

  -- 2.1 cada org ve exactamente SUS leads (consulta con current_org_ids simulada)
  SELECT count(*) INTO rows_a FROM public.leads_campana WHERE organization_id = a;
  SELECT count(*) INTO rows_b FROM public.leads_campana WHERE organization_id = b;
  IF rows_a < 1 OR rows_b < 1 THEN
    RAISE NOTICE 'FAIL 2.1: org A=% leads, org B=% leads (deben ser >=1 cada una)', rows_a, rows_b;
    failes := failes + 1;
  END IF;

  -- 2.2 no hay cruces de teléfono entre orgs
  IF EXISTS (
    SELECT 1 FROM public.leads_campana la
    JOIN public.leads_campana lb ON la.telefono = lb.telefono
    WHERE la.organization_id <> lb.organization_id
  ) THEN
    RAISE NOTICE 'FAIL 2.2: mismo telefono en dos organizaciones';
    failes := failes + 1;
  END IF;

  -- 2.3 cero filas de negocio sin organización
  SELECT count(*) INTO nulls FROM public.leads_campana WHERE organization_id IS NULL;
  IF nulls > 0 THEN
    RAISE NOTICE 'FAIL 2.3: % leads sin organization_id', nulls;
    failes := failes + 1;
  END IF;

  IF failes = 0 THEN
    RAISE NOTICE '=== PASO 1-2: OK (datos preparados y consistentes) ===';
  ELSE
    RAISE NOTICE '=== % FALLAS — corregir antes de continuar ===', failes;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. VERIFICACIÓN DE POLÍTICAS: listar políticas efectivas de leads_campana
--    (Antes de Fase 1B aún son las viejas; después de 1B deben ser
--     org_select / org_insert / org_update / org_delete)
-- ---------------------------------------------------------------------------
SELECT policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'leads_campana';

-- ---------------------------------------------------------------------------
-- 4. TEST REAL DE FUGA (ejecutar desde el PORTAL o supabase-js)
-- ---------------------------------------------------------------------------
-- a) Crear usuario demoA@test.com y demoB@test.com (invitación manual mientras
--    no exista onboarding self-service).
-- b) Insertar cada uno como miembro de SU organización:
--      INSERT INTO organization_members (organization_id, user_id, role)
--      SELECT (SELECT id FROM organizations WHERE slug='test-a'), u.id, 'owner'
--      FROM auth.users u WHERE email='demoA@test.com';
--    (ídem demoB con test-b)
-- c) Con el JWT de demoA en el portal (o supabase-js con su sesión):
--      SELECT count(*) FROM leads_campana;            -- debe ser SOLO los de org A
--      SELECT count(*) FROM mensajes_whatsapp;        -- SOLO org A
--      SELECT count(*) FROM vista_inbox_automatizacion; -- SOLO org A
-- d) Intentar leer un lead de la org B por UUID conocido:
--      SELECT * FROM leads_campana WHERE id = '<uuid-lead-B>';  -- debe devolver 0 filas
-- e) Intentar insertar un lead con organization_id de B:
--      INSERT INTO leads_campana (nombre, telefono, organization_id)
--      VALUES ('hack', '+569...', '<uuid-org-B>');   -- debe FALLAR con RLS
-- f) Repetir c-d-e con demoB (simetría).

-- ---------------------------------------------------------------------------
-- 5. LIMPIEZA después del test exitoso (aplicar 1B primero, limpiar después)
-- ---------------------------------------------------------------------------
-- DELETE FROM public.leads_campana WHERE nombre LIKE 'LEAD-TEST-%';
-- DELETE FROM public.organization_members om USING public.organizations o
--   WHERE om.organization_id = o.id AND o.slug IN ('test-a', 'test-b');
-- DELETE FROM public.organizations WHERE slug IN ('test-a', 'test-b');
