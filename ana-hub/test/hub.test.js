import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

const BASE_ENV = {
  ANA_API_TOKEN: 'test-secret-token-12345',
  ALLOWED_ORIGIN: 'https://gprando.github.io',
  TIMEZONE: 'Europe/Stockholm',
};

function makeReq(path, { method = 'GET', token, headers = {}, body, origin } = {}) {
  const h = new Headers(headers);
  if (token) h.set('Authorization', `Bearer ${token}`);
  if (origin) h.set('Origin', origin);
  if (body !== undefined && !h.has('Content-Type')) h.set('Content-Type', 'application/json');
  return new Request(`https://ana-hub.example.workers.dev${path}`, {
    method,
    headers: h,
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
}

test('GET /health is public and reports MCP path and modes', async () => {
  const res = await worker.fetch(makeReq('/health', { origin: 'https://gprando.github.io' }), BASE_ENV);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://gprando.github.io');
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.mcp, '/mcp');
  assert.ok(data.modes.includes('wind-down'));
  assert.ok(data.modes.includes('gym'));
});

test('OPTIONS preflight returns CORS headers including MCP headers', async () => {
  const res = await worker.fetch(makeReq('/mcp', { method: 'OPTIONS', origin: 'https://gprando.github.io' }), BASE_ENV);
  assert.equal(res.status, 204);
  const allowHeaders = res.headers.get('Access-Control-Allow-Headers') || '';
  assert.match(allowHeaders, /Authorization/);
  assert.match(allowHeaders, /X-Ana-Token/);
  assert.match(allowHeaders, /Mcp-Session-Id/);
});

test('rejects unauthorized requests with 401 and blocks disallowed origin CORS', async () => {
  const resNoTok = await worker.fetch(makeReq('/api/context', { origin: 'https://evil.example' }), BASE_ENV);
  assert.equal(resNoTok.status, 401);
  assert.equal(resNoTok.headers.get('Access-Control-Allow-Origin'), 'null');

  const resBadTok = await worker.fetch(makeReq('/api/context', { token: 'wrong-token' }), BASE_ENV);
  assert.equal(resBadTok.status, 401);
});

test('accepts X-Ana-Token header and returns graceful unconfigured context', async () => {
  const res = await worker.fetch(makeReq('/api/context', { headers: { 'X-Ana-Token': BASE_ENV.ANA_API_TOKEN } }), BASE_ENV);
  assert.equal(res.status, 200);
  const ctx = await res.json();
  assert.equal(ctx.timezone, 'Europe/Stockholm');
  assert.equal(ctx.sources.health, 'unconfigured');
  assert.equal(ctx.sources.lifeLog, 'unconfigured');
  assert.equal(ctx.mode.id, 'wake');
});

test('POST /api/plan/today returns balanced fallback plan when Gemini is not configured', async () => {
  const res = await worker.fetch(
    makeReq('/api/plan/today', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: { workoutFocus: 'Upper A' } }),
    BASE_ENV
  );
  assert.equal(res.status, 200);
  const plan = await res.json();
  assert.equal(plan.source, 'fallback');
  assert.ok(plan.blocks.length >= 4);
  assert.ok(plan.workoutSuggestion.title.includes('Upper A'));
});

test('POST /api/workouts/routine builds fallback hypertrophy split with Fit AI tip', async () => {
  const res = await worker.fetch(
    makeReq('/api/workouts/routine', {
      method: 'POST',
      token: BASE_ENV.ANA_API_TOKEN,
      body: { split: 'Upper / Lower', daysPerWeek: 4, equipment: 'full gym', saveToSheet: false },
    }),
    BASE_ENV
  );
  assert.equal(res.status, 200);
  const routine = await res.json();
  assert.equal(routine.days.length, 4);
  assert.match(routine.fitAiTip, /Fit AI/i);
  assert.ok(routine.days[0].exercises[0].swapOption);
});

test('POST /api/mode updates KV state and validates mode names', async () => {
  const store = new Map();
  const envWithKv = {
    ...BASE_ENV,
    ANA_STATE: {
      async get(k) { return store.get(k) || null; },
      async put(k, v) { store.set(k, v); },
    },
  };

  const bad = await worker.fetch(makeReq('/api/mode', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: { mode: 'mars' } }), envWithKv);
  assert.equal(bad.status, 400);

  const ok = await worker.fetch(makeReq('/api/mode', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: { mode: 'wind-down', applyLights: false } }), envWithKv);
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.mode, 'wind-down');

  const getRes = await worker.fetch(makeReq('/api/mode', { token: BASE_ENV.ANA_API_TOKEN }), envWithKv);
  const getJson = await getRes.json();
  assert.equal(getJson.current.id, 'wind-down');
});

test('MCP initialize, tools/list, resources/list, and notifications work cleanly', async () => {
  const initRes = await worker.fetch(
    makeReq('/mcp', {
      method: 'POST',
      token: BASE_ENV.ANA_API_TOKEN,
      body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    }),
    BASE_ENV
  );
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.result.serverInfo.name, 'ana-companion-hub');

  const notifRes = await worker.fetch(
    makeReq('/mcp', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: { jsonrpc: '2.0', method: 'notifications/initialized' } }),
    BASE_ENV
  );
  assert.equal(notifRes.status, 202);

  const toolsRes = await worker.fetch(
    makeReq('/mcp', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: { jsonrpc: '2.0', id: 2, method: 'tools/list' } }),
    BASE_ENV
  );
  const toolsJson = await toolsRes.json();
  assert.equal(toolsJson.result.tools.length, 11);
  assert.ok(toolsJson.result.tools.some(t => t.name === 'ana_build_workout_routine'));
  assert.ok(toolsJson.result.tools.some(t => t.name === 'ana_draft_email'));

  const resList = await worker.fetch(
    makeReq('/mcp', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: { jsonrpc: '2.0', id: 3, method: 'resources/list' } }),
    BASE_ENV
  );
  const resJson = await resList.json();
  assert.equal(resJson.result.resources.length, 3);
});

test('POST /api/health/webhook follows Apps Script 302 redirect via GET', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', redirect: opts.redirect });
    if (String(url).startsWith('https://script.google.com/')) {
      return new Response('', { status: 302, headers: { Location: 'https://script.googleusercontent.com/echo?1' } });
    }
    return new Response(JSON.stringify({ ok: true, stored: 3 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const env = { ...BASE_ENV, HEALTH_SCRIPT_URL: 'https://script.google.com/macros/s/demo/exec', HEALTH_WEBHOOK_TOKEN: 'hc-tok' };
    const res = await worker.fetch(
      makeReq('/api/health/webhook?token=hc-tok', { method: 'POST', body: { exercises: [{ start_time: '2026-12-23T10:00:00Z' }] } }),
      env
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].redirect, 'manual');
    assert.equal(calls[1].method, 'GET');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('MCP tools/call ana_plan_day and ana_draft_email behave properly with mocked Apps Script', async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  globalThis.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      capturedBody = JSON.parse(opts.body);
      return new Response(JSON.stringify({ ok: true, draftId: 'draft-1', mode: 'reply-draft' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ events: [], errors: [] }), { status: 200 });
  };
  try {
    const env = {
      ...BASE_ENV,
      GMAIL_SCRIPT_URL: 'https://script.google.com/macros/s/mail/exec',
      GMAIL_TOKEN: 'gm-tok',
    };
    const draftRes = await worker.fetch(
      makeReq('/mcp', {
        method: 'POST',
        token: BASE_ENV.ANA_API_TOKEN,
        body: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'ana_draft_email', arguments: { threadId: 'th-1', body: 'Thanks, I will review tomorrow.' } },
        },
      }),
      env
    );
    assert.equal(draftRes.status, 200);
    const parsed = await draftRes.json();
    assert.equal(parsed.result.isError, false);
    assert.equal(capturedBody.action, 'createDraft');
    assert.equal(capturedBody.threadId, 'th-1');

    const planRes = await worker.fetch(
      makeReq('/mcp', {
        method: 'POST',
        token: BASE_ENV.ANA_API_TOKEN,
        body: { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'ana_plan_day', arguments: {} } },
      }),
      env
    );
    const planJson = await planRes.json();
    const content = JSON.parse(planJson.result.content[0].text);
    assert.ok(Array.isArray(content.blocks));
  } finally {
    globalThis.fetch = origFetch;
  }
});
