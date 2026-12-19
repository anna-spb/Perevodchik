// Сервис-воркер только для страницы offline-test.html (scope = этот файл).
// Зачем: WebKit не кладёт страницу в back-forward cache, если у её ответа HTTPS и заголовок Cache-Control: no-store
// (Source/WebCore/history/BackForwardCache.cpp, canCacheLocalFrame: httpsNoStoreKey). GitHub Pages такой заголовок не ставит,
// поэтому ставим его сами — на ответ самой страницы и больше ни на что.
// Всё остальное (vendor/, wasm, модули) идёт через sw.js приложения без изменений: он подключён ниже как есть.
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // не страница — пусть обработает sw.js
  const u = new URL(e.request.url);
  const fresh = u.href + (u.search ? '&' : '?') + '_=' + Date.now();
  e.respondWith(fetch(fresh, { cache: 'no-store' }).then((r) => {
    const h = new Headers(r.headers);
    h.set('Cache-Control', 'no-store');
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
  }).catch(() => caches.match(e.request)));
  e.stopImmediatePropagation(); // ответ дан, обработчик sw.js для страницы не нужен
});
importScripts('./sw.js');
