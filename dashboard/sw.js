/* ANA Companion service worker
   - Makes the dashboard installable as an app (Android "Add to Home screen" / "Install app").
   - Pages and files from this site: network first, so every change you push shows up at once;
     the last copy is used only when the device is offline.
   - Calls to other sites (TickTick, Google, Spotify, Govee, weather…) are never cached. */
const CACHE = 'ana-shell-v8';
const SHELL = [
  'wake-up.html', 'focus.html', 'evening.html', 'setup.html', 'style.css', 'app.css', 'app.js',
  'config.default.js', 'lights.js', 'deltaco.js', 'routine.js', 'calendar.js', 'ticktick.js', 'hub.js',
  'boox-notes.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;            // APIs: straight to the network
  if (!url.pathname.startsWith(new URL('./', self.registration.scope).pathname)) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-store' });
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        const key = url.pathname.endsWith('.html') ? url.origin + url.pathname : req; // ignore ?query on pages
        caches.open(CACHE).then(c => c.put(key, copy));
      }
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const page = await caches.match('wake-up.html', { ignoreSearch: true });
        if (page) return page;
      }
      throw err;
    }
  })());
});
