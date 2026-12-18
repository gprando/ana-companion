/* Govee relay — a tiny Cloudflare Worker (free plan is enough).
   Only needed if the browser blocks direct calls to Govee (CORS).

   It forwards /router/api/v1/... to https://openapi.api.govee.com,
   adds your Govee API key from the GOVEE_KEY secret, and only answers
   pages served from ALLOWED_ORIGIN. See README.md in this folder. */

const GOVEE = 'https://openapi.api.govee.com';
const ALLOWED_ORIGIN = 'https://gprando.github.io';
const ALLOWED_PATHS = [
  '/router/api/v1/user/devices',
  '/router/api/v1/device/state',
  '/router/api/v1/device/control',
];

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Govee-API-Key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (origin !== ALLOWED_ORIGIN) return new Response('Forbidden', { status: 403 });

    const url = new URL(request.url);
    if (!ALLOWED_PATHS.includes(url.pathname)) return new Response('Not found', { status: 404, headers: cors(origin) });

    const apiKey = env.GOVEE_KEY || request.headers.get('Govee-API-Key') || '';
    const res = await fetch(GOVEE + url.pathname, {
      method: request.method,
      headers: { 'Content-Type': 'application/json', 'Govee-API-Key': apiKey },
      body: request.method === 'POST' ? await request.text() : undefined,
    });
    return new Response(res.body, {
      status: res.status,
      headers: { ...cors(origin), 'Content-Type': 'application/json' },
    });
  },
};
