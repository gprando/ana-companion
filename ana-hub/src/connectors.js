/**
 * ANA Hub — connectors to Google Apps Script, TickTick, Lyfta, Govee, and Tuya relay.
 * Every connector gracefully degrades when its environment variables are omitted.
 */
import { getLyftaWorkouts, getLyftaSchedule } from './lyfta.js';

const TICKTICK_BASE = 'https://api.ticktick.com/open/v1';
const GOVEE_BASE = 'https://openapi.api.govee.com';

export function localDateStr(date = new Date(), tz = 'Europe/Stockholm') {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export async function getAppsScript(url, token, params = {}, timeoutMs = 25000) {
  if (!url) return { configured: false };
  const target = new URL(url);
  if (token) target.searchParams.set('token', token);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') target.searchParams.set(k, String(v));
  }
  const res = await fetch(target.toString(), { signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error(`Apps Script returned non-JSON (HTTP ${res.status})`);
  }
  if (data && data.error === 'unauthorized') throw new Error('Apps Script token mismatch (unauthorized)');
  if (data && data.error) throw new Error(String(data.error));
  return data;
}

/**
 * Apps Script answers every POST with a 302 redirect. We send POST with redirect: 'manual'
 * and read the Location header via GET so Google never rejects a redirected POST with HTTP 405.
 */
export async function postAppsScript(url, token, payload, timeoutMs = 25000) {
  if (!url) return { ok: false, configured: false, error: 'Apps Script URL not configured' };
  const target = new URL(url);
  if (token) target.searchParams.set('token', token);
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  let res = await fetch(target.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const loc = res.headers.get('Location');
  if (res.status >= 300 && res.status < 400 && loc) {
    res = await fetch(loc, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    return { ok: false, error: `Apps Script answered HTTP ${res.status}`, detail: text.slice(0, 240) };
  }
  return data;
}

/* ── Google Calendar & Gmail (gmail-briefing.gs) ── */
export async function getCalendarEvents(env, fromIso, toIso) {
  if (!env.GMAIL_SCRIPT_URL) return { configured: false, events: [], errors: [] };
  const params = { action: 'calendar', from: fromIso, to: toIso };
  if (env.CALENDAR_IDS) params.calendars = env.CALENDAR_IDS;
  const data = await getAppsScript(env.GMAIL_SCRIPT_URL, env.GMAIL_TOKEN, params);
  return { configured: true, events: data.events || [], errors: data.errors || [] };
}

export async function createCalendarEvent(env, { title, start, end, description = '' }) {
  if (!env.GMAIL_SCRIPT_URL) return { ok: false, configured: false, error: 'GMAIL_SCRIPT_URL not configured' };
  return postAppsScript(env.GMAIL_SCRIPT_URL, env.GMAIL_TOKEN, {
    action: 'createEvent',
    title,
    start,
    end,
    description,
  });
}

export async function getEmailBriefing(env, refresh = false) {
  if (!env.GMAIL_SCRIPT_URL) return { configured: false, summary: '', items: [], count: 0 };
  const data = await getAppsScript(env.GMAIL_SCRIPT_URL, env.GMAIL_TOKEN, refresh ? { refresh: '1' } : {});
  return { configured: true, ...data };
}

export async function createEmailDraft(env, { to = '', threadId = '', subject = '', body = '' }) {
  if (!env.GMAIL_SCRIPT_URL) return { ok: false, configured: false, error: 'GMAIL_SCRIPT_URL not configured' };
  return postAppsScript(env.GMAIL_SCRIPT_URL, env.GMAIL_TOKEN, {
    action: 'createDraft',
    to,
    threadId,
    subject,
    body,
  });
}

/* ── Health & Fit AI workouts (health-sync.gs) ── */
export async function getHealthSummary(env) {
  if (!env.HEALTH_SCRIPT_URL) return { configured: false };
  const data = await getAppsScript(env.HEALTH_SCRIPT_URL, env.HEALTH_TOKEN);
  return { configured: true, ...data };
}

export async function forwardHealthWebhook(env, rawBody, token) {
  if (!env.HEALTH_SCRIPT_URL) return { ok: false, configured: false, error: 'HEALTH_SCRIPT_URL not configured' };
  return postAppsScript(env.HEALTH_SCRIPT_URL, token || env.HEALTH_TOKEN, rawBody);
}

/* ── Private Google Sheet Life Log (life-log.gs) ── */
export async function getLifeLogSnapshot(env, action = 'snapshot') {
  if (!env.LIFE_LOG_URL) {
    return {
      configured: false,
      healthHistory: [],
      workoutsRecent: [],
      workoutPlan: [],
      socialAll: [],
      socialDue: [],
      selfCareRecent: [],
    };
  }
  const data = await getAppsScript(env.LIFE_LOG_URL, env.LIFE_LOG_TOKEN, { action });
  return { configured: true, ...data };
}

export async function postLifeLog(env, action, payload = {}) {
  if (!env.LIFE_LOG_URL) return { ok: false, configured: false, error: 'LIFE_LOG_URL not configured' };
  return postAppsScript(env.LIFE_LOG_URL, env.LIFE_LOG_TOKEN, { ...payload, action });
}

/* ── TickTick Open API ── */
async function ticktickFetch(env, path, opts = {}) {
  if (!env.TICKTICK_TOKEN) return null;
  const res = await fetch(TICKTICK_BASE + path, {
    ...opts,
    headers: {
      Authorization: `Bearer ${env.TICKTICK_TOKEN}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`TickTick ${path} -> HTTP ${res.status}`);
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}

export async function getTickTickTasks(env) {
  if (!env.TICKTICK_TOKEN) return { configured: false, tasks: [], projects: [] };
  const projects = (await ticktickFetch(env, '/project')) || [];
  const tasks = [];
  await Promise.allSettled(
    projects.slice(0, 12).map(async proj => {
      const pd = await ticktickFetch(env, `/project/${proj.id}/data`);
      for (const t of (pd && pd.tasks) || []) {
        if (t.status === 0 || t.status == null) {
          tasks.push({
            id: t.id,
            projectId: t.projectId || proj.id,
            projectName: proj.name,
            title: t.title,
            priority: t.priority ?? 0,
            dueDate: t.dueDate || null,
            tags: t.tags || [],
          });
        }
      }
    })
  );
  tasks.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  return { configured: true, tasks, projects: projects.map(p => ({ id: p.id, name: p.name })) };
}

export async function addTickTickTask(env, { title, content = '', priority = 0, tags = [], dueDate, projectId }) {
  if (!env.TICKTICK_TOKEN) return { ok: false, configured: false, error: 'TICKTICK_TOKEN not configured' };
  let targetProject = projectId;
  if (!targetProject) {
    const inbox = await ticktickFetch(env, '/project/inbox/data').catch(() => null);
    targetProject = inbox?.project?.id || inbox?.tasks?.[0]?.projectId || 'inbox';
  }
  const body = {
    projectId: targetProject,
    title: String(title || '').slice(0, 200),
    content: String(content || '').slice(0, 1000),
    priority: Number(priority) || 0,
    tags: Array.isArray(tags) ? tags : [],
  };
  if (dueDate) body.dueDate = dueDate;
  const created = await ticktickFetch(env, '/task', { method: 'POST', body: JSON.stringify(body) });
  return { ok: true, task: created };
}

/* ── Smart Home: Govee ── */
export async function listGoveeDevices(env) {
  if (!env.GOVEE_API_KEY) return { configured: false, devices: [] };
  const res = await fetch(`${GOVEE_BASE}/router/api/v1/user/devices`, {
    headers: { 'Content-Type': 'application/json', 'Govee-API-Key': env.GOVEE_API_KEY },
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json();
  const devices = (data.data || []).map(d => ({
    sku: d.sku,
    device: d.device,
    name: d.deviceName || d.sku,
    capabilities: (d.capabilities || []).map(c => c.instance),
  }));
  return { configured: true, devices };
}

export async function controlGovee(env, { sku, device, capability }) {
  if (!env.GOVEE_API_KEY) return { ok: false, configured: false, error: 'GOVEE_API_KEY not configured' };
  const res = await fetch(`${GOVEE_BASE}/router/api/v1/device/control`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Govee-API-Key': env.GOVEE_API_KEY },
    body: JSON.stringify({
      requestId: crypto.randomUUID(),
      payload: { sku, device, capability },
    }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json();
  return { ok: res.ok && (!data.code || data.code === 200), result: data };
}

/* ── Smart Home: Deltaco via Tuya relay ── */
export async function listTuyaDevices(env) {
  if (!env.TUYA_RELAY_URL || !env.TUYA_RELAY_TOKEN) return { configured: false, devices: [] };
  const base = env.TUYA_RELAY_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/devices`, {
    headers: {
      'X-Ana-Token': env.TUYA_RELAY_TOKEN,
      Origin: (env.ALLOWED_ORIGIN || 'https://gprando.github.io').split(',')[0].trim(),
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Tuya relay /devices -> HTTP ${res.status}`);
  const devices = await res.json();
  return { configured: true, devices: Array.isArray(devices) ? devices : [] };
}

export async function controlTuya(env, deviceId, body) {
  if (!env.TUYA_RELAY_URL || !env.TUYA_RELAY_TOKEN) {
    return { ok: false, configured: false, error: 'TUYA_RELAY_URL or TUYA_RELAY_TOKEN not configured' };
  }
  const base = env.TUYA_RELAY_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}/devices/${encodeURIComponent(deviceId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Ana-Token': env.TUYA_RELAY_TOKEN,
      Origin: (env.ALLOWED_ORIGIN || 'https://gprando.github.io').split(',')[0].trim(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, result: data };
}

/* ── Unified daily context for dashboard, API, and AI agents ── */
export async function getUnifiedContext(env, getModeFn) {
  const tz = env.TIMEZONE || 'Europe/Stockholm';
  const now = new Date();
  const from = new Date(now);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 2 * 86400000);

  const [healthR, calR, tasksR, lifeR, mailR, modeR, lyftaWR, lyftaSR] = await Promise.allSettled([
    getHealthSummary(env),
    getCalendarEvents(env, from.toISOString(), to.toISOString()),
    getTickTickTasks(env),
    getLifeLogSnapshot(env),
    getEmailBriefing(env, false),
    getModeFn ? getModeFn(env) : Promise.resolve({ mode: 'wake', updatedAt: null }),
    getLyftaWorkouts(env, 8),
    getLyftaSchedule(env),
  ]);

  const unpack = (r, fallback) => (r.status === 'fulfilled' ? r.value : { ...fallback, error: String(r.reason?.message || r.reason) });
  const health = unpack(healthR, { configured: false });
  const calendar = unpack(calR, { configured: false, events: [] });
  const ticktick = unpack(tasksR, { configured: false, tasks: [] });
  const lifeLog = unpack(lifeR, { configured: false, workoutsRecent: [], workoutPlan: [], socialAll: [], socialDue: [], selfCareRecent: [] });
  const email = unpack(mailR, { configured: false, summary: '', items: [], count: 0 });
  const activeMode = unpack(modeR, { mode: 'wake', updatedAt: null });
  const lyftaW = unpack(lyftaWR, { configured: false, workouts: [] });
  const lyftaS = unpack(lyftaSR, { configured: false, workouts: [] });

  // Merge recent workouts (Lyfta detailed sets first, then Health Connect and Google Sheet)
  const seenWorkouts = new Set();
  const recentWorkouts = [];
  for (const w of [...(lyftaW.workouts || []), ...(health.workouts || []), ...(lifeLog.workoutsRecent || [])]) {
    const key = `${w.source || 'w'}:${w.start || w.timestamp || w.title}`;
    if (!seenWorkouts.has(key)) {
      seenWorkouts.add(key);
      recentWorkouts.push(w);
    }
  }
  recentWorkouts.sort((a, b) => String(b.start || b.timestamp || '').localeCompare(String(a.start || a.timestamp || '')));

  return {
    date: localDateStr(now, tz),
    generatedAt: now.toISOString(),
    timezone: tz,
    mode: activeMode,
    health: {
      configured: Boolean(health.configured),
      updatedAt: health.updatedAt || null,
      sleep: health.sleep || null,
      sleepAvg7: health.sleepAvg7 || null,
      restingHr: health.restingHr || null,
      lowHr: health.lowHr || null,
      steps: health.steps || null,
      readiness: health.readiness || null,
    },
    calendarEvents: calendar.events || [],
    tasks: (ticktick.tasks || []).slice(0, 20),
    emailBriefing: {
      summary: email.summary || '',
      count: email.count || 0,
      items: (email.items || []).slice(0, 6),
    },
    workouts: {
      lyftaConfigured: Boolean(lyftaW.configured),
      lyftaSchedule: (lyftaS.workouts || []).slice(0, 7),
      recent: recentWorkouts.slice(0, 10),
      plan: lifeLog.workoutPlan || [],
    },
    social: {
      due: (lifeLog.socialDue || []).slice(0, 5),
      totalContacts: (lifeLog.socialAll || []).length,
    },
    selfCareRecent: (lifeLog.selfCareRecent || []).slice(0, 5),
    sources: {
      health: health.error ? 'error' : (health.configured ? 'ok' : 'unconfigured'),
      calendar: calendar.error ? 'error' : (calendar.configured ? 'ok' : 'unconfigured'),
      ticktick: ticktick.error ? 'error' : (ticktick.configured ? 'ok' : 'unconfigured'),
      lifeLog: lifeLog.error ? 'error' : (lifeLog.configured ? 'ok' : 'unconfigured'),
      email: email.error ? 'error' : (email.configured ? 'ok' : 'unconfigured'),
      lyfta: lyftaW.error ? 'error' : (lyftaW.configured ? 'ok' : 'unconfigured'),
    },
  };
}
