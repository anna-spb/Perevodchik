// Изоляция страницы для потоков WASM: добавляет COOP/COEP к ответам своего сайта.
// Действует только на папку offline/ (scope), основное приложение не трогает.
// Чужие сайты (huggingface.co, jsdelivr) не перехватываются: их запросы идут с CORS, и COEP их пропускает.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  if (r.cache === 'only-if-cached' && r.mode !== 'same-origin') return;
  // Свои файлы страницы — всегда свежие (метка ?_= обходит 10-минутный кэш GitHub); движки в vendor/ не меняются по адресу.
  const u = new URL(r.url);
  const fresh = u.pathname.includes('/vendor/') ? r : fetch(u.href + (u.search ? '&' : '?') + '_=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
  e.respondWith((fresh === r ? fetch(r) : fresh).then((res) => {
    if (!res || res.status === 0 || res.type === 'opaque') return res;
    const h = new Headers(res.headers);
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
    h.set('Cross-Origin-Embedder-Policy', 'require-corp');
    h.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  }));
});
