/* ANA Companion — Google Calendar reader, shared by wake-up.html, focus.html and capture.js

   Two ways in, tried in this order:
   1. The ANA assistant Apps Script (apps-script/ana-assistant.gs). It runs as you, so nothing expires.
      Keys: ana_assistant_url / ana_assistant_token
   2. The older Google client ID + secret + refresh token from setup.html. Google ends that token
      after 7 days while the Google Cloud app is in "Testing".

   ANA_CAL.events(from, to) → { events, problem }
     events:  Google-style items { summary, start: { dateTime | date }, end }
     problem: '' or a sentence that says what is wrong, to show on the card */
(function () {
  const ls = window.localStorage;
  const CALENDARS = [
    'profgabiprando@gmail.com',
    'uvart9flrktnnp77fh2k1lfns8rcm7nv@import.calendar.google.com',
  ];
  const google = () => (typeof ANA_CONFIG !== 'undefined' && ANA_CONFIG.google) || {};

  /* ── Assistant script (also used by capture.js) ── */
  const assistantReady = () => !!(ls.getItem('ana_assistant_url') && ls.getItem('ana_assistant_token'));

  async function assistant(action, params, timeoutMs) {
    let raw;
    try {
      // A plain-text body keeps this a "simple" request; Apps Script cannot answer a CORS preflight.
      const res = await fetch(ls.getItem('ana_assistant_url'), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...params, action, token: ls.getItem('ana_assistant_token') }),
        signal: AbortSignal.timeout(timeoutMs || 30000),
      });
      raw = await res.text();
    } catch (e) {
      throw new Error(e.name === 'TimeoutError' ? 'the ANA assistant script took too long' : 'the ANA assistant script could not be reached');
    }
    let d;
    try { d = JSON.parse(raw); }
    catch { throw new Error('the ANA assistant script returned a web page (deploy it with access "Anyone" and use the /exec link)'); }
    if (d.error === 'unauthorized') throw new Error('the assistant token does not match ASSISTANT_TOKEN in Script Properties');
    if (d.error) throw new Error(d.error);
    return d;
  }

  /* ── Google sign-in with a refresh token ── */
  let refreshing = null;
  function refresh() {
    refreshing ||= doRefresh().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function doRefresh() {
    const cfg = google();
    if (!cfg.refreshToken) throw new Error('the Google sign-in has expired and no refresh token is saved');
    let d;
    try {
      const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          client_id: cfg.clientId, client_secret: cfg.clientSecret,
          refresh_token: cfg.refreshToken, grant_type: 'refresh_token',
        }),
      });
      d = await r.json();
    } catch { throw new Error('Google could not be reached'); }
    if (!d.access_token) {
      throw new Error({
        invalid_grant: 'the Google sign-in has expired or was revoked',
        invalid_client: 'the Google client ID or secret is wrong',
        unauthorized_client: 'the Google refresh token belongs to another client ID',
      }[d.error] || 'Google refused the sign-in (' + (d.error || 'unknown reason') + ')');
    }
    cfg.accessToken = d.access_token;
    if (window._persistGoogleToken) window._persistGoogleToken(d.access_token);
  }

  async function oneCalendar(id, from, to) {
    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events`
      + `?timeMin=${from.toISOString()}&timeMax=${to.toISOString()}&singleEvents=true&orderBy=startTime&maxResults=250`;
    const get = () => fetch(url, { headers: { Authorization: `Bearer ${google().accessToken}` } })
      .catch(() => { throw new Error('Google could not be reached'); });
    if (!google().accessToken) await refresh();
    let r = await get();
    if (r.status === 401) { await refresh(); r = await get(); }
    if (r.status === 403) throw new Error('Google refused access (is the Calendar API on, with calendar permission?)');
    if (r.status === 404) throw new Error('one calendar was not found in this Google account');
    if (!r.ok) throw new Error('Google Calendar answered with error ' + r.status);
    return (await r.json()).items ?? [];
  }

  async function viaSignIn(from, to) {
    const got = await Promise.allSettled(CALENDARS.map(id => oneCalendar(id, from, to)));
    return {
      events: got.flatMap(g => g.status === 'fulfilled' ? g.value : []),
      problem: got.find(g => g.status === 'rejected')?.reason.message || '',
    };
  }

  async function events(from, to) {
    const signIn = !!(google().accessToken || google().refreshToken);
    let problem = '';
    if (assistantReady()) {
      try {
        const d = await assistant('calendar', { from: from.toISOString(), to: to.toISOString(), calendars: CALENDARS });
        return { events: d.events || [], problem: (d.errors || [])[0] || '' };
      } catch (e) { problem = e.message; }
    }
    if (signIn) {
      const r = await viaSignIn(from, to);
      return problem && r.problem ? { ...r, problem } : r;
    }
    return { events: [], problem: problem || 'Google Calendar is not connected on this device' };
  }

  /* ── Event times: all-day dates are local days, and their end day is not included ── */
  const start = ev => new Date(ev.start?.dateTime ?? ev.start?.date + 'T00:00:00');
  const end = ev => new Date(ev.end?.dateTime ?? (ev.end?.date ? ev.end.date + 'T00:00:00' : start(ev)));
  const allDay = ev => !ev.start?.dateTime;
  function onDay(ev, day) {
    const next = new Date(day); next.setDate(day.getDate() + 1);
    const s = start(ev), e = end(ev);
    return s < next && (e > day || (+s === +e && s >= day));
  }
  const sort = list => list.sort((a, b) => allDay(b) - allDay(a) || start(a) - start(b));

  window.ANA_CAL = { CALENDARS, events, start, end, allDay, onDay, sort, assistant, assistantReady };
})();
