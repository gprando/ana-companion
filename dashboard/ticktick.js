/* ANA Companion — shared TickTick Open API helper (used by wake-up.html, focus.html, evening.html)
   Always targets https://api.ticktick.com/open/v1 so pages stay in sync. */
(function () {
  const BASE = 'https://api.ticktick.com/open/v1';
  let cachedInboxId = null;

  function token() {
    return (typeof ANA_CONFIG !== 'undefined' && ANA_CONFIG.ticktick?.accessToken)
      || window.localStorage.getItem('ana_ticktick_token')
      || '';
  }

  async function request(path, opts = {}) {
    const tok = token();
    if (!tok) throw new Error('TickTick token is missing');
    const r = await fetch(BASE + path, {
      cache: 'no-store',
      ...opts,
      headers: {
        Authorization: `Bearer ${tok}`,
        'Content-Type': 'application/json',
        ...(opts.headers || {}),
      },
    });
    if (!r.ok) throw new Error(`TickTick ${path} → ${r.status}`);
    const txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  }

  async function projects() {
    return (await request('/project')) || [];
  }

  async function inboxId() {
    if (cachedInboxId) return cachedInboxId;
    const d = await request('/project/inbox/data').catch(() => null);
    cachedInboxId = d?.project?.id || d?.tasks?.[0]?.projectId || 'inbox';
    return cachedInboxId;
  }

  async function allTasks(maxProjects = 12) {
    const projs = await projects();
    const out = [];
    for (const p of projs.slice(0, maxProjects)) {
      try {
        const pd = await request(`/project/${p.id}/data`);
        (pd?.tasks || []).forEach(t => out.push({ ...t, projectId: t.projectId || p.id, projectName: p.name }));
      } catch { /* skip unreadable project */ }
    }
    return out;
  }

  async function addTask({ title, content = '', priority = 0, tags = [], dueDate, projectId }) {
    const pid = projectId || (await inboxId());
    const body = { projectId: pid, title: String(title || '').slice(0, 200), content, priority, tags };
    if (dueDate) body.dueDate = dueDate;
    return request('/task', { method: 'POST', body: JSON.stringify(body) });
  }

  async function completeTask(projectId, taskId) {
    return request(`/project/${projectId}/task/${taskId}/complete`, { method: 'POST' });
  }

  window.ANA_TT = { BASE, token, request, projects, inboxId, allTasks, addTask, completeTask };
})();
