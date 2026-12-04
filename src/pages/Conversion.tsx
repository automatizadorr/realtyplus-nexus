import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Loader2, TrendingUp, Users, CalendarCheck, Trophy, Globe } from "lucide-react";

type FunnelRow = { etapa: string; total: number };
type PaisRow = {
  pais: string; total: number; contactados: number; demos: number; ganados: number; nuevos_30d: number;
};

const ETAPAS = ["nuevo", "contactado", "interesado", "demo", "ganado", "perdido"] as const;
const ETAPA_LABEL: Record<string, string> = {
  nuevo: "Nuevo", contactado: "Contactado", interesado: "Interesado",
  demo: "Demo", ganado: "Ganado", perdido: "Perdido",
};
const ETAPA_COLOR: Record<string, string> = {
  nuevo: "bg-slate-400", contactado: "bg-sky-500", interesado: "bg-amber-500",
  demo: "bg-violet-500", ganado: "bg-emerald-500", perdido: "bg-rose-400",
};

export default function Conversion() {
  const [funnel, setFunnel] = useState<FunnelRow[]>([]);
  const [paises, setPaises] = useState<PaisRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      const [f, p] = await Promise.all([
        (supabase as any).from("vista_funnel").select("*"),
        (supabase as any).from("vista_conversion_pais").select("*"),
      ]);
      if (cancelled) return;
      if (f.error || p.error) {
        setError((f.error || p.error).message);
      } else {
        setFunnel((f.data || []) as FunnelRow[]);
        setPaises((p.data || []) as PaisRow[]);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const kpis = useMemo(() => {
    const total = funnel.reduce((a, r) => a + r.total, 0);
    const porEtapa = (e: string) => funnel.find((r) => r.etapa === e)?.total ?? 0;
    const contactados = ["contactado", "interesado", "demo", "ganado"].reduce((a, e) => a + porEtapa(e), 0);
    const demos = porEtapa("demo");
    const ganados = porEtapa("ganado");
    const cierre = contactados > 0 ? Math.round((ganados / contactados) * 1000) / 10 : 0;
    return { total, contactados, demos, ganados, cierre };
  }, [funnel]);

  const maxEtapa = Math.max(1, ...funnel.map((r) => r.total));

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground gap-2">
        <Loader2 className="h-5 w-5 animate-spin" /> Cargando conversión…
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 text-sm text-rose-600">No se pudo cargar el panel: {error}</div>
    );
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <TrendingUp className="h-6 w-6 text-primary" /> Conversión comercial
        </h1>
        <p className="text-sm text-muted-foreground">
          Del lead nuevo al cierre: embudo completo y rendimiento por país.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: "Leads activos", value: kpis.total, icon: Users, hint: "sin archivar" },
          { label: "Contactados", value: kpis.contactados, icon: TrendingUp, hint: "avanzaron de 'nuevo'" },
          { label: "Demos", value: kpis.demos, icon: CalendarCheck, hint: "reunión agendada" },
          { label: "Ganados", value: kpis.ganados, icon: Trophy, hint: `cierre ${kpis.cierre}% de contactados` },
        ].map((k) => (
          <Card key={k.label}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                {k.label}
                <k.icon className="h-4 w-4 text-primary/70" />
              </div>
              <div className="mt-1 text-2xl font-bold">{k.value.toLocaleString("es-CL")}</div>
              <div className="text-[11px] text-muted-foreground">{k.hint}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Embudo</CardTitle>
          <CardDescription>Cantidad de leads por etapa</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {ETAPAS.map((e) => {
            const total = funnel.find((r) => r.etapa === e)?.total ?? 0;
            const pct = Math.round((total / maxEtapa) * 100);
            return (
              <div key={e} className="flex items-center gap-3">
                <div className="w-24 text-xs text-muted-foreground">{ETAPA_LABEL[e]}</div>
                <div className="flex-1 h-6 rounded bg-muted overflow-hidden">
                  <div
                    className={`h-full ${ETAPA_COLOR[e]} transition-all`}
                    style={{ width: `${Math.max(pct, total > 0 ? 2 : 0)}%` }}
                  />
                </div>
                <div className="w-16 text-right text-sm font-semibold">{total.toLocaleString("es-CL")}</div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Globe className="h-4 w-4" /> Por país
          </CardTitle>
          <CardDescription>Contactados = contactado + interesado + demo + ganado</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {paises.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay datos todavía.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b">
                  <th className="py-2 pr-3 font-medium">País</th>
                  <th className="py-2 pr-3 font-medium text-right">Leads</th>
                  <th className="py-2 pr-3 font-medium text-right">Contactados</th>
                  <th className="py-2 pr-3 font-medium text-right">Demos</th>
                  <th className="py-2 pr-3 font-medium text-right">Ganados</th>
                  <th className="py-2 font-medium text-right">Nuevos 30d</th>
                </tr>
              </thead>
              <tbody>
                {paises.map((p) => (
                  <tr key={p.pais} className="border-b last:border-0">
                    <td className="py-2 pr-3">{p.pais}</td>
                    <td className="py-2 pr-3 text-right">{p.total.toLocaleString("es-CL")}</td>
                    <td className="py-2 pr-3 text-right">{p.contactados.toLocaleString("es-CL")}</td>
                    <td className="py-2 pr-3 text-right">{p.demos.toLocaleString("es-CL")}</td>
                    <td className="py-2 pr-3 text-right">{p.ganados.toLocaleString("es-CL")}</td>
                    <td className="py-2 text-right">{p.nuevos_30d.toLocaleString("es-CL")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
