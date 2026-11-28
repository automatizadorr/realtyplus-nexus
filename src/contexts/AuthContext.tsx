import React, { createContext, useContext, useEffect, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { getSupabase } from "@/integrations/supabase/lazy";

/** Organización activa del usuario (portal multi-tenant Propulsa).
 *  Viene de la RPC my_organization() — disponible tras aplicar la migración
 *  20261128110000_fase3_onboarding_selfservice.sql. Si la BD aún no la tiene
 *  (pre-migración), queda en null y la app funciona como siempre. */
export interface OrganizationInfo {
  organization_id: string;
  nombre: string;
  slug: string;
  plan: "starter" | "pro";
  status: "trial" | "active" | "past_due" | "canceled";
  trial_ends_at: string | null;
  mi_rol: "owner" | "admin" | "agente";
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  organization: OrganizationInfo | null;
  refreshOrganization: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  loading: true,
  organization: null,
  refreshOrganization: async () => {},
  signIn: async () => {},
  signOut: async () => {},
});

export const useAuth = () => useContext(AuthContext);

async function fetchOrganization(): Promise<OrganizationInfo | null> {
  try {
    const supabase = await getSupabase();
    const { data, error } = await (supabase as any).rpc("my_organization");
    if (error || !data || !Array.isArray(data) || data.length === 0) return null;
    const row = data[0];
    return {
      organization_id: row.organization_id,
      nombre: row.nombre,
      slug: row.slug,
      plan: row.plan,
      status: row.status,
      trial_ends_at: row.trial_ends_at,
      mi_rol: row.mi_rol,
    };
  } catch {
    // BD sin migrar o sesión local del emulador: sin organización
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [organization, setOrganization] = useState<OrganizationInfo | null>(null);

  const refreshOrganization = async () => {
    const org = await fetchOrganization();
    setOrganization(org);
  };

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      const supabase = await getSupabase();
      const { data: { session: current } } = await supabase.auth.getSession();
      if (cancelled) return;
      setSession(current);
      setUser(current?.user ?? null);
      const org = await fetchOrganization();
      if (!cancelled) setOrganization(org);
      if (!cancelled) setLoading(false);
      // Listener de cambios de sesion (login/logout/refresh de token).
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { data: { subscription } } = supabase.auth.onAuthStateChange((event, newSession) => {
        setSession(newSession);
        setUser(newSession?.user ?? null);
        if (event === "SIGNED_OUT") {
          setOrganization(null);
        } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
          fetchOrganization().then((o) => { if (!cancelled) setOrganization(o); });
        }
      });
    };

    initialize();

    return () => { cancelled = true; };
  }, []);

  const signIn = async (email: string, password: string) => {
    const supabase = await getSupabase();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(
      error.message === "Invalid login credentials" ? "Credenciales inválidas" : error.message
    );
    // onAuthStateChange actualiza session/user/organization.
  };

  const signOut = async () => {
    const supabase = await getSupabase();
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
    setOrganization(null);
  };

  return (
    <AuthContext.Provider value={{ session, user, loading, organization, refreshOrganization, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
