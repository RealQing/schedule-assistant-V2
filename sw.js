const CACHE = 'schedule-assistant-v1';
const URLS = [
  'index.html',
  'style.css',
  'app.js',
  'manifest.json',
  'icon.svg'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.map(k => k !== CACHE ? caches.delete(k) : null)))
  );
});

self.addEventListener('fetch', e => {
  // API 请求不缓存
  if (e.request.url.includes('timor.tech')) return;
  e.respondWith(
    caches.match(e.request).then(r => r || fetch(e.request))
  );
});
