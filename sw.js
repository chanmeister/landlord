/* Landlord offline service worker. Network first (so a new version shows as soon as you're online),
   falling back to the cached copy when offline. Bump CACHE when the file list changes. */
const CACHE = 'landlord-v6';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/styles.css',
  'js/engine.js', 'js/ai.js', 'js/game.js', 'js/ui.js', 'js/replay-table.js', 'js/play.js',
  'js/bots.js', 'js/history.js', 'js/backup.js', 'js/net.js', 'js/online.js', 'js/app.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];

// Every network fetch carries a unique ?_sw= so no cache on the way (the browser's, or GitHub Pages' CDN, which keeps
// files up to 10 min and doesn't always honour no-cache) can hand back an old version (v3.21: F5 kept showing 3.19).
const fresh = (url, opts = {}) => { const u = new URL(url, location.href); u.searchParams.set('_sw', Date.now()); return fetch(u, { cache: 'no-store', ...opts }); };
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => fresh(f).then(r => { if (!r.ok) throw new Error(f + ' ' + r.status); return c.put(f, r); }))))
    .then(() => self.skipWaiting()));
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
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
      const res = await fresh(req.url, { signal: ctl.signal, credentials: 'same-origin' });
      clearTimeout(t);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && await cache.match('index.html')) || Response.error();
    }
  })());
});
