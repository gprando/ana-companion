/**
 * ANA Companion — Health summary relay (Google Apps Script web app)
 *
 * Samsung Health (Galaxy Watch) → Health Connect → "HC Webhook" Android app
 *   → POST to this web app → small daily summary kept in Script Properties
 *   → the Wake Up dashboard reads it with GET.
 *
 * Only a compact summary is stored (sleep sessions, daily steps, resting and lowest
 * heart rate for the last 10 days). Raw samples are not kept.
 *
 * Script Properties (Project Settings › Script Properties), never in git:
 *   HEALTH_TOKEN   any long random string. The phone app and the dashboard send it as ?token=
 *   TIMEZONE       optional, default "Europe/Stockholm"
 *
 * GET  /exec?token=…            → { updatedAt, sleep, steps, restingHr, lowHr }
 * POST /exec?token=…  (JSON)    ← HC Webhook payload
 */

const KEEP_DAYS = 10;
const P = PropertiesService.getScriptProperties();

function tz_() { return P.getProperty('TIMEZONE') || 'Europe/Stockholm'; }
function day_(iso) { return Utilities.formatDate(new Date(iso), tz_(), 'yyyy-MM-dd'); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function authed_(e) {
  const token = P.getProperty('HEALTH_TOKEN');
  return !!(token && e && e.parameter && e.parameter.token === token);
}
function getJ_(key, def) { try { return JSON.parse(P.getProperty(key) || 'null') || def; } catch (err) { return def; } }
function putJ_(key, val) { P.setProperty(key, JSON.stringify(val)); }

/* ───────────── receive from the phone ───────────── */
function doPost(e) {
  if (!authed_(e)) return json_({ ok: false, error: 'unauthorized' });
  let body;
  try { body = JSON.parse(e.postData.contents); }
  catch (err) { return json_({ ok: false, error: 'body is not JSON' }); }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const n = ingest_(body);
    return json_({ ok: true, stored: n });
  } finally {
    lock.releaseLock();
  }
}

function ingest_(b) {
  let n = 0;

  // Steps: one bucket per record (raw, N-minute or daily). Upsert by id or start time, sum per day.
  const stepDays = {};
  (b.steps || []).forEach(function (r) {
    if (!r.start_time || typeof r.count !== 'number') return;
    const d = day_(r.start_time);
    const map = stepDays[d] || (stepDays[d] = getJ_('HS_STEPS_' + d, {}));
    map[(r.metadata && r.metadata.id) || r.start_time] = r.count;
    n++;
  });
  Object.keys(stepDays).forEach(function (d) { putJ_('HS_STEPS_' + d, stepDays[d]); });

  // Sleep sessions: keep the last 10, keyed by end time.
  if ((b.sleep || []).length) {
    const sessions = getJ_('HS_SLEEP', {});
    b.sleep.forEach(function (s) {
      if (!s.session_end_time) return;
      const st = { deep: 0, light: 0, rem: 0, awake: 0 };
      (s.stages || []).forEach(function (x) {
        const k = stageKind_(x.stage);
        if (k) st[k] += x.duration_seconds || 0;
      });
      const end = new Date(s.session_end_time);
      const dur = s.duration_seconds || 0;
      sessions[end.toISOString()] = {
        start: new Date(end.getTime() - dur * 1000).toISOString(),
        end: end.toISOString(),
        inBed: dur,
        asleep: Math.max(0, dur - st.awake),
        stages: st,
        hasStages: (s.stages || []).length > 0
      };
      n++;
    });
    const keys = Object.keys(sessions).sort().slice(-KEEP_DAYS);
    const kept = {};
    keys.forEach(function (k) { kept[k] = sessions[k]; });
    putJ_('HS_SLEEP', kept);
  }

  // Resting heart rate (if Samsung Health writes it).
  if ((b.resting_heart_rate || []).length) {
    const rhr = getJ_('HS_RHR', {});
    b.resting_heart_rate.forEach(function (r) {
      if (r.time && r.bpm) { rhr[new Date(r.time).toISOString()] = r.bpm; n++; }
    });
    const keys = Object.keys(rhr).sort().slice(-30);
    const kept = {};
    keys.forEach(function (k) { kept[k] = rhr[k]; });
    putJ_('HS_RHR', kept);
  }

  // Heart rate: only the lowest and highest value per day (safe to receive twice).
  const hrDays = {};
  (b.heart_rate || []).forEach(function (r) {
    const lo = typeof r.min === 'number' ? r.min : r.bpm;
    const hi = typeof r.max === 'number' ? r.max : r.bpm;
    if (!r.time || typeof lo !== 'number') return;
    const d = day_(r.time);
    const cur = hrDays[d] || (hrDays[d] = getJ_('HS_HR_' + d, { min: null, max: null }));
    cur.min = cur.min === null ? lo : Math.min(cur.min, lo);
    cur.max = cur.max === null ? hi : Math.max(cur.max, hi);
    n++;
  });
  Object.keys(hrDays).forEach(function (d) { putJ_('HS_HR_' + d, hrDays[d]); });

  // Exercise / workouts (including Fit AI workouts written to Android Health Connect).
  const rawWorkouts = b.exercises || b.exercise || b.exercise_sessions || b.workouts || [];
  const newWorkouts = [];
  if (rawWorkouts.length) {
    const stored = getJ_('HS_WORKOUTS', []);
    const seen = {};
    stored.forEach(function (w) { seen[w.id] = w; });
    rawWorkouts.forEach(function (r) {
      const startIso = r.start_time || r.startTime || r.start;
      const endIso = r.end_time || r.endTime || r.end || null;
      if (!startIso) return;
      const startMs = new Date(startIso).getTime();
      if (isNaN(startMs)) return;
      const endMs = endIso ? new Date(endIso).getTime() : NaN;
      const durationMin = typeof r.duration_seconds === 'number'
        ? Math.round(r.duration_seconds / 60)
        : (typeof r.duration_minutes === 'number'
          ? Math.round(r.duration_minutes)
          : (!isNaN(endMs) && endMs > startMs ? Math.round((endMs - startMs) / 60000) : 0));
      const pkg = String((r.metadata && (r.metadata.data_origin || r.metadata.dataOrigin || r.metadata.package)) || r.source || '').toLowerCase();
      const source = pkg.indexOf('lyfta') >= 0 ? 'lyfta'
        : (pkg.indexOf('fitai') >= 0 || pkg.indexOf('fit_ai') >= 0 ? 'fit-ai'
        : (pkg.indexOf('shealth') >= 0 || pkg.indexOf('samsung') >= 0 ? 'samsung-health'
        : (r.source || (pkg ? pkg.split('.').slice(-1)[0] : 'health-connect'))));
      const type = String(r.exercise_type || r.exerciseType || r.type || 'strength').replace(/^EXERCISE_TYPE_/i, '').toLowerCase();
      const title = String(r.title || r.name || type.replace(/_/g, ' ')).slice(0, 120);
      const id = String((r.metadata && r.metadata.id) || (source + ':' + new Date(startMs).toISOString()));
      const entry = {
        id: id,
        start: new Date(startMs).toISOString(),
        end: !isNaN(endMs) ? new Date(endMs).toISOString() : null,
        durationMin: durationMin,
        type: type,
        title: title,
        source: source,
      };
      if (!seen[id]) newWorkouts.push(entry);
      seen[id] = entry;
      n++;
    });
    const merged = Object.keys(seen).map(function (k) { return seen[k]; })
      .sort(function (a, b) { return b.start.localeCompare(a.start); })
      .slice(0, 20);
    putJ_('HS_WORKOUTS', merged);
  }

  P.setProperty('HS_UPDATED', new Date().toISOString());
  cleanup_();
  mirrorToLifeLog_(newWorkouts);
  return n;
}

function mirrorToLifeLog_(newWorkouts) {
  const url = P.getProperty('LIFE_LOG_URL');
  const token = P.getProperty('LIFE_LOG_TOKEN');
  if (!url || !token) return;
  try {
    const s = summary_();
    const post = function (payload) {
      const target = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'token=' + encodeURIComponent(token);
      UrlFetchApp.fetch(target, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
        followRedirects: true,
      });
    };
    const today = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
    post({
      action: 'archiveHealth',
      date: today,
      sleepMin: s.sleep ? Math.round(s.sleep.asleep / 60) : null,
      deepMin: s.sleep && s.sleep.stages ? Math.round(s.sleep.stages.deep / 60) : null,
      remMin: s.sleep && s.sleep.stages ? Math.round(s.sleep.stages.rem / 60) : null,
      restingHr: s.restingHr ? s.restingHr.bpm : null,
      lowHr: s.lowHr ? (s.lowHr.today || s.lowHr.yesterday) : null,
      steps: s.steps ? s.steps.today : null,
      readinessScore: s.readiness ? s.readiness.score : null,
    });
    (newWorkouts || []).forEach(function (w) {
      post({
        action: 'logWorkout',
        timestamp: w.start,
        source: w.source,
        type: w.type,
        title: w.title,
        durationMin: w.durationMin,
      });
    });
  } catch (err) {
    console.warn('Life Log mirror skipped: ' + err);
  }
}

function stageKind_(v) {
  const s = String(v).toUpperCase();
  // AndroidX SleepSessionRecord: 1 awake, 2 sleeping, 3 out of bed, 4 light, 5 deep, 6 REM, 7 awake in bed
  const num = { '1': 'awake', '3': 'awake', '7': 'awake', '4': 'light', '5': 'deep', '6': 'rem' };
  if (num[s]) return num[s];
  if (s.indexOf('DEEP') >= 0) return 'deep';
  if (s.indexOf('REM') >= 0) return 'rem';
  if (s.indexOf('LIGHT') >= 0) return 'light';
  if (s.indexOf('AWAKE') >= 0 || s.indexOf('OUT_OF_BED') >= 0) return 'awake';
  return null;
}

function cleanup_() {
  const limit = Utilities.formatDate(new Date(Date.now() - KEEP_DAYS * 86400000), tz_(), 'yyyy-MM-dd');
  Object.keys(P.getProperties()).forEach(function (k) {
    const m = k.match(/^HS_(STEPS|HR)_(\d{4}-\d{2}-\d{2})$/);
    if (m && m[2] < limit) P.deleteProperty(k);
  });
}

function readiness_(sleep, restingHr, avgRhr) {
  if (!sleep && !restingHr) return { score: 70, level: 'moderate', reason: 'Waiting for sleep and heart-rate data.' };
  let score = 75;
  const notes = [];
  if (sleep && sleep.asleep) {
    const hrs = sleep.asleep / 3600;
    if (hrs >= 7.5) { score += 18; notes.push(hrs.toFixed(1) + 'h sleep'); }
    else if (hrs >= 6.5) { score += 5; notes.push(hrs.toFixed(1) + 'h sleep'); }
    else if (hrs >= 5.5) { score -= 12; notes.push('short sleep (' + hrs.toFixed(1) + 'h)'); }
    else { score -= 28; notes.push('very short sleep (' + hrs.toFixed(1) + 'h)'); }
  }
  if (restingHr && avgRhr) {
    const delta = restingHr - avgRhr;
    if (delta <= -2) { score += 7; notes.push('HR below avg'); }
    else if (delta >= 5) { score -= 15; notes.push('HR elevated (+' + delta + ')'); }
    else if (delta >= 3) { score -= 7; notes.push('HR slightly up (+' + delta + ')'); }
  }
  score = Math.max(15, Math.min(100, Math.round(score)));
  const level = score >= 75 ? 'high' : (score >= 52 ? 'moderate' : 'recover');
  const label = level === 'high' ? 'Ready to push' : (level === 'moderate' ? 'Steady pace' : 'Prioritize recovery');
  return { score: score, level: level, reason: label + (notes.length ? ' · ' + notes.join(', ') : '') };
}

/* ───────────── serve to the dashboard ───────────── */
function doGet(e) {
  if (!authed_(e)) return json_({ error: 'unauthorized' });
  return json_(summary_());
}

function summary_() {
  const now = new Date();
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(Utilities.formatDate(new Date(now.getTime() - i * 86400000), tz_(), 'yyyy-MM-dd'));
  const week = days.map(function (d) {
    const m = getJ_('HS_STEPS_' + d, null);
    return { date: d, steps: m ? Object.keys(m).reduce(function (a, k) { return a + m[k]; }, 0) : null };
  });

  const sessions = getJ_('HS_SLEEP', {});
  const sk = Object.keys(sessions).sort();
  // Main sleep = the longest session that ended in the last 20 h (so a nap doesn't hide the night), else the latest.
  const recent = sk.filter(function (k) { return now.getTime() - new Date(k).getTime() < 20 * 3600000; })
    .map(function (k) { return sessions[k]; })
    .sort(function (a, b) { return b.asleep - a.asleep; });
  const sleep = recent.length ? recent[0] : (sk.length ? sessions[sk[sk.length - 1]] : null);
  const asleep7 = sk.slice(-7).map(function (k) { return sessions[k].asleep; });

  const rhr = getJ_('HS_RHR', {});
  const rk = Object.keys(rhr).sort();
  const last7 = rk.slice(-7).map(function (k) { return rhr[k]; });
  const rhrAvg = last7.length ? Math.round(last7.reduce(function (a, b) { return a + b; }, 0) / last7.length) : null;
  const rhrLatest = rk.length ? rhr[rk[rk.length - 1]] : null;

  const today = days[6], yesterday = days[5];
  const hrToday = getJ_('HS_HR_' + today, null), hrYday = getJ_('HS_HR_' + yesterday, null);
  const workouts = getJ_('HS_WORKOUTS', []);

  return {
    updatedAt: P.getProperty('HS_UPDATED'),
    timezone: tz_(),
    sleep: sleep,
    sleepAvg7: asleep7.length ? Math.round(asleep7.reduce(function (a, b) { return a + b; }, 0) / asleep7.length) : null,
    steps: { today: week[6].steps, yesterday: week[5].steps, week: week },
    restingHr: rk.length ? { bpm: rhrLatest, time: rk[rk.length - 1], avg7: rhrAvg } : null,
    lowHr: { today: hrToday && hrToday.min, yesterday: hrYday && hrYday.min },
    readiness: readiness_(sleep, rhrLatest, rhrAvg),
    workouts: workouts,
  };
}

/* ───────────── run from the editor to test ───────────── */
function testSample() {
  const end = new Date(); end.setHours(6, 45, 0, 0);
  const start = new Date(end.getTime() - 7.5 * 3600000);
  const t = function (h) { return new Date(start.getTime() + h * 3600000).toISOString(); };
  ingest_({
    steps: [{ count: 6420, start_time: new Date(Date.now() - 86400000).toISOString(), end_time: new Date().toISOString() }],
    sleep: [{ session_end_time: end.toISOString(), duration_seconds: 7.5 * 3600, stages: [
      { stage: 'STAGE_TYPE_LIGHT', start_time: t(0), end_time: t(2), duration_seconds: 7200 },
      { stage: 'STAGE_TYPE_DEEP', start_time: t(2), end_time: t(3.5), duration_seconds: 5400 },
      { stage: 'STAGE_TYPE_REM', start_time: t(3.5), end_time: t(5), duration_seconds: 5400 },
      { stage: 'STAGE_TYPE_AWAKE', start_time: t(5), end_time: t(5.25), duration_seconds: 900 },
      { stage: 'STAGE_TYPE_LIGHT', start_time: t(5.25), end_time: t(7.5), duration_seconds: 8100 }] }],
    heart_rate: [{ time: t(3), avg: 54, min: 52, max: 57, bpm: 54 }]
  });
  Logger.log(JSON.stringify(summary_(), null, 2));
}

/** Run once from the editor to remove all stored health data (for example after testSample). */
function clearHealthData() {
  Object.keys(P.getProperties()).forEach(function (k) { if (/^HS_/.test(k)) P.deleteProperty(k); });
}
