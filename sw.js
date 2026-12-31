/* Network first, so a new push shows up at once; the cached copy is only for being offline. */
const CACHE = 'lubelogger-static';
const FILES = ['./', 'style.css', 'app.js', 'calc.js', 'db.js', 'manifest.json', 'favicon.ico', 'lib/bootstrap.min.css', 'lib/bootstrap-icons.min.css',
  'lib/bootstrap.bundle.min.js', 'lib/chart.umd.js', 'img/noimage.png', 'img/addnew_vehicle.png', 'img/lubelogger_logo.png', 'img/lubelogger_logo_small.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try { const r = await fetch(e.request); if (r.ok) e.waitUntil(c.put(e.request, r.clone())); return r; }
    catch (err) { const hit = await c.match(e.request, { ignoreSearch: true }); if (hit) return hit; throw err; }
  })());
});
