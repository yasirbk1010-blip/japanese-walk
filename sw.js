const CACHE = 'walk-v33';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'js/core.js', 'js/tracker.js', 'js/config.js', 'js/cloud.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
));
// يعرض النسخة المحفوظة فوراً ويحدّثها في الخلفية، فيعمل بدون إنترنت
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || e.request.url.includes('.mp4') || e.request.url.includes('.goatcounter.com/') || e.request.url.includes('.supabase.co/')) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const saved = await cache.match(e.request);
    const fresh = fetch(e.request).then(res => {
      if (res.ok || res.type === 'opaque') cache.put(e.request, res.clone());
      return res;
    });
    if (saved) { e.waitUntil(fresh.catch(() => {})); return saved; }
    return fresh;
  }));
});