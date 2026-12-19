/* ANA Companion — app helpers for phone, tablet and Boox (e-ink)
   Load in <head> (not deferred) so the e-ink look is applied before the first paint.

   View per device (saved in localStorage 'ana_view'):
     wake-up.html?view=eink   → black-and-white e-ink look (Boox), remembered on this device
     wake-up.html?view=colour → normal colours again
   The TV never changes: nothing here applies unless a view is chosen or the screen is small. */
(function () {
  const ls = window.localStorage;
  const root = document.documentElement;

  /* ── View choice ─────────────────────────────── */
  const q = new URLSearchParams(location.search).get('view');
  if (q === 'eink') ls.setItem('ana_view', 'eink');
  else if (q === 'colour' || q === 'color' || q === 'auto') ls.removeItem('ana_view');
  const eink = ls.getItem('ana_view') === 'eink';
  window.ANA_EINK = eink;
  if (eink) root.classList.add('eink');

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) root.classList.add('is-app');

  function setThemeColour() {
    let m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
    m.content = eink ? '#ffffff' : '#0a0a0f';
  }
  setThemeColour();

  /* ── Install as an app (Chrome on Android) ───── */
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    installEvt = e;
    const b = document.getElementById('ana-install');
    if (b) b.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installEvt = null;
    const b = document.getElementById('ana-install');
    if (b) b.hidden = true;
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  /* ── Small toolbar: install, refresh, e-ink switch ── */
  function bar() {
    if (document.getElementById('ana-appbar')) return;
    const wrap = document.createElement('div');
    wrap.id = 'ana-appbar';
    wrap.className = 'ana-appbar';
    wrap.innerHTML =
      '<button type="button" id="ana-install" hidden title="Install as an app">⬇ Install</button>' +
      '<button type="button" id="ana-refresh" title="Refresh">↻</button>' +
      '<button type="button" id="ana-view" title="Switch view">' + (eink ? 'Colour view' : 'E-ink view') + '</button>';
    const host = document.querySelector('.header-right') || document.body;
    if (host === document.body) wrap.classList.add('floating');
    host.appendChild(wrap);
    if (installEvt) document.getElementById('ana-install').hidden = false;
    document.getElementById('ana-install').addEventListener('click', async () => {
      if (!installEvt) return;
      installEvt.prompt();
      try { await installEvt.userChoice; } catch (e) {}
      installEvt = null;
      document.getElementById('ana-install').hidden = true;
    });
    document.getElementById('ana-refresh').addEventListener('click', () => location.reload());
    document.getElementById('ana-view').addEventListener('click', () => {
      if (eink) ls.removeItem('ana_view'); else ls.setItem('ana_view', 'eink');
      const u = new URL(location.href);
      u.searchParams.delete('view');
      location.replace(u.toString());
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bar);
  else bar();
})();
