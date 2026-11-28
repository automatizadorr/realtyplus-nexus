# Fase 0 — Propulsa: decisiones de negocio (CERRADA 2026-11-28)

> Entregable del ROADMAP Fase 0. Decisiones aprobadas por Mario Valdés.

## Nombre comercial

**Propulsa** — portal de gestión de leads y ventas para corredores inmobiliarios.
- Dominios a verificar: `propulsa.cl`, `propulsa.io`, `getpropulsa.com`
- Producto interno sigue siendo el repo `realtyplus-nexus`; la marca pública es **Propulsa**.
- El nombre aparecerá en: pantalla de registro, facturas, plantillas de correo/WhatsApp y descripción en Meta Business.

## Mercado y moneda

- **Chile primero** (corredores inmobiliarios chilenos), pricing en **USD** (la tarifa variable principal es Meta Chile, ya mapeada en `docs/whatsapp-api-analisis.md`).
- España (Plus Sur SL) queda como organización #1 existente, migrada sin cambios de plan.
- Expansión España/EUR se evalúa después del primer piloto chileno (Fase 4 Stripe multi-moneda opcional).

## Planes (vigentes desde el lanzamiento)

| Recurso | **Starter — US$59/mes** | **Pro — US$149/mes** |
|---|---|---|
| Aperturas en frío (marketing WA) | 100/mes | 400/mes |
| Mensajes de Sofía (service WA) | 300/mes | 1.000/mes |
| Recordatorios de reunión (utility) | ilimitados | ilimitados |
| Búsquedas Buscar Leads | 30/mes | 100/mes |
| Correos (Resend) | 1.000/mes | 2.500/mes |
| Vendedores incluidos | 2 | 5 |
| Inbox WhatsApp + CRM + Scanner | ✅ | ✅ |
| Sofía IA + agenda automática | ✅ | ✅ |
| Voice CRM (ElevenLabs) | — | ✅ |
| Export etiquetados + Sheets | ✅ | ✅ |
| Soporte | comunidad / email | prioritario |

**Excedentes (iguales en ambos planes, translúcidos al cliente):**
| Recurso | Excedente |
|---|---|
| Apertura en frío | US$0,13 c/u |
| Mensaje Sofía | US$0,03 c/u |
| Búsqueda Buscar Leads | US$0,50 c/u |
| Correos | US$5 por cada 1.000 (tope duro 5.000/mes) |
| Vendedor extra | US$15/mes c/u |

- Margen variable a pleno uso: Pro ≈ 50% del precio (regla del tercio aceptada conscientemente — ver `whatsapp-api-analisis.md` §2).
- Si Meta reajusta tarifas (puede cada trimestre), se ajusta el volumen incluido, no el precio.

## Trial

- **14 días gratis, sin tarjeta.**
- Al registrar: se crea la organización con `plan = 'starter'`, `status = 'trial'`, `trial_ends_at = now() + 14 días`.
- Trial vencido → **solo lectura** (Fase 5 gating): puede ver sus datos pero no enviar ni importar. CTA "mejora tu plan" en cada bloqueo.
- Conversión a pago: Fase 4 (Stripe) — mientras no exista, activación manual por Mario desde Supabase (cambiar `status='active'`).

## Modelo de tenancy (resumen ejecutivo)

- Una sola BD + `organization_id` en todas las tablas de negocio + RLS por membresía (`organization_members`).
- Cliente actual (Plus Sur SL) = organización #1, `plan='pro'`, `status='active'`.
- Riesgo #1 (fuga de datos entre corredores) → Fase 1 del ROADMAP, con prueba de aislamiento obligatoria antes de dar de alta a un segundo corredor.

## Pendientes de negocio posteriores

1. Verificar disponibilidad de dominio y comprar (propulsa.cl mínimo).
2. Logo/identidad visual de Propulsa (reemplaza RealtyPlus en PWA, landing, plantillas).
3. Condiciones de servicio + política de datos para corredores chilenos (consentimiento opt-in para aperturas en frío — riesgo ya conocido y mitigado con topes bajos).
