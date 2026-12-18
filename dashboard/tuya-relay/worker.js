/* Tuya relay — Cloudflare Worker (free plan) for Deltaco / Smart Life devices.
   Signs Tuya Cloud API calls with your project's secret, so the secret never
   reaches the browser. No IFTTT, no credits.

   GET  /devices             → [{"id","name","category","online","on","kind","color"}]
   POST /devices/{id}  {"on": true|false}
                       {"color": "#ff0000"}   colour lamps only
                       {"kelvin": 2700}       white (warm 2700 … cool 6500)

   Every request needs header  X-Ana-Token: <DASH_TOKEN>  and must come from ALLOWED_ORIGIN.

   Settings (Worker → Settings → Variables and Secrets):
     TUYA_CLIENT_ID      text    Access ID from your Tuya cloud project
     TUYA_CLIENT_SECRET  secret  Access Secret from your Tuya cloud project
     TUYA_REGION         text    eu (Central Europe, default), weu, us, cn, in
     DASH_TOKEN          secret  any long random text; paste the same in dashboard setup
   See README.md in this folder. */

const ALLOWED_ORIGIN = 'https://gprando.github.io';
const HOSTS = {
  eu: 'https://openapi.tuyaeu.com', weu: 'https://openapi-weaz.tuyaeu.com',
  us: 'https://openapi.tuyaus.com', cn: 'https://openapi.tuyacn.com', in: 'https://openapi.tuyain.com',
};
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/* ── Signing (developer.tuya.com "new signature") ── */
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

async function sha256(text) {
  if (!text) return EMPTY_SHA256;
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))).toUpperCase();
}

function sortedUrl(pathWithQuery) {
  const [path, q] = pathWithQuery.split('?');
  if (!q) return path;
  const params = q.split('&').filter(Boolean).sort((a, b) => a.split('=')[0].localeCompare(b.split('=')[0]));
  return path + '?' + params.join('&');
}

export async function tuyaSign({ clientId, secret, accessToken = '', t, nonce = '', method, pathWithQuery, body = '', headers = {} }) {
  const sigHeaders = Object.entries(headers).map(([k, v]) => `${k}:${v}\n`).join('');
  const stringToSign = [method, await sha256(body), sigHeaders, sortedUrl(pathWithQuery)].join('\n');
  return hmac(secret, clientId + accessToken + t + nonce + stringToSign);
}

/* ── Tuya API ── */
let cachedToken = null;   // lives as long as the Worker instance

async function tuya(env, method, pathWithQuery, bodyObj, isTokenCall) {
  const host = HOSTS[(env.TUYA_REGION || 'eu').trim()] || HOSTS.eu;
  const body = bodyObj ? JSON.stringify(bodyObj) : '';
  const t = String(Date.now());
  const nonce = crypto.randomUUID().replace(/-/g, '');
  const accessToken = isTokenCall ? '' : await token(env);
  const sign = await tuyaSign({ clientId: env.TUYA_CLIENT_ID, secret: env.TUYA_CLIENT_SECRET, accessToken, t, nonce, method, pathWithQuery, body });
  const headers = { client_id: env.TUYA_CLIENT_ID, sign, t, nonce, sign_method: 'HMAC-SHA256', 'Content-Type': 'application/json' };
  if (accessToken) headers.access_token = accessToken;
  const res = await fetch(host + pathWithQuery, { method, headers, body: body || undefined });
  const json = await res.json();
  if (!json.success) {
    if (!isTokenCall && (json.code === 1010 || json.code === 1011)) cachedToken = null;   // token expired/invalid
    throw new Error(`Tuya ${json.code}: ${json.msg}`);
  }
  return json.result;
}

async function token(env) {
  if (cachedToken && cachedToken.until > Date.now() + 60000) return cachedToken.value;
  const r = await tuya(env, 'GET', '/v1.0/token?grant_type=1', null, true);
  cachedToken = { value: r.access_token, until: Date.now() + Number(r.expire_time) * 1000 };
  return cachedToken.value;
}

/* ── Devices ── */
const KIND = { dj: 'lamp', dd: 'lamp', xdd: 'lamp', fwd: 'lamp', dc: 'lamp', tgq: 'lamp', cz: 'socket', pc: 'socket', kg: 'switch' };

function switchCode(status) {
  const codes = (status || []).map(s => s.code);
  return ['switch_led', 'switch_1', 'switch'].find(c => codes.includes(c)) ||
         codes.find(c => /^switch/.test(c)) || null;
}

async function listDevices(env) {
  // Tuya allows at most 20 per page; follow last_id for more.
  const devices = [];
  let lastId = '';
  for (let page = 0; page < 5; page++) {
    const q = '/v2.0/cloud/thing/device?page_size=20' + (lastId ? '&last_id=' + encodeURIComponent(lastId) : '');
    const r = await tuya(env, 'GET', q);
    const batch = Array.isArray(r) ? r : (r && r.list) || [];
    devices.push(...batch);
    if (batch.length < 20) break;
    lastId = batch[batch.length - 1].id;
  }
  if (!devices.length) return [];
  const statuses = [];
  for (let i = 0; i < devices.length; i += 20) {
    const ids = devices.slice(i, i + 20).map(d => d.id).join(',');
    statuses.push(...((await tuya(env, 'GET', '/v1.0/iot-03/devices/status?device_ids=' + ids)) || []));
  }
  return devices.map(d => {
    const st = statuses.find(s => s.id === d.id);
    const code = switchCode(st && st.status);
    const sw = code && st.status.find(s => s.code === code);
    const codes = ((st && st.status) || []).map(x => x.code);
    return {
      id: d.id, name: d.customName || d.name, category: d.category,
      kind: KIND[d.category] || 'device',
      online: d.isOnline !== false,
      on: sw ? sw.value === true : null,
      color: codes.includes('colour_data_v2') || codes.includes('colour_data'),
      white: codes.includes('temp_value_v2') || codes.includes('temp_value'),
    };
  }).filter(d => d.on !== null);
}

function hexToHsv(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: Math.round((h * 60 + 360) % 360), s: max ? d / max : 0, v: max };
}

async function setDevice(env, id, body) {
  const path = `/v1.0/iot-03/devices/${encodeURIComponent(id)}`;
  const st = await tuya(env, 'GET', path + '/status');
  const codes = (st || []).map(x => x.code);
  const commands = [];
  const sw = switchCode(st);

  if (typeof body.on === 'boolean') {
    if (!sw) throw new Error('This device has no on/off switch');
    commands.push({ code: sw, value: body.on });
  }
  if (body.color) {
    const hsv = hexToHsv(body.color);
    if (codes.includes('colour_data_v2')) {
      commands.push({ code: 'colour_data_v2', value: { h: hsv.h, s: Math.round(hsv.s * 1000), v: Math.max(10, Math.round(hsv.v * 1000)) } });
    } else if (codes.includes('colour_data')) {
      commands.push({ code: 'colour_data', value: { h: hsv.h, s: Math.round(hsv.s * 255), v: Math.max(25, Math.round(hsv.v * 255)) } });
    } else throw new Error("This lamp can't show colours");
    if (codes.includes('work_mode')) commands.unshift({ code: 'work_mode', value: 'colour' });
  }
  if (body.kelvin) {
    const frac = Math.min(1, Math.max(0, (Number(body.kelvin) - 2700) / (6500 - 2700)));
    if (codes.includes('temp_value_v2')) commands.push({ code: 'temp_value_v2', value: Math.round(frac * 1000) });
    else if (codes.includes('temp_value')) commands.push({ code: 'temp_value', value: Math.round(frac * 255) });
    if (codes.includes('work_mode')) commands.unshift({ code: 'work_mode', value: 'white' });
    if (!commands.length) throw new Error("This lamp has no white setting");
  }
  if ((body.color || body.kelvin) && sw) commands.unshift({ code: sw, value: true });
  if (!commands.length) throw new Error('Nothing to change');

  await tuya(env, 'POST', path + '/commands', { commands });
  return { id, ok: true };
}

/* ── Worker entry ── */
function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Ana-Token',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    const json = (obj, status) => new Response(JSON.stringify(obj), {
      status: status || 200, headers: { ...cors(origin), 'Content-Type': 'application/json' },
    });
    if (origin !== ALLOWED_ORIGIN) return json({ error: 'Forbidden' }, 403);
    if (!env.DASH_TOKEN || request.headers.get('X-Ana-Token') !== env.DASH_TOKEN) return json({ error: 'Wrong dashboard token' }, 401);

    const url = new URL(request.url);
    try {
      if (request.method === 'GET' && url.pathname === '/devices') return json(await listDevices(env));
      const m = url.pathname.match(/^\/devices\/([^/]+)$/);
      if (request.method === 'POST' && m) {
        const body = await request.json().catch(() => ({}));
        return json(await setDevice(env, decodeURIComponent(m[1]), body));
      }
      return json({ error: 'Not found' }, 404);
    } catch (err) {
      return json({ error: err.message }, 502);
    }
  },
};
