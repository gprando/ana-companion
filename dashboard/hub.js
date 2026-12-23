/* ANA Companion — client helper for the unified ANA Hub Worker (REST API + MCP)
   Keys in localStorage (configured via setup.html):
     ana_hub_url    e.g. https://ana-hub.<yourname>.workers.dev
     ana_hub_token  same value as ANA_API_TOKEN secret on the Worker */
(function () {
  const ls = window.localStorage;
  const url = () => (ls.getItem('ana_hub_url') || '').trim().replace(/\/+$/, '');
  const token = () => (ls.getItem('ana_hub_token') || '').trim();
  const ready = () => Boolean(url() && token());

  async function call(path, opts = {}) {
    if (!ready()) throw new Error('ANA Hub is not connected yet (set URL + token in setup.html)');
    const res = await fetch(url() + path, {
      ...opts,
      headers: {
        Authorization: `Bearer ${token()}`,
        'Content-Type': 'application/json',
        ...(opts.headers || {}),
      },
      signal: opts.signal || AbortSignal.timeout(45000),
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch {
      throw new Error(`ANA Hub returned HTTP ${res.status}`);
    }
    if (res.status === 401) throw new Error('ANA Hub token does not match ANA_API_TOKEN');
    if (!res.ok) throw new Error(data?.error || `ANA Hub error HTTP ${res.status}`);
    return data;
  }

  window.ANA_HUB = {
    url,
    ready,
    call,
    getContext: () => call('/api/context'),
    getDailyPlan: (prefs = {}) => call('/api/plan/today', { method: 'POST', body: JSON.stringify(prefs) }),
    applyPlan: blocks => call('/api/plan/apply', { method: 'POST', body: JSON.stringify({ blocks }) }),
    getMode: () => call('/api/mode'),
    setMode: (mode, applyLights = true) => call('/api/mode', { method: 'POST', body: JSON.stringify({ mode, applyLights }) }),
    getWorkoutRoutine: () => call('/api/workouts/routine'),
    buildWorkoutRoutine: (goals = {}) => call('/api/workouts/routine', { method: 'POST', body: JSON.stringify(goals) }),
    getLyftaWorkouts: () => call('/api/lyfta/workouts'),
    pushRoutineToLyfta: payload => call('/api/lyfta/push', { method: 'POST', body: JSON.stringify(payload) }),
    logWorkout: payload => call('/api/workouts/log', { method: 'POST', body: JSON.stringify(payload) }),
    getSocial: () => call('/api/social'),
    logSocialCheckin: payload => call('/api/social/checkin', { method: 'POST', body: JSON.stringify(payload) }),
    upsertContact: payload => call('/api/social/contact', { method: 'POST', body: JSON.stringify(payload) }),
    logSelfCare: payload => call('/api/selfcare', { method: 'POST', body: JSON.stringify(payload) }),
    organizeNotes: payload => call('/api/notes/organize', { method: 'POST', body: JSON.stringify(payload) }),
    draftEmail: payload => call('/api/email/draft', { method: 'POST', body: JSON.stringify(payload) }),
  };
})();
