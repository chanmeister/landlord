/* Landlord offline service worker. Network first (so a new version shows as soon as you're online),
   falling back to the cached copy when offline. Bump CACHE when the file list changes. */
const CACHE = 'landlord-v4';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/styles.css',
  'js/engine.js', 'js/ai.js', 'js/game.js', 'js/ui.js', 'js/replay-table.js', 'js/play.js',
  'js/helper.js', 'js/bots.js', 'js/history.js', 'js/backup.js', 'js/net.js', 'js/online.js', 'js/app.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
      const res = await fetch(req, { signal: ctl.signal, cache: 'reload' }); // reload: skip the browser's HTTP cache and make the CDN check too
      clearTimeout(t);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && await cache.match('index.html')) || Response.error();
    }
  })());
});
