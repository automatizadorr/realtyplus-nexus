// Helpers compartidos de las edge functions de correo de LexHouse.
// Fase 4: unifica pickPais / fillTemplate / zonedToUtc / HORA_RE / corsHeaders
// entre send-personalized-campaign, cron-secuencias-correo y programar-secuencia
// para que la resolución de {{variables}} sea idéntica en los tres.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const TZ = "America/Santiago";
export const CORREOS_POR_CUENTA = 100;
export const LIMITE_DIA = CORREOS_POR_CUENTA * 4; // 4 cuentas Resend gratis: 4 × 100 = 400 correos/día.

// Modo de remitente elegido por el vendedor (vendedores.remitente_modo).
//   auto        -> alterna todas las cuentas Resend configuradas (400/dia con 4)
//   resend1     -> fija la cuenta 1 (100/dia)
//   resend2     -> fija la cuenta 2 (100/dia)
//   particular  -> el vendedor manda desde su propio correo; el envio no pasa
//                  por aqui (lo abre su cliente de correo), asi que si llega
//                  igual se trata como "auto".
export type RemitenteModo = "auto" | "resend1" | "resend2" | "particular";

export function normalizarModo(v: unknown): RemitenteModo {
  return v === "resend1" || v === "resend2" || v === "particular" ? v : "auto";
}

/** Cupo diario segun el modo: fijar una sola cuenta corta el cupo a 100. */
export function limiteDiaPara(modo: RemitenteModo): number {
  return modo === "resend1" || modo === "resend2"
    ? CORREOS_POR_CUENTA
    : CORREOS_POR_CUENTA * resendCuentas().length;
}

export type ResendCuenta = { key: string; index: number; domain: string };

/** Cuentas Resend configuradas, en orden. Las que no tienen clave se omiten. */
export function resendCuentas(): ResendCuenta[] {
  const fallback = Deno.env.get("RESEND_API_KEY");
  const defs = [
    { key: Deno.env.get("RESEND_API_KEY_1") || fallback, domain: Deno.env.get("RESEND_DOMAIN_1"), index: 0, porDefecto: "send.lexhouse-ai.com" },
    { key: Deno.env.get("RESEND_API_KEY_2"), domain: Deno.env.get("RESEND_DOMAIN_2"), index: 1, porDefecto: "lexhouse-ai.online" },
    { key: Deno.env.get("RESEND_API_KEY_3"), domain: Deno.env.get("RESEND_DOMAIN_3"), index: 2, porDefecto: "lexhouse-ai.online" },
    { key: Deno.env.get("RESEND_API_KEY_4"), domain: Deno.env.get("RESEND_DOMAIN_4"), index: 3, porDefecto: "send.lexhouse-ai.com" },
  ];
  const cuentas = defs
    .filter((d) => d.key)
    .map((d) => ({ key: d.key as string, index: d.index, domain: d.domain ?? d.porDefecto }));
  if (!cuentas.length) throw new Error("Falta RESEND_API_KEY_1 o RESEND_API_KEY (fallback)");
  return cuentas;
}

export function resendKeyFor(i: number, modo: RemitenteModo = "auto"): ResendCuenta {
  const cuentas = resendCuentas();
  const cuenta1 = cuentas[0];
  const cuenta2 = cuentas.find((c) => c.index === 1) ?? cuenta1;
  // Con la cuenta fijada no se alterna: todos los correos de la tanda salen
  // del mismo dominio, que es justo lo que se pide al elegir resend1/resend2.
  if (modo === "resend1") return cuenta1;
  if (modo === "resend2") return cuenta2;
  return cuentas[i % cuentas.length];
}

/** Orden de intentos ante cuota: empieza en `desde` y recorre todas las cuentas. */
export function resendCandidatos(desde = 0): ResendCuenta[] {
  const cuentas = resendCuentas();
  const n = cuentas.length;
  const inicio = ((desde % n) + n) % n;
  return Array.from({ length: n }, (_, k) => cuentas[(inicio + k) % n]);
}

// ---------------------------------------------------------------------
// Cabecera From valida siempre.
//
// Resend rechazo 57 correos con "Invalid `from` field": el header se armaba
// como `${nombre} <${email}>` sin mirar que traia el nombre. Segun RFC 5322,
// un display name con puntos, comas, parentesis o comillas TIENE que ir
// entrecomillado -- y un vendedor que escribe "Kelby, LexHouse" o "J. Perez"
// rompia todos sus envios sin enterarse. Ademas, si el local del remitente
// quedaba vacio el email salia como "@dominio", que tampoco es valido.
// ---------------------------------------------------------------------
const EMAIL_SIMPLE = /^[^@\s<>",]+@[^@\s<>",]+\.[^@\s<>",]+$/;
const NECESITA_COMILLAS = /[(),:;<>@[\]".\\]/;

export function emailRemitenteValido(email: string, porDefecto = "no-reply@send.lexhouse-ai.com"): string {
  const limpio = (email ?? "").trim();
  return EMAIL_SIMPLE.test(limpio) ? limpio : porDefecto;
}

export function fromHeader(nombre: string, email: string): string {
  const dir = emailRemitenteValido(email);
  // Las comillas y los saltos de linea dentro del nombre romperian el header
  // entero (y son la via clasica de inyeccion de cabeceras).
  const limpio = (nombre ?? "").replace(/["\\\r\n]/g, "").trim();
  if (!limpio) return dir;
  return NECESITA_COMILLAS.test(limpio) ? `"${limpio}" <${dir}>` : `${limpio} <${dir}>`;
}

export function applyDomain(email: string, domain: string): string {
  const at = email.indexOf("@");
  if (at < 0) return email;
  return email.slice(0, at + 1) + domain;
}

// Escapa HTML para evitar inyección en los correos renderizados.
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// País ya resuelto o desde cualquier columna del sheet (datos.*).
export function pickPais(r: { pais?: string; datos?: Record<string, unknown> }): string {
  if (r.pais?.trim()) return r.pais.trim();
  const d = r.datos ?? {};
  if (typeof d.pais === "string" && d.pais.trim()) return d.pais.trim();
  if (typeof d.país === "string" && d.país.trim()) return d.país.trim();
  if (typeof d.country === "string" && d.country.trim()) return d.country.trim();
  return "";
}

// Reemplaza {{variable}} en una plantilla: columnas fijas (email, empresa,
// ciudad, gancho, nombre, pais) + cualquier columna en la bolsa `datos`.
// {{nombre}} nunca queda vacío: cae al nombre de la empresa.
export function fillTemplate(tpl: string, r: Record<string, unknown>): string {
  const datos = (typeof r.datos === "object" && r.datos !== null ? r.datos : {}) as Record<string, unknown>;
  const map: Record<string, string> = {
    email: (r.email as string) ?? "",
    empresa: (r.empresa as string) ?? "",
    ciudad: (r.ciudad as string) ?? "",
    gancho: (r.gancho as string) ?? "",
    pais: pickPais(r),
    nombre: (r.nombre as string) || (r.empresa as string) || "",
  };
  for (const [k, v] of Object.entries(datos)) {
    if (v == null) continue;
    const s = String(v).trim();
    if (s) map[k.toLowerCase()] = s;
  }
  return tpl.replace(/\{\{\s*([\w\-.]+)\s*\}\}/gi, (_m, key) => map[key.toLowerCase()] ?? "");
}

// "2026-08-03 09:30" en hora local de `tz` → instante UTC (truco estándar).
export function zonedToUtc(ymd: string, hhmm: string, tz: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return new Date(guess - (asUTC - guess)).toISOString();
}