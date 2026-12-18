/* ANA sensor relay — Cloudflare Worker (free plan).
   Home Assistant PUSHES the room climate here every few minutes,
   and the dashboard READS it. Home Assistant never has to be reachable
   from the internet, and the dashboard needs no Home Assistant token.

   POST /climate   Authorization: Bearer <PUSH_TOKEN>
                   {"temperature": "21.4", "humidity": "45", "label": "Bedroom"}
   GET  /climate → {"temperature":21.4,"humidity":45,"label":"Bedroom","updated":1734530000000}

   Settings: secret PUSH_TOKEN (any long random text), KV namespace bound as SENSOR_KV.
   See README.md in this folder. */

const ALLOWED_ORIGIN = 'https://gprando.github.io';
const STALE_MS = 60 * 60 * 1000;   // older than 1 h → tell the dashboard

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Vary': 'Origin',
  };
}

const num = v => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

const json = (obj, status, origin) => new Response(JSON.stringify(obj), {
  status: status || 200,
  headers: { ...cors(origin), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    if (url.pathname !== '/climate') return new Response('Not found', { status: 404 });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });

    if (request.method === 'POST') {
      const auth = request.headers.get('Authorization') || '';
      if (!env.PUSH_TOKEN || auth !== 'Bearer ' + env.PUSH_TOKEN) return new Response('Unauthorized', { status: 401 });
      const body = await request.json().catch(() => null);
      if (!body) return new Response('Bad JSON', { status: 400 });
      const t = num(body.temperature);
      if (t === null) return new Response('No temperature (sensor unavailable?)', { status: 422 });
      const h = num(body.humidity);
      const rec = {
        temperature: Math.round(t * 10) / 10,
        humidity: h === null ? null : Math.round(h),
        label: String(body.label || '').slice(0, 40),
        updated: Date.now(),
      };
      await env.SENSOR_KV.put('climate', JSON.stringify(rec));
      return new Response('OK');
    }

    if (request.method === 'GET') {
      const rec = JSON.parse((await env.SENSOR_KV.get('climate')) || 'null');
      if (!rec) return json({ error: 'No reading yet from Home Assistant' }, 503, origin);
      if (Date.now() - rec.updated > STALE_MS) {
        const mins = Math.round((Date.now() - rec.updated) / 60000);
        return json({ error: `Last reading ${mins} min ago (Home Assistant off?)` }, 503, origin);
      }
      return json(rec, 200, origin);
    }
    return new Response('Method not allowed', { status: 405 });
  },
};
