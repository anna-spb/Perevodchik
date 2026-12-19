// Runs asr-worker.js the way a browser worker would (no `process`, WorkerGlobalScope present), inside a node vm.
import vm from 'node:vm'; import fs from 'node:fs'; import path from 'node:path';
const [repo, modelDir, wavPath] = process.argv.slice(2);
const msgs = []; const store = new Map(); let netFetches = 0;
const cacheApi = { open: async () => ({ match: async k => store.has(k) ? store.get(k).clone() : undefined, put: async (k, r) => { store.set(k, new Response(await r.arrayBuffer(), { headers: r.headers })); }, delete: async k => store.delete(k) }) };
function fakeFetch(u) {
  u = String(u); let p;
  if (u.startsWith('http://app.local/')) p = path.join(repo, u.slice(17).split('?')[0]);
  else if (u.startsWith('http://model.test/')) { p = path.join(modelDir, u.slice(18)); netFetches++; }
  else if (u.startsWith('http://dead.test/')) return Promise.resolve(new Response('no', { status: 404 }));
  else return Promise.reject(new Error('blocked ' + u));
  if (!fs.existsSync(p)) return Promise.resolve(new Response('no', { status: 404 }));
  const b = fs.readFileSync(p); return Promise.resolve(new Response(b, { headers: { 'content-length': String(b.length) } }));
}
const ctx = { WorkerGlobalScope: function () {}, location: { href: 'http://app.local/asr-worker.js' }, fetch: fakeFetch, caches: cacheApi,
  postMessage: m => msgs.push(m), console, performance, WebAssembly, TextDecoder, TextEncoder, Response, URL, setTimeout, clearTimeout, crypto: globalThis.crypto, Float32Array, Uint8Array };
ctx.self = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
ctx.importScripts = (...urls) => { for (const u of urls) { const p = path.join(repo, new URL(u).pathname); vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: p }); } };
vm.runInContext(fs.readFileSync(path.join(repo, 'asr-worker.js'), 'utf8'), ctx, { filename: 'asr-worker.js' });
const post = d => ctx.onmessage({ data: d });
const until = async (type, ms = 120000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = msgs.find(x => x.type === type || x.type === 'error'); if (m) { if (m.type === 'error') throw new Error('worker error: ' + m.message); return m; } await new Promise(r => setTimeout(r, 20)); } throw new Error('timeout ' + type); };
const opts = { bases: ['http://dead.test/', 'http://model.test/'], files: ['tokens.txt', 'model.int8.onnx'],
  modelConfig: { zipformer2Ctc: { model: '/model.int8.onnx' }, tokens: '/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0 } };
let t0 = Date.now(); post({ type: 'init', opts }); const ready = await until('ready');
console.log('ready in', Date.now() - t0, 'ms, fromNet', ready.fromNet, 'net fetches', netFetches);
// read wav (16-bit mono 16k)
const w = fs.readFileSync(wavPath); const pcm = new Int16Array(w.buffer.slice(w.byteOffset + 44, w.byteOffset + w.length - ((w.length - 44) % 2)));
const f = Float32Array.from(pcm, x => x / 32768);
post({ type: 'start' });
t0 = Date.now();
for (let i = 0; i < f.length; i += 1600) post({ type: 'audio', samples: f.slice(i, i + 1600) });
post({ type: 'finish' }); await until('finished');
const dt = (Date.now() - t0) / 1000, sec = f.length / 16000;
const finals = msgs.filter(m => m.type === 'final'), partials = msgs.filter(m => m.type === 'partial' && m.text);
console.log('audio', sec.toFixed(1), 's, processed in', dt.toFixed(2), 's, rtf', (dt / sec).toFixed(3));
console.log('partials', partials.length, 'finals', finals.length, JSON.stringify(finals.map(x => [x.text, x.reason, +x.audioAt.toFixed(2)])));
const sp = msgs.filter(m => m.type === 'speed').pop(); console.log('speed msg', sp && sp.rtf.toFixed(3));
// second init from cache: new context
console.log('cache entries', store.size);
// second launch: a fresh worker must take the model from the cache, not the network
{
  const before = netFetches; const msgs2 = [];
  const c2 = Object.assign({}, ctx, { postMessage: m => msgs2.push(m) }); delete c2.onmessage; c2.self = c2; c2.globalThis = c2; vm.createContext(c2);
  c2.importScripts = (...urls) => { for (const u of urls) { const p = path.join(repo, new URL(u).pathname); vm.runInContext(fs.readFileSync(p, 'utf8'), c2, { filename: p }); } };
  vm.runInContext(fs.readFileSync(path.join(repo, 'asr-worker.js'), 'utf8'), c2);
  const t = Date.now(); c2.onmessage({ data: { type: 'init', opts } });
  while (!msgs2.some(m => m.type === 'ready' || m.type === 'error') && Date.now() - t < 60000) await new Promise(r => setTimeout(r, 20));
  const r = msgs2.find(m => m.type === 'ready' || m.type === 'error');
  console.log('second launch:', r.type, r.message || '', 'fromNet', r.fromNet, 'new net fetches', netFetches - before, 'in', Date.now() - t, 'ms');
  if (r.type !== 'ready' || r.fromNet || netFetches !== before) { console.log('FAIL cache'); process.exit(1); }
}
console.log('worker-sim: ok');
