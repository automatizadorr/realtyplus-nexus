/**
 * Proxy local para Buscar Leads (evita CORS del navegador)
 * Pipeline replicado de la Edge Function buscar-leads-vendedor:
 *   1) SerpAPI Google Search (negocios reales)
 *   2) NVIDIA NIM meta/llama-3.3-70b-instruct (scoring + mensajes)
 * Puerto: 3003
 * Endpoints:
 *   GET /health
 *   GET /api/leads?nicho=...&ciudad=...&cantidad=N
 */

const http = require('http');
const https = require('https');

// Claves via variables de entorno (NUNCA hardcodear: GitHub Push Protection
// bloquea el push y quedarian expuestas en el repo).
const SERPAPI_API_KEY = process.env.SERPAPI_API_KEY || '';
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY || '';
const NVIDIA_MODEL = process.env.NVIDIA_MODEL || 'meta/llama-3.3-70b-instruct';
const PORT = 3003;

function httpsGetJson(url, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs }, (resp) => {
      let data = '';
      resp.on('data', (chunk) => { data += chunk; });
      resp.on('end', () => {
        try { resolve({ status: resp.statusCode, body: JSON.parse(data) }); }
        catch (e) { reject(new Error('JSON invalido de SerpAPI')); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Timeout SerpAPI')); });
    req.on('error', reject);
  });
}

function httpsPostJson(url, apiKey, payload, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const u = new URL(url);
    const options = {
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: timeoutMs,
    };
    const req = https.request(options, (resp) => {
      let data = '';
      resp.on('data', (chunk) => { data += chunk; });
      resp.on('end', () => {
        try { resolve({ status: resp.statusCode, body: JSON.parse(data) }); }
        catch (e) { reject(new Error('JSON invalido de NVIDIA')); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Timeout NVIDIA')); });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// Extrae el primer array JSON [{...}] de la respuesta del modelo (tolerante a markdown)
function extractJsonArray(text) {
  if (!text) return [];
  const cleaned = text.replace(/```json/gi, '```').replace(/```/g, '').trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch (e) { return []; }
}

function buildPrompt(lote, servicio, ciudad) {
  const negocios = lote.map((n, i) => `${i + 1}. nombre: ${n.nombre} | tipo: ${n.tipo || 'N/A'} | direccion: ${n.direccion || 'N/A'} | telefono: ${n.telefono || 'N/A'} | web: ${n.web || 'N/A'} | rating: ${n.rating || 'N/A'} (${n.reviews || 0} reseñas)`).join('\n');
  return [
    'Para cada negocio de la lista, genera un objeto JSON con EXACTAMENTE estas claves:',
    '{"idx": <numero segun orden 1-based>, "score": <0-100 int>, "nivel": <"alto"|"medio"|"bajo">, "problemas": [<2-3 strings de dolores tipicos del rubro>], "propuesta_valor": <1 frase concreta>, "mensaje_whatsapp": <max 300 caracteres, español de Chile, saludo por nombre del negocio, gancho específico a su rubro/ubicación, CTA agendar llamada corta, sin emojis>, "mensaje_email": <2-3 frases, mismo tono>}',
    '',
    'Reglas: NUNCA inventes datos de contacto; copia solo los dados. score refleja qué tan probable es que necesiten "' + servicio + '" en ' + ciudad + '. No incluyas markdown ni texto fuera del array.',
    '',
    'Negocios:',
    negocios,
  ].join('\n');
}

async function chatCompletions(provider, apiKey, model, payload, timeoutMs) {
  const endpoints = {
    nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
  };
  const p = { ...payload, model };
  const { status, body } = await httpsPostJson(endpoints[provider], apiKey, p, timeoutMs);
  if (status !== 200) {
    const msg = (body && body.error && (body.error.message || body.error)) || ('HTTP ' + status);
    throw new Error(provider + ' API: ' + msg);
  }
  const content = (((body || {}).choices || [])[0] || {}).message ? body.choices[0].message.content : '';
  return extractJsonArray(String(content || ''));
}

// Enriquecimiento con IA: solo NVIDIA NIM (modelo configurable via NVIDIA_MODEL).
async function enriquecerConIA(lote, servicio, ciudad) {
  const payload = {
    temperature: 0.3,
    max_tokens: Math.min(600 + lote.length * 450, 4000),
    messages: [
      { role: 'system', content: 'Eres un experto en prospección B2B para el sector inmobiliario. Respondes EXCLUSIVAMENTE con un array JSON válido (sin markdown, sin texto antes ni después). Nunca inventas datos de contacto; solo copias los que te dan.' },
      { role: 'user', content: buildPrompt(lote, servicio, ciudad) },
    ],
  };
  const { items, proveedor } = { items: await chatCompletions('nvidia', NVIDIA_API_KEY, NVIDIA_MODEL, payload, 90000), proveedor: 'nvidia' };
  return { items, proveedor };
}

function negativoDesdePlace(p) {
  const phone = p.phone || (p.links && p.links.phone ? String(p.links.phone).replace('tel:', '') : '');
  const web = (p.links && p.links.website) || p.link || '';
  return {
    nombre: p.title || '',
    tipo: p.type || '',
    direccion: p.address || '',
    telefono: phone,
    web,
    rating: p.rating || null,
    reviews: p.reviews || 0,
  };
}

function negativoDesdeOrganico(o) {
  return {
    nombre: o.title || '',
    tipo: '',
    direccion: '',
    telefono: '',
    web: o.link || '',
    rating: null,
    reviews: 0,
  };
}

function construirLead(n, enriquecido, nicho, ciudad) {
  const score = enriquecido && typeof enriquecido.score === 'number' ? enriquecido.score : (n.rating ? Math.round(n.rating * 20) : 50);
  const nivel = enriquecido && enriquecido.nivel ? enriquecido.nivel : (score >= 70 ? 'alto' : score >= 45 ? 'medio' : 'bajo');
  const problemas = enriquecido && Array.isArray(enriquecido.problemas) ? enriquecido.problemas : [];
  const propuesta = enriquecido && enriquecido.propuesta_valor ? enriquecido.propuesta_valor : 'Servicio de CRM y automatización de WhatsApp';
  const wa = enriquecido && enriquecido.mensaje_whatsapp ? enriquecido.mensaje_whatsapp : ('Hola ' + n.nombre + ', tengo una propuesta para tu negocio en ' + ciudad + '.');
  const mail = enriquecido && enriquecido.mensaje_email ? enriquecido.mensaje_email : '';
  return {
    nombre: n.nombre,
    telefono: n.telefono,
    email: '',
    ciudad,
    pais: 'CL',
    fuente: 'serpapi',
    score,
    nivel,
    tipo_lead: n.tipo || nicho,
    problemas,
    propuesta_valor: propuesta,
    mensaje_whatsapp: wa,
    mensaje_email: mail,
    web: n.web,
    whatsapp: n.telefono,
    instagram: '',
    direccion: n.direccion,
    region: ciudad,
    notas: 'Vía SerpAPI Google Search. Rating: ' + (n.rating || 'N/A') + ' (' + (n.reviews || 0) + ' reseñas)',
    origen: 'búsqueda serpapi_nvidia',
    estado_gestion: 'nuevo',
  };
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', serpapi: !!SERPAPI_API_KEY, nvidia: !!NVIDIA_API_KEY, model: NVIDIA_MODEL }));
    return;
  }

  if (url.pathname === '/api/leads') {
    const nicho = url.searchParams.get('nicho') || '';
    const ciudad = url.searchParams.get('ciudad') || '';
    const servicio = url.searchParams.get('servicio') || 'CRM inmobiliario con captación de leads y automatización de WhatsApp';
    let cantidad = parseInt(url.searchParams.get('cantidad') || '10', 10);
    if (!isNaN(cantidad)) cantidad = Math.min(Math.max(cantidad, 1), 20);

    if (!nicho || !ciudad) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Faltan parametros nicho y ciudad' }));
      return;
    }

    const query = nicho + ' en ' + ciudad + ' Chile';
    const serpUrl = new URL('https://serpapi.com/search.json');
    serpUrl.searchParams.set('api_key', SERPAPI_API_KEY);
    serpUrl.searchParams.set('q', query);
    serpUrl.searchParams.set('engine', 'google');
    serpUrl.searchParams.set('gl', 'cl');
    serpUrl.searchParams.set('hl', 'es');
    serpUrl.searchParams.set('num', '10');

    httpsGetJson(serpUrl.toString(), 25000)
      .then(({ status, body }) => {
        if (status !== 200 || body.error) {
          throw new Error('SerpAPI: ' + (body.error || ('HTTP ' + status)));
        }
        const places = (body.local_results && Array.isArray(body.local_results.places)) ? body.local_results.places : [];
        const organic = Array.isArray(body.organic_results) ? body.organic_results : [];
        const negativos = places.map(negativoDesdePlace).concat(organic.map(negativoDesdeOrganico)).slice(0, cantidad);

        if (negativos.length === 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ leads: [], motor: 'serpapi_nvidia', warning: 'Sin resultados en Google para esa busqueda' }));
          return;
        }

        // Enriquecimiento con IA (NVIDIA -> DeepSeek -> fallback determinista)
        const t0 = Date.now();
        enriquecerConIA(negativos, servicio, ciudad)
          .then(({ items: enriquecidos, proveedor }) => {
            const motor = 'serpapi_' + proveedor;
            const leads = negativos.map((n, i) => {
              const match = (enriquecidos || []).find((e) => parseInt(e.idx, 10) === i + 1) || enriquecidos[i] || null;
              return construirLead(n, match, nicho, ciudad);
            });
            console.log('[/api/leads] OK nicho=' + nicho + ' ciudad=' + ciudad + ' leads=' + leads.length + ' ia=' + proveedor + ' ia_ms=' + (Date.now() - t0));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ leads, motor }));
          })
          .catch((e) => {
            // Fallback sin IA (datos de contacto igual reales)
            const motor = 'serpapi_solo';
            const leads = negativos.map((n) => construirLead(n, null, nicho, ciudad));
            console.log('[/api/leads] IA fallo (' + e.message + '), fallback sin IA. leads=' + leads.length);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ leads, motor, warning: 'Enriquecimiento IA no disponible: ' + e.message }));
          });
      })
      .catch((e) => {
        console.error('[/api/leads] SerpAPI error:', e.message);
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'SerpAPI fallo: ' + e.message }));
      });

    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Buscar-Leads proxy en http://0.0.0.0:' + PORT);
  console.log('  GET /health');
  console.log('  GET /api/leads?nicho=barberias&ciudad=La%20Serena&cantidad=10');
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.log('Puerto ' + PORT + ' en uso');
  else console.error('Server error:', e);
});
