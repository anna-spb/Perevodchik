// asr-worker.js, сообщение 'fetch': модель распознавания качается в кэш потоком, без движка; недокачанный файл удаляется.
// Запуск: node tests/worker-fetch.mjs
import vm from 'node:vm'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const code = fs.readFileSync(new URL('../asr-worker.js', import.meta.url), 'utf8');
function run({ sizes, short = {}, cachedNames = [] }) {
  const store = new Map(); const sent = []; const fetched = [];
  for (const n of cachedNames) store.set('https://model.local/' + n, { len: 7 });
  const cache = {
    match: async (k) => store.has(k) ? new Response('x', { headers: { 'x-len': String(store.get(k).len) } }) : undefined,
    put: async (k, r) => { const b = new Uint8Array(await r.arrayBuffer()); store.set(k, { len: +r.headers.get('x-len'), got: b.length }); },
    delete: async (k) => store.delete(k),
  };
  const ctx = { self: {}, postMessage: (m) => sent.push(m), URL, Response, TransformStream, ReadableStream, Uint8Array, Promise, Math, String, Error, JSON, Date, performance,
    fetch: async (u) => { const name = u.split('/').pop(); fetched.push(name); const n = sizes[name]; const real = n - (short[name] || 0);
      return new Response(new ReadableStream({ start(c) { for (let i = 0; i < real; i += 1e6) c.enqueue(new Uint8Array(Math.min(1e6, real - i))); c.close(); } }), { headers: { 'content-length': String(n) } }); } };
  ctx.self = Object.assign(ctx, { location: { href: 'https://anna-spb.github.io/Perevodchik/asr-worker.js' }, caches: { open: async () => cache } });
  vm.createContext(ctx); vm.runInContext(code, ctx);
  ctx.onmessage({ data: { type: 'fetch' } });
  return { store, sent, fetched, done: () => new Promise((r) => { const t = setInterval(() => { if (sent.some((m) => m.type === 'fetched' || m.type === 'error')) { clearInterval(t); r(); } }, 5); }) };
}
const sizes = { 'tokens.txt': 5000, 'decoder.int8.onnx': 2.5e6, 'joiner.int8.onnx': 1.2e6, 'encoder.int8.onnx': 6.3e6 };
{
  const r = run({ sizes, cachedNames: ['tokens.txt'] }); await r.done();
  assert.ok(r.sent.some((m) => m.type === 'fetched'));
  assert.deepEqual(r.fetched, ['decoder.int8.onnx', 'joiner.int8.onnx', 'encoder.int8.onnx', 'decoder.int8.onnx'].slice(0, 3), 'уже лежащий tokens.txt не качается');
  for (const n of ['decoder.int8.onnx', 'joiner.int8.onnx', 'encoder.int8.onnx']) { const e = r.store.get('https://model.local/' + n); assert.equal(e.len, sizes[n]); assert.equal(e.got, sizes[n]); }
  assert.ok(r.sent.filter((m) => m.type === 'stored').every((m) => m.how === 'потоком'));
  assert.ok(!r.sent.some((m) => m.type === 'ready'), 'движок не запускался');
}
{
  const r = run({ sizes, short: { 'joiner.int8.onnx': 1000 } }); await r.done();
  const err = r.sent.find((m) => m.type === 'error'); assert.match(err.message, /не скачался joiner\.int8\.onnx \(файл пришёл не целиком\)/);
  assert.ok(!r.store.has('https://model.local/joiner.int8.onnx'), 'недокачанный файл удалён');
}
// замер памяти: страницы по 64 КБ с ненулевыми байтами
{
  const ctx = { self: {}, postMessage() {}, URL, Uint32Array, Math, Date }; ctx.self = Object.assign(ctx, { location: { href: 'https://x/asr-worker.js' } });
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const u8 = new Uint8Array(64 * 1048576); for (let p = 0; p < 32; p++) u8[p * 65536 * 2 + 5] = 1; // 32 записанные страницы = 2 МБ
  const st = ctx.heapStats(u8); assert.equal(st.heapMB, 64); assert.equal(st.usedMB, 2);
  const tmp = new Uint8Array(3 * 1048576); assert.equal(ctx.freeNow(tmp), 3); assert.equal(tmp.buffer.byteLength, 0, 'буфер отдан сразу (transfer(0))');
  assert.equal(ctx.freeNow(null), 0);
  assert.match(code, /M\.FS\.writeFile\('\/' \+ name, bytes, \{ canOwn: true \}\)/, 'модель в MEMFS без второй копии');
}
console.log('worker-fetch: все проверки прошли');
