/**
 * ANA Companion — Private Google Sheet Life Log (Google Apps Script web app)
 *
 * Permanent history for Health, Fit AI / Health Connect Workouts, AI Workout Plans,
 * Social Radar (gentle check-in cadences), and Self-Care reflections.
 *
 * Setup (once):
 *   1. Paste this file into a new Apps Script project named "ANA Life Log".
 *   2. Project Settings › Script Properties › Add:
 *        LIFE_TOKEN   long random string (letters/digits)
 *        TIMEZONE     optional, default "Europe/Stockholm"
 *   3. Run `setupLifeSheet()` from the editor once (creates the Google Sheet and
 *      saves LIFE_SHEET_ID automatically; URL is printed in the log).
 *   4. Deploy › New deployment › Web app: Execute as Me, Who has access Anyone.
 *
 * GET  /exec?token=…&action=snapshot|workouts|plan|social|selfcare
 * POST /exec?token=…  { action: "logWorkout"|"saveWorkoutPlan"|"upsertContact"|"logSocialCheckin"|"logSelfCare"|"archiveHealth", ... }
 */

const LL_PROPS = PropertiesService.getScriptProperties();

const LL_TABS = {
  DailyHealth: ['date', 'sleepMin', 'deepMin', 'remMin', 'restingHr', 'lowHr', 'steps', 'readinessScore', 'notes'],
  Workouts: ['timestamp', 'source', 'type', 'title', 'durationMin', 'muscleGroup', 'exercisesJson', 'rpe', 'notes'],
  WorkoutPlan: ['dayOfWeek', 'splitName', 'focusMuscles', 'targetDurationMin', 'exercisesJson', 'updatedBy', 'updatedAt'],
  SocialRadar: ['name', 'relation', 'cadenceDays', 'lastContactDate', 'preferredChannel', 'notes'],
  SelfCareLog: ['timestamp', 'mode', 'mood', 'energy', 'reflection', 'windDownDone'],
};

function llTz_() { return LL_PROPS.getProperty('TIMEZONE') || 'Europe/Stockholm'; }
function llToday_() { return Utilities.formatDate(new Date(), llTz_(), 'yyyy-MM-dd'); }
function llJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function llAuthed_(e, body) {
  const expected = LL_PROPS.getProperty('LIFE_TOKEN');
  if (!expected) return false;
  const fromQuery = e && e.parameter && e.parameter.token;
  const fromBody = body && body.token;
  const provided = String(fromQuery || fromBody || '');
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function llGetSpreadsheet_() {
  const id = LL_PROPS.getProperty('LIFE_SHEET_ID');
  if (!id) throw new Error('LIFE_SHEET_ID is not set — run setupLifeSheet() first');
  return SpreadsheetApp.openById(id);
}

function llEnsureTab_(ss, name) {
  const headers = LL_TABS[name];
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
  } else if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
  }
  return sh;
}

function llReadRows_(ss, name) {
  const sh = llEnsureTab_(ss, name);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const headers = LL_TABS[name];
  const values = sh.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.map(function (row) {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      let v = row[i];
      if (v instanceof Date) {
        v = name === 'DailyHealth' || (name === 'SocialRadar' && headers[i] === 'lastContactDate')
          ? Utilities.formatDate(v, llTz_(), 'yyyy-MM-dd')
          : v.toISOString();
      }
      obj[headers[i]] = v;
    }
    return obj;
  });
}

function llParseJsonSafe_(str, fallback) {
  if (!str) return fallback;
  if (typeof str === 'object') return str;
  try { return JSON.parse(str); } catch (err) { return fallback; }
}

function llDaysSince_(dateStr) {
  if (!dateStr) return 9999;
  const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return 9999;
  const then = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const todayStr = llToday_().split('-');
  const today = new Date(Number(todayStr[0]), Number(todayStr[1]) - 1, Number(todayStr[2])).getTime();
  return Math.max(0, Math.round((today - then) / 86400000));
}

function llFormatSocial_(rows) {
  return rows
    .filter(function (r) { return String(r.name || '').trim(); })
    .map(function (r) {
      const cadence = Math.max(1, Number(r.cadenceDays) || 14);
      const last = r.lastContactDate ? String(r.lastContactDate).slice(0, 10) : '';
      const daysSince = last ? llDaysSince_(last) : null;
      const overdueDays = daysSince === null ? cadence : daysSince - cadence;
      return {
        name: String(r.name),
        relation: String(r.relation || ''),
        cadenceDays: cadence,
        lastContactDate: last || null,
        daysSince: daysSince,
        due: daysSince === null || daysSince >= cadence,
        overdueDays: overdueDays,
        preferredChannel: String(r.preferredChannel || ''),
        notes: String(r.notes || ''),
      };
    });
}

function llBuildSnapshot_(ss) {
  const healthHistory = llReadRows_(ss, 'DailyHealth').slice(-30);
  const workoutsRecent = llReadRows_(ss, 'Workouts').slice(-20).reverse().map(function (w) {
    return Object.assign({}, w, { exercises: llParseJsonSafe_(w.exercisesJson, []) });
  });
  const workoutPlan = llReadRows_(ss, 'WorkoutPlan').map(function (p) {
    return Object.assign({}, p, { exercises: llParseJsonSafe_(p.exercisesJson, []) });
  });
  const socialAll = llFormatSocial_(llReadRows_(ss, 'SocialRadar'));
  const socialDue = socialAll
    .filter(function (c) { return c.due; })
    .sort(function (a, b) { return b.overdueDays - a.overdueDays; });
  const selfCareRecent = llReadRows_(ss, 'SelfCareLog').slice(-14).reverse();
  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    timezone: llTz_(),
    healthHistory: healthHistory,
    workoutsRecent: workoutsRecent,
    workoutPlan: workoutPlan,
    socialAll: socialAll,
    socialDue: socialDue,
    selfCareRecent: selfCareRecent,
  };
}

/* ───────────── HTTP GET ───────────── */
function doGet(e) {
  if (!llAuthed_(e, null)) return llJson_({ ok: false, error: 'unauthorized' });
  try {
    const ss = llGetSpreadsheet_();
    const action = String((e && e.parameter && e.parameter.action) || 'snapshot');
    if (action === 'workouts') {
      const list = llReadRows_(ss, 'Workouts').slice(-30).reverse().map(function (w) {
        return Object.assign({}, w, { exercises: llParseJsonSafe_(w.exercisesJson, []) });
      });
      return llJson_({ ok: true, workouts: list });
    }
    if (action === 'plan') {
      const plan = llReadRows_(ss, 'WorkoutPlan').map(function (p) {
        return Object.assign({}, p, { exercises: llParseJsonSafe_(p.exercisesJson, []) });
      });
      return llJson_({ ok: true, workoutPlan: plan });
    }
    if (action === 'social') {
      const all = llFormatSocial_(llReadRows_(ss, 'SocialRadar'));
      const due = all.filter(function (c) { return c.due; }).sort(function (a, b) { return b.overdueDays - a.overdueDays; });
      return llJson_({ ok: true, socialAll: all, socialDue: due });
    }
    if (action === 'selfcare') {
      return llJson_({ ok: true, selfCareRecent: llReadRows_(ss, 'SelfCareLog').slice(-20).reverse() });
    }
    return llJson_(llBuildSnapshot_(ss));
  } catch (err) {
    return llJson_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ───────────── HTTP POST ───────────── */
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return llJson_({ ok: false, error: 'body is not JSON' }); }

  if (!llAuthed_(e, body)) return llJson_({ ok: false, error: 'unauthorized' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = llGetSpreadsheet_();
    const action = String(body.action || '');
    if (action === 'logWorkout') return llJson_(llLogWorkout_(ss, body));
    if (action === 'saveWorkoutPlan') return llJson_(llSaveWorkoutPlan_(ss, body));
    if (action === 'upsertContact') return llJson_(llUpsertContact_(ss, body));
    if (action === 'logSocialCheckin') return llJson_(llLogSocialCheckin_(ss, body));
    if (action === 'logSelfCare') return llJson_(llLogSelfCare_(ss, body));
    if (action === 'archiveHealth') return llJson_(llArchiveHealth_(ss, body));
    return llJson_({ ok: false, error: 'unknown action: ' + action });
  } catch (err) {
    return llJson_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

function llLogWorkout_(ss, b) {
  const sh = llEnsureTab_(ss, 'Workouts');
  const timestamp = b.timestamp ? new Date(b.timestamp).toISOString() : new Date().toISOString();
  const source = String(b.source || 'manual').slice(0, 60);
  const existing = llReadRows_(ss, 'Workouts');
  const dup = existing.some(function (r) {
    return String(r.source || '') === source && String(r.timestamp || '') === timestamp;
  });
  if (dup) return { ok: true, deduplicated: true, timestamp: timestamp, source: source };

  const exercisesJson = b.exercises ? JSON.stringify(b.exercises) : String(b.exercisesJson || '[]');
  sh.appendRow([
    timestamp,
    source,
    String(b.type || 'strength').slice(0, 60),
    String(b.title || 'Workout').slice(0, 120),
    Number(b.durationMin) || 0,
    String(b.muscleGroup || '').slice(0, 120),
    exercisesJson,
    b.rpe !== undefined && b.rpe !== '' ? Number(b.rpe) : '',
    String(b.notes || '').slice(0, 500),
  ]);
  return { ok: true, logged: true, timestamp: timestamp, source: source, title: b.title || 'Workout' };
}

function llSaveWorkoutPlan_(ss, b) {
  const days = Array.isArray(b.days) ? b.days : [];
  if (!days.length || days.length > 7) return { ok: false, error: 'days must be an array of 1-7 workout days' };
  const sh = llEnsureTab_(ss, 'WorkoutPlan');
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) sh.getRange(2, 1, lastRow - 1, LL_TABS.WorkoutPlan.length).clearContent();
  const now = new Date().toISOString();
  const updatedBy = String(b.updatedBy || 'ana-ai').slice(0, 60);
  const rows = days.map(function (d) {
    return [
      String(d.dayOfWeek || '').slice(0, 20),
      String(d.splitName || '').slice(0, 80),
      String(d.focusMuscles || '').slice(0, 120),
      Number(d.targetDurationMin) || 45,
      JSON.stringify(Array.isArray(d.exercises) ? d.exercises : []),
      updatedBy,
      now,
    ];
  });
  sh.getRange(2, 1, rows.length, LL_TABS.WorkoutPlan.length).setValues(rows);
  return { ok: true, savedDays: rows.length, updatedAt: now };
}

function llUpsertContact_(ss, b) {
  const name = String(b.name || '').trim();
  if (!name) return { ok: false, error: 'name is required' };
  const sh = llEnsureTab_(ss, 'SocialRadar');
  const rows = llReadRows_(ss, 'SocialRadar');
  const target = name.toLowerCase();
  const idx = rows.findIndex(function (r) { return String(r.name || '').trim().toLowerCase() === target; });
  const rowVals = [
    name.slice(0, 80),
    String(b.relation || (idx >= 0 ? rows[idx].relation : '')).slice(0, 60),
    Math.max(1, Number(b.cadenceDays) || (idx >= 0 ? Number(rows[idx].cadenceDays) : 14)),
    b.lastContactDate ? String(b.lastContactDate).slice(0, 10) : (idx >= 0 ? rows[idx].lastContactDate : ''),
    String(b.preferredChannel || (idx >= 0 ? rows[idx].preferredChannel : '')).slice(0, 40),
    String(b.notes !== undefined ? b.notes : (idx >= 0 ? rows[idx].notes : '')).slice(0, 300),
  ];
  if (idx >= 0) {
    sh.getRange(idx + 2, 1, 1, LL_TABS.SocialRadar.length).setValues([rowVals]);
    return { ok: true, updated: true, name: name };
  }
  sh.appendRow(rowVals);
  return { ok: true, created: true, name: name };
}

function llLogSocialCheckin_(ss, b) {
  const name = String(b.name || '').trim();
  if (!name) return { ok: false, error: 'name is required' };
  const sh = llEnsureTab_(ss, 'SocialRadar');
  const rows = llReadRows_(ss, 'SocialRadar');
  const date = b.date ? String(b.date).slice(0, 10) : llToday_();
  const target = name.toLowerCase();
  const idx = rows.findIndex(function (r) { return String(r.name || '').trim().toLowerCase() === target; });
  if (idx >= 0) {
    const prevNotes = String(rows[idx].notes || '').trim();
    const extra = b.note ? (date + ': ' + String(b.note).trim()) : '';
    const mergedNotes = [prevNotes, extra].filter(Boolean).join(' | ').slice(-300);
    sh.getRange(idx + 2, 4).setValue(date);
    if (extra) sh.getRange(idx + 2, 6).setValue(mergedNotes);
    return { ok: true, name: rows[idx].name, lastContactDate: date };
  }
  sh.appendRow([name.slice(0, 80), String(b.relation || 'friend').slice(0, 60), Number(b.cadenceDays) || 14, date, '', String(b.note || '').slice(0, 300)]);
  return { ok: true, created: true, name: name, lastContactDate: date };
}

function llLogSelfCare_(ss, b) {
  const sh = llEnsureTab_(ss, 'SelfCareLog');
  const ts = b.timestamp ? new Date(b.timestamp).toISOString() : new Date().toISOString();
  sh.appendRow([
    ts,
    String(b.mode || 'wind-down').slice(0, 40),
    b.mood !== undefined && b.mood !== '' ? String(b.mood).slice(0, 40) : '',
    b.energy !== undefined && b.energy !== '' ? Number(b.energy) : '',
    String(b.reflection || '').slice(0, 600),
    b.windDownDone ? 'yes' : 'no',
  ]);
  return { ok: true, logged: true, timestamp: ts };
}

function llArchiveHealth_(ss, b) {
  const date = String(b.date || llToday_()).slice(0, 10);
  const sh = llEnsureTab_(ss, 'DailyHealth');
  const rows = llReadRows_(ss, 'DailyHealth');
  const idx = rows.findIndex(function (r) { return String(r.date || '').slice(0, 10) === date; });
  const rowVals = [
    date,
    b.sleepMin !== undefined && b.sleepMin !== null ? Number(b.sleepMin) : '',
    b.deepMin !== undefined && b.deepMin !== null ? Number(b.deepMin) : '',
    b.remMin !== undefined && b.remMin !== null ? Number(b.remMin) : '',
    b.restingHr !== undefined && b.restingHr !== null ? Number(b.restingHr) : '',
    b.lowHr !== undefined && b.lowHr !== null ? Number(b.lowHr) : '',
    b.steps !== undefined && b.steps !== null ? Number(b.steps) : '',
    b.readinessScore !== undefined && b.readinessScore !== null ? Number(b.readinessScore) : '',
    String(b.notes || '').slice(0, 300),
  ];
  if (idx >= 0) {
    sh.getRange(idx + 2, 1, 1, LL_TABS.DailyHealth.length).setValues([rowVals]);
    return { ok: true, updated: true, date: date };
  }
  sh.appendRow(rowVals);
  return { ok: true, created: true, date: date };
}

/* ───────────── Run once from the editor ───────────── */
function setupLifeSheet() {
  let ss;
  const existingId = LL_PROPS.getProperty('LIFE_SHEET_ID');
  if (existingId) {
    ss = SpreadsheetApp.openById(existingId);
  } else {
    ss = SpreadsheetApp.create('ANA Life Log');
    LL_PROPS.setProperty('LIFE_SHEET_ID', ss.getId());
  }
  Object.keys(LL_TABS).forEach(function (name) { llEnsureTab_(ss, name); });
  // Remove the default empty "Sheet1" if we created our tabs
  const def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
  Logger.log('ANA Life Log ready! LIFE_SHEET_ID=' + ss.getId() + ' URL=' + ss.getUrl());
  return ss.getUrl();
}

function testLifeLog() {
  const ss = llGetSpreadsheet_();
  Logger.log(JSON.stringify(llBuildSnapshot_(ss), null, 2));
}
