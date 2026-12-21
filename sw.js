/* Rakshak service worker: works offline after the first visit */
const CACHE = 'rakshak-v8';
const SHELL = ['./', 'index.html', 'css/rakshak.css', 'assets/logo.svg', 'assets/icon.png', 'manifest.webmanifest',
  'js/icons.js', 'js/fx.js', 'js/scam-data.js', 'js/scam-engine.js', 'js/scam-samples.js', 'js/i18n-rk.js', 'js/app.js', 'js/learn-data.js', 'js/features.js', 'js/mandate-core.js', 'js/mandate.js',
  'js/engine/data-medicines.js', 'js/engine/data-ingredients.js', 'js/engine/analyzer.js', 'js/engine/i18n.js', 'js/engine/ocr.js', 'js/engine/samples.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const put = res => { if (res && (res.ok || res.type === 'opaque')) { const c = res.clone(); caches.open(CACHE).then(x => x.put(req, c)); } return res; };
  if (req.url.includes('/data/alerts.json')) { e.respondWith(fetch(req).then(put).catch(() => caches.match(req, { ignoreSearch: true }))); return; }
  if (new URL(req.url).origin === location.origin) { e.respondWith(fetch(req).then(put).catch(() => caches.match(req, { ignoreSearch: true }))); return; }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(put)));
});
