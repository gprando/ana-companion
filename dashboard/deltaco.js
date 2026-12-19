/* ══════════════════════════════════════════════
   DELTACO (Tuya / Smart Life) — lamps and sockets
   Talks to your Tuya relay (dashboard/tuya-relay/worker.js).
   Needs (saved by setup.html):
     ana_tuya_url    relay URL, e.g. https://ana-tuya.yourname.workers.dev
     ana_tuya_token  the relay's DASH_TOKEN
   Renders into id="deltaco-card-body".
══════════════════════════════════════════════ */
(function () {
  const ls = window.localStorage;
  const REFRESH = 5 * 60 * 1000;
  const url   = () => (ls.getItem('ana_tuya_url') || '').trim().replace(/\/+$/, '');
  const token = () => (ls.getItem('ana_tuya_token') || '').trim();
  let devices = [];
  const openColour = new Set();
  const COLOURS = [
    ['Red', '#ff0000'], ['Orange', '#ff7a00'], ['Yellow', '#ffd200'], ['Green', '#00e060'],
    ['Cyan', '#00d4ff'], ['Blue', '#0040ff'], ['Purple', '#8a2be2'], ['Pink', '#ff3d9a'],
  ];
  const WHITES = [['Warm white', 'warm', '#ffb46b'], ['Cool white', 'cool', '#e6eeff']];

  const el = () => document.getElementById('deltaco-card-body');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function relay(path, body) {
    let res;
    try {
      res = await fetch(url() + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', 'X-Ana-Token': token() },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Error('Tuya relay unreachable — check the URL in setup'); }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch {
      throw new Error('The Tuya relay URL answered with a web page (HTTP ' + res.status + '), check it in setup');
    }
    if (!res.ok || data.error) throw new Error(data.error || ('Relay error ' + res.status));
    return data;
  }

  function status(text) {
    const s = document.getElementById('deltaco-status');
    if (!s) return;
    s.textContent = text;
    clearTimeout(status.t);
    status.t = setTimeout(() => { s.textContent = ''; }, 5000);
  }

  function render() {
    const body = el(); if (!body) return;
    if (!devices.length) { body.innerHTML = '<div class="lights-msg">No Deltaco devices found in your Smart Life account.</div>'; return; }
    body.innerHTML = `<ul class="lights-list">${devices.map((d, i) => {
      const can = d.colour || d.white;
      const open = can && openColour.has(d.id);
      return `
      <li class="light ${d.on ? 'on' : ''} ${d.online ? '' : 'offline'}" data-i="${i}">
        <button class="light-toggle" title="On / off">${d.on ? (d.kind === 'socket' ? '🔌' : '💡') : '⚪'}</button>
        <div class="light-name">${esc(d.name)}${d.online ? '' : ' <span class="light-off">offline</span>'}</div>
        ${can ? `<div class="light-ctrls"><button class="light-btn small light-colour-btn ${open ? 'active' : ''}" data-act="colour" title="Colour">🎨<span class="eink-label"> Colour</span></button></div>` : ''}
        ${open ? colourRow(d) : ''}
      </li>`; }).join('')}</ul>`;
  }

  function colourRow(d) {
    const dot = (name, css, attrs, always) => `<button class="light-swatch" ${attrs} title="${name}" aria-label="${name}">
        <span class="sw-dot" style="background:${css}"></span><span class="sw-name ${always ? 'sw-name-always' : ''}">${always || name}</span></button>`;
    return `<div class="light-colours">
      ${d.colour ? COLOURS.map(([n, c]) => dot(n, c, `data-colour="${c}"`)).join('') : ''}
      ${d.white ? WHITES.map(([n, w, c]) => dot(n, c, `data-white="${w}"`, n.replace(' white', ''))).join('') : ''}
      ${d.colour ? `<label class="light-swatch custom" title="Any colour">
        <input type="color" class="light-picker" value="#ffb46b"><span class="sw-name sw-name-always">More…</span></label>` : ''}
    </div>`;
  }

  async function load() {
    try { devices = await relay('/devices'); render(); }
    catch (err) { const b = el(); if (b) b.innerHTML = `<div class="lights-msg">Deltaco unavailable: ${esc(err.message)}</div>`; }
  }

  async function paint(d, body, label) {
    try {
      await relay('/devices/' + encodeURIComponent(d.id), body);
      d.on = true; render();
      status('🎨 ' + d.name + ': ' + label);
    } catch (err) { status(err.message); }
  }

  async function onChange(e) {
    if (!e.target.classList.contains('light-picker')) return;
    const d = devices[+e.target.closest('.light').dataset.i];
    paint(d, { colour: e.target.value }, e.target.value);
  }

  async function onClick(e) {
    const li = e.target.closest('.light'); if (!li) return;
    const d = devices[+li.dataset.i];
    if (e.target.closest('[data-act="colour"]')) {
      if (openColour.has(d.id)) openColour.delete(d.id); else openColour.add(d.id);
      render(); return;
    }
    const sw = e.target.closest('button.light-swatch');
    if (sw) {
      return paint(d, sw.dataset.colour ? { colour: sw.dataset.colour } : { white: sw.dataset.white }, sw.title);
    }
    const btn = e.target.closest('.light-toggle'); if (!btn) return;
    try {
      await relay('/devices/' + encodeURIComponent(d.id), { on: !d.on });
      d.on = !d.on; render();
      status(d.name + (d.on ? ' on' : ' off'));
    } catch (err) { status(err.message); }
  }

  function start() {
    const body = el(); if (!body) return;
    if (!url() || !token()) {
      const card = body.closest('.card');
      if (card) card.style.display = 'none';      // hide until set up
      return;
    }
    body.addEventListener('click', onClick);
    body.addEventListener('change', onChange);
    load();
    setInterval(load, REFRESH);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
