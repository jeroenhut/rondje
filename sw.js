/* Trainingsrondje · service worker (GPL-3.0-or-later)
   - Eigen bestanden: eerst netwerk (zodat je altijd de nieuwste versie krijgt), bij geen bereik uit de cache.
   - Bibliotheken en lettertypes van CDN's: uit de cache, want die veranderen niet.
   - API's (routes, weer, stoplichten, adressen) en kaarttegels: altijd live, nooit uit de cache. */
const CACHE = 'trainingsrondje-v22';
const SHELL = ['./', 'index.html', 'over.html', 'css/app.css', 'assets/vstf-logo-klein.png', 'js/basis.js', 'js/hoogte.js', 'js/routes.js', 'js/gravel.js', 'js/data.js', 'js/kenmerken.js', 'js/keuze.js', 'js/figuren.js', 'js/kaart.js', 'js/ui.js', 'manifest.json', 'icon.png'];
const CDN = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'gravel-data').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error())))
    );
    return;
  }

  if (CDN.includes(url.hostname)) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }))
    );
  }
  // al het andere (API's, kaarttegels): gewoon via het netwerk
});
