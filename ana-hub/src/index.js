/**
 * ANA Hub — Unified Cloudflare Worker entry point (REST API + Remote MCP Server).
 *
 * Public:
 *   GET  /health               Health check
 *   OPTIONS *                  CORS preflight
 *
 * Health webhook (token via ?token= matched against HEALTH_WEBHOOK_TOKEN or ANA_API_TOKEN):
 *   POST /api/health/webhook   Drop-in replacement for health-relay-worker.js (handles Apps Script 302)
 *
 * Authenticated (Authorization: Bearer <ANA_API_TOKEN> or X-Ana-Token: <ANA_API_TOKEN>):
 *   POST /mcp                  Remote MCP JSON-RPC 2.0 endpoint
 *   GET  /mcp                  MCP server metadata
 *   GET  /api/context          Unified daily snapshot
 *   POST /api/plan/today       Generate AI daily time-management plan (GET also supported)
 *   POST /api/plan/apply       Apply selected time blocks to Google Calendar
 *   GET  /api/workouts/routine Read saved workout plan & recent workouts
 *   POST /api/workouts/routine Build AI weekly routine (saves to Sheet & pushes to Lyfta if configured)
 *   POST /api/workouts/log     Log a workout to Google Sheet
 *   GET  /api/lyfta/workouts   Detailed Lyfta workouts + upcoming schedule + templates
 *   GET  /api/lyfta/exercises  Search Lyfta exercise catalog (?search=&limit=)
 *   GET  /api/lyfta/progress   Lyfta exercise progression (?exercise_id=&duration=90)
 *   POST /api/lyfta/push       Push a custom routine directly into Lyfta
 *   GET  /api/social           Social Radar list & due check-ins
 *   POST /api/social/checkin   Mark social check-in done
 *   POST /api/social/contact   Add or update a Social Radar contact
 *   POST /api/selfcare         Log mood, energy, and evening reflection
 *   GET  /api/mode             Get active ANA mode & list presets
 *   POST /api/mode             Switch mode & apply Govee/Deltaco lighting scene
 *   POST /api/tasks            Add task to TickTick Inbox
 *   POST /api/notes/organize   Organize handwritten (image) or typed brain-dump notes via Gemini Vision
 *   POST /api/email/draft      Create a Gmail draft reply (never sends)
 *   GET  /api/lights           List Govee & Tuya/Deltaco lamps
 *   POST /api/lights           Control a Govee or Tuya/Deltaco lamp
 */
import { verifyToken, extractToken, corsHeaders, jsonResponse } from './auth.js';
import {
  getUnifiedContext,
  createCalendarEvent,
  createEmailDraft,
  getLifeLogSnapshot,
  postLifeLog,
  addTickTickTask,
  forwardHealthWebhook,
  listGoveeDevices,
  controlGovee,
  listTuyaDevices,
  controlTuya,
} from './connectors.js';
import {
  getLyftaWorkouts,
  getLyftaSchedule,
  getLyftaTemplates,
  searchLyftaExercises,
  getLyftaExerciseProgress,
  pushRoutineToLyfta,
} from './lyfta.js';
import { MODES, getMode, setMode } from './scenes.js';
import { buildDailyPlan, buildWorkoutRoutine, organizeHandwrittenNotes } from './planner.js';
import { handleMcpRequest, MCP_SERVER_INFO, MCP_TOOLS, MCP_RESOURCES } from './mcp.js';

function logEvent(method, path, status, startMs, extra = {}) {
  console.log(JSON.stringify({
    service: 'ana-hub',
    method,
    path,
    status,
    durationMs: Date.now() - startMs,
    ...extra,
  }));
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const startMs = Date.now();
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env?.ALLOWED_ORIGIN);

    const done = (res, extra = {}) => {
      logEvent(request.method, path, res.status, startMs, extra);
      return res;
    };

    if (request.method === 'OPTIONS') {
      return done(new Response(null, { status: 204, headers: cors }));
    }

    // Unauthenticated health probe
    if (path === '/health' && request.method === 'GET') {
      return done(jsonResponse({
        ok: true,
        service: MCP_SERVER_INFO.name,
        version: MCP_SERVER_INFO.version,
        mcp: '/mcp',
        modes: Object.keys(MODES),
      }, 200, cors));
    }

    // Special token path for Android Health Connect Webhook (passes ?token= in URL)
    if (path === '/api/health/webhook' && request.method === 'POST') {
      const qTok = url.searchParams.get('token') || extractToken(request);
      const expected = env?.HEALTH_WEBHOOK_TOKEN || env?.ANA_API_TOKEN || '';
      if (!await verifyToken(qTok, expected)) {
        return done(jsonResponse({ ok: false, error: 'unauthorized' }, 401, cors));
      }
      const rawBody = await request.text();
      const result = await forwardHealthWebhook(env, rawBody, env?.HEALTH_TOKEN || qTok);
      return done(jsonResponse(result, result && result.ok ? 200 : 502, cors));
    }

    // All remaining endpoints require ANA_API_TOKEN (constant-time SHA-256 comparison)
    const token = extractToken(request);
    if (!await verifyToken(token, env?.ANA_API_TOKEN)) {
      return done(jsonResponse({ ok: false, error: 'unauthorized' }, 401, cors));
    }

    try {
      // ── Remote MCP Endpoint ──
      if (path === '/mcp' && request.method === 'GET') {
        return done(jsonResponse({
          server: MCP_SERVER_INFO,
          tools: MCP_TOOLS.map(t => t.name),
          resources: MCP_RESOURCES.map(r => r.uri),
        }, 200, cors));
      }
      if (path === '/mcp' && request.method === 'POST') {
        const rpc = await readJsonBody(request);
        if (!rpc || typeof rpc !== 'object') {
          return done(jsonResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400, cors));
        }
        const reply = await handleMcpRequest(env, rpc);
        if (reply === null) {
          return done(new Response(null, { status: 202, headers: cors }));
        }
        return done(jsonResponse(reply, 200, cors));
      }

      // ── REST API: Context & AI Daily Plan ──
      if (path === '/api/context' && request.method === 'GET') {
        const ctx = await getUnifiedContext(env, getMode);
        return done(jsonResponse(ctx, 200, cors));
      }

      if (path === '/api/plan/today' && (request.method === 'GET' || request.method === 'POST')) {
        const prefs = request.method === 'POST' ? ((await readJsonBody(request)) || {}) : {};
        const ctx = await getUnifiedContext(env, getMode);
        const plan = await buildDailyPlan(env, ctx, prefs);
        return done(jsonResponse(plan, 200, cors));
      }

      if (path === '/api/plan/apply' && request.method === 'POST') {
        const body = await readJsonBody(request);
        const blocks = Array.isArray(body?.blocks) ? body.blocks : [];
        if (!blocks.length) return done(jsonResponse({ ok: false, error: 'blocks array is required' }, 400, cors));
        const results = [];
        for (const b of blocks.slice(0, 8)) {
          const r = await createCalendarEvent(env, {
            title: b.title,
            start: b.start,
            end: b.end,
            description: b.description || (b.pillar ? `[ANA · ${b.pillar}] ${b.reason || ''}` : b.reason || ''),
          });
          results.push(r);
        }
        return done(jsonResponse({ ok: results.every(r => r.ok !== false), created: results }, 200, cors));
      }

      // ── REST API: Workouts (Lyfta direct API + Google Sheet + Health Connect) ──
      if (path === '/api/workouts/routine' && request.method === 'GET') {
        const [snapR, lyftaR] = await Promise.allSettled([
          getLifeLogSnapshot(env, 'snapshot'),
          getLyftaWorkouts(env, 8),
        ]);
        const snap = snapR.status === 'fulfilled' ? snapR.value : { workoutPlan: [], workoutsRecent: [] };
        const lyfta = lyftaR.status === 'fulfilled' ? lyftaR.value : { configured: false, workouts: [] };
        return done(jsonResponse({
          ok: true,
          lyftaConfigured: Boolean(lyfta.configured),
          plan: snap.workoutPlan || [],
          recent: [...(lyfta.workouts || []), ...(snap.workoutsRecent || [])].slice(0, 12),
        }, 200, cors));
      }

      if (path === '/api/workouts/routine' && request.method === 'POST') {
        const goals = (await readJsonBody(request)) || {};
        const ctx = await getUnifiedContext(env, getMode);
        const routine = await buildWorkoutRoutine(env, ctx, goals);
        if (goals.saveToSheet !== false && env?.LIFE_LOG_URL) {
          const saved = await postLifeLog(env, 'saveWorkoutPlan', {
            days: routine.days,
            updatedBy: routine.source === 'gemini' ? 'gemini' : 'ana-hub',
          });
          routine.sheetSaved = Boolean(saved.ok);
        }
        if (goals.pushToLyfta !== false && env?.LYFTA_API_KEY) {
          routine.lyfta = await pushRoutineToLyfta(env, routine, {
            collectionId: goals.collectionId,
            collectionTitle: goals.collectionTitle,
          });
        }
        return done(jsonResponse(routine, 200, cors));
      }

      if (path === '/api/workouts/log' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const res = await postLifeLog(env, 'logWorkout', body);
        return done(jsonResponse(res, res.ok === false ? 400 : 200, cors));
      }

      // ── REST API: Lyfta Direct ──
      if (path === '/api/lyfta/workouts' && request.method === 'GET') {
        const limit = Number(url.searchParams.get('limit')) || 10;
        const [wR, sR, tR] = await Promise.allSettled([
          getLyftaWorkouts(env, limit),
          getLyftaSchedule(env),
          getLyftaTemplates(env, 20),
        ]);
        const w = wR.status === 'fulfilled' ? wR.value : { configured: Boolean(env?.LYFTA_API_KEY), workouts: [], error: String(wR.reason?.message || wR.reason) };
        const s = sR.status === 'fulfilled' ? sR.value : { workouts: [] };
        const t = tR.status === 'fulfilled' ? tR.value : { templates: [] };
        return done(jsonResponse({
          ok: !w.error,
          configured: Boolean(w.configured),
          workouts: w.workouts || [],
          schedule: s.workouts || [],
          templates: t.templates || [],
          ...(w.error ? { error: w.error } : {}),
        }, 200, cors));
      }

      if (path === '/api/lyfta/exercises' && request.method === 'GET') {
        const search = url.searchParams.get('search') || '';
        const limit = Number(url.searchParams.get('limit')) || 10;
        const res = await searchLyftaExercises(env, search, limit);
        return done(jsonResponse({ ok: true, ...res }, 200, cors));
      }

      if (path === '/api/lyfta/progress' && request.method === 'GET') {
        const exerciseId = url.searchParams.get('exercise_id') || '';
        const duration = Number(url.searchParams.get('duration')) || 90;
        const res = await getLyftaExerciseProgress(env, exerciseId, duration);
        return done(jsonResponse({ ok: res.ok !== false, ...res }, res.ok === false ? 400 : 200, cors));
      }

      if (path === '/api/lyfta/push' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const res = await pushRoutineToLyfta(env, body, {
          collectionId: body.collectionId,
          collectionTitle: body.collectionTitle,
        });
        return done(jsonResponse(res, res.ok ? 200 : 400, cors));
      }

      // ── REST API: Social Radar ──
      if (path === '/api/social' && request.method === 'GET') {
        const data = await getLifeLogSnapshot(env, 'social');
        return done(jsonResponse(data, 200, cors));
      }

      if (path === '/api/social/checkin' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const res = await postLifeLog(env, 'logSocialCheckin', body);
        return done(jsonResponse(res, res.ok === false ? 400 : 200, cors));
      }

      if (path === '/api/social/contact' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const res = await postLifeLog(env, 'upsertContact', body);
        return done(jsonResponse(res, res.ok === false ? 400 : 200, cors));
      }

      // ── REST API: Self-Care Reflections ──
      if (path === '/api/selfcare' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const res = await postLifeLog(env, 'logSelfCare', body);
        return done(jsonResponse(res, res.ok === false ? 400 : 200, cors));
      }

      // ── REST API: Modes & Scenes ──
      if (path === '/api/mode' && request.method === 'GET') {
        const current = await getMode(env);
        return done(jsonResponse({ ok: true, current, modes: Object.values(MODES).map(({ id, emoji, label, description }) => ({ id, emoji, label, description })) }, 200, cors));
      }

      if (path === '/api/mode' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const res = await setMode(env, body.mode, body.applyLights !== false);
        return done(jsonResponse(res, res.ok ? 200 : 400, cors));
      }

      // ── REST API: TickTick Tasks & Gmail Drafts ──
      if (path === '/api/tasks' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        if (!body.title) return done(jsonResponse({ ok: false, error: 'title is required' }, 400, cors));
        const res = await addTickTickTask(env, body);
        return done(jsonResponse(res, res.ok === false ? 400 : 200, cors));
      }

      // ── REST API: Handwritten / Brain-Dump Notes Organizer (Gemini Vision) ──
      if (path === '/api/notes/organize' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const ctx = await getUnifiedContext(env, getMode);
        const res = await organizeHandwrittenNotes(env, ctx, {
          imageBase64: body.imageBase64,
          mimeType: body.mimeType,
          text: body.text,
        });
        return done(jsonResponse(res, res.ok ? 200 : 400, cors));
      }

      if (path === '/api/email/draft' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        const res = await createEmailDraft(env, body);
        return done(jsonResponse(res, res.ok === false ? 400 : 200, cors));
      }

      // ── REST API: Smart Lights ──
      if (path === '/api/lights' && request.method === 'GET') {
        const [g, t] = await Promise.allSettled([listGoveeDevices(env), listTuyaDevices(env)]);
        return done(jsonResponse({
          govee: g.status === 'fulfilled' ? g.value : { error: String(g.reason?.message || g.reason) },
          tuya: t.status === 'fulfilled' ? t.value : { error: String(t.reason?.message || t.reason) },
        }, 200, cors));
      }

      if (path === '/api/lights' && request.method === 'POST') {
        const body = (await readJsonBody(request)) || {};
        if (body.provider === 'govee') {
          const res = await controlGovee(env, body);
          return done(jsonResponse(res, res.ok ? 200 : 400, cors));
        }
        if (body.provider === 'tuya') {
          const res = await controlTuya(env, body.deviceId, body.command || {});
          return done(jsonResponse(res, res.ok ? 200 : 400, cors));
        }
        return done(jsonResponse({ ok: false, error: 'provider must be "govee" or "tuya"' }, 400, cors));
      }

      return done(jsonResponse({ ok: false, error: 'not found' }, 404, cors));
    } catch (err) {
      return done(jsonResponse({ ok: false, error: String(err?.message || err) }, 500, cors), { error: true });
    }
  },
};
