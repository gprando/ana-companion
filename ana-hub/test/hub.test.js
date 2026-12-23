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

test('POST /api/workouts/routine builds fallback hypertrophy split with Lyfta syncTip', async () => {
  const res = await worker.fetch(
    makeReq('/api/workouts/routine', {
      method: 'POST',
      token: BASE_ENV.ANA_API_TOKEN,
      body: { split: 'Upper / Lower', daysPerWeek: 4, equipment: 'full gym', saveToSheet: false, pushToLyfta: false },
    }),
    BASE_ENV
  );
  assert.equal(res.status, 200);
  const routine = await res.json();
  assert.equal(routine.days.length, 4);
  assert.match(routine.syncTip, /Lyfta/i);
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
  assert.equal(toolsJson.result.tools.length, 15);
  assert.ok(toolsJson.result.tools.some(t => t.name === 'ana_build_workout_routine'));
  assert.ok(toolsJson.result.tools.some(t => t.name === 'ana_lyfta_push_routine'));
  assert.ok(toolsJson.result.tools.some(t => t.name === 'ana_lyfta_progress'));
  assert.ok(toolsJson.result.tools.some(t => t.name === 'ana_organize_notes'));
  assert.ok(toolsJson.result.tools.some(t => t.name === 'ana_draft_email'));

  const resList = await worker.fetch(
    makeReq('/mcp', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: { jsonrpc: '2.0', id: 3, method: 'resources/list' } }),
    BASE_ENV
  );
  const resJson = await resList.json();
  assert.equal(resJson.result.resources.length, 4);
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

test('Lyfta REST read routes and routine push send exact legacy excercise_name and string sets', async () => {
  const origFetch = globalThis.fetch;
  const captured = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    const authHeader = opts.headers?.Authorization || opts.headers?.authorization || '';
    captured.push({ url: u, method: opts.method || 'GET', auth: authHeader, body: opts.body ? JSON.parse(opts.body) : null });

    if (u.includes('/api/v1/workouts')) {
      return new Response(JSON.stringify({
        status: true,
        total_records: 1,
        workouts: [{
          id: 901,
          title: 'Upper A',
          weight_unit: 'kg',
          workout_duration: '00:52:00',
          workout_perform_date: '2026-12-22T17:00:00Z',
          total_volume: 4200,
          exercises: [{
            exercise_id: 123,
            excercise_name: 'Bench Press',
            exercise_type: 'weight_reps',
            exercise_rest_time: 90,
            sets: [{ weight: '40', reps: '10', rir: '2', is_completed: true }],
          }],
        }],
      }), { status: 200 });
    }
    if (u.includes('/api/v1/schedule')) {
      return new Response(JSON.stringify({ status: true, workouts: [{ id: 's1', title: 'Lower A', scheduled_date: '2026-12-24' }] }), { status: 200 });
    }
    if (u.includes('/api/v1/templates')) {
      if ((opts.method || 'GET') === 'POST') {
        return new Response(JSON.stringify({ status: true, data: { id: 777, title: 'Monday — Upper A' } }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: true, templates: [] }), { status: 200 });
    }
    if (u.includes('/api/v1/collections') && opts.method === 'POST') {
      return new Response(JSON.stringify({ status: true, data: { id: 42, title: 'ANA · Upper / Lower' } }), { status: 200 });
    }
    if (u.includes('/api/v1/exercises/library')) {
      return new Response(JSON.stringify({
        status: true,
        data: {
          results: [{
            id: '123',
            name: 'Incline Dumbbell Press',
            exercise_type: 'weight_reps',
            image_name: 'https://apilyfta.com/static/incline.png',
          }],
        },
      }), { status: 200 });
    }
    if (u.includes('/api/v1/exercises/progress')) {
      return new Response(JSON.stringify({
        status: true,
        weight_unit: 'kg',
        data: [{ date: '2026-12-22', best_weight: 40, best_reps: 10, estimated_rm: '53' }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: true }), { status: 200 });
  };

  try {
    const env = { ...BASE_ENV, LYFTA_API_KEY: 'lyfta-test-key-abc' };

    // 1. Read workouts & schedule
    const wRes = await worker.fetch(makeReq('/api/lyfta/workouts', { token: BASE_ENV.ANA_API_TOKEN }), env);
    assert.equal(wRes.status, 200);
    const wJson = await wRes.json();
    assert.equal(wJson.configured, true);
    assert.equal(wJson.workouts[0].source, 'lyfta');
    assert.equal(wJson.workouts[0].durationMin, 52);
    assert.equal(wJson.workouts[0].exercises[0].name, 'Bench Press');

    // 2. Push custom routine via POST /api/lyfta/push
    const pRes = await worker.fetch(
      makeReq('/api/lyfta/push', {
        method: 'POST',
        token: BASE_ENV.ANA_API_TOKEN,
        body: {
          goal: 'Nordic Wellness Split',
          days: [{
            dayOfWeek: 'Monday',
            splitName: 'Upper A',
            focusMuscles: 'Chest, Back',
            exercises: [{ name: 'Incline Dumbbell Press', sets: 3, reps: '8-12', restSec: 120, rir: '2', progressionCue: 'Pause at bottom' }],
          }],
        },
      }),
      env
    );
    assert.equal(pRes.status, 200);
    const pJson = await pRes.json();
    assert.equal(pJson.ok, true);
    assert.equal(pJson.collectionId, 42);
    assert.equal(pJson.createdTemplates.length, 1);

    const tplCall = captured.find(c => c.url.includes('/api/v1/templates') && c.method === 'POST');
    assert.ok(tplCall);
    assert.equal(tplCall.auth, 'Bearer lyfta-test-key-abc');
    assert.equal(tplCall.body.collectionId, 42);
    const sentEx = tplCall.body.workout.exercises[0];
    assert.equal(sentEx.exercise_id, 123);
    assert.equal(sentEx.excercise_name, 'Incline Dumbbell Press');
    assert.equal(sentEx.is_rep_range_active, true);
    assert.equal(sentEx.sets.length, 3);
    assert.equal(sentEx.sets[0].set_type_id, 0);
    assert.equal(sentEx.sets[0].from_reps, '8');
    assert.equal(sentEx.sets[0].to_reps, '12');
    assert.equal(sentEx.sets[0].rir, '2');

    // 3. MCP progress tool
    const progRes = await worker.fetch(
      makeReq('/mcp', {
        method: 'POST',
        token: BASE_ENV.ANA_API_TOKEN,
        body: { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'ana_lyfta_progress', arguments: { exercise_id: 123, duration: 90 } } },
      }),
      env
    );
    const progJson = await progRes.json();
    const progData = JSON.parse(progJson.result.content[0].text);
    assert.equal(progData.data[0].estimated_rm, '53');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('POST /api/notes/organize handles text fallback, empty input 400, and Gemini Vision inlineData', async () => {
  // 1. Empty input returns 400
  const emptyRes = await worker.fetch(
    makeReq('/api/notes/organize', { method: 'POST', token: BASE_ENV.ANA_API_TOKEN, body: {} }),
    BASE_ENV
  );
  assert.equal(emptyRes.status, 400);

  // 2. Plain text fallback (no GEMINI_API_KEY)
  const textRes = await worker.fetch(
    makeReq('/api/notes/organize', {
      method: 'POST',
      token: BASE_ENV.ANA_API_TOKEN,
      body: { text: '- Go to gym legs!\n* Call mom\n• Stretch and drink water\n1. Finish photonics draft' },
    }),
    BASE_ENV
  );
  assert.equal(textRes.status, 200);
  const textData = await textRes.json();
  assert.equal(textData.ok, true);
  assert.equal(textData.source, 'fallback');
  assert.equal(textData.tasks.length, 4);
  assert.equal(textData.tasks[0].pillar, 'body');
  assert.equal(textData.tasks[0].priority, 'high');
  assert.equal(textData.tasks[1].pillar, 'social');
  assert.equal(textData.tasks[2].pillar, 'self-care');
  assert.equal(textData.tasks[3].pillar, 'productivity');

  // 3. Image-only without GEMINI_API_KEY returns 400 with helpful message
  const noKeyImgRes = await worker.fetch(
    makeReq('/api/notes/organize', {
      method: 'POST',
      token: BASE_ENV.ANA_API_TOKEN,
      body: { imageBase64: 'data:image/png;base64,iVBORw0KGgo=' },
    }),
    BASE_ENV
  );
  assert.equal(noKeyImgRes.status, 400);

  // 4. Multimodal Gemini Vision request strips data URL prefix and sends inlineData
  const origFetch = globalThis.fetch;
  let geminiPayload = null;
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      geminiPayload = JSON.parse(opts.body);
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                transcription: 'Buy protein\nEmail Anna about lab',
                summary: 'Two quick wins for today.',
                tasks: [
                  { title: 'Buy protein powder', firstStep: 'Add to shopping list', pillar: 'body', priority: 'low', estimateMin: 10, suggestedStart: null, suggestedEnd: null },
                  { title: 'Email Anna about lab', firstStep: 'Open draft', pillar: 'productivity', priority: 'high', estimateMin: 15, suggestedStart: '2026-12-23T10:00:00', suggestedEnd: '2026-12-23T10:15:00' },
                ],
              }),
            }],
          },
        }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };
  try {
    const imgRes = await worker.fetch(
      makeReq('/api/notes/organize', {
        method: 'POST',
        token: BASE_ENV.ANA_API_TOKEN,
        body: { imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' },
      }),
      { ...BASE_ENV, GEMINI_API_KEY: 'gem-test-key' }
    );
    assert.equal(imgRes.status, 200);
    const imgData = await imgRes.json();
    assert.equal(imgData.ok, true);
    assert.equal(imgData.source, 'gemini');
    assert.equal(imgData.tasks.length, 2);
    assert.equal(imgData.tasks[1].suggestedStart, '2026-12-23T10:00:00');

    const imgPart = geminiPayload.contents[0].parts.find(p => p.inlineData);
    assert.ok(imgPart);
    assert.equal(imgPart.inlineData.mimeType, 'image/png');
    assert.equal(imgPart.inlineData.data, 'iVBORw0KGgoAAAANSUhEUg==');
  } finally {
    globalThis.fetch = origFetch;
  }
});
