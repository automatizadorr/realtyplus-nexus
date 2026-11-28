# Análisis WhatsApp Business API × Nexus — brechas, costos reales y plan

Documento del 02-sep-2026. Nace del cruce de un PDF de referencia
(`whatsapp_business_api_documentacion_completa.md`) con la documentación
oficial de Meta y con el código real de este repo.

---

## 1. Hechos verificados contra la documentación oficial de Meta

Consultado el 02-sep-2026: `developers.facebook.com/docs/whatsapp/pricing` (y
subpágina `pricing/non-template-messages`) vía archive.org, más el rate card
CSV oficial en USD (vigente desde el 01-jul-2026).

| # | Hecho verificado | Qué decía el PDF de referencia |
|---|---|---|
| 1 | **El cobro es por MENSAJE entregado** desde el 01-jul-2025 | ❌ "por conversación de 24 h" (modelo viejo) |
| 2 | Desde el **01-oct-2026** se cobran TODOS los mensajes de servicio (texto libre dentro de la ventana) y las plantillas utility dentro de la ventana | ✅ correcto, era el hallazgo de valor del PDF |
| 3 | **NO existe** franquicia de "1.000 conversaciones de servicio gratis/mes" (murió junto al modelo por conversación) | ❌ incorrecto |
| 4 | **Deadline 30-sep-2026:** WABA sin método de pago en Billing Hub → Meta corta la entrega de mensajes de servicio el 1-oct | ausente |
| 5 | La ventana gratis de **72 h** (Click-to-WhatsApp Ads / CTA de página FB) sigue viva: todo mensaje dentro de ella se entrega gratis | ausente |

### Tarifas reales — Chile (rate card oficial, USD)

| Categoría | USD/mensaje entregado |
|---|---|
| Marketing | 0,0889 |
| Utility | 0,0200 |
| Authentication | 0,0200 |
| Service | gratis hasta 30-sep-2026 → 0,0200 desde 01-oct-2026 (= utility) |

Notas: Chile está entre las tarifas de marketing más caras de Latam
(Argentina 0,0618; resto de Latam 0,0740). SOFÍA es categoría **service**
(IA de terceros, DeepSeek) — no pagamos "Meta Business Agent" (US$2/1M
tokens, desde ago-2026). El webhook entrega `pricing.billable`,
`pricing.category` y `conversation.id` por cada status — hoy los estamos
recibiendo y **descartando** (ver §3).

---

## 2. Impacto en el plan Motor de Ventas (decisión 02-sep-2026)

Simulación a pleno uso del paquete original · US$149/mes:

| Componente | Costo hoy | Costo post-01-oct |
|---|---|---|
| 1.000 aperturas marketing | US$88,90 | US$88,90 |
| ~150 recordatorios utility | US$3,00 | US$3,00 |
| ~1.200 toques de calentamiento (texto libre) | US$0 | US$24,00 |
| Sofía ~2.500 mensajes de servicio | US$0 | US$50,00 |
| 100 búsquedas Perplexity + 2.500 correos + DeepSeek | ~US$16 | ~US$16 |
| **Total variable** | **≈ US$108 (72%)** | **≈ US$182 (122% → pérdida)** |

→ **Política adoptada: consumo transparente** (volumen incluido redefinido,
precio intacto en US$149):

| Recurso | Incluido | Excedente |
|---|---|---|
| Aperturas en frío (marketing) | 400/mes | US$0,13 c/u |
| Mensajes de respuesta de Sofía (service) | 1.000/mes | US$0,03 c/u |
| Recordatorios de reunión (utility) | ilimitados | — |
| Búsquedas Buscar Leads | 100/mes | US$0,50 c/u |
| Correos | 2.500/mes | US$5/1.000 (tope duro 5.000) |
| Vendedores | 5 | US$15 c/u/mes |

Costo variable a pleno uso con la nueva definición ≈ US$74 (50% del precio;
solo-Meta ≈ 40%). Por sobre la regla del tercio, aceptado conscientemente
(puerta de entrada hacia Plataforma Pro). Si Meta reajusta tarifas (puede
cada trimestre), se ajusta el volumen incluido.

**Pendiente operativo inmediato (manual, Mario):** cargar método de pago en
el Billing Hub de la WABA antes del **30-sep-2026**.

---

## 3. Brechas detectadas en el código (vs. lo que la API entrega)

1. **El medidor mide envíos propios, no facturación de Meta.** La rama de
   `statuses` del workflow de Sofía recibe `pricing.category`, `billable` y
   `conversation.id` y las descarta. Sin persistir eso no hay reconciliación
   posible con la factura real.
2. **Acuses solo actualizan `mensajes_automatizacion`** (brecha P0-3 ya
   documentada en `docs/flujo-sofia-whatsapp-mejoras.md`); `mensajes_whatsapp`
   nunca pasa de "enviado".
3. **No hay opt-out técnico:** "STOP/BAJA/CANCELAR" solo etiqueta "No
   interesa"; nada impide que otra campaña reintente ese número. Meta castiga
   eso con quality rating y límites del número.
4. **Sin señal de estado de plantillas:** no se escucha
   `message_template_status_update`; la aprobación/rechazo de plantillas se
   mira a mano en Meta Business.
5. **Sin monitoreo de calidad del número** (`quality_rating`, messaging tier):
   el tope diario (80) se sube/baja a ciegas.
6. `leads_campana` no guarda consentimiento (opt-in) — relevante para la
   apertura en frío (riesgo conocido y mitigado con tope bajo + botones + no
   insistir; mantener la decisión a consciencia).

---

## 4. Plan de trabajo (aprobado 02-sep-2026)

- **Fase 0 — HECHA** ✅ Verificar tarifas, recalcular margen, decidir política
  (este doc + `references/plan-motor-ventas.md` de la skill lexhouse-ecosystem).
- **Fase 1 — Capturar datos de Meta.** Migración: `conversation_id`,
  `pricing_category`, `billable` en `mensajes_whatsapp` y
  `mensajes_automatizacion`. Workflow Sofía: persistir `pricing` del webhook y
  actualizar acuses en ambas tablas (cierra P0-3).
  **Implementada el 02-sep-2026** — **PENDIENTE DE DESPLIEGUE**:
  1. Aplicar `supabase/migrations/20260902100000_meta_pricing_mensajes.sql`
     (SQL Editor o `supabase db push`).
  2. Reimportar `n8n/atencion-ia-sofia-crea1.json` en n8n (los nodos
     "📩 Actualizar Estado (Reactivación)" y "📩 Actualizar Estado (Acuse)"
     ahora graban `leido`, `conversation_id`, `pricing_category`,
     `pricing_model` y `billable` desde el webhook).
- **Fase 2 — Protección.** Tabla de supresión opt-out con guardas en
  `leads_para_apertura` / `leads_para_calentar` / `recordatorios_pendientes` /
  `send-n8n-webhook`; alerta al CRM ante `message_template_status_update`;
  monitoreo de `quality_rating` y tier.
- **Fase 3 — Optimización.** Actualizar `plan_limites` y el medidor a las
  nuevas unidades (400 aperturas / 1.000 mensajes Sofía) reconciliado con lo
  que Meta realmente facturó; dashboard de KPIs por plantilla
  (entregada/leída/fallida); evaluar botones interactivos dentro de la ventana
  (cada toque de botón del lead reabre la ventana gratis).

### Oportunidad adicional detectada (sin costo de desarrollo alto)

La ventana de 72 h gratis de Click-to-WhatsApp convierte cada dólar de
publicidad en conversación sin cargo: candidato natural para el primer piloto
de ads del ecosistema cuando Meta apruebe las plantillas.

---

## 5. Fuentes

- Meta pricing (página madre + non-template-messages), captura 01-sep-2026:
  `https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing`
- Rate card oficial USD (CSV): tarifas por país/categoría vigentes 01-jul-2026
- Perplexity: `https://docs.perplexity.ai/getting-started/pricing`
- DeepSeek: `https://api-docs.deepseek.com/quick_start/pricing`
- Resend: `https://resend.com/pricing`
