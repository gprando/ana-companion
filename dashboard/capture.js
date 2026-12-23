/* ANA Companion — "✏️ Note / task" window (wake-up.html and focus.html)

   - Task: goes to TickTick with the token already saved in setup.html.
   - Break it down: Claude (through apps-script/ana-assistant.gs, which holds the API key) proposes
     steps and minutes. The times are worked out here, in the free gaps between Google Calendar events
     and TickTick tasks that have a time, so two things are never planned on top of each other.
     Nothing reaches TickTick before the send button is pressed.
   - Note: free text, saved on this device while typing (ana_note); can be sent to TickTick too.

   Needs calendar.js (ANA_CAL) and ANA_CONFIG. */
(function () {
  const ls = window.localStorage;
  const TT = 'https://api.ticktick.com/open/v1';
  const DAYS_AHEAD = 13;          // TickTick lists at most 14 days at a time
  const BREAK_MIN = 5;            // pause between two steps
  const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Stockholm';

  const pad = n => String(n).padStart(2, '0');
  const dayStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const localStr = d => `${dayStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const ttDay = d => d.toISOString().replace(/\.\d{3}Z$/, '+0000');
  const addMin = (d, m) => new Date(+d + m * 60000);
  const escH = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const $ = id => document.getElementById(id);

  /* ── TickTick ── */
  const token = () => (typeof ANA_CONFIG !== 'undefined' && ANA_CONFIG.ticktick?.accessToken) || '';
  async function tick(path, body) {
    if (!token()) throw new Error('TickTick is not connected on this device. Add the token in setup');
    let r;
    try {
      r = await fetch(TT + path, {
        method: body ? 'POST' : 'GET', cache: 'no-store',
        headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Error('TickTick could not be reached'); }
    if (r.status === 401) throw new Error('TickTick refused the token. Paste a new one in setup');
    if (!r.ok) throw new Error('TickTick answered with error ' + r.status);
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  }
  let inboxId = '';
  async function listId() {
    if ($('cp-list').value) return $('cp-list').value;
    if (!inboxId) {
      const d = await tick('/project/inbox/data');
      inboxId = d?.project?.id || d?.tasks?.[0]?.projectId || 'inbox';
    }
    return inboxId;
  }
  async function loadLists() {
    const sel = $('cp-list');
    if (sel.options.length > 1 || !token()) return;
    try {
      const lists = (await tick('/project') || []).filter(p => !p.closed && p.kind !== 'NOTE');
      sel.insertAdjacentHTML('beforeend', lists.map(p => `<option value="${escH(p.id)}">${escH(p.name)}</option>`).join(''));
    } catch (e) { console.warn(e); }      // Inbox still works
  }
  const timed = (start, minutes) => ({
    startDate: ttDay(start), dueDate: ttDay(addMin(start, minutes)), isAllDay: false, timeZone: TZ, reminders: ['TRIGGER:PT0S'],
  });
  const wholeDay = day => {
    const d = ttDay(new Date(day + 'T00:00:00'));
    return { startDate: d, dueDate: d, isAllDay: true, timeZone: TZ };
  };
  function refreshLists() {
    setTimeout(() => { (window.loadTickTickTasks || window.loadTasks || (() => {}))(); }, 800);
  }

  /* ── Free time ── */
  async function busyTimes(from, to) {
    const [cal, tasks] = await Promise.all([
      ANA_CAL.events(from, to),
      token() ? tick('/task/undone', { startDate: ttDay(from), endDate: ttDay(to) }).then(list => ({ list: list || [] }), e => ({ list: [], problem: e.message }))
              : { list: [] },
    ]);
    const busy = cal.events.filter(ev => !ANA_CAL.allDay(ev)).map(ev => [+ANA_CAL.start(ev), +ANA_CAL.end(ev)]);
    tasks.list.filter(t => !t.isAllDay && (t.startDate || t.dueDate)).forEach(t => {
      const s = +new Date(t.startDate || t.dueDate), e = +new Date(t.dueDate || t.startDate);
      busy.push([s, Math.max(e, s + 30 * 60000)]);          // a task with only a start time counts as 30 min
    });
    return { busy, problem: cal.problem || tasks.problem || '' };
  }

  /* First free start for each step, in order. Returns a Date, or null when nothing fits. */
  function findSlots(minutesList, busy, opt) {
    const now = opt.now || new Date();
    const firstDay = new Date(opt.day + 'T00:00:00');
    const [h1, m1] = opt.from.split(':').map(Number), [h2, m2] = opt.to.split(':').map(Number);
    let cursor = Math.ceil(+now / 300000) * 300000;         // next full 5 minutes
    return minutesList.map(min => {
      for (let i = 0; i <= DAYS_AHEAD; i++) {
        const d = new Date(firstDay); d.setDate(firstDay.getDate() + i);
        if (!opt.weekends && [0, 6].includes(d.getDay())) continue;
        const open = +new Date(d).setHours(h1, m1, 0, 0), close = +new Date(d).setHours(h2, m2, 0, 0);
        let t = Math.max(open, cursor);
        for (let hit; (hit = busy.find(([s, e]) => s < t + min * 60000 && e > t));) t = Math.ceil(hit[1] / 300000) * 300000;
        if (t + min * 60000 <= close) { cursor = t + (min + BREAK_MIN) * 60000; return new Date(t); }
      }
      return null;
    });
  }

  /* ── Window ── */
  function build() {
    const p = (typeof ANA_CONFIG !== 'undefined' && ANA_CONFIG.personal) || {};
    const dlg = document.createElement('dialog');
    dlg.id = 'cp-dialog'; dlg.className = 'cp-dialog';
    dlg.setAttribute('aria-labelledby', 'cp-title');
    dlg.innerHTML = `
      <div class="cp-head"><h2 id="cp-title">Note and task</h2><button type="button" class="cp-btn" data-cp="close">Close</button></div>
      <div class="cp-cols">
        <form class="cp-form" id="cp-form">
          <label>Task <input type="text" id="cp-task" maxlength="200" autocomplete="off" placeholder="What needs doing?"></label>
          <label><span>Details (optional)</span> <textarea id="cp-details" rows="3" maxlength="4000"></textarea></label>
          <div class="cp-row">
            <label>Day <input type="date" id="cp-day"></label>
            <label>Time <input type="time" id="cp-time"></label>
            <label>Priority <select id="cp-prio"><option value="0">None</option><option value="1">Low</option><option value="3">Medium</option><option value="5">High</option></select></label>
            <label>List <select id="cp-list"><option value="">Inbox</option></select></label>
          </div>
          <div class="cp-row">
            <button type="submit" class="cp-btn cp-main" data-cp="add">Add to TickTick</button>
            <button type="button" class="cp-btn" data-cp="split">✨ Break it down</button>
          </div>
          <p class="cp-msg" id="cp-msg" role="status"></p>
        </form>
        <section class="cp-note">
          <label>Quick note <textarea id="cp-note" rows="7" placeholder="Write anything. It is saved on this device while you type."></textarea></label>
          <div class="cp-row">
            <button type="button" class="cp-btn" data-cp="note">Send note to TickTick</button>
            <button type="button" class="cp-btn" data-cp="clear">Clear note</button>
          </div>
          <p class="cp-msg" id="cp-note-msg" role="status"></p>
        </section>
      </div>
      <section class="cp-plan" id="cp-plan" hidden>
        <h3>Steps</h3>
        <p id="cp-summary"></p>
        <ol id="cp-steps"></ol>
        <div class="cp-row">
          <label>Plan from <input type="date" id="cp-from-day"></label>
          <label>Between <input type="time" id="cp-from" value="${escH(ls.getItem('ana_plan_from') || p.workStart || '08:30')}"></label>
          <label>and <input type="time" id="cp-to" value="${escH(ls.getItem('ana_plan_to') || '17:00')}"></label>
          <label class="cp-check"><input type="checkbox" id="cp-weekend"> Weekends too</label>
          <button type="button" class="cp-btn" data-cp="replan">Find times again</button>
        </div>
        <div class="cp-row">
          <button type="button" class="cp-btn cp-main" data-cp="send">Send steps to TickTick</button>
          <label class="cp-check"><input type="checkbox" id="cp-one"> As one task with a checklist</label>
        </div>
        <p class="cp-msg" id="cp-plan-msg" role="status"></p>
      </section>`;
    document.body.appendChild(dlg);

    $('cp-weekend').checked = ls.getItem('ana_plan_weekend') === '1';
    $('cp-note').value = ls.getItem('ana_note') || '';
    $('cp-note').addEventListener('input', e => ls.setItem('ana_note', e.target.value));
    const actions = { close: () => dlg.close(), split, replan, send, note: sendNote, clear: clearNote };
    dlg.addEventListener('click', e => {
      const b = e.target.closest('button[data-cp]');
      if (b && actions[b.dataset.cp]) actions[b.dataset.cp](b);
      const x = e.target.closest('.cp-del');
      if (x) { x.closest('li').remove(); if (!$('cp-steps').children.length) $('cp-plan').hidden = true; }
    });
    $('cp-form').addEventListener('submit', e => { e.preventDefault(); addTask(e.target.querySelector('[data-cp=add]')); });
    return dlg;
  }
  function open() {
    const dlg = $('cp-dialog') || build();
    if (!dlg.open) dlg.showModal();
    loadLists();
    $('cp-task').focus();
  }
  function say(id, text, bad) {
    const el = $(id);
    el.textContent = text; el.classList.toggle('bad', !!bad);
  }
  /* Runs one button's job; the button stays off until it ends, so a second tap cannot send twice */
  async function during(btn, msgId, text, job) {
    if (btn.disabled) return;
    btn.disabled = true; say(msgId, text);
    try { await job(); }
    catch (e) { console.warn(e); say(msgId, e.message + '.', true); }
    finally { btn.disabled = false; }
  }

  /* ── Add one task / the note ── */
  function addTask(btn) {
    const title = $('cp-task').value.trim();
    if (!title) { say('cp-msg', 'Write the task first.', true); $('cp-task').focus(); return; }
    const day = $('cp-day').value || ($('cp-time').value ? dayStr(new Date()) : ''), time = $('cp-time').value;
    return during(btn, 'cp-msg', 'Adding…', async () => {
      await tick('/task', {
        projectId: await listId(), title, content: $('cp-details').value.trim(), priority: +$('cp-prio').value,
        ...(time ? timed(new Date(`${day}T${time}`), 0) : day ? wholeDay(day) : {}),
      });
      ['cp-task', 'cp-details', 'cp-day', 'cp-time'].forEach(id => { $(id).value = ''; });
      $('cp-prio').value = '0';
      say('cp-msg', `Added “${title}” to TickTick.`);
      refreshLists();
    });
  }
  function sendNote(btn) {
    const text = $('cp-note').value.trim();
    if (!text) { say('cp-note-msg', 'The note is empty.', true); return; }
    return during(btn, 'cp-note-msg', 'Sending…', async () => {
      const [first, ...rest] = text.split('\n');
      const long = first.length > 100;
      await tick('/task', {
        projectId: await listId(), title: long ? first.slice(0, 99) + '…' : first,
        content: long ? text : rest.join('\n').trim(),
      });
      say('cp-note-msg', 'Sent to TickTick. The note is still here until you clear it.');
      refreshLists();
    });
  }
  let cleared = '';
  function clearNote(btn) {
    const box = $('cp-note');
    if (cleared && !box.value) { box.value = cleared; cleared = ''; btn.textContent = 'Clear note'; say('cp-note-msg', ''); }
    else if (box.value) { cleared = box.value; box.value = ''; btn.textContent = 'Undo clear'; box.addEventListener('input', () => { cleared = ''; btn.textContent = 'Clear note'; }, { once: true }); }
    ls.setItem('ana_note', box.value);
  }

  /* ── Break it down ── */
  let parent = { title: '', details: '' };
  function split(btn) {
    const title = $('cp-task').value.trim(), details = $('cp-details').value.trim();
    if (!title) { say('cp-msg', 'Write the task first.', true); $('cp-task').focus(); return; }
    if (!ANA_CAL.assistantReady()) { say('cp-msg', 'Connect the ANA assistant in setup first (it holds your Claude API key).', true); return; }
    return during(btn, 'cp-msg', 'Claude is breaking it down. This can take up to a minute…', async () => {
      const plan = await ANA_CAL.assistant('breakdown', { task: title, details }, 120000);
      parent = { title, details };
      $('cp-from-day').value = $('cp-day').value || dayStr(new Date());
      $('cp-summary').textContent = plan.summary || '';
      $('cp-steps').innerHTML = plan.steps.map(s => `
        <li>
          <input type="text" class="cp-s-title" aria-label="Step" maxlength="200" value="${escH(s.title)}">
          <label><input type="number" class="cp-s-min" min="5" max="240" step="5" value="${+s.minutes || 25}"> min</label>
          <input type="datetime-local" class="cp-s-when" aria-label="Start time">
          <button type="button" class="cp-btn cp-del" aria-label="Remove step">✕</button>
          <span class="cp-s-tip">${escH(s.tip)}</span>
        </li>`).join('');
      $('cp-plan').hidden = false;
      say('cp-msg', '');
      $('cp-plan').scrollIntoView({ block: 'start' });
      await fillTimes();
    });
  }
  const rows = () => [...$('cp-steps').children].filter(li => !li.dataset.sent).map(li => ({
    li, title: li.querySelector('.cp-s-title').value.trim(),
    minutes: Math.min(240, Math.max(5, +li.querySelector('.cp-s-min').value || 25)),
    when: li.querySelector('.cp-s-when').value,
    tip: li.querySelector('.cp-s-tip').textContent,
  }));
  async function fillTimes() {
    const opt = { day: $('cp-from-day').value || dayStr(new Date()), from: $('cp-from').value || '08:30', to: $('cp-to').value || '17:00', weekends: $('cp-weekend').checked };
    if (opt.day < dayStr(new Date())) opt.day = $('cp-from-day').value = dayStr(new Date());
    if (opt.from >= opt.to) { say('cp-plan-msg', 'The first time must be earlier than the second.', true); return; }
    ls.setItem('ana_plan_from', opt.from); ls.setItem('ana_plan_to', opt.to); ls.setItem('ana_plan_weekend', opt.weekends ? '1' : '0');
    say('cp-plan-msg', 'Looking for free time…');
    const from = new Date(opt.day + 'T00:00:00'), to = new Date(from);
    to.setDate(to.getDate() + DAYS_AHEAD + 1); to.setSeconds(-1);
    const { busy, problem } = await busyTimes(from, to);
    const list = rows(), slots = findSlots(list.map(r => r.minutes), busy, opt);
    list.forEach((r, i) => { r.li.querySelector('.cp-s-when').value = slots[i] ? localStr(slots[i]) : ''; });
    const total = list.reduce((n, r) => n + r.minutes, 0);
    const missing = slots.filter(s => !s).length;
    say('cp-plan-msg', `About ${total >= 60 ? Math.floor(total / 60) + ' h ' : ''}${total % 60 ? total % 60 + ' min' : ''} in total. You can change any step or time.`
      + (missing ? ` No free time was found for ${missing} step(s).` : '')
      + (problem ? ` These times may clash, because not everything could be read: ${problem}.` : ''), !!(missing || problem));
  }
  function replan(btn) { return during(btn, 'cp-plan-msg', 'Looking for free time…', fillTimes); }

  function send(btn) {
    const list = rows().filter(r => r.title);
    if (!list.length) { say('cp-plan-msg', 'There are no steps left to send.', true); return; }
    return during(btn, 'cp-plan-msg', 'Sending…', async () => {
      const projectId = await listId(), priority = +$('cp-prio').value;
      if ($('cp-one').checked) {
        const last = list.map(r => r.when).filter(Boolean).sort().pop();
        await tick('/task', {
          projectId, priority, title: parent.title, desc: parent.details,
          ...(last ? wholeDay(last.slice(0, 10)) : {}),
          items: list.map((r, i) => ({
            title: `${r.title} (${r.minutes} min)`, sortOrder: i, status: 0,
            ...(r.when ? { startDate: ttDay(new Date(r.when)), isAllDay: false, timeZone: TZ } : {}),
          })),
        });
        list.forEach(markSent);
      } else {
        // One by one: a step that was sent is marked, so pressing the button again after an error sends only the rest
        for (const r of list) {
          await tick('/task', {
            projectId, priority, title: r.title,
            content: [`Part of: ${parent.title}`, `${r.minutes} min`, r.tip].filter(Boolean).join('\n'),
            ...(r.when ? timed(new Date(r.when), r.minutes) : {}),
          });
          markSent(r);
        }
      }
      say('cp-plan-msg', `Sent ${list.length} step(s) to TickTick.`);
      refreshLists();
    });
  }
  function markSent(r) {
    r.li.dataset.sent = '1';
    r.li.querySelectorAll('input').forEach(i => { i.disabled = true; });
    const x = r.li.querySelector('.cp-del');
    x.disabled = true; x.textContent = '✓'; x.setAttribute('aria-label', 'Sent');
  }

  /* ── Button in the page header ── */
  function button() {
    const clock = document.querySelector('.header-right');
    if (!clock || $('cp-open')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'cp-open'; b.className = 'cp-open'; b.textContent = '✏️ Note / task';
    b.addEventListener('click', open);
    clock.before(b);
  }
  button();

  window.ANA_CAPTURE = { open, findSlots };
})();
