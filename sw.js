// App files: network first, so updates show at once; cached copy only when offline.
// The ?_= stamp makes GitHub's CDN hand over the newest file instead of its 10-minute copy.
// The speech engine under vendor/<name-version>/ never changes at that address, so it is served from the phone's copy.
// The Hebrew model files are kept by asr-worker.js in their own cache, which this worker never deletes.
const C = 'perevodchik-v5', V = 'perevodchik-vendor-sherpa-1.13.7';
const keep = k => k === C || k === V || k.startsWith('perevodchik-ivrit-');
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !keep(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/vendor/')) {
    e.respondWith(caches.open(V).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  const fresh = u.href + (u.search ? '&' : '?') + '_=' + Date.now();
  // the copy for offline use is written inside waitUntil, so it is finished even if the worker is stopped right after
  e.respondWith(fetch(fresh, { cache: 'no-store' }).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(C).then(x => x.put(e.request, c)).catch(() => {})); } return r; }).catch(() => caches.match(e.request)));
});
