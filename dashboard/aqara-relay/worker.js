/* Aqara relay — Cloudflare Worker (free plan) that reads your Aqara
   temperature/humidity sensor from the Aqara Open API and keeps its
   own token fresh, so the dashboard never needs a new key.

   GET  /climate  → {"temperature":21.4,"humidity":39,"label":"Bedroom","updated":...}
   GET  /setup    → one-time page to link your Aqara account (password protected)

   Settings (Worker → Settings → Variables and Secrets):
     AQARA_APP_ID    text    from developer.aqara.com project
     AQARA_KEY_ID    text    from developer.aqara.com project
     AQARA_APP_KEY   secret  from developer.aqara.com project
     AQARA_ACCOUNT   text    the email/phone you log in to Aqara Home with
     AQARA_REGION    text    ger (Europe, default), usa, cn, kr, ru, sg
     ADMIN_PASSWORD  secret  any password, protects /setup
     AQARA_DEVICE    text    optional: device id (did) of the sensor to use
   Bindings: KV namespace bound as AQARA_KV
   Optional: a Cron Trigger (e.g. daily) keeps the token fresh even if the dashboard is off.
   See README.md in this folder. */

const ALLOWED_ORIGIN = 'https://gprando.github.io';
const TEMP = '0.1.85';      // Aqara resource: temperature (value × 100)
const HUMI = '0.2.85';      // Aqara resource: relative humidity (value × 100)

/* ── Aqara Open API ─────────────────────────── */
async function md5(text) {
  const buf = await crypto.subtle.digest('MD5', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function aqaraSign({ accessToken, appId, keyId, nonce, time, appKey }) {
  const parts = [];
  if (accessToken) parts.push('Accesstoken=' + accessToken);
  parts.push('Appid=' + appId, 'Keyid=' + keyId, 'Nonce=' + nonce, 'Time=' + time);
  return md5((parts.join('&') + appKey).toLowerCase());
}

async function aqara(env, intent, data, accessToken) {
  const time  = String(Date.now());
  const nonce = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const headers = {
    'Content-Type': 'application/json',
    Appid: env.AQARA_APP_ID, Keyid: env.AQARA_KEY_ID,
    Nonce: nonce, Time: time, Lang: 'en',
    Sign: await aqaraSign({ accessToken, appId: env.AQARA_APP_ID, keyId: env.AQARA_KEY_ID, nonce, time, appKey: env.AQARA_APP_KEY }),
  };
  if (accessToken) headers.Accesstoken = accessToken;
  const region = (env.AQARA_REGION || 'ger').trim();
  const res = await fetch(`https://open-${region}.aqara.com/v3.0/open/api`, {
    method: 'POST', headers, body: JSON.stringify({ intent, data }),
  });
  const json = await res.json();
  if (json.code !== 0) throw new Error(`Aqara ${intent}: ${json.code} ${json.message || ''} ${json.msgDetails || ''}`.trim());
  return json.result;
}

/* ── Token storage + refresh ────────────────── */
async function saveTokens(env, r) {
  const t = {
    accessToken: r.accessToken,
    refreshToken: r.refreshToken,
    expiresAt: Date.now() + Number(r.expiresIn || 0) * 1000,
  };
  await env.AQARA_KV.put('tokens', JSON.stringify(t));
  return t;
}

async function accessToken(env) {
  const t = JSON.parse((await env.AQARA_KV.get('tokens')) || 'null');
  if (!t) throw new Error('Not linked yet: open /setup on the relay');
  // Refresh when less than 3 days remain
  if (t.expiresAt - Date.now() < 3 * 24 * 3600 * 1000) {
    const r = await aqara(env, 'config.auth.refreshToken', { refreshToken: t.refreshToken });
    return (await saveTokens(env, r)).accessToken;
  }
  return t.accessToken;
}

/* ── Reading the sensor ─────────────────────── */
function scale(v) {
  const n = Number(v);
  return Math.abs(n) > 150 ? n / 100 : n;   // Aqara sends 2137 for 21.37
}

async function readClimate(env) {
  const token = await accessToken(env);
  let dids = env.AQARA_DEVICE ? [env.AQARA_DEVICE] : null;
  let names = {};
  if (!dids) {
    const info = await aqara(env, 'query.device.info', { pageNum: 1, pageSize: 100 }, token);
    const list = (info && info.data) || [];
    list.forEach(d => { names[d.did] = d.deviceName || d.model; });
    dids = list.map(d => d.did);
  }
  if (!dids.length) throw new Error('No devices in this Aqara account');
  const values = await aqara(env, 'query.resource.value', {
    resources: dids.map(did => ({ subjectId: did, resourceIds: [TEMP, HUMI] })),
  }, token);
  for (const did of dids) {
    const t = values.find(v => v.subjectId === did && v.resourceId === TEMP);
    if (!t) continue;
    const h = values.find(v => v.subjectId === did && v.resourceId === HUMI);
    return {
      temperature: Math.round(scale(t.value) * 10) / 10,
      humidity: h ? Math.round(scale(h.value)) : null,
      label: names[did] || '',
      updated: Number(t.timeStamp) || null,
    };
  }
  throw new Error('No temperature sensor found in this Aqara account');
}

/* ── One-time setup page ────────────────────── */
function page(body) {
  return new Response(`<!doctype html><meta name="viewport" content="width=device-width">
<title>Aqara relay setup</title>
<body style="font-family:system-ui;background:#0d0d1a;color:#e0e0f0;max-width:560px;margin:40px auto;padding:0 16px">
<h2>Aqara relay setup</h2>${body}</body>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function setup(request, env) {
  const form = request.method === 'POST' ? await request.formData() : new URLSearchParams(new URL(request.url).search);
  const pw = form.get('pw') || '';
  if (!env.ADMIN_PASSWORD || pw !== env.ADMIN_PASSWORD) {
    return page(`<form method="post"><p>Password (ADMIN_PASSWORD):</p>
      <input name="pw" type="password" autofocus> <button>Continue</button></form>`);
  }
  const step = form.get('step');
  const hidden = `<input type="hidden" name="pw" value="${esc(pw)}">`;
  try {
    if (step === 'send') {
      await aqara(env, 'config.auth.getAuthCode',
        { account: env.AQARA_ACCOUNT, accountType: 0, accessTokenValidity: '30d' });
      return page(`<p>A code was sent to <b>${esc(env.AQARA_ACCOUNT)}</b>. Paste it here within 10 minutes:</p>
        <form method="post">${hidden}<input type="hidden" name="step" value="token">
        <input name="code" autofocus> <button>Link account</button></form>`);
    }
    if (step === 'token') {
      const r = await aqara(env, 'config.auth.getToken',
        { authCode: (form.get('code') || '').trim(), account: env.AQARA_ACCOUNT, accountType: 0 });
      await saveTokens(env, r);
      const c = await readClimate(env);
      return page(`<p>✅ Linked. Your sensor reads <b>${c.temperature}°C</b>${c.humidity != null ? `, <b>${c.humidity}%</b>` : ''} ${esc(c.label)}.</p>
        <p>Copy this relay URL into the dashboard's setup page:<br><code>${esc(new URL('/climate', request.url).href)}</code></p>`);
    }
  } catch (err) {
    return page(`<p style="color:#e05555">${esc(err.message)}</p><form method="post">${hidden}<button>Back</button></form>`);
  }
  let status = 'Not linked yet.';
  try { const c = await readClimate(env); status = `Linked ✅ — now ${c.temperature}°C, ${c.humidity}% ${esc(c.label)}`; } catch (e) { status = esc(e.message); }
  return page(`<p>${status}</p><form method="post">${hidden}<input type="hidden" name="step" value="send">
    <button>Send me an Aqara code</button></form>`);
}

/* ── Worker entry ───────────────────────────── */
function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === ALLOWED_ORIGIN ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    if (url.pathname === '/setup') return setup(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (url.pathname !== '/climate') return new Response('Not found', { status: 404 });
    try {
      const c = await readClimate(env);
      return new Response(JSON.stringify(c), {
        headers: { ...cors(origin), 'Content-Type': 'application/json', 'Cache-Control': 'max-age=60' },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 502, headers: { ...cors(origin), 'Content-Type': 'application/json' },
      });
    }
  },
  // Optional Cron Trigger: keeps the token refreshed even if nobody opens the dashboard.
  async scheduled(event, env) {
    await accessToken(env);
  },
};
