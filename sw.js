// Network first, so updates show at once; cached copy only when offline.
// The ?_= stamp makes GitHub's CDN hand over the newest file instead of its 10-minute copy.
const C = 'perevodchik-v3';
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const fresh = u.href + (u.search ? '&' : '?') + '_=' + Date.now();
  e.respondWith(fetch(fresh, { cache: 'no-store' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(C).then(x => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request)));
});
