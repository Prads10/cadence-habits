const CACHE = 'cadence-shell-v3';
const ASSETS = ['./', './css/styles.css', './js/app.js', './js/api.js', './js/auth.js', './js/voice.js', './js/charts.js', './js/local-backend.js', './js/local-store.js', './js/local-parser.js', './js/local-analytics.js', './js/local-integrations.js', './icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (e) => {
  if (e.request.url.includes('/api/')) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
