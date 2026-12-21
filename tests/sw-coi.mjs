// sw.js: COOP/COEP only after the page asks for them (threads > 1), off again on request; the flag survives a worker restart.
import vm from 'node:vm'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const code = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const store = new Map();
const caches = { open: async n => { if (!store.has(n)) store.set(n, new Map()); const m = store.get(n); return { match: async k => m.get(String(k && k.url || k)), put: async (k, v) => m.set(String(k && k.url || k), v), delete: async k => m.delete(String(k && k.url || k)) }; }, keys: async () => [...store.keys()], delete: async n => store.delete(n), match: async () => undefined };
function boot() {
  const h = {}; const ctx = { self: null, caches, fetch: async () => new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } }), Response, Headers, URL, Date, Promise, location: { origin: 'https://a.test' }, addEventListener: (t, f) => { h[t] = f; } };
  ctx.self = ctx; vm.createContext(ctx); vm.runInContext(code, ctx); return h;
}
async function get(h, url = 'https://a.test/Perevodchik/index.html') {
  let p; h.fetch({ request: { url, method: 'GET', cache: 'default', mode: 'navigate' }, respondWith: x => { p = x; }, waitUntil() {} }); return p;
}
async function tell(h, on) { let w; let got; h.message({ data: { coi: on }, ports: [{ postMessage: m => { got = m; } }], waitUntil: x => { w = x; } }); await w; return got; }
let h = boot();
let r = await get(h); assert.equal(r.headers.get('Cross-Origin-Embedder-Policy'), null, 'по умолчанию как раньше');
assert.equal((await tell(h, true)).coi, true);
r = await get(h); assert.equal(r.headers.get('Cross-Origin-Opener-Policy'), 'same-origin'); assert.equal(r.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
assert.equal(await r.text(), 'ok');
h = boot(); r = await get(h); assert.equal(r.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp', 'флаг пережил перезапуск воркера');
r = await get(h, 'https://a.test/Perevodchik/vendor/wllama-4.1.0/compat/wllama.wasm'); assert.equal(r.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp', 'и движок тоже');
await tell(h, false); r = await get(h); assert.equal(r.headers.get('Cross-Origin-Embedder-Policy'), null, 'выключено');
h = boot(); r = await get(h); assert.equal(r.headers.get('Cross-Origin-Embedder-Policy'), null);
console.log('sw-coi: все проверки прошли');
