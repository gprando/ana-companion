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
    body.innerHTML = `<ul class="lights-list">${devices.map((d, i) => `
      <li class="light ${d.on ? 'on' : ''} ${d.online ? '' : 'offline'}" data-i="${i}">
        <button class="light-toggle" title="On / off">${d.on ? (d.kind === 'socket' ? '🔌' : '💡') : '⚪'}</button>
        <div class="light-name">${esc(d.name)}${d.online ? '' : ' <span class="light-off">offline</span>'}</div>
        ${d.color && window.ANA_SWATCH_ROW ? window.ANA_SWATCH_ROW() : ''}
      </li>`).join('')}</ul>`;
  }

  async function load() {
    try { devices = await relay('/devices'); render(); }
    catch (err) { const b = el(); if (b) b.innerHTML = `<div class="lights-msg">Deltaco unavailable: ${esc(err.message)}</div>`; }
  }

  async function onClick(e) {
    const sw = e.target.closest('.swatch');
    if (sw) {
      const d = devices[+sw.closest('.light').dataset.i];
      const c = (window.ANA_SWATCHES || []).find(x => x.key === sw.dataset.c);
      if (!c) return;
      try {
        await relay('/devices/' + encodeURIComponent(d.id), c.kelvin ? { kelvin: c.kelvin } : { color: '#' + c.rgb.toString(16).padStart(6, '0') });
        d.on = true; render();
        status(d.name + ': ' + c.label);
      } catch (err) { status(err.message); }
      return;
    }
    const btn = e.target.closest('.light-toggle'); if (!btn) return;
    const d = devices[+btn.closest('.light').dataset.i];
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
    load();
    setInterval(load, REFRESH);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
