import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2, Plus, Copy, Eye, Pause, Play, Save, Mail,
  MousePointerClick, Inbox, Send, FileClock, Users, Trash2,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabase as any;

type SeqStats = {
  secuencia_id: string; secuencia_nombre: string; total_pasos: number;
  total: number; programados: number; enviados: number; fallidos: number;
  cancelados: number; pausados: number; entregados: number; abiertos: number;
  clicks: number; rebotados: number;
};
type PasoStats = {
  secuencia_id: string; paso: number; dias_desde_inicio: number;
  hora_envio: string; asunto: string; asunto_b: string | null; total: number;
  programados: number; enviados: number; fallidos: number; pausados: number;
  entregados: number; abiertos: number; clicks: number;
  enviados_a: number; enviados_b: number; programados_a: number; programados_b: number;
  abiertos_a: number; abiertos_b: number; clicks_a: number; clicks_b: number;
};
type PasoDef = {
  id: string; paso: number; dias_desde_inicio: number; hora_envio: string;
  asunto: string; asunto_b: string | null;
};
type AudRow = {
  id: string; email: string; nombre: string | null; paso: number;
  estado: string; enviar_en: string; error: string | null;
};
type EmailGlobal = {
  enviados: number; entregados: number; abiertos: number; clicks: number;
  rebotados: number; enviados_30d: number; enviados_7d: number;
  contactos: number; ultimo_envio: string;
};

const nf = (n: number) => n.toLocaleString("es-CL");
const fmtFecha = (iso: string) =>
  new Date(iso).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const nbsp = "\u00a0";
function renderPreview(cuerpo: string): string {
  const muestra = { empresa: "Tu Inmobiliaria", nombre: "Contacto", ciudad: "Tu ciudad", pais: "Chile", gancho: "guía" };
  let html = (cuerpo || "")
    .replace(/\{\{\s*empresa\s*\}\}/gi, muestra.empresa)
    .replace(/\{\{\s*nombre\s*\}\}/gi, muestra.nombre)
    .replace(/\{\{\s*ciudad\s*\}\}/gi, muestra.ciudad)
    .replace(/\{\{\s*pais\s*\}\}/gi, muestra.pais)
    .replace(/\{\{\s*gancho\s*\}\}/gi, muestra.gancho)
    .replace(/\{\{[^}]+\}\}/g, "…");
  if (!/<(p|div|br|h\d)\b/i.test(html)) {
    html = html.split(/\n+/).map((p) => `<p style="margin:0 0 12px">${p}</p>`).join("");
  }
  return html;
}

// ===== Embudo =====
function Funnel({ s }: { s: SeqStats }) {
  const etapas = [
    { label: "Programados", n: s.programados, icon: FileClock, cls: "bg-amber-500" },
    { label: "Enviados", n: s.enviados, icon: Send, cls: "bg-sky-500" },
    { label: "Entregados", n: s.entregados, icon: Inbox, cls: "bg-indigo-500" },
    { label: "Abiertos", n: s.abiertos, icon: Eye, cls: "bg-violet-500" },
    { label: "Clicks", n: s.clicks, icon: MousePointerClick, cls: "bg-emerald-500" },
  ];
  const max = Math.max(1, ...etapas.map((e) => e.n));
  return (
    <div className="space-y-2">
      {etapas.map((e, i) => {
        const prev = i > 0 ? etapas[i - 1].n : null;
        const pct = prev && prev > 0 ? Math.round((e.n / prev) * 100) : null;
        return (
          <div key={e.label} className="flex items-center gap-3">
            <div className="w-28 shrink-0 text-xs text-muted-foreground flex items-center gap-1.5">
              <e.icon className="h-3.5 w-3.5" /> {e.label}
            </div>
            <div className="flex-1 h-6 rounded bg-muted overflow-hidden">
              <div className={`h-full ${e.cls} transition-all`} style={{ width: `${Math.max(e.n > 0 ? 3 : 0, Math.round((e.n / max) * 100))}%` }} />
            </div>
            <div className="w-16 text-right text-sm font-semibold">{nf(e.n)}</div>
            <div className="w-14 text-right text-[11px] text-muted-foreground">{pct != null ? `${pct}%` : ""}</div>
          </div>
        );
      })}
      {s.rebotados > 0 && (
        <p className="text-[11px] text-rose-600">⚠ {nf(s.rebotados)} rebotes/quejas en esta secuencia</p>
      )}
    </div>
  );
}

// ===== Tarjeta de paso (timeline) =====
function PasoCard({
  def, stat, cuerpo, onSave, onEliminar,
}: {
  def: PasoDef; stat: PasoStats | undefined; cuerpo: string;
  onSave: (pasoId: string, patch: Partial<PasoDef & { cuerpo: string }>) => Promise<void>;
  onEliminar: (def: PasoDef) => Promise<void>;
}) {
  const [draft, setDraft] = useState({
    asunto: def.asunto, asunto_b: def.asunto_b ?? "", hora_envio: def.hora_envio,
    dias_desde_inicio: def.dias_desde_inicio, cuerpo,
  });
  const [saving, setSaving] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const sucio =
    draft.asunto !== def.asunto || (draft.asunto_b !== (def.asunto_b ?? "")) ||
    draft.hora_envio !== def.hora_envio ||
    draft.dias_desde_inicio !== def.dias_desde_inicio || draft.cuerpo !== cuerpo;

  const guardar = async () => {
    setSaving(true);
    await onSave(def.id, {
      asunto: draft.asunto, asunto_b: draft.asunto_b.trim() || null,
      hora_envio: draft.hora_envio,
      dias_desde_inicio: Number(draft.dias_desde_inicio) || 0, cuerpo: draft.cuerpo,
    });
    setSaving(false);
  };

  const insertar = (tag: string) => {
    const ta = taRef.current;
    if (!ta) { setDraft((d) => ({ ...d, cuerpo: d.cuerpo + tag })); return; }
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? start;
    const nuevo = ta.value.slice(0, start) + tag + ta.value.slice(end);
    setDraft((d) => ({ ...d, cuerpo: nuevo }));
    requestAnimationFrame(() => { ta.focus(); ta.selectionStart = ta.selectionEnd = start + tag.length; });
  };

  return (
    <div className="relative pl-12">
      <div className="absolute left-4 top-4 bottom-0 w-px bg-border" aria-hidden />
      <div className="absolute left-2.5 top-3 grid h-7 w-7 place-items-center rounded-full bg-[#003DA5] text-[11px] font-bold text-white">
        {def.paso}
      </div>
      <div className="rounded-lg border bg-card p-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1 text-[10px]">
            <FileClock className="h-3 w-3" /> Día {def.dias_desde_inicio} · {def.hora_envio}
          </Badge>
          {stat && (
            <>
              <Badge variant="secondary" className="gap-1 text-[10px]"><Send className="h-3 w-3" /> {nf(stat.enviados)}</Badge>
              <Badge variant="secondary" className="gap-1 text-[10px]"><Inbox className="h-3 w-3" /> {nf(stat.entregados)}</Badge>
              <Badge variant="secondary" className="gap-1 text-[10px]"><Eye className="h-3 w-3" /> {nf(stat.abiertos)}</Badge>
              <Badge variant="secondary" className="gap-1 text-[10px]"><MousePointerClick className="h-3 w-3" /> {nf(stat.clicks)}</Badge>
            </>
          )}
        </div>
        <div className="mt-2 space-y-2">
          <Input
            value={draft.asunto}
            onChange={(e) => setDraft((d) => ({ ...d, asunto: e.target.value }))}
            aria-label={`Asunto del paso ${def.paso}`}
            className="text-sm"
          />
          <Input
            value={draft.asunto_b}
            onChange={(e) => setDraft((d) => ({ ...d, asunto_b: e.target.value }))}
            aria-label={`Asunto B del paso ${def.paso}`}
            placeholder="Asunto B (opcional — A/B test: la mitad recibe esta versión)"
            className="text-sm border-dashed"
          />
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <label className="flex items-center gap-1">
              Día
              <Input
                type="number" min={0} value={draft.dias_desde_inicio}
                onChange={(e) => setDraft((d) => ({ ...d, dias_desde_inicio: Number(e.target.value) }))}
                className="h-8 w-20"
              />
            </label>
            <label className="flex items-center gap-1">
              Hora
              <Input
                type="time" value={draft.hora_envio}
                onChange={(e) => setDraft((d) => ({ ...d, hora_envio: e.target.value }))}
                className="h-8 w-28"
              />
            </label>
            {sucio && (
              <Button type="button" size="sm" className="h-8 gap-1.5" onClick={guardar} disabled={saving}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Guardar
              </Button>
            )}
            <Button
              type="button" size="sm" variant="ghost"
              className="h-8 ml-auto gap-1 text-muted-foreground hover:text-rose-600"
              onClick={() => void onEliminar(def)}
            >
              <Trash2 className="h-3.5 w-3.5" /> Eliminar paso
            </Button>
          </div>
          {/* Estadisticas A/B cuando hay variante B en juego */}
          {stat && (stat.enviados_a > 0 || stat.enviados_b > 0) && (draft.asunto_b || stat.enviados_b > 0) && (
            <div className="grid gap-2 rounded-lg border border-dashed p-2 text-[11px] sm:grid-cols-2">
              {([
                { v: "A", env: stat.enviados_a, ab: stat.abiertos_a, cl: stat.clicks_a, dot: "bg-sky-500" },
                { v: "B", env: stat.enviados_b, ab: stat.abiertos_b, cl: stat.clicks_b, dot: "bg-fuchsia-500" },
              ] as const).map((x) => {
                const tasa = x.env > 0 ? Math.round((x.ab / x.env) * 1000) / 10 : null;
                return (
                  <div key={x.v} className="rounded-md border p-2">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span className={`inline-block h-2 w-2 rounded-full ${x.dot}`} /> Variante {x.v}
                    </div>
                    <div className="text-muted-foreground">
                      {nf(x.env)} enviados · {nf(x.ab)} abiertos {tasa != null ? `(${tasa}%)` : ""} · {nf(x.cl)} clicks
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Editor del cuerpo */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
              <span>Variables:</span>
              {["{{empresa}}", "{{nombre}}", "{{ciudad}}", "{{pais}}", "{{gancho}}"].map((tag) => (
                <button key={tag} type="button" onClick={() => insertar(tag)}
                  className="rounded border px-1.5 py-0.5 font-mono text-[10px] hover:bg-muted">
                  {tag}
                </button>
              ))}
              <span className="ml-auto">{draft.cuerpo.length} caracteres</span>
            </div>
            <textarea
              ref={taRef}
              value={draft.cuerpo}
              onChange={(e) => setDraft((d) => ({ ...d, cuerpo: e.target.value }))}
              aria-label={`Cuerpo del paso ${def.paso}`}
              rows={9}
              className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs leading-relaxed"
              placeholder="Escribe el cuerpo del correo. Puedes usar las variables de arriba."
            />
            <div className="grid gap-2 md:grid-cols-2">
              <div className="rounded-md border bg-muted/30 p-2 text-[11px] text-muted-foreground">
                <p className="mb-1 font-medium">Así se rellenará con los datos reales:</p>
                <p>{renderPreview(draft.cuerpo).replace(/<[^>]+>/g, "").slice(0, 260)}…</p>
              </div>
              <div
                className="max-h-56 overflow-auto rounded-md border bg-white p-3 text-sm text-slate-800 [&_a]:text-[#003DA5] [&_p]:mb-3"
                dangerouslySetInnerHTML={{ __html: renderPreview(draft.cuerpo) }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ===== Centro =====
export default function SecuenciasCenter() {
  const { toast } = useToast();
  const [seqs, setSeqs] = useState<SeqStats[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pasos, setPasos] = useState<PasoStats[]>([]);
  const [pasosDef, setPasosDef] = useState<PasoDef[]>([]);
  const [cuerpos, setCuerpos] = useState<Record<number, string>>({});
  const [audiencia, setAudiencia] = useState<AudRow[]>([]);
  const [audLoading, setAudLoading] = useState(false);
  const [creando, setCreando] = useState(false);
  const [global, setGlobal] = useState<EmailGlobal | null>(null);

  // Resumen global de email (todas las campañas)
  useEffect(() => {
    (async () => {
      const { data } = await sb.from("vista_email_global").select("*").limit(1);
      setGlobal((data?.[0] ?? null) as EmailGlobal | null);
    })();
  }, []);

  const sel = seqs.find((s) => s.secuencia_id === selId) ?? null;

  const cargarSecuencias = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error } = await sb.from("vista_secuencia_stats").select("*").order("secuencia_nombre");
    if (error) { setError(error.message); setLoading(false); return; }
    setSeqs((data || []) as SeqStats[]);
    setLoading(false);
  }, []);

  useEffect(() => { cargarSecuencias(); }, [cargarSecuencias]);

  const cargarPasos = useCallback(async (secuenciaId: string) => {
    const [{ data: defs }, { data: stats }, { data: aud }] = await Promise.all([
      sb.from("secuencias_correo_pasos").select("id, paso, dias_desde_inicio, hora_envio, asunto, asunto_b, cuerpo").eq("secuencia_id", secuenciaId).order("paso"),
      sb.from("vista_secuencia_pasos").select("*").eq("secuencia_id", secuenciaId).order("paso"),
      sb.from("secuencia_envios_programados").select("id, email, nombre, paso, estado, enviar_en, error").eq("secuencia_id", secuenciaId).order("paso").limit(300),
    ]);
    const defRows = (defs || []) as (PasoDef & { cuerpo: string })[];
    setPasosDef(defRows.map(({ cuerpo, ...d }) => d));
    const cb: Record<number, string> = {};
    defRows.forEach((d) => { cb[d.paso] = d.cuerpo || ""; });
    setCuerpos(cb);
    setPasos((stats || []) as PasoStats[]);
    setAudiencia((aud || []) as AudRow[]);
  }, []);

  useEffect(() => {
    if (!selId) { setPasos([]); setPasosDef([]); setCuerpos({}); setAudiencia([]); return; }
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await cargarPasos(selId);
    })();
    return () => { cancelled = true; };
  }, [selId, cargarPasos]);

  const agregarPaso = async () => {
    if (!selId || !sel) return;
    const ultimo = pasosDef.length ? pasosDef[pasosDef.length - 1] : null;
    const org = await miOrg();
    const nuevo = {
      secuencia_id: selId,
      paso: (ultimo?.paso ?? 0) + 1,
      dias_desde_inicio: (ultimo?.dias_desde_inicio ?? -3) + 3,
      hora_envio: ultimo?.hora_envio || "09:00",
      asunto: "Nuevo paso — edita el asunto",
      cuerpo: "",
      organization_id: org,
    };
    setCreando(true);
    const { error } = await sb.from("secuencias_correo_pasos").insert(nuevo);
    setCreando(false);
    if (error) { toast({ title: "No se pudo agregar el paso", description: error.message, variant: "destructive" }); return; }
    toast({ title: `Paso ${nuevo.paso} agregado`, description: `Día ${nuevo.dias_desde_inicio} · ${nuevo.hora_envio}` });
    await cargarPasos(selId);
    await cargarSecuencias();
  };

  const eliminarPaso = async (def: PasoDef) => {
    const stat = pasos.find((s) => s.paso === def.paso);
    const conEnvios = (stat?.enviados ?? 0) + (stat?.programados ?? 0) > 0;
    const extra = conEnvios ? `\n\nATENCIÓN: este paso tiene ${stat?.enviados ?? 0} enviados y ${stat?.programados ?? 0} programados — se cancelarán los programados al eliminar el paso.` : "";
    if (!window.confirm(`¿Eliminar el paso ${def.paso} (día ${def.dias_desde_inicio})?${extra}`)) return;
    // Cancelar pendientes del paso para que el cron no los envíe huérfanos
    if (conEnvios && (stat?.programados ?? 0) > 0) {
      const { error: e1 } = await sb.from("secuencia_envios_programados")
        .update({ estado: "cancelado" })
        .match({ secuencia_id: selId, paso: def.paso, estado: "pendiente" });
      if (e1) { toast({ title: "No se pudieron cancelar los envíos del paso", description: e1.message, variant: "destructive" }); return; }
    }
    const { error } = await sb.from("secuencias_correo_pasos").delete().eq("id", def.id);
    if (error) { toast({ title: "No se pudo eliminar el paso", description: error.message, variant: "destructive" }); return; }
    toast({ title: `Paso ${def.paso} eliminado` });
    await cargarPasos(selId);
    await cargarSecuencias();
  };

  const guardarPaso = async (pasoId: string, patch: Partial<PasoDef>) => {
    const { error } = await sb.from("secuencias_correo_pasos").update(patch).eq("id", pasoId);
    if (error) { toast({ title: "No se pudo guardar el paso", description: error.message, variant: "destructive" }); return; }
    setPasosDef((prev) => prev.map((p) => (p.id === pasoId ? { ...p, ...patch } : p)));
    toast({ title: "Paso actualizado" });
  };

  const miOrg = async (): Promise<string | null> => {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) return null;
    const { data } = await sb.from("organization_members").select("organization_id").eq("user_id", uid).limit(1);
    return data?.[0]?.organization_id ?? null;
  };

  const crearSecuencia = async () => {
    const nombre = window.prompt("Nombre de la nueva secuencia", "Nueva secuencia");
    if (!nombre) return;
    setCreando(true);
    const org = await miOrg();
    const { data, error } = await sb.from("secuencias_correo").insert({ nombre, descripcion: null, total_pasos: 0, organization_id: org }).select("id").single();
    setCreando(false);
    if (error) { toast({ title: "No se pudo crear", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Secuencia creada", description: "Agrega pasos desde Duplicar o edítala en la BD." });
    await cargarSecuencias();
    setSelId(data.id);
  };

  const duplicarSecuencia = async () => {
    if (!sel) return;
    const nombre = window.prompt("Nombre de la copia", `${sel.secuencia_nombre} (copia)`);
    if (!nombre) return;
    setCreando(true);
    const org = await miOrg();
    const pasosSrc = pasosDef;
    const { data: nueva, error } = await sb
      .from("secuencias_correo")
      .insert({ nombre, descripcion: sel.secuencia_nombre, total_pasos: pasosSrc.length, organization_id: org })
      .select("id").single();
    if (error) { setCreando(false); toast({ title: "No se pudo duplicar", description: error.message, variant: "destructive" }); return; }
    if (pasosSrc.length) {
      const { error: err2 } = await sb.from("secuencias_correo_pasos").insert(
        pasosSrc.map((p) => ({ secuencia_id: nueva.id, paso: p.paso, dias_desde_inicio: p.dias_desde_inicio, hora_envio: p.hora_envio, asunto: p.asunto, cuerpo: cuerpos[p.paso] || "" })),
      );
      if (err2) { setCreando(false); toast({ title: "Secuencia creada pero los pasos fallaron", description: err2.message, variant: "destructive" }); await cargarSecuencias(); return; }
    }
    setCreando(false);
    toast({ title: "Secuencia duplicada", description: `${pasosSrc.length} pasos copiados` });
    await cargarSecuencias();
    setSelId(nueva.id);
  };

  const cambiarEstadoContacto = async (email: string, accion: "pausar" | "reanudar") => {
    if (!selId) return;
    const patch = { estado: accion === "pausar" ? "pausado" : "pendiente" };
    const filtro = { secuencia_id: selId, email };
    const q = accion === "pausar"
      ? { ...filtro, estado: "pendiente" }
      : { ...filtro, estado: "pausado" };
    const { error } = await sb.from("secuencia_envios_programados").update(patch).match(q);
    if (error) { toast({ title: "No se pudo actualizar", description: error.message, variant: "destructive" }); return; }
    setAudiencia((prev) => prev.map((a) => (a.email === email && a.estado === (accion === "pausar" ? "pendiente" : "pausado") ? { ...a, estado: patch.estado } : a)));
    toast({ title: accion === "pausar" ? "Contacto pausado" : "Contacto reanudado" });
  };

  const audienciaAgrupada = useMemo(() => {
    const map = new Map<string, { email: string; nombre: string | null; estados: Map<number, AudRow> }>();
    for (const a of audiencia) {
      if (!map.has(a.email)) map.set(a.email, { email: a.email, nombre: a.nombre, estados: new Map() });
      map.get(a.email)!.estados.set(a.paso, a);
    }
    return [...map.values()];
  }, [audiencia]);

  const pasoDefPorNumero = useMemo(() => {
    const m = new Map<number, PasoDef>();
    pasosDef.forEach((p) => m.set(p.paso, p));
    return m;
  }, [pasosDef]);

  return (
    <div className="space-y-5 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#003DA5]/10 text-[#003DA5]">
            <Mail className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Secuencias · Correo</h1>
            <p className="text-sm text-muted-foreground">Embudos de correo con métricas reales: enviados, entregados, abiertos y clicks.</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={duplicarSecuencia} disabled={!sel || creando} className="gap-1.5">
            <Copy className="h-4 w-4" /> Duplicar
          </Button>
          <Button type="button" onClick={crearSecuencia} disabled={creando} className="gap-1.5">
            <Plus className="h-4 w-4" /> Nueva secuencia
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 p-10 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" /> Cargando secuencias…
        </div>
      ) : error ? (
        <Card><CardContent className="p-6 text-sm text-rose-600">No se pudo cargar: {error}</CardContent></Card>
      ) : (
        <>
          {/* Resumen global de email */}
          {global && global.enviados > 0 && (
            <div className="rounded-xl border bg-card p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Resumen global de email (histórico)
                </span>
                <span className="text-[11px] text-muted-foreground">
                  último envío {global.ultimo_envio} · {nf(global.contactos)} contactos · {nf(global.enviados_30d)} en 30 días
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {[
                  { l: "Enviados", n: global.enviados },
                  { l: "Entregados", n: global.entregados, r: global.enviados > 0 ? Math.round((global.entregados / global.enviados) * 1000) / 10 : null },
                  { l: "Abiertos", n: global.abiertos, r: global.entregados > 0 ? Math.round((global.abiertos / global.entregados) * 1000) / 10 : null },
                  { l: "Clicks", n: global.clicks, r: global.abiertos > 0 ? Math.round((global.clicks / global.abiertos) * 1000) / 10 : null },
                  { l: "Rebotes", n: global.rebotados, r: global.enviados > 0 ? Math.round((global.rebotados / global.enviados) * 1000) / 10 : null, warn: global.rebotados / Math.max(1, global.enviados) > 0.05 },
                ].map((k) => (
                  <div key={k.l} className={`rounded-lg border p-2 ${k.warn ? "border-rose-500/40 bg-rose-500/5" : ""}`}>
                    <div className="text-[10px] text-muted-foreground">{k.l}</div>
                    <div className={`text-lg font-bold ${k.warn ? "text-rose-600" : ""}`}>{nf(k.n)}</div>
                    {k.r != null && <div className="text-[10px] text-muted-foreground">{k.r}%</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Selector de secuencias */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {seqs.map((s) => {
              const activo = s.secuencia_id === selId;
              return (
                <button
                  key={s.secuencia_id} type="button"
                  onClick={() => setSelId(s.secuencia_id)}
                  className={`rounded-xl border p-4 text-left transition ${activo ? "border-[#003DA5] bg-[#003DA5]/5 ring-1 ring-[#003DA5]" : "hover:border-[#003DA5]/40"}`}
                >
                  <div className="font-semibold text-sm">{s.secuencia_nombre}</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge variant="secondary" className="gap-1 text-[10px]"><Users className="h-3 w-3" /> {nf(s.total)}</Badge>
                    <Badge variant="secondary" className="gap-1 text-[10px]"><Send className="h-3 w-3" /> {nf(s.enviados)}</Badge>
                    <Badge variant="secondary" className="gap-1 text-[10px]"><Eye className="h-3 w-3" /> {nf(s.abiertos)}</Badge>
                    <Badge variant="secondary" className="gap-1 text-[10px]"><MousePointerClick className="h-3 w-3" /> {nf(s.clicks)}</Badge>
                  </div>
                </button>
              );
            })}
            {seqs.length === 0 && (
              <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
                Aún no hay secuencias. Crea la primera con el botón "Nueva secuencia".
              </div>
            )}
          </div>

          {sel && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{sel.secuencia_nombre}</CardTitle>
                <CardDescription>
                  {sel.total_pasos} pasos · {nf(sel.total)} correos en la cola · {nf(sel.programados)} pendientes de salir
                  {sel.pausados > 0 && ` · ${nf(sel.pausados)} pausados`}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Funnel s={sel} />
                <Tabs defaultValue="pasos">
                  <TabsList>
                    <TabsTrigger value="pasos">Pasos</TabsTrigger>
                    <TabsTrigger value="audiencia" className="gap-1.5"><Users className="h-4 w-4" /> Audiencia ({audienciaAgrupada.length})</TabsTrigger>
                  </TabsList>
                  <TabsContent value="pasos" className="pt-3">
                    {pasosDef.length === 0 ? (
                      <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
                        Esta secuencia no tiene pasos todavía.
                      </p>
                    ) : (
                      <div>
                        {pasosDef.map((def) => (
                          <PasoCard
                            key={def.id} def={def} stat={pasos.find((s) => s.paso === def.paso)}
                            cuerpo={cuerpos[def.paso] ?? ""}
                            onSave={guardarPaso} onEliminar={eliminarPaso}
                          />
                        ))}
                        <div className="pl-12 pb-2">
                          <Button
                            type="button" variant="outline" size="sm"
                            className="gap-1.5" onClick={agregarPaso} disabled={creando}
                          >
                            {creando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                            Nuevo paso
                          </Button>
                        </div>
                      </div>
                    )}
                  </TabsContent>
                  <TabsContent value="audiencia" className="pt-3">
                    {audLoading ? (
                      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</div>
                    ) : audienciaAgrupada.length === 0 ? (
                      <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">Nadie inscrito todavía.</p>
                    ) : (
                      <div className="max-h-[60vh] overflow-auto rounded-lg border">
                        <table className="w-full text-sm">
                          <thead className="sticky top-0 bg-card">
                            <tr className="text-left text-xs text-muted-foreground border-b">
                              <th className="p-2 font-medium">Contacto</th>
                              <th className="p-2 font-medium">Avance</th>
                              <th className="p-2 font-medium text-right">Acción</th>
                            </tr>
                          </thead>
                          <tbody>
                            {audienciaAgrupada.map((c) => {
                              const tienePendiente = [...c.estados.values()].some((a) => a.estado === "pendiente");
                              const tienePausado = [...c.estados.values()].some((a) => a.estado === "pausado");
                              return (
                                <tr key={c.email} className="border-b last:border-0">
                                  <td className="p-2">
                                    <div className="font-medium">{c.nombre || c.email}</div>
                                    <div className="text-[11px] text-muted-foreground">{c.email}</div>
                                  </td>
                                  <td className="p-2">
                                    <div className="flex flex-wrap gap-1">
                                      {[...c.estados.entries()].map(([paso, a]) => (
                                        <span
                                          key={paso}
                                          title={`${fmtFecha(a.enviar_en)}${a.error ? " · " + a.error : ""}`}
                                          className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                                            a.estado === "enviado" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                                            : a.estado === "pausado" ? "border-slate-400/40 bg-slate-500/10 text-slate-500"
                                            : a.estado === "fallido" ? "border-rose-500/30 bg-rose-500/10 text-rose-600"
                                            : "border-amber-500/30 bg-amber-500/10 text-amber-600"
                                          }`}
                                        >
                                          P{paso}: {a.estado}
                                        </span>
                                      ))}
                                    </div>
                                  </td>
                                  <td className="p-2 text-right">
                                    {tienePendiente ? (
                                      <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-[11px]" onClick={() => cambiarEstadoContacto(c.email, "pausar")}>
                                        <Pause className="h-3 w-3" /> Pausar
                                      </Button>
                                    ) : tienePausado ? (
                                      <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-[11px]" onClick={() => cambiarEstadoContacto(c.email, "reanudar")}>
                                        <Play className="h-3 w-3" /> Reanudar
                                      </Button>
                                    ) : null}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

// Fin del centro de secuencias
