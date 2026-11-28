-- ============================================================================
-- FASE 3 — ONBOARDING SELF-SERVICE (14 días trial sin tarjeta)
-- Fecha: 2026-11-28 · Portal Propulsa
--
-- Extiende el trigger on_auth_user_created:
--   - Si el signup trae metadata company_name → crea SU organización
--     (plan starter, trial 14 días) y lo deja como owner.
--   - Si NO trae company_name → lo agrega como agente a la organización
--     indicada en invited_org_id (metadata de invitación), o nada (alta manual).
--
-- Compatible con el trigger existente (no borra nada, lo reemplaza agregando).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_org uuid;
  v_company text;
  v_invited_org uuid;
BEGIN
  -- 1. perfil (comportamiento original)
  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, NEW.raw_user_meta_data->>'full_name')
  ON CONFLICT (id) DO NOTHING;

  -- 2. rol global por defecto (comportamiento histórico: 'user')
  --    (si ya existía un mecanismo, este insert es idempotente)
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'user')
  ON CONFLICT DO NOTHING;

  v_company := NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), '');
  v_invited_org := NULLIF(NEW.raw_user_meta_data->>'invited_org_id', '')::uuid;

  IF v_company IS NOT NULL THEN
    -- 3. auto-registro: su propia organización + trial 14 días + owner
    INSERT INTO public.organizations (nombre, slug, plan, status, trial_ends_at, pais)
    VALUES (
      v_company,
      lower(regexp_replace(v_company, '[^a-zA-Z0-9]+', '-', 'g')) || '-' ||
        substr(md5(NEW.id::text), 1, 6),  -- slug único garantizado
      'starter',
      'trial',
      now() + interval '14 days',
      coalesce(NEW.raw_user_meta_data->>'pais', 'CL')
    )
    ON CONFLICT (slug) DO NOTHING
    RETURNING id INTO v_org;

    IF v_org IS NULL THEN
      SELECT id INTO v_org FROM public.organizations
      WHERE slug = lower(regexp_replace(v_company, '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(md5(NEW.id::text), 1, 6);
    END IF;

    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (v_org, NEW.id, 'owner')
    ON CONFLICT (organization_id, user_id) DO NOTHING;

  ELSIF v_invited_org IS NOT NULL THEN
    -- 4. invitación: agente dentro de la organización que lo invitó
    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (v_invited_org, NEW.id,
      coalesce(NEW.raw_user_meta_data->>'invited_role', 'agente'))
    ON CONFLICT (organization_id, user_id) DO NOTHING;
  END IF;
  -- Si no trae nada de lo anterior: alta manual (admin lo agrega después).

  RETURN NEW;
END;
$$;

-- Recrear el trigger por si el original tenía distinto nombre de función
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ---------------------------------------------------------------------------
-- FUNCIONES auxiliares para el frontend (invitar miembros / ver mi org)
-- ---------------------------------------------------------------------------
-- Invitar a un miembro (owner/admin): retorna el invited_org_id para el signup
CREATE OR REPLACE FUNCTION public.invite_member(org uuid, email_invitado text, rol text DEFAULT 'agente')
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.has_org_role(org, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'Solo owner/admin puede invitar';
  END IF;
  RETURN org::text; -- el frontend arma el magic-link con invited_org_id en metadata
END;
$$;

-- Mi organización activa + plan + estado (para AuthContext)
CREATE OR REPLACE FUNCTION public.my_organization()
RETURNS TABLE (
  organization_id uuid, nombre text, slug text, plan text,
  status text, trial_ends_at timestamptz, mi_rol text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT o.id, o.nombre, o.slug, o.plan, o.status, o.trial_ends_at, m.role
  FROM public.organizations o
  JOIN public.organization_members m ON m.organization_id = o.id
  WHERE m.user_id = auth.uid()
  ORDER BY m.created_at
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.my_organization() TO authenticated;
GRANT EXECUTE ON FUNCTION public.invite_member(uuid, text, text) TO authenticated;

-- ============================================================================
-- VERIFICACIÓN (después de un signup de prueba con company_name):
--   SELECT * FROM public.my_organization();          -- como el usuario nuevo
--   SELECT * FROM public.organizations ORDER BY created_at DESC LIMIT 3;
-- ============================================================================
