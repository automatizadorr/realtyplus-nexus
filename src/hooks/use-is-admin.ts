import { useEffect, useState } from "react";
import { getSupabase } from "@/integrations/supabase/lazy";
import { useAuth } from "@/contexts/AuthContext";

type AppRole = "admin" | "sub_admin" | "vendedor" | null;

interface UseRoleResult {
  role: AppRole;
  isAdmin: boolean;
  isSubAdmin: boolean;
  /** true para el rol vendedor (acceso acotado a leads en_campana de sus países) */
  isVendedor: boolean;
  /** true para admin Y sub_admin (puede ver datos del CRM) */
  hasCrmAccess: boolean;
  /** true solo para admin (puede enviar, borrar, disparar webhooks) */
  canWrite: boolean;
  /** rol DENTRO de la organización (owner/admin/agente) — portal Propulsa */
  orgRole: "owner" | "admin" | "agente" | null;
  /** owner o admin de su organización (equivale a admin a nivel de org) */
  isOrgAdmin: boolean;
  loading: boolean;
}

export function useRole(): UseRoleResult {
  const { user, organization } = useAuth();
  const [role, setRole] = useState<AppRole>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (!user) {
      setRole(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    // Leer rol desde app_metadata del usuario (establecido en local_login)
    const metadataRole = (user.app_metadata as any)?.role as AppRole | undefined;
    if (metadataRole) {
      setRole(metadataRole);
      setLoading(false);
      return;
    }
    // Fallback: consultar tabla user_roles de Supabase
    getSupabase().then((supabase) => {
      if (!active) return;
      (supabase as any)
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id)
        .in("role", ["admin", "sub_admin", "vendedor"])
        .maybeSingle()
        .then(({ data }: { data: { role: string } | null }) => {
          if (!active) return;
          setRole((data?.role as AppRole) ?? null);
          setLoading(false);
        });
    });
    return () => { active = false; };
  }, [user?.id, user?.app_metadata?.role]);

  const isAdmin = role === "admin";
  const isSubAdmin = role === "sub_admin";
  const isVendedor = role === "vendedor";
  // Rol dentro de la organización (portal multi-tenant): owner/admin mandan.
  const orgRole = (organization?.mi_rol as "owner" | "admin" | "agente" | undefined) ?? null;
  const isOrgAdmin = orgRole === "owner" || orgRole === "admin";
  return {
    role,
    isAdmin,
    isSubAdmin,
    isVendedor,
    hasCrmAccess: isAdmin || isSubAdmin,
    canWrite: isAdmin || isOrgAdmin,
    orgRole,
    isOrgAdmin,
    loading,
  };
}

/** Alias de compatibilidad para los componentes que ya usan useIsAdmin() */
export function useIsAdmin() {
  const { isAdmin, loading } = useRole();
  return { isAdmin, loading };
}
