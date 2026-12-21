// App files: network first, so updates show at once; cached copy only when offline.
// The ?_= stamp makes GitHub's CDN hand over the newest file instead of its 10-minute copy.
// The speech engine under vendor/<name-version>/ never changes at that address, so it is served from the phone's copy.
// The Hebrew model files are kept by asr-worker.js in their own cache, which this worker never deletes.
const C = 'perevodchik-v5', V = 'perevodchik-vendor-sherpa-1.13.7';
const F = 'perevodchik-flags';
const keep = k => k === C || k === V || k === F || k.startsWith('perevodchik-ivrit-');
// Изоляция страницы (COOP/COEP) для потоков перевода: включает страница, когда в «Настройках» больше 1 потока.
// Флаг лежит в своём кэше, чтобы пережить перезапуск этого воркера. Выключено — ответы как раньше, без новых заголовков.
let coi = null;
const coiOn = () => coi !== null ? Promise.resolve(coi) : caches.open(F).then(c => c.match('coi')).then(r => (coi = !!r)).catch(() => (coi = false));
self.addEventListener('message', e => {
  if (!e.data || e.data.coi === undefined) return;
  coi = !!e.data.coi;
  e.waitUntil(caches.open(F).then(c => coi ? c.put('coi', new Response('1')) : c.delete('coi')).catch(() => {}).then(() => { try { e.ports[0] && e.ports[0].postMessage({ coi }); } catch (_) {} }));
});
const isolate = r => coiOn().then(on => {
  if (!on || !r || r.status === 0 || r.type === 'opaque') return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
});
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !keep(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/vendor/')) {
    e.respondWith(caches.open(V).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))).then(isolate));
    return;
  }
  const fresh = u.href + (u.search ? '&' : '?') + '_=' + Date.now();
  // the copy for offline use is written inside waitUntil, so it is finished even if the worker is stopped right after
  e.respondWith(fetch(fresh, { cache: 'no-store' }).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(C).then(x => x.put(e.request, c)).catch(() => {})); } return r; }).catch(() => caches.match(e.request)).then(isolate));
});
