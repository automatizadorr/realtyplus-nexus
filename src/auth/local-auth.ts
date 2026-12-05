import type { User } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "http://localhost:3001";
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "";
const JWT_SECRET = import.meta.env.VITE_JWT_SECRET || "";

const STORAGE_KEY = "nexus-local-session";

export interface LocalSession {
  user: User;
  token: string;
}

export interface LocalUser {
  id: string;
  email: string;
  full_name?: string;
  role: string;
}

/**
 * Genera un JWT real firmado con el jwtSecret local para que PostgREST
 * pueda validarlo y asignar el rol `authenticated`.
 */
function makeJWT(userId: string, email: string, appRole: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url({ alg: "HS256", typ: "JWT" });
  const payload = base64url({
    role: "authenticated",
    sub: userId,
    email: email,
    app_role: appRole,
    iss: "nexus-local",
    iat: now,
    exp: now + 86400,
  });
  const signingInput = header + "." + payload;
  const sig = base64url(signHmacSha256(signingInput, JWT_SECRET));
  return signingInput + "." + sig;
}

function base64url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let b64 = btoa(String.fromCharCode(...bytes));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signHmacSha256(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  const sigBytes = new Uint8Array(sig);
  let b64 = btoa(String.fromCharCode(...sigBytes));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Inicia sesión con email y contraseña contra la función RPC local_login
 * en PostgREST. Genera un JWT real y guarda la sesión en localStorage.
 */
export async function login(email: string, password: string): Promise<LocalSession> {
  const response = await fetch(`${SUPABASE_URL}/rpc/local_login`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: "Bearer " + SUPABASE_ANON_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ _email: email, _password: password }),
  });

  if (!response.ok) {
    throw new Error("Credenciales inválidas");
  }

  const data = await response.json();

  if (!data || !Array.isArray(data) || data.length === 0 || !data[0].found) {
    throw new Error("Credenciales inválidas");
  }

  const row = data[0];
  const user: User = {
    id: row.user_id,
    email: row.email,
    user_metadata: { full_name: row.full_name },
    app_metadata: { role: row.role },
    aud: "authenticated",
    created_at: new Date().toISOString(),
  };

  const token = makeJWT(row.user_id, row.email, row.role);

  const session: LocalSession = {
    user,
    token,
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  return session;
}

/**
 * Cierra sesión eliminando la sesión de localStorage.
 */
export async function logout(): Promise<void> {
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Obtiene la sesión guardada en localStorage, si existe.
 */
export function getSession(): LocalSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LocalSession;
  } catch {
    return null;
  }
}

/**
 * Obtiene el token JWT de sesión para enviar en las headers de PostgREST.
 */
export function getToken(): string | null {
  const session = getSession();
  return session ? session.token : null;
}
