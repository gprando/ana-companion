/* ══════════════════════════════════════════════
   MORNING ROUTINE — sunrise on the lamps, then your morning playlist
   on the phone that plays through the Bluetooth speaker (the Poco).

   One screen "runs" the routine (tick "This screen runs the routine";
   meant for the always-on Poco). Other screens (TV, Boox, PC) only show
   the ⏰ button and can stop this morning's routine: they pause Spotify,
   and the runner sees the pause and ends the routine (lamps stay as they are).

   Saved in localStorage on this device only:
     ana_routine       — settings (JSON, see DEFAULTS)
     ana_routine_last  — date the routine last ran (YYYY-MM-DD)
     ana_routine_skip  — date to skip ("Skip next morning")
   Playlist: ana_routine_playlist if set, otherwise the ☀️ morning playlist (ana_spotify_playlist).

   Start it from another app (MacroDroid / Tasker): open
     wake-up.html?routine=now   → runs the whole routine now (sunrise + music)
     wake-up.html?routine=music → only starts the music now
     wake-up.html?routine=stop  → stops this morning's routine
   Needs wake-up.html's Spotify helpers (sp, spState) and lights.js (ANA_LIGHTS).
══════════════════════════════════════════════ */
(function () {
  const ls = window.localStorage;
  const DEFAULTS = {
    runHere: false,        // this screen runs the routine
    on: true,              // routine switched on
    time: '06:30',         // music starts (wake time)
    days: [1, 2, 3, 4, 5], // 0 = Sunday … 6 = Saturday
    sunriseMin: 20,        // lamps start fading in this many minutes before
    deviceId: '', deviceName: '',  // Spotify device to play on
    volume: 45,            // final volume
    rampMin: 3,            // volume rises from 10 % over this many minutes
    shuffle: true,
    keepAwake: true,       // keep this screen on (Screen Wake Lock)
  };
  const SNOOZE_MIN = 9;
  const LATE_MIN = 20;     // still start the music if the page opens this late
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const cfg = () => Object.assign({}, DEFAULTS, JSON.parse(ls.getItem('ana_routine') || '{}'));
  const save = c => ls.setItem('ana_routine', JSON.stringify(c));
  const dateKey = d => (d || new Date()).toLocaleDateString('sv-SE');
  const pad = n => String(n).padStart(2, '0');
  const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const escH = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // run = what is happening this morning (only on the runner screen)
  const run = {
    active: false, phase: '', test: false,
    musicAt: 0, sunriseAt: 0, timers: [],
    snoozeUntil: 0, deviceId: '', lastOwnAction: 0, playing: false, note: '',
  };

  /* ── Spotify ─────────────────────────────────── */
  const spOk = () => typeof sp === 'function' && typeof ANA_CONFIG !== 'undefined' &&
    !!(ANA_CONFIG.spotify && (ANA_CONFIG.spotify.accessToken || ANA_CONFIG.spotify.refreshToken));

  function playlistUri() {
    const link = ls.getItem('ana_routine_playlist') || ls.getItem('ana_spotify_playlist') || '';
    const m = link.match(/(playlist|album)[/:]([A-Za-z0-9]+)/);
    return m ? `spotify:${m[1]}:${m[2]}` : '';
  }

  async function spDevices() {
    try {
      const r = await sp('/me/player/devices');
      if (!r.ok) return [];
      return (await r.json()).devices || [];
    } catch { return []; }
  }

  function pickDevice(devs, c) {
    return devs.find(d => c.deviceId && d.id === c.deviceId) ||
           devs.find(d => c.deviceName && d.name === c.deviceName) ||
           (!c.deviceId && !c.deviceName && (devs.find(d => d.type === 'Smartphone') || devs.find(d => d.is_active))) ||
           null;
  }

  async function spCall(path, method, body) {
    run.lastOwnAction = Date.now();
    try {
      const r = await sp(path, { method: method || 'PUT', body: body ? JSON.stringify(body) : undefined });
      return r.ok || r.status === 204 || r.status === 202;
    } catch { return false; }
  }

  async function startMusic(attempt) {
    attempt = attempt || 0;
    if (!run.active) return;
    const c = cfg();
    if (!spOk()) { setNote('Spotify is not connected on this screen (setup → Connect Spotify).'); return; }
    const uri = playlistUri();
    if (!uri) { setNote('Add your morning playlist link in setup.'); return; }
    const dev = pickDevice(await spDevices(), c);
    if (!dev) {
      // Phones drop out of Spotify's device list when the app sleeps: keep trying for 5 minutes.
      if (attempt < 15) {
        setNote(`Waiting for Spotify on ${c.deviceName || 'your phone'}… open the Spotify app there.`);
        later(() => startMusic(attempt + 1), 20 * 1000);
      } else setNote(`Couldn't find ${c.deviceName || 'a Spotify device'}. Open Spotify on it and press ▶ Music.`);
      return;
    }
    run.deviceId = dev.id;
    const q = `device_id=${encodeURIComponent(dev.id)}`;
    const ramp = c.rampMin > 0 && dev.supports_volume !== false;
    if (ramp) await spCall(`/me/player/volume?volume_percent=10&${q}`);
    const ok = await spCall(`/me/player/play?${q}`, 'PUT', { context_uri: uri });
    if (!ok) {
      if (attempt < 15) { setNote('Spotify didn\'t start yet, trying again…'); later(() => startMusic(attempt + 1), 20 * 1000); }
      return;
    }
    if (c.shuffle) spCall(`/me/player/shuffle?state=true&${q}`);
    run.phase = 'music'; run.playing = true;
    setNote('🎵 Playing on ' + dev.name);
    if (ramp) rampVolume(10, c.volume, c.rampMin * 60 * 1000);
    else if (dev.supports_volume !== false) spCall(`/me/player/volume?volume_percent=${c.volume}&${q}`);
    if (typeof loadSpotify === 'function') setTimeout(loadSpotify, 800);
    render();
  }

  function rampVolume(from, to, ms) {
    const steps = Math.max(1, Math.round(ms / 20000));
    for (let i = 1; i <= steps; i++) {
      later(() => {
        if (!run.active || run.snoozeUntil || !run.playing) return;
        const v = Math.round(from + (to - from) * i / steps);
        spCall(`/me/player/volume?volume_percent=${v}&device_id=${encodeURIComponent(run.deviceId)}`);
      }, i * ms / steps);
    }
  }

  /* ── Lamps ───────────────────────────────────── */
  function startSunrise(durationMs, elapsedMs, test) {
    if (!window.ANA_LIGHTS || durationMs <= 0) return;
    ls.setItem('ana_sunrise_last', dateKey());   // lights.js won't start its own sunrise today
    window.ANA_LIGHTS.runSunrise(durationMs, elapsedMs || 0, !!test);
  }
  function stopSunrise() { if (window.ANA_LIGHTS) window.ANA_LIGHTS.stopSunrise(); }

  /* ── Running the routine ─────────────────────── */
  function later(fn, ms) { run.timers.push(setTimeout(fn, ms)); }
  function clearTimers() { run.timers.forEach(clearTimeout); run.timers = []; }
  function setNote(t) { run.note = t; render(); }

  // sunriseMs: fade length; musicInMs: when the music starts, from now
  function begin(sunriseMs, sunriseElapsedMs, musicInMs, test) {
    clearTimers();
    Object.assign(run, { active: true, test: !!test, snoozeUntil: 0, deviceId: '', playing: false, note: '' });
    if (!test) ls.setItem('ana_routine_last', dateKey());
    run.musicAt = Date.now() + musicInMs;
    run.phase = musicInMs > 0 ? 'sunrise' : 'music';
    if (sunriseMs > 0) startSunrise(sunriseMs, sunriseElapsedMs, test);
    if (musicInMs > 0) { setNote('🌅 Sunrise is on. Music at ' + hm(new Date(run.musicAt)) + '.'); later(() => startMusic(), musicInMs); }
    else startMusic();
    // Hide the banner by itself an hour after the music
    later(() => end('', true), musicInMs + 60 * 60 * 1000);
    wakeLock();
    render();
  }

  function end(note, quiet) {
    clearTimers();
    run.active = false; run.phase = ''; run.snoozeUntil = 0; run.playing = false;
    run.note = note || '';
    if (!quiet) stopSunrise();
    render();
    if (note) setTimeout(() => { if (!run.active) { run.note = ''; render(); } }, 8000);
  }

  async function stopNow(note) {
    const wasActive = run.active;
    if (cfg().runHere && !run.test) ls.setItem('ana_routine_last', dateKey());   // not again this morning
    end(note || '⏹ Routine stopped. Lamps stay as they are.');
    if (!spOk()) return;
    // Pausing Spotify also tells the screen that runs the routine to stop.
    if (wasActive || !cfg().runHere) {
      await spCall('/me/player/pause' + (run.deviceId ? `?device_id=${encodeURIComponent(run.deviceId)}` : ''));
      if (typeof loadSpotify === 'function') setTimeout(loadSpotify, 600);
    }
  }

  async function snooze() {
    if (!run.active) return;
    run.snoozeUntil = Date.now() + SNOOZE_MIN * 60 * 1000;
    run.playing = false;
    await spCall('/me/player/pause' + (run.deviceId ? `?device_id=${encodeURIComponent(run.deviceId)}` : ''));
    setNote(`😴 Snoozing until ${hm(new Date(run.snoozeUntil))}`);
    later(async () => {
      if (!run.active || !run.snoozeUntil) return;
      run.snoozeUntil = 0;
      const ok = run.deviceId && await spCall(`/me/player/play?device_id=${encodeURIComponent(run.deviceId)}`);
      if (ok) { run.playing = true; setNote('🎵 Good morning again!'); } else startMusic();
    }, SNOOZE_MIN * 60 * 1000);
  }

  // Music paused from another screen or the Spotify app → stop the whole routine.
  async function watchPause() {
    if (!run.active || run.phase !== 'music' || !run.playing || run.snoozeUntil) return;
    if (Date.now() - run.lastOwnAction < 25 * 1000 || !spOk()) return;
    try {
      const r = await sp('/me/player');
      if (r.status === 204) return;
      if (!r.ok) return;
      const st = await r.json();
      if (st && st.is_playing === false) end('⏹ Music was paused elsewhere, so the routine stopped.');
    } catch { /* ignore */ }
  }

  // Schedule for today: sunrise at (time − sunriseMin), music at time.
  function todayTimes(c) {
    const [h, m] = (c.time || '06:30').split(':').map(Number);
    const music = new Date(); music.setHours(h, m, 0, 0);
    return { music: music.getTime(), sunrise: music.getTime() - c.sunriseMin * 60 * 1000 };
  }

  function dueToday(c) {
    const now = new Date();
    return c.runHere && c.on && c.days.includes(now.getDay()) &&
      ls.getItem('ana_routine_skip') !== dateKey(now) &&
      ls.getItem('ana_routine_last') !== dateKey(now);
  }

  function check() {
    const c = cfg();
    if (run.active || !dueToday(c)) return;
    const t = todayTimes(c), now = Date.now();
    if (now >= t.sunrise && now < t.music) {
      begin(t.music - t.sunrise, now - t.sunrise, t.music - now, false);
    } else if (now >= t.music && now < t.music + LATE_MIN * 60 * 1000) {
      // Opened late: lamps go straight to the end of the fade, music now
      begin(c.sunriseMin > 0 ? 60 * 1000 : 0, 0, 0, false);
    }
  }

  function nextRun(c) {
    if (!c.on || !c.days.length) return null;
    const [h, m] = (c.time || '06:30').split(':').map(Number);
    for (let i = 0; i < 8; i++) {
      const d = new Date(); d.setDate(d.getDate() + i); d.setHours(h, m, 0, 0);
      if (d.getTime() < Date.now()) continue;
      if (!c.days.includes(d.getDay())) continue;
      if (ls.getItem('ana_routine_skip') === dateKey(d)) continue;
      if (i === 0 && ls.getItem('ana_routine_last') === dateKey(d)) continue;
      return d;
    }
    return null;
  }

  /* ── Keep the screen on (Poco) ───────────────── */
  let lock = null;
  async function wakeLock() {
    const c = cfg();
    if (!c.runHere || !c.keepAwake || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    if (lock && !lock.released) return;
    try { lock = await navigator.wakeLock.request('screen'); } catch { lock = null; }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wakeLock(); check(); } });

  /* ── Header button + banner + settings ───────── */
  function daysLabel(days) {
    const s = [...days].sort().join('');
    if (s === '12345') return 'Mon–Fri';
    if (s === '0123456') return 'every day';
    if (s === '06') return 'weekends';
    return [1, 2, 3, 4, 5, 6, 0].filter(d => days.includes(d)).map(d => DAY_NAMES[d]).join(' ');
  }

  function render() {
    renderButton(); renderBanner();
    const dlg = document.getElementById('rt-dialog');
    if (dlg && dlg.open) renderDialogStatus();
  }

  function renderButton() {
    let wrap = document.getElementById('rt-bar');
    if (!wrap) {
      const host = document.querySelector('.header-right');
      if (!host) return;
      wrap = document.createElement('div');
      wrap.id = 'rt-bar'; wrap.className = 'rt-bar';
      const clockSub = host.querySelector('.clock-sub');
      if (clockSub) clockSub.after(wrap); else host.appendChild(wrap);
      wrap.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.rt === 'open') openDialog();
        if (b.dataset.rt === 'toggle') toggleOn();
        if (b.dataset.rt === 'stop') stopNow();
      });
    }
    const c = cfg();
    let label, title;
    if (!c.runHere) { label = '⏰ Routine'; title = 'Morning routine (runs on another screen)'; }
    else if (!c.on) { label = '⏰ Off'; title = 'Morning routine is off'; }
    else { const n = nextRun(c); label = `⏰ ${c.time} ${daysLabel(c.days)}`; title = n ? 'Next: ' + n.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''; }
    const toggle = c.runHere
      ? `<button type="button" class="rt-btn rt-toggle ${c.on ? 'on' : ''}" data-rt="toggle" title="Turn the morning routine ${c.on ? 'off' : 'on'}">${c.on ? '⏻ On' : '⏻ Off'}</button>`
      : `<button type="button" class="rt-btn" data-rt="stop" title="Stop this morning's routine: pauses the music, so the Poco ends the sunrise too">⏹ Stop</button>`;
    wrap.innerHTML = `<button type="button" class="rt-btn ${c.runHere && c.on ? '' : 'dim'}" data-rt="open" title="${escH(title)}">${escH(label)}</button>${toggle}`;
  }

  function renderBanner() {
    let pop = document.getElementById('rt-banner');
    const show = run.active || run.note;
    if (!show) { if (pop) pop.remove(); return; }
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'rt-banner'; pop.className = 'card rt-banner';
      document.body.appendChild(pop);
      pop.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.rt === 'snooze') snooze();
        if (b.dataset.rt === 'stop') stopNow();
        if (b.dataset.rt === 'off') { stopNow(); toggleOn(false); }
        if (b.dataset.rt === 'music') { run.musicAt = Date.now(); clearTimers(); startMusic(); }
        if (b.dataset.rt === 'close') { run.note = ''; render(); }
      });
    }
    if (!run.active) {
      pop.innerHTML = `<div class="rt-sub">${escH(run.note)}</div><button class="rt-big" data-rt="close">OK</button>`;
      return;
    }
    const title = run.test ? '🌅 Routine test' : (run.phase === 'sunrise' ? '🌅 Sunrise' : '☀️ Good morning, Gabi');
    pop.innerHTML = `
      <div class="rt-title">${title}</div>
      <div class="rt-sub">${escH(run.note)}</div>
      <div class="rt-actions">
        ${run.phase === 'sunrise' ? '<button class="rt-big" data-rt="music">▶ Music now</button>' : `<button class="rt-big" data-rt="snooze" ${run.snoozeUntil ? 'disabled' : ''}>😴 Snooze ${SNOOZE_MIN} min</button>`}
        <button class="rt-big stop" data-rt="stop">⏹ Stop</button>
      </div>
      <button class="rt-link" data-rt="off">Turn the routine off</button>`;
  }

  function toggleOn(force) {
    const c = cfg();
    c.on = typeof force === 'boolean' ? force : !c.on;
    save(c);
    if (!c.on && run.active) stopNow('⏹ Routine turned off.');
    render();
  }

  /* Settings dialog */
  function openDialog() {
    let dlg = document.getElementById('rt-dialog');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'rt-dialog'; dlg.className = 'rt-dialog';
      document.body.appendChild(dlg);
      dlg.addEventListener('click', onDialogClick);
      dlg.addEventListener('change', onDialogChange);
    }
    const c = cfg();
    const pl = ls.getItem('ana_routine_playlist') || '';
    dlg.innerHTML = `
      <form method="dialog" class="rt-form">
        <div class="rt-head"><b>⏰ Morning routine</b><button class="rt-x" value="close" title="Close">✕</button></div>
        <label class="rt-check"><input type="checkbox" name="runHere" ${c.runHere ? 'checked' : ''}>
          This screen runs the routine <small>(tick this on the Poco only)</small></label>
        <div class="rt-status" id="rt-status"></div>
        <fieldset ${c.runHere ? '' : 'disabled'}>
          <div class="rt-row"><span>Routine</span>
            <button type="button" class="rt-btn rt-toggle ${c.on ? 'on' : ''}" data-rt="toggle">${c.on ? '⏻ On' : '⏻ Off'}</button></div>
          <div class="rt-row"><span>Music starts at</span><input type="time" name="time" value="${c.time}"></div>
          <div class="rt-row"><span>Days</span><span class="rt-days">${[1, 2, 3, 4, 5, 6, 0].map(d =>
            `<label><input type="checkbox" name="day" value="${d}" ${c.days.includes(d) ? 'checked' : ''}>${DAY_NAMES[d]}</label>`).join('')}</span></div>
          <div class="rt-row"><span>Sunrise starts</span><select name="sunriseMin">${[0, 10, 15, 20, 30].map(n =>
            `<option value="${n}" ${c.sunriseMin === n ? 'selected' : ''}>${n ? n + ' min before' : 'no sunrise'}</option>`).join('')}</select></div>
          <div class="rt-row"><span>Play on</span><select name="device"><option value="">${c.deviceName ? escH(c.deviceName) + ' (saved)' : 'First phone found'}</option></select>
            <button type="button" class="rt-btn" data-rt="devices" title="Look for Spotify devices">↻</button></div>
          <div class="rt-row"><span>Playlist</span><input type="url" name="playlist" value="${escH(pl)}" placeholder="Same as ☀️ (from setup)"></div>
          <div class="rt-row"><span>Volume ${c.volume}%</span><input type="range" name="volume" min="10" max="100" step="5" value="${c.volume}"></div>
          <label class="rt-check"><input type="checkbox" name="ramp" ${c.rampMin > 0 ? 'checked' : ''}> Volume rises slowly over ${DEFAULTS.rampMin} min</label>
          <label class="rt-check"><input type="checkbox" name="shuffle" ${c.shuffle ? 'checked' : ''}> Shuffle</label>
          <label class="rt-check"><input type="checkbox" name="keepAwake" ${c.keepAwake ? 'checked' : ''}> Keep this screen on</label>
          <div class="rt-row rt-buttons">
            <button type="button" class="rt-btn" data-rt="skip">${ls.getItem('ana_routine_skip') ? 'Undo skip' : 'Skip next morning'}</button>
            <button type="button" class="rt-btn" data-rt="test">Test (2 min)</button>
          </div>
        </fieldset>
        <div class="rt-row rt-buttons">
          <button type="button" class="rt-btn" data-rt="stopnow">⏹ Stop this morning</button>
        </div>
      </form>`;
    renderDialogStatus();
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    if (c.runHere) fillDevices();
  }

  function renderDialogStatus() {
    const el = document.getElementById('rt-status'); if (!el) return;
    const c = cfg();
    if (!c.runHere) {
      el.textContent = 'This screen only shows the routine. "Stop this morning" pauses the music, and the screen that runs the routine then ends it.';
      return;
    }
    if (run.active) { el.textContent = 'Running now. ' + run.note; return; }
    const n = nextRun(c);
    el.textContent = !c.on ? 'The routine is off.' :
      n ? `Next: ${n.toLocaleDateString('en-GB', { weekday: 'long' })} — lamps from ${hm(new Date(n.getTime() - c.sunriseMin * 60000))}, music at ${hm(n)}.`
        : 'Pick at least one day.';
    if (!spOk()) el.textContent += ' Spotify is not connected on this screen yet.';
  }

  async function fillDevices() {
    const dlg = document.getElementById('rt-dialog');
    const sel = dlg && dlg.querySelector('select[name=device]');
    if (!sel || !spOk()) return;
    const c = cfg();
    const devs = (await spDevices()).filter(d => d.name !== 'ANA Dashboard');
    const opts = devs.map(d => `<option value="${escH(d.id)}" data-name="${escH(d.name)}" ${(d.id === c.deviceId || d.name === c.deviceName) ? 'selected' : ''}>${escH(d.name)}${d.type ? ' · ' + escH(d.type) : ''}</option>`);
    const savedMissing = c.deviceName && !devs.some(d => d.id === c.deviceId || d.name === c.deviceName);
    sel.innerHTML = (savedMissing ? `<option value="${escH(c.deviceId)}" data-name="${escH(c.deviceName)}" selected>${escH(c.deviceName)} (not online now)</option>` : '')
      + `<option value="" ${!c.deviceName ? 'selected' : ''}>First phone found</option>` + opts.join('');
    if (!devs.length) setStatusExtra('No Spotify devices online. Open the Spotify app on the Poco, then press ↻.');
  }
  function setStatusExtra(t) { const el = document.getElementById('rt-status'); if (el) el.textContent += ' ' + t; }

  function onDialogChange(e) {
    const f = e.target.form; if (!f) return;
    const c = cfg();
    const n = e.target.name;
    if (n === 'runHere') { c.runHere = e.target.checked; save(c); openDialog(); render(); if (c.runHere) wakeLock(); return; }
    if (n === 'time' && e.target.value) c.time = e.target.value;
    if (n === 'day') c.days = [...f.querySelectorAll('input[name=day]:checked')].map(x => Number(x.value));
    if (n === 'sunriseMin') c.sunriseMin = Number(e.target.value);
    if (n === 'device') {
      const o = e.target.selectedOptions[0];
      c.deviceId = e.target.value; c.deviceName = e.target.value ? (o.dataset.name || '') : '';
    }
    if (n === 'playlist') {
      const v = e.target.value.trim();
      if (v) ls.setItem('ana_routine_playlist', v); else ls.removeItem('ana_routine_playlist');
    }
    if (n === 'volume') { c.volume = Number(e.target.value); f.querySelector('input[name=volume]').previousElementSibling.textContent = `Volume ${c.volume}%`; }
    if (n === 'ramp') c.rampMin = e.target.checked ? DEFAULTS.rampMin : 0;
    if (n === 'shuffle') c.shuffle = e.target.checked;
    if (n === 'keepAwake') { c.keepAwake = e.target.checked; if (!c.keepAwake && lock) { lock.release().catch(() => {}); lock = null; } }
    save(c);
    if (n === 'keepAwake' && c.keepAwake) wakeLock();
    render();
  }

  function onDialogClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    const dlg = document.getElementById('rt-dialog');
    if (b.value === 'close') return;  // form method=dialog closes it
    const a = b.dataset.rt;
    if (a === 'toggle') { toggleOn(); openDialog(); }
    if (a === 'devices') fillDevices();
    if (a === 'skip') {
      if (ls.getItem('ana_routine_skip')) ls.removeItem('ana_routine_skip');
      else { const n = nextRun(cfg()); if (n) ls.setItem('ana_routine_skip', dateKey(n)); }
      openDialog(); render();
    }
    if (a === 'test') { dlg.close(); begin(2 * 60 * 1000, 0, 2 * 60 * 1000, true); }
    if (a === 'stopnow') { dlg.close(); stopNow(); }
  }

  /* ── Start ───────────────────────────────────── */
  function fromUrl() {
    const u = new URL(location.href);
    const q = u.searchParams.get('routine');
    if (!q) return;
    u.searchParams.delete('routine');
    history.replaceState(null, '', u.toString());   // a reload won't start it again
    const c = cfg();
    if (q === 'stop') { stopNow(); return; }
    if (!c.runHere) return;
    if (q === 'now') begin(c.sunriseMin * 60 * 1000, 0, c.sunriseMin * 60 * 1000, false);
    if (q === 'music') begin(0, 0, 0, false);
  }

  function start() {
    render();
    fromUrl();
    check();
    wakeLock();
    setInterval(check, 15 * 1000);
    setInterval(watchPause, 20 * 1000);
    setInterval(renderButton, 60 * 1000);
  }

  // lights.js asks this before starting its own daily sunrise
  window.ANA_ROUTINE = {
    ownsSunrise: () => { const c = cfg(); return c.runHere && c.on; },
    stop: stopNow, open: openDialog,
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
