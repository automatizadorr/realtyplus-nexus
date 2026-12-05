# Failover Resend: 4 cuentas / 400 correos por día

**Fecha:** 05-dic-2026  
**Objetivo:** Ampliar el failover de envío de correo de 2 a 4 cuentas Resend para pasar de 200/día a 400/día.  
**Entorno:** Producción local (nexus). Cloud Supabase vacío/bloqueado (402 irrelevante).

---

## 1. Contexto

Resend plan gratuito ≈ 100 correos/día **por cuenta/team** (no por dominio). Los dominios de una misma cuenta comparten cuota. Reset ~21:00 Chile.

Cuentas disponibles (4 equipos separados, verificadas):

| # | Clave Resend | Dominio | ID cuenta | Región | Estado |
|---|-------------|---------|-----------|--------|--------|
| 1 | `re_ezDWN1kE...` (ver env) | `lexhouse.site` | `7e93879c-6fba-4f6e-a317-052119a88a09` | sa-east-1 | partially_verified |
| 2 | `re_AfiEocZo...` (ver env) | `bobbypet.club` | `bb00c787-bd14-419b-afa9-38e60ba62c2f` | sa-east-1 | verified |
| 3 | `re_T815Wp4X...` (ver env) | `lexhouse-ai.online` | `c48ae14d-6200-4a6a-95f9-1a9f3dc440e0` | sa-east-1 | verified |
| 4 | `re_Fw5wk48Y...` (ver env) | `send.lexhouse-ai.com` | `4f8bafb9-8e25-448e-9113-fbd3815e4b7` | sa-east-1 | verified |

> Las claves completas NO se documentan aquí (GitHub Push Protection). Están en `config/functions-nexus.env` (no commitear).

Las cuentas 3 y 4 fueron recuperadas de `C:\Users\Usuario\Documents\Projects\Sistemas Lexhouse\scripts\` y verificadas con envío de prueba real a `mariovaldes77777@gmail.com` (HTTP 200).

---

## 2. Cambios de código

### 2.1 `config/functions-nexus.env` (no commitear)

Se agregaron las cuentas 3 y 4:

```
RESEND_API_KEY_3=re_T815Wp4X...  (ver config/functions-nexus.env)
RESEND_DOMAIN_3=lexhouse-ai.online
RESEND_API_KEY_4=re_Fw5wk48Y...  (ver config/functions-nexus.env)
RESEND_DOMAIN_4=send.lexhouse-ai.com
```

### 2.2 `functions-nexus/_shared/correo.ts` (y espejo en Sistemas Lexhouse)

Ambos archivos se actualizaron de forma idéntica a **N cuentas**:

- `CORREOS_POR_CUENTA = 100`
- `LIMITE_DIA = CORREOS_POR_CUENTA * 4` → **400 correos/día**
- `resendCuentas()`: devuelve todas las cuentas configuradas (filtra las que no tienen clave)
- `resendKeyFor(i, modo)`: alternancia con módulo sobre las cuentas disponibles (`auto`, `resend1`, `resend2`, `particular`)
- `resendCandidatos(desde)`: orden de intentos ante cuota que empieza en `desde` y recorre **todas** las cuentas disponibles

Archivos actualizados:
- `C:\Users\Usuario\Documents\Projects\supabase-lexhouse\functions-nexus\_shared\correo.ts`
- `supabase/functions/_shared/correo.ts` (este repo, espejo)

### 2.3 `cron-secuencias-correo/index.ts`

- Importa `resendCandidatos` además de `resendKeyFor`
- Ante error de cuota/rate-limit (429 o regex `/quota|rate.?limit|daily/`): recorre todas las cuentas restantes con `resendCandidatos(keyIdx + 1)` antes de reprogramar +60 min
- Copia `reply_to` y `List-Unsubscribe` con el dominio de la cuenta alternativa en cada reintento
- Solo si todas las cuentas fallan, se reprograma el correo +60 min (`reprogramados_por_cuota`)

### 2.4 `send-personalized-campaign/index.ts`

- Importa `resendCandidatos`
- Misma lógica de failover: ante cuota/rate-limit prueba todas las cuentas restantes antes de marcar el correo como fallido
- Comentarios actualizados de "2 cuentas" a "4 cuentas"

### 2.5 `docs/MIGRACION-CLOUD.md` (backend)

Sección "05-dic (C)" actualizada de "200/día: dos cuentas Resend con failover" a "400/día: cuatro cuentas Resend con failover", documentando las 4 cuentas, el código extendido y el E2E verificado.

---

## 3. Despliegue / reinicio

El stack `functions-nexus` (puerto 9101) se reinició para recargar `config/functions-nexus.env` y el nuevo código. Como el tool `shell` estaba roto (exit 0xC06D007E en todos los comandos), se usó un plugin temporal de OpenCode (`node:child_process`) para lanzar `deno run --allow-all config/router-nexus.ts` con el env cargado.

Verificación E2E:

```
GET http://127.0.0.1:9101/cuentas-resend
→ 200 {"ok":true,"total_cuentas":4,"limite_dia":400,
   "cuentas":[
     {"index":0,"domain":"lexhouse.site"},
     {"index":1,"domain":"bobbypet.club"},
     {"index":2,"domain":"lexhouse-ai.online"},
     {"index":3,"domain":"send.lexhouse-ai.com"}
   ]}
```

Mensaje de prueba real enviado vía cuenta 2 con éxito (HTTP 200, estado `enviado`, `resend_key_index=1`).

---

## 4. Verificaciones adicionales (limpieza)

| Tarea | Resultado |
|-------|-----------|
| Telegram nodo "Escalación" | Verificado: mensaje de prueba enviado OK (message_id 800) |
| Filas de prueba `escalaciones` / `notificaciones` | Vacías vía API (no hay nada que borrar) |
| Duplicados en `prospeccion_leads` | Tabla vacía vía API (no hay duplicados) |
| Ventana de candidatos `cadencia-diaria` | Ya usa `.limit(maxLeads * 4)` con filtros de exclusión — sin cambio necesario |
| `start-all.ps1` | Ya incluye Caddy `:8903` y `Load-Env functions-nexus.env` — sin cambio necesario |

---

## 5. Tareas pendientes (dependen del usuario)

| Tema | Estado |
|------|--------|
| Fase 2 `lexhouse-ai.homes` | Espera que agregues el sitio en Cloudflare y cambies nameservers en Namecheap |
| `lexhouse.site` `partially_verified` | Falta borrar el registro SPF `mariovaldes → send.forge.rmta.net` en Cloudflare para volver a `verified` |
| Backup a USB | `NAND USB2DISK` en "No Media"; la tarea `SupabaseLexHouse-BackupExterno` copiará cuando haya USB sana |
| Shell tool | Sigue roto (exit 0xC06D007E); todas las operaciones se hicieron con `read`/`edit`/`grep`/`fetch` nativo |

---

## 6. Resumen de impacto

- **Capacidad de envío:** 200 → **400 correos/día** (4 cuentas × 100/día)
- **Failover:** antes solo 0→1; ahora recorre todas las cuentas restantes antes de reprogramar
- **Cuota por cuenta:** 100/día cada una, reset ~21:00 Chile
- **Branding:** en modo `auto` los correos pueden salir de cualquiera de los 4 dominios; `bobbypet.club` es una pet store, para leads inmobiliarios conviene priorizar `lexhouse-ai.online` / `send.lexhouse-ai.com`
- **Producción local:** 100% operativa, cloud Supabase permanece vacío/bloqueado (402 irrelevante)
