/* ══════════════════════════════════════════════
   LIGHTS — Govee lamps via Govee OpenAPI (v2)
   Docs: https://developer.govee.com/reference/control-you-devices

   Needs one of (saved by setup.html):
     ana_govee_key    — Govee API key (Govee Home app → Profile → Settings → Apply for API Key)
     ana_govee_proxy  — optional relay URL (see dashboard/govee-relay/worker.js).
                        Use it if the browser blocks direct calls to Govee (CORS).

   Renders into an element with id="lights-card-body".
══════════════════════════════════════════════ */
(function () {
  const GOVEE_BASE   = 'https://openapi.api.govee.com';
  const DEVICES_TTL  = 6 * 60 * 60 * 1000;   // cache the device list for 6 h
  const STATE_EVERY  = 5 * 60 * 1000;        // refresh on/off state every 5 min
  const ls = window.localStorage;

  const key   = () => (ls.getItem('ana_govee_key')   || '').trim();
  const proxy = () => (ls.getItem('ana_govee_proxy') || '').trim().replace(/\/+$/, '');
  const base  = () => proxy() || GOVEE_BASE;

  let devices = [];          // [{sku, device, name, caps, on, brightness, online}]

  /* ── API ─────────────────────────────────────── */
  async function govee(path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (key()) headers['Govee-API-Key'] = key();
    const res = await fetch(base() + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) throw new Error('Govee rate limit, try again in a minute');
    if (res.status === 401) throw new Error('Govee API key not accepted');
    const data = await res.json();
    if (data.code && data.code !== 200) throw new Error(data.msg || data.message || ('Govee error ' + data.code));
    return data;
  }

  const reqId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

  async function loadDevices(force) {
    const cached = JSON.parse(ls.getItem('ana_govee_devices') || 'null');
    if (!force && cached && Date.now() - cached.at < DEVICES_TTL) return cached.list;
    const data = await govee('/router/api/v1/user/devices');
    const list = (data.data || [])
      .filter(d => (d.capabilities || []).some(c => c.instance === 'powerSwitch'))
      .map(d => ({
        sku: d.sku, device: d.device,
        name: d.deviceName || d.sku,
        type: d.type || '',
        caps: d.capabilities || [],
      }));
    ls.setItem('ana_govee_devices', JSON.stringify({ at: Date.now(), list }));
    return list;
  }

  async function loadState(d) {
    try {
      const data = await govee('/router/api/v1/device/state',
        { requestId: reqId(), payload: { sku: d.sku, device: d.device } });
      for (const c of (data.payload && data.payload.capabilities) || []) {
        const v = c.state && c.state.value;
        if (c.instance === 'powerSwitch') d.on = v === 1;
        if (c.instance === 'brightness')  d.brightness = v;
        if (c.instance === 'online')      d.online = v !== false;
      }
    } catch { /* keep last known state */ }
  }

  async function control(d, type, instance, value) {
    await govee('/router/api/v1/device/control', {
      requestId: reqId(),
      payload: { sku: d.sku, device: d.device, capability: { type, instance, value } },
    });
  }

  /* ── Capability helpers ──────────────────────── */
  const cap = (d, instance) => d.caps.find(c => c.instance === instance);
  const musicCap = d => d.caps.find(c => c.type === 'devices.capabilities.music_setting');

  // Music modes the lamp offers, as [{name, value}]
  function musicModes(d) {
    const mc = musicCap(d);
    if (!mc || !mc.parameters) return [];
    const fields = mc.parameters.fields || [];
    const mf = fields.find(f => f.fieldName === 'musicMode');
    return (mf && mf.options) || mc.parameters.options || [];
  }

  /* ── Rendering ───────────────────────────────── */
  const el = () => document.getElementById('lights-card-body');

  function message(html) {
    const body = el(); if (body) body.innerHTML = `<div class="lights-msg">${html}</div>`;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, ch => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[ch]));
  }

  function render() {
    const body = el(); if (!body) return;
    if (!devices.length) { message('No Govee lamps found on this account.'); return; }

    const anyOn = devices.some(d => d.on);
    body.innerHTML = `
      <div class="lights-all">
        <button class="light-btn" data-all="1">All on</button>
        <button class="light-btn" data-all="0">All off</button>
      </div>
      <ul class="lights-list">
        ${devices.map((d, i) => {
          const modes = musicModes(d);
          const hasBri = !!cap(d, 'brightness');
          return `
          <li class="light ${d.on ? 'on' : ''} ${d.online === false ? 'offline' : ''}" data-i="${i}">
            <button class="light-toggle" data-act="toggle" title="On / off">${d.on ? '💡' : '⚪'}</button>
            <div class="light-name">${esc(d.name)}${d.online === false ? ' <span class="light-off">offline</span>' : ''}</div>
            <div class="light-ctrls">
            ${hasBri ? `
              <button class="light-btn small" data-act="dim">−</button>
              <span class="light-bri">${d.brightness != null ? d.brightness + '%' : '—'}</span>
              <button class="light-btn small" data-act="bright">+</button>` : ''}
            ${modes.length ? `
              <select class="light-music" data-act="music" title="Music mode">
                <option value="">🎵 Music</option>
                ${modes.map(m => `<option value="${esc(m.value)}">${esc(m.name)}</option>`).join('')}
              </select>` : ''}
            </div>
          </li>`;
        }).join('')}
      </ul>`;
    body.dataset.anyOn = anyOn ? '1' : '0';
  }

  function flash(text) {
    const s = document.getElementById('lights-status');
    if (!s) return;
    s.textContent = text;
    clearTimeout(flash.t);
    flash.t = setTimeout(() => { s.textContent = ''; }, 4000);
  }

  /* ── Actions ─────────────────────────────────── */
  async function setPower(d, on) {
    await control(d, 'devices.capabilities.on_off', 'powerSwitch', on ? 1 : 0);
    d.on = on;
  }

  async function onClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    try {
      if (btn.dataset.all) {
        const on = btn.dataset.all === '1';
        await Promise.all(devices.map(d => setPower(d, on).catch(() => {})));
        flash(on ? 'All lamps on' : 'All lamps off');
        render();
        return;
      }
      const li = btn.closest('.light'); if (!li) return;
      const d = devices[+li.dataset.i];
      const act = btn.dataset.act;
      if (act === 'toggle') await setPower(d, !d.on);
      if (act === 'dim' || act === 'bright') {
        const cur = d.brightness != null ? d.brightness : 50;
        const next = Math.max(1, Math.min(100, cur + (act === 'bright' ? 20 : -20)));
        await control(d, 'devices.capabilities.range', 'brightness', next);
        d.brightness = next; d.on = true;
      }
      render();
    } catch (err) { flash(err.message); }
  }

  async function onChange(e) {
    const sel = e.target.closest('select.light-music');
    if (!sel || sel.value === '') return;
    const d = devices[+sel.closest('.light').dataset.i];
    const mc = musicCap(d);
    try {
      await control(d, mc.type, mc.instance || 'musicMode',
        { musicMode: Number(sel.value), sensitivity: 100, autoColor: 1 });
      d.on = true;
      flash('🎵 ' + sel.options[sel.selectedIndex].text + ' on ' + d.name);
      render();
    } catch (err) { flash(err.message); }
  }

  /* ── Start ───────────────────────────────────── */
  async function refreshStates() {
    await Promise.all(devices.map(loadState));
    render();
  }

  async function start() {
    const body = el(); if (!body) return;
    if (!key() && !proxy()) {
      message('Add your Govee API key in <a href="setup.html">setup</a> to control your lamps.');
      return;
    }
    if (!body.dataset.wired) {
      body.addEventListener('click', onClick);
      body.addEventListener('change', onChange);
      body.dataset.wired = '1';
    }
    try {
      devices = await loadDevices(false);
      render();
      await refreshStates();
      setInterval(refreshStates, STATE_EVERY);
    } catch (err) {
      // A TypeError from fetch with no response almost always means the browser blocked it (CORS).
      if (err instanceof TypeError && !proxy()) {
        message('The browser blocked the call to Govee. Add a relay URL in <a href="setup.html">setup</a> (see dashboard/govee-relay/README.md).');
      } else {
        message('Lamps unavailable: ' + esc(err.message));
      }
    }
  }

  window.ANA_LIGHTS = { start, reload: () => { ls.removeItem('ana_govee_devices'); return start(); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
