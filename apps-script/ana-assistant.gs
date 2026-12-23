/**
 * ANA Companion — assistant (Google Apps Script web app)
 *
 * Two jobs for the dashboard, both answered as JSON:
 *   { action: "calendar",  from, to, calendars }      → { events, errors }
 *   { action: "breakdown", task, details, minutes }   → { summary, steps: [{ title, minutes, tip }] }
 *
 * The calendar part runs as you, so there is no Google token that expires.
 * The breakdown part asks Claude; the API key stays here and never reaches the browser.
 *
 * Script Properties (Project Settings › Script Properties), never in git:
 *   ASSISTANT_TOKEN    any long random string; the same text goes in the dashboard setup
 *   ANTHROPIC_API_KEY  only for "Break it down" (https://platform.claude.com)
 *   CLAUDE_MODEL       optional, default "claude-opus-5-6"
 *   DAILY_LIMIT        optional, breakdowns per day, default 40
 *
 * Setup: apps-script/README.md
 */

const DEFAULT_MODEL = 'claude-opus-5-6';
const DEFAULT_DAILY_LIMIT = 40;
const MAX_DAYS = 45;

const STEPS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'steps'],
  properties: {
    summary: { type: 'string', description: 'One short sentence: what done looks like' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'minutes', 'tip'],
        properties: {
          title: { type: 'string', description: 'Concrete action starting with a verb, at most 12 words' },
          minutes: { type: 'integer', description: 'Realistic focused time in minutes, 5 to 90' },
          tip: { type: 'string', description: 'How to start, at most 15 words; empty if obvious' },
        },
      },
    },
  },
};

const SYSTEM_PROMPT =
  'You help a researcher with ADHD start and finish tasks. Break the task into small, concrete steps in the order to do them.\n' +
  '- Use 2 to 8 steps. A small task gets few steps.\n' +
  '- The first step is very easy to start and takes 5 to 15 minutes.\n' +
  '- Each step fits in one sitting: 10 to 60 minutes, in multiples of 5. Split anything longer.\n' +
  '- Be honest about time: include setup, reading and checking, not only the best case.\n' +
  '- If a total time is given, make the steps fit it, and say in the summary if it is too tight.\n' +
  '- Do not invent facts, names or deadlines that are not in the task.\n' +
  '- Write in the language of the task.';

/** Opening the /exec link in a browser shows whether the script is live. No data. */
function doGet() {
  return json_({ ok: true, service: 'ANA assistant' });
}

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('ASSISTANT_TOKEN');
    let req;
    try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ error: 'bad request' }); }
    if (!token || !req || req.token !== token) return json_({ error: 'unauthorized' });
    if (req.action === 'calendar') return json_(calendar_(req));
    if (req.action === 'breakdown') return json_(breakdown_(req, props));
    return json_({ error: 'unknown action' });
  } catch (err) {
    return json_({ error: String(err && err.message || err) });
  }
}

/* ── Calendar ── */
function calendar_(req) {
  const from = new Date(req.from), to = new Date(req.to);
  if (isNaN(from) || isNaN(to) || to <= from || to - from > MAX_DAYS * 864e5) return { error: 'bad date range' };
  const ids = Array.isArray(req.calendars) && req.calendars.length ? req.calendars.slice(0, 10) : ['primary'];
  const events = [], errors = [];
  ids.forEach(function (id) {
    const cal = id === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(String(id));
    if (!cal) { errors.push('a calendar was not found in this Google account'); return; }
    cal.getEvents(from, to).forEach(function (ev) {
      const allDay = ev.isAllDayEvent();
      events.push({
        summary: ev.getTitle(),
        start: allDay ? { date: day_(ev.getAllDayStartDate()) } : { dateTime: ev.getStartTime().toISOString() },
        end: allDay ? { date: day_(ev.getAllDayEndDate()) } : { dateTime: ev.getEndTime().toISOString() },
      });
    });
  });
  return { events: events, errors: errors };
}

function day_(d) {
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/* ── Claude: break a task into steps ── */
function breakdown_(req, props) {
  const key = props.getProperty('ANTHROPIC_API_KEY');
  if (!key) return { error: 'ANTHROPIC_API_KEY is missing in Script Properties' };
  const task = String(req.task || '').trim().slice(0, 500);
  if (!task) return { error: 'no task given' };
  if (!underDailyLimit_(props)) return { error: 'daily limit reached (DAILY_LIMIT in Script Properties)' };

  const lines = ['Task: ' + task];
  const details = String(req.details || '').trim().slice(0, 4000);
  if (details) lines.push('Details: ' + details);
  const minutes = Math.round(Number(req.minutes));
  if (minutes > 0) lines.push('Total time available: ' + minutes + ' minutes');

  const model = props.getProperty('CLAUDE_MODEL') || DEFAULT_MODEL;
  const headers = { 'x-api-key': key, 'anthropic-version': '2026-10-21' };
  const body = {
    model: model,
    max_tokens: 8000,
    system: SYSTEM_PROMPT,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: STEPS_SCHEMA } },
    messages: [{ role: 'user', content: lines.join('\n') }],
  };
  if (!/haiku/.test(model)) {            // if a safety filter stops the request, another model answers
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';
  }
  return askClaude_(headers, body);
}

function askClaude_(headers, body) {
  let last = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) Utilities.sleep(2500);
    const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method: 'post', contentType: 'application/json', headers: headers,
      payload: JSON.stringify(body), muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    let data = {};
    try { data = JSON.parse(res.getContentText()); } catch (err) { /* handled below */ }

    if (code !== 200) {
      last = 'Claude ' + code + ': ' + String(data.error && data.error.message || 'no details').slice(0, 200);
      if (code === 429 || code >= 500) continue;
      return { error: last };
    }
    if (data.stop_reason === 'refusal') return { error: 'Claude declined this task' };
    if (data.stop_reason !== 'end_turn') { last = 'Claude gave an incomplete answer (' + data.stop_reason + ')'; continue; }
    try {
      const texts = data.content.filter(function (b) { return b.type === 'text'; });
      const out = JSON.parse(texts[texts.length - 1].text);
      const steps = out.steps.slice(0, 12).map(function (s) {
        return { title: String(s.title).slice(0, 200), minutes: Math.min(180, Math.max(5, Math.round(s.minutes))), tip: String(s.tip || '').slice(0, 200) };
      });
      if (steps.length) return { summary: String(out.summary || ''), steps: steps };
      last = 'Claude returned no steps';
    } catch (err) { last = 'Claude gave an unreadable answer'; }
  }
  return { error: last };
}

/** Keeps a leaked token or a stuck button from running up the bill. */
function underDailyLimit_(props) {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const today = day_(new Date());
    const used = JSON.parse(props.getProperty('USAGE') || '{}');
    const n = used.day === today ? used.n : 0;
    if (n >= (Number(props.getProperty('DAILY_LIMIT')) || DEFAULT_DAILY_LIMIT)) return false;
    props.setProperty('USAGE', JSON.stringify({ day: today, n: n + 1 }));
    return true;
  } finally { lock.releaseLock(); }
}

/** Run once from the editor (▶ Run) so Google asks for the permissions, and to check the setup. */
function testSetup() {
  const props = PropertiesService.getScriptProperties();
  const now = new Date();
  const cal = calendar_({ from: now.toISOString(), to: new Date(now.getTime() + 7 * 864e5).toISOString() });
  UrlFetchApp.fetch('https://api.anthropic.com/', { muteHttpExceptions: true });   // asks for the web permission, costs nothing
  console.log('Calendar: ' + cal.events.length + ' events in the next 7 days');
  console.log('ASSISTANT_TOKEN: ' + (props.getProperty('ASSISTANT_TOKEN') ? 'saved' : 'MISSING'));
  console.log('ANTHROPIC_API_KEY: ' + (props.getProperty('ANTHROPIC_API_KEY') ? 'saved' : 'missing (only needed for Break it down)'));
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
