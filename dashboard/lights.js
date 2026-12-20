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
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch {
      const where = proxy() ? 'The Relay URL (' + proxy() + ')' : 'Govee';
      throw new Error(where + ' answered with a web page (HTTP ' + res.status + '), not lamp data.' +
        (proxy() ? ' Fix or remove the Relay URL in setup.' : ''));
    }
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
        if (c.instance === 'colorRgb')    d.rgb = typeof v === 'number' ? v : null;
        if (c.instance === 'colorTemperatureK') d.kelvin = v;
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

  /* ── Colours ─────────────────────────────────── */
  // Preset swatches. Names are shown as text on the e-ink view.
  const COLOURS = [
    { name: 'Red',    rgb: 0xFF0000 },
    { name: 'Orange', rgb: 0xFF7A00 },
    { name: 'Yellow', rgb: 0xFFD200 },
    { name: 'Green',  rgb: 0x00E060 },
    { name: 'Cyan',   rgb: 0x00D4FF },
    { name: 'Blue',   rgb: 0x0040FF },
    { name: 'Purple', rgb: 0x8A2BE2 },
    { name: 'Pink',   rgb: 0xFF3D9A },
  ];
  const WHITES = [
    { name: 'Warm white', k: 2700, rgb: 0xFFB46B },
    { name: 'Cool white', k: 6000, rgb: 0xE6EEFF },
  ];
  const hex6 = n => '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
  const hasRgb    = d => !!cap(d, 'colorRgb');
  const hasKelvin = d => !!cap(d, 'colorTemperatureK');
  const openColour = new Set();      // lamps whose colour row is open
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
    const sr = sunriseSettings();
    const byRoutine = window.ANA_ROUTINE && window.ANA_ROUTINE.ownsSunrise();
    body.innerHTML = `
      <div class="sunrise-bar">
        <span>🌅 Sunrise${byRoutine ? ' <small>(set by ⏰ morning routine)</small>' : ''}</span>
        <input type="time" class="sunrise-time" value="${sr.time}" title="Sunrise start">
        <button class="light-btn small ${sr.on ? 'active' : ''}" data-sunrise="toggle">${sr.on ? 'On' : 'Off'}</button>
        <button class="light-btn small" data-sunrise="test" title="2-minute preview">${sunrise.running && sunrise.test ? 'Stop' : 'Test'}</button>
      </div>
      ${catRow()}
      <div class="lights-all">
        <button class="light-btn" data-all="1">All on</button>
        <button class="light-btn" data-all="0">All off</button>
      </div>
      <ul class="lights-list">
        ${devices.map((d, i) => {
          const modes = musicModes(d);
          const hasBri = !!cap(d, 'brightness');
          const canColour = hasRgb(d) || hasKelvin(d);
          const open = openColour.has(d.device);
          const curCss = d.rgb != null ? hex6(d.rgb) : '';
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
            ${canColour ? `
              <button class="light-btn small light-colour-btn ${open ? 'active' : ''}" data-act="colour" title="Colour"
                ${curCss ? `style="border-color:${curCss}"` : ''}>🎨<span class="eink-label"> Colour</span></button>` : ''}
            </div>
            ${canColour && open ? colourRow(d) : ''}
          </li>`;
        }).join('')}
      </ul>`;
    body.dataset.anyOn = anyOn ? '1' : '0';
    renderCatPopup();
  }

  function colourRow(d) {
    const sw = c => `<button class="light-swatch" data-rgb="${c.rgb}" title="${c.name}" aria-label="${c.name}">
        <span class="sw-dot" style="background:${hex6(c.rgb)}"></span><span class="sw-name">${c.name}</span></button>`;
    const wh = c => `<button class="light-swatch white" data-white="${c.k}" data-rgb="${c.rgb}" title="${c.name}">
        <span class="sw-dot" style="background:${hex6(c.rgb)}"></span><span class="sw-name sw-name-always">${c.name.replace(' white', '')}</span></button>`;
    return `
      <div class="light-colours">
        ${hasRgb(d) ? COLOURS.map(sw).join('') : ''}
        ${WHITES.map(wh).join('')}
        ${hasRgb(d) ? `<label class="light-swatch custom" title="Any colour">
          <input type="color" class="light-picker" value="${d.rgb != null ? hex6(d.rgb) : '#ffb46b'}">
          <span class="sw-name sw-name-always">More…</span></label>` : ''}
      </div>`;
  }

  async function setColour(d, rgb) {
    if (!d.on) await setPower(d, true);
    await control(d, 'devices.capabilities.color_setting', 'colorRgb', rgb);
    d.rgb = rgb; d.kelvin = null; d.on = true;
  }

  async function setWhite(d, k, rgbFallback) {
    if (!d.on) await setPower(d, true);
    const r = kelvinRange(d);
    if (r) {
      const kelvin = Math.min(r.max, Math.max(r.min, k));
      await control(d, 'devices.capabilities.color_setting', 'colorTemperatureK', kelvin);
      d.kelvin = kelvin; d.rgb = null;
    } else {
      await setColour(d, rgbFallback);
    }
    d.on = true;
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
    if (btn.dataset.cat === 'toggle') {
      const on = !catAlarmOn();
      ls.setItem('ana_cat_alarm', on ? '1' : '0');
      flash(on ? '🐱 Cat alarm on (lamp turns blue)' : '🐱 Cat alarm off');
      render(); return;
    }
    if (btn.dataset.sunrise === 'toggle') {
      const sr = sunriseSettings();
      ls.setItem('ana_sunrise_on', sr.on ? '0' : '1');
      if (sr.on) stopSunrise();
      flash(sr.on ? 'Sunrise off' : 'Sunrise on at ' + sr.time);
      render(); return;
    }
    if (btn.dataset.sunrise === 'test') {
      if (sunrise.running) stopSunrise(); else runSunrise(2 * 60 * 1000, 0, true);
      render(); return;
    }
    if (btn.dataset.act === 'colour') {             // just opens / closes the colour row
      const d = devices[+btn.closest('.light').dataset.i];
      if (openColour.has(d.device)) openColour.delete(d.device); else openColour.add(d.device);
      render(); return;
    }
    if (sunrise.running) { stopSunrise(); flash('Sunrise stopped'); }   // any manual control wins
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
      if (btn.classList.contains('light-swatch')) {
        const name = btn.title;
        if (btn.dataset.white) await setWhite(d, +btn.dataset.white, +btn.dataset.rgb);
        else await setColour(d, +btn.dataset.rgb);
        flash('🎨 ' + d.name + ': ' + name);
      }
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
    if (e.target.classList.contains('cat-lamp')) {
      if (e.target.value) { ls.setItem('ana_cat_lamp', e.target.value); render(); }
      return;
    }
    if (e.target.classList.contains('sunrise-time')) {
      if (e.target.value) { ls.setItem('ana_sunrise_time', e.target.value); flash('Sunrise at ' + e.target.value); }
      return;
    }
    if (e.target.classList.contains('light-picker')) {
      const d = devices[+e.target.closest('.light').dataset.i];
      const rgb = parseInt(e.target.value.slice(1), 16);
      if (sunrise.running) stopSunrise();
      try { await setColour(d, rgb); flash('🎨 ' + d.name + ': ' + e.target.value); render(); }
      catch (err) { flash(err.message); }
      return;
    }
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

  /* ── Sunrise ─────────────────────────────────────
     From the wake time, lamps go from warm and dim to
     daylight and bright over SUNRISE_MS. Runs once a day
     while this page is open. Any lamp button stops it. */
  const SUNRISE_MS   = 20 * 60 * 1000;
  const STEP_MS      = 60 * 1000;
  const sunrise = { running: false, timer: null, test: false, last: {} };

  function sunriseSettings() {
    const cfgTime = (typeof ANA_CONFIG !== 'undefined' && ANA_CONFIG.personal && ANA_CONFIG.personal.wakeTime) || '05:30';
    return {
      time: ls.getItem('ana_sunrise_time') || cfgTime,
      on: ls.getItem('ana_sunrise_on') !== '0',
    };
  }

  const todayKey = () => new Date().toLocaleDateString('sv-SE');

  function kelvinRange(d) {
    const c = cap(d, 'colorTemperatureK');
    if (!c) return null;
    const r = (c.parameters && c.parameters.range) || {};
    return { min: r.min || 2000, max: r.max || 6500 };
  }

  async function sunriseStep(p) {          // p: 0 → 1
    const ease = p * p * (3 - 2 * p);      // smooth start and end
    const bri = Math.max(1, Math.round(1 + ease * 99));
    await Promise.all(devices.filter(d => d.online !== false).map(async d => {
      try {
        if (!d.on) { await setPower(d, true); }
        const k = kelvinRange(d);
        if (k) {
          const lo = Math.max(k.min, 2000), hi = Math.min(k.max, 4500);
          const kelvin = Math.round((lo + ease * (hi - lo)) / 50) * 50;
          if (sunrise.last[d.device + 'k'] !== kelvin) {
            await control(d, 'devices.capabilities.color_setting', 'colorTemperatureK', kelvin);
            sunrise.last[d.device + 'k'] = kelvin;
          }
        }
        if (cap(d, 'brightness') && sunrise.last[d.device + 'b'] !== bri) {
          await control(d, 'devices.capabilities.range', 'brightness', bri);
          sunrise.last[d.device + 'b'] = bri;
          d.brightness = bri;
        }
      } catch { /* one lamp failing shouldn't stop the others */ }
    }));
    render();
  }

  function runSunrise(duration, elapsed, test) {
    stopSunrise();
    sunrise.running = true; sunrise.test = !!test; sunrise.last = {};
    const startAt = Date.now() - (elapsed || 0);
    const step = test ? 10 * 1000 : STEP_MS;
    const tick = async () => {
      if (!sunrise.running) return;
      const p = Math.min(1, (Date.now() - startAt) / duration);
      await sunriseStep(p);
      if (p >= 1) { stopSunrise(); flash('🌅 Good morning!'); render(); return; }
      sunrise.timer = setTimeout(tick, step);
    };
    flash(test ? '🌅 Sunrise preview (2 min)' : '🌅 Sunrise started');
    tick();
  }

  function stopSunrise() {
    sunrise.running = false; sunrise.test = false;
    clearTimeout(sunrise.timer);
  }

  // Every 30 s: is it sunrise time today and not done yet?
  function checkSunrise() {
    const sr = sunriseSettings();
    if (!sr.on || sunrise.running || !devices.length) return;
    if (window.ANA_ROUTINE && window.ANA_ROUTINE.ownsSunrise()) return;   // the morning routine starts it here
    if (ls.getItem('ana_sunrise_last') === todayKey()) return;
    const [h, m] = sr.time.split(':').map(Number);
    const start = new Date(); start.setHours(h, m, 0, 0);
    const elapsed = Date.now() - start.getTime();
    if (elapsed >= 0 && elapsed < SUNRISE_MS) {
      ls.setItem('ana_sunrise_last', todayKey());
      runSunrise(SUNRISE_MS, elapsed, false);
    }
  }

  /* ── Cat alert ───────────────────────────────────
     An IFTTT applet turns one lamp BLUE when the camera sees
     the cat (blue, not red, so a lamp set red by hand is no
     false alarm). The pop-up only shows while the cat alarm
     is switched on (ana_cat_alarm = '1'; off by default). */
  const WARM_K = 2700;

  function catLamp() {
    const saved = ls.getItem('ana_cat_lamp');
    return devices.find(d => d.device === saved) ||
           devices.find(d => /small/i.test(d.name)) || null;
  }

  function catAlarmOn() { return ls.getItem('ana_cat_alarm') === '1'; }

  function isBlue(d) {
    if (!d || !d.on || d.rgb == null) return false;
    const r = (d.rgb >> 16) & 255, g = (d.rgb >> 8) & 255, b = d.rgb & 255;
    return b > 150 && r < 90 && g < 130;
  }

  // In the Lights card: only the menu to choose the cat-alert lamp.
  function catRow() {
    const d = catLamp();
    return `
      <div class="cat-row">
        <span>🐱 Cat alert lamp</span>
        <select class="cat-lamp" title="Lamp the camera turns blue when it sees the cat">
          ${d ? '' : '<option value="">Pick lamp…</option>'}
          ${devices.map(x => `<option value="${esc(x.device)}" ${d && x.device === d.device ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
        </select>
        <button class="light-btn small ${catAlarmOn() ? 'active' : ''}" data-cat="toggle" title="Show the 'Cat is back' alarm when this lamp turns blue">${catAlarmOn() ? 'On' : 'Off'}</button>
      </div>`;
  }

  // Separate pop-up card, shown only while the alarm is on and the cat-alert lamp is blue.
  function renderCatPopup() {
    const d = catLamp();
    const hit = catAlarmOn() && isBlue(d);
    if (d && hit && !d.alertSince) d.alertSince = new Date();
    if (d && !hit) d.alertSince = null;
    let pop = document.getElementById('cat-popup');
    if (!hit) { if (pop) pop.remove(); return; }
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'cat-popup';
      pop.className = 'card cat-popup';
      document.body.appendChild(pop);
      pop.addEventListener('click', async e => {
        if (!e.target.closest('[data-cat="reset"]')) return;
        try { await resetCatLamp(); } catch (err) { flash(err.message); }
      });
    }
    const time = d.alertSince.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
    pop.innerHTML = `
      <div class="cat-popup-title">🐱 Cat is back</div>
      <div class="cat-popup-sub">The camera saw the cat at ${time}.<br>${esc(d.name)} is blue.</div>
      <button class="light-btn cat-btn" data-cat="reset">Reset lamp to warm white</button>`;
  }

  async function resetCatLamp() {
    const d = catLamp(); if (!d) return;
    const k = kelvinRange(d);
    if (k) {
      await control(d, 'devices.capabilities.color_setting', 'colorTemperatureK',
        Math.min(k.max, Math.max(k.min, WARM_K)));
      d.kelvin = WARM_K;
    } else {
      await control(d, 'devices.capabilities.color_setting', 'colorRgb', 0xFFB46B);
    }
    d.rgb = null; d.on = true;
    flash('🐱 ' + d.name + ' back to warm white');
    render();
  }

  async function refreshCatLamp() {
    const d = catLamp();
    if (d && catAlarmOn()) { await loadState(d); render(); }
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
      setInterval(refreshCatLamp, 60 * 1000);   // notice the blue alert within a minute
      checkSunrise();
      setInterval(checkSunrise, 30 * 1000);
    } catch (err) {
      // A TypeError from fetch with no response almost always means the browser blocked it (CORS).
      if (err instanceof TypeError && !proxy()) {
        message('The browser blocked the call to Govee. Add a relay URL in <a href="setup.html">setup</a> (see dashboard/govee-relay/README.md).');
      } else {
        message('Lamps unavailable: ' + esc(err.message));
      }
    }
  }

  window.ANA_LIGHTS = { start, runSunrise, stopSunrise, isSunriseRunning: () => sunrise.running, reload: () => { ls.removeItem('ana_govee_devices'); return start(); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
