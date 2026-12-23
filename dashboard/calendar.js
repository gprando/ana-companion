/* ANA Companion — Google Calendar reader, shared by wake-up.html and focus.html

   Two ways in, tried in this order:
   1. Your Email briefing Apps Script (apps-script/gmail-briefing.gs), which can also read the calendar.
      It runs as you, so nothing expires. Keys: ana_gmail_script_url / ana_gmail_token
   2. The older Google client ID + secret + refresh token from setup.html. Google ends that token
      after 7 days while the Google Cloud app is in "Testing".

   ANA_CAL.events(from, to) → { events, problem }
     events:  Google-style items { summary, start: { dateTime | date }, end }
     problem: '' or a sentence that says what is wrong, to show on the card */
(function () {
  const ls = window.localStorage;
  const configuredCalendarIds = () => (ls.getItem('ana_calendar_ids') || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const google = () => (typeof ANA_CONFIG !== 'undefined' && ANA_CONFIG.google) || {};

  /* ── Apps Script ── */
  const scriptReady = () => !!(ls.getItem('ana_gmail_script_url') && ls.getItem('ana_gmail_token'));

  async function viaScript(from, to) {
    let raw;
    try {
      const u = new URL(ls.getItem('ana_gmail_script_url'));
      const params = {
        token: ls.getItem('ana_gmail_token'), action: 'calendar',
        from: from.toISOString(), to: to.toISOString(),
      };
      const ids = configuredCalendarIds();
      if (ids.length) params.calendars = ids.join(',');
      u.search = new URLSearchParams(params);
      raw = await (await fetch(u, { signal: AbortSignal.timeout(30000) })).text();
    } catch (e) {
      throw new Error(e.name === 'TimeoutError' ? 'the Email briefing script took too long' : 'the Email briefing script could not be reached');
    }
    let d;
    try { d = JSON.parse(raw); }
    catch { throw new Error('the Email briefing script is not allowed to read the calendar yet (run testCalendar in Apps Script)'); }
    if (d.error === 'unauthorized') throw new Error('the Email briefing token does not match DASHBOARD_TOKEN');
    if (d.error) throw new Error(d.error);
    if (!Array.isArray(d.events)) throw new Error('the Email briefing script needs its new version to read the calendar');
    return { events: d.events, problem: (d.errors || [])[0] || '' };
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
    const ids = configuredCalendarIds();
    const list = ids.length ? ids : ['primary'];
    const got = await Promise.allSettled(list.map(id => oneCalendar(id, from, to)));
    return {
      events: got.flatMap(g => g.status === 'fulfilled' ? g.value : []),
      problem: got.find(g => g.status === 'rejected')?.reason.message || '',
    };
  }

  async function events(from, to) {
    const signIn = !!(google().accessToken || google().refreshToken);
    let problem = '';
    if (scriptReady()) {
      try { return await viaScript(from, to); }
      catch (e) { problem = e.message; }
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

  window.ANA_CAL = { events, viaScript, scriptReady, start, end, allDay, onDay, sort };
})();
