// Проверка страницы offline-test.html в Node (jsdom): журнал, плашка об обрыве, кнопки, удаление модели из памяти сайта.
// Запуск: node tests/offline-lab.mjs (нужен jsdom). Настоящая модель здесь не грузится: это проверка логики, а не перевода.
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createJournal, summarize } from '../offline/journal.mjs';
import { PHRASES, checkMeaning } from '../offline/phrases.mjs';
import { hyPrompt, cleanOut } from '../offline/prompts.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
class MemStore { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

// 1. Журнал переживает «сброс вкладки»: новый объект на том же хранилище видит последний начатый шаг.
{
  const st = new MemStore(); let t = 1000;
  const a = createJournal(st, () => t);
  a.startRun('Hy-MT3', { version: 'x' });
  t += 5000; a.step('Загружаю движок');
  t += 3000; a.step('Гружу модель в движок');
  t += 1000; a.step('Перевожу фразу 3');
  t += 4000; a.alive();
  const b = createJournal(st, () => t); // «перезагрузка»
  const c = b.interrupted();
  assert.equal(c.stage, 'Перевожу фразу 3');
  assert.equal(c.secAfterStart, 9);
  assert.equal(c.secAliveAfterStage, 4);
  b.acknowledge();
  assert.equal(b.interrupted(), null, 'после показа обрыв не показывается снова');
  assert.match(b.text(), /‼ Прошлый запуск оборвался на шаге: Перевожу фразу 3/);
  b.startRun('Hy-MT3', {}); b.step('x'); b.finish({ ok: 1 });
  assert.equal(createJournal(st).interrupted(), null, 'законченный запуск — не обрыв');
}
// 1б. Журнал не растёт бесконечно.
{ const st = new MemStore(); const j = createJournal(st); for (let i = 0; i < 1000; i++) j.note('n' + i); assert.equal(j.entries().length, 700); }

// 2. Проверка смысла и промпт.
assert.deepEqual(checkMeaning(PHRASES[0], 'Встреча не в 10:30, а в 11:15.'), []);
assert.deepEqual(checkMeaning(PHRASES[0], 'Встреча в 10:30, а не в 11:00'), ['нет «11:15»']);
assert.ok(checkMeaning(PHRASES[5], 'Отправляйте версию клиенту до воскресенья').includes('нет «не»'));
assert.ok(checkMeaning(PHRASES[7], 'This is not a bug').includes('английские слова'));
assert.equal(PHRASES.length, 10);
assert.equal(hyPrompt('שלום'), 'Translate the following text into Russian.\n\nשלום');
assert.equal(cleanOut('<think>\n</think>Привет'), 'Привет');

// 3. Страница в jsdom.
const html = fs.readFileSync(new URL('../offline-test.html', import.meta.url), 'utf8');
async function openPage(store) {
  const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/offline-test.html', pretendToBeVisual: true });
  const w = dom.window;
  const nav = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
    hardwareConcurrency: 6, storage: { estimate: async () => ({ usage: 80e6, quota: 4e10 }), persist: async () => true } };
  for (const k of ['window', 'document', 'HTMLElement', 'Node']) globalThis[k] = w[k];
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  globalThis.matchMedia = () => ({ matches: false });
  const lab = await import('../offline/lab.mjs?' + Math.random());
  await lab.init();
  return { w, doc: w.document, lab };
}

// 3а. На странице только нужное: файл, одна кнопка запуска, журнал, удаление модели.
{
  const store = new MemStore();
  const p = await openPage(store);
  const buttons = [...p.doc.querySelectorAll('button')].map(b => b.textContent);
  assert.deepEqual(buttons, ['Hy-MT3: перевести 10 фраз (как в 19:00)', 'Hy-MT3: то же, но с паузой перед стартом', 'Отправить журнал', 'Скопировать сводку', 'Очистить журнал', 'Удалить модель из памяти сайта']);
  assert.match(p.doc.getElementById('env').textContent, /iOS 27 \(по версии Safari\)/);
  assert.match(p.doc.getElementById('ver').textContent, new RegExp(p.lab.VERSION));
  assert.equal(p.lab.RUN.engine, 'index-read-2315.js');
  assert.deepEqual(p.lab.RUN.read, { sync: true });
  assert.deepEqual(p.lab.RUN.params, { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 });
  // вторая кнопка: то же самое, отличаются только паузы и копия движка с паузой
  const R2 = p.lab.RUN_PAUSE;
  assert.equal(R2.engine, 'index-read-pause.js');
  assert.deepEqual(R2.params, p.lab.RUN.params);
  assert.deepEqual(Object.keys(R2.read), ['sync', 'pauseAtEndMs', 'pingUrl']); assert.equal(R2.read.sync, true); assert.equal(R2.read.pauseAtEndMs, 3000); assert.match(R2.read.pingUrl, /\/offline\/pause-ping\.txt$/);
  assert.equal(R2.afterLoadPauseMs, undefined);
  p.doc.getElementById('run2').click();
  await sleep(20);
  assert.match(p.doc.getElementById('status').textContent, /Сначала выбери файл/);
  // без файла не запускается и не пишет ложный запуск
  p.doc.getElementById('run').click();
  await sleep(20);
  assert.match(p.doc.getElementById('status').textContent, /Сначала выбери файл/);
  assert.equal(createJournal(store).interrupted(), null);
}

// 3б. Обрыв посреди загрузки: следующее открытие показывает плашку с последним шагом, один раз.
{
  const store = new MemStore();
  const j = createJournal(store);
  j.startRun('Hy-MT3: перевести 10 фраз (как в 19:00)', { version: 'x' });
  j.step('Гружу модель в движок', 'на процессор, 1286 МБ');
  const p = await openPage(store);
  const banner = p.doc.getElementById('crash');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /Последний начатый шаг: Гружу модель в движок \(на процессор, 1286 МБ\)/);
  const again = await openPage(store);
  assert.equal(again.doc.getElementById('crash').hidden, true, 'плашка показывается один раз');
}

// 4. Сводка для отправки: служебный дамп движка выкинут, по запуску — загрузка, переводы, обрыв.
{
  const st = new MemStore(); let t = Date.UTC(2026, 11, 19, 15, 18);
  const j = createJournal(st, () => (t += 1000));
  j.startRun('Hy-MT3', { version: '20 дек, 00:40' });
  for (let i = 0; i < 300; i++) j.note('движок', 'llama_model_loader: - kv  ' + i + ': general.x str = y');
  j.note('движок', 'load_tensors:          CPU model buffer size =  1281.11 MiB');
  j.step('Модель загружена', '3.4 с');
  j.note('Фраза 1', '7.6 с | Встреча не в 10:30, а в 11:15.');
  j.note('Скорость фразы 1', 'промпт 30 ток., ответ 18 ток., 2.4 ток/с');
  j.finish({ phrases: 1, avgSec: 7.6 });
  j.startRun('Hy-MT3', { version: '20 дек, 00:40' });
  j.step('Гружу модель в движок', 'на процессор');
  const j2 = createJournal(st, () => (t += 1000)); j2.acknowledge();
  const sum = summarize(j2.entries());
  assert.match(sum, /■ Hy-MT3 \(\d\d:\d\d, версия 20 дек, 00:40\)/);
  assert.match(sum, /загрузка: 3\.4 с/);
  assert.match(sum, /1\) 7\.6 с \| Встреча не в 10:30, а в 11:15\./);
  assert.match(sum, /‼ оборвался: Гружу модель в движок/);
  assert.ok(!/general\.x/.test(sum) && !/general\.x/.test(j2.text()), 'дамп выкинут');
  assert.match(j2.text(), /CPU model buffer size/);
}

// 5. «Удалить модель из памяти сайта»: только .gguf из OPFS, старые движки проверки из кэша, service worker fast.html.
{
  const store = new MemStore();
  const p = await openPage(store);
  const mkDir = (files, dirs = {}) => ({ kind: 'directory', files, dirs,
    async *entries() { for (const [n, sz] of Object.entries(files)) yield [n, { kind: 'file', getFile: async () => ({ size: sz }) }]; for (const [n, sub] of Object.entries(dirs)) yield [n, sub]; },
    removeEntry: async (n) => { if (!(n in files)) throw new Error('нет такого'); delete files[n]; } });
  const cacheDir = mkDir({ 'abc_Hy-MT3-1.8B-Q4_K_M.gguf': 1286 * 1048576, '__metadata__abc_Hy-MT3-1.8B-Q4_K_M.gguf': 200, 'other.bin': 5 });
  const root = mkDir({}, { cache: cacheDir });
  const B = 'https://anna-spb.github.io/Perevodchik/';
  const vendor = [B + 'vendor/sherpa-1.13.7/sherpa.wasm', B + 'vendor/wllama-4.1.0/index-read.js?v=x', B + 'vendor/wllama-4.1.0/compat/wllama.wasm', B + 'vendor/ort-1.31.0-dev/ort.wasm'];
  const caches = { keys: async () => ['perevodchik-vendor-sherpa-1.13.7'], open: async () => ({ keys: async () => vendor.map(url => ({ url })), delete: async (r) => { vendor.splice(vendor.indexOf(r.url), 1); return true; } }) };
  let unreg = 0;
  const serviceWorker = { getRegistrations: async () => [{ scope: B, unregister: async () => { unreg += 10; } }, { scope: B + 'offline/', unregister: async () => { unreg++; } }] };
  const log = await p.lab.deleteSiteModel({ storage: { getDirectory: async () => root }, caches, serviceWorker });
  assert.deepEqual(Object.keys(cacheDir.files), ['other.bin'], 'удалены только .gguf');
  assert.deepEqual(vendor, [B + 'vendor/sherpa-1.13.7/sherpa.wasm'], 'движок распознавания приложения в кэше остался');
  assert.equal(unreg, 1, 'снят только service worker страницы fast.html, приложение не тронуто');
  assert.ok(log.some(l => /✓ удалён cache\/abc_Hy-MT3-1\.8B-Q4_K_M\.gguf \(1286 МБ\)/.test(l)));
  assert.ok(!log.some(l => l.startsWith('✖')));
}

// 6. offline-nostore-sw.js: ответ самой страницы получает Cache-Control: no-store, всё остальное уходит в sw.js приложения как было.
{
  const listeners = { fetch: [], install: [], activate: [], message: [] };
  const fetched = [];
  const self = { addEventListener: (t, f) => listeners[t].push(f), skipWaiting: () => {}, clients: { claim: async () => {} }, location: new URL('https://anna-spb.github.io/Perevodchik/offline-nostore-sw.js') };
  const ctx = { self, location: self.location, URL, Headers, Response, Promise, Date,
    caches: { open: async () => ({ match: async () => null, put: async () => {} }), keys: async () => [], match: async () => null, delete: async () => true },
    fetch: async (u, o) => { fetched.push([String(u), o]); return new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html', 'Cache-Control': 'max-age=600' } }); } };
  ctx.importScripts = (f) => { assert.equal(f, './sw.js'); new Function(...Object.keys(ctx), fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'))(...Object.values(ctx)); };
  new Function(...Object.keys(ctx), fs.readFileSync(new URL('../offline-nostore-sw.js', import.meta.url), 'utf8'))(...Object.values(ctx));
  assert.equal(listeners.fetch.length, 2, 'свой обработчик первым, за ним обработчик sw.js');
  const fire = (req) => { const ev = { request: req, stopped: false, resp: null, respondWith(p) { this.resp = p; }, stopImmediatePropagation() { this.stopped = true; } };
    for (const f of listeners.fetch) { if (ev.stopped) break; f(ev); } return ev; };
  const nav = fire({ url: 'https://anna-spb.github.io/Perevodchik/offline-test.html', mode: 'navigate', method: 'GET' });
  const r = await nav.resp;
  assert.ok(nav.stopped, 'sw.js страницу уже не обрабатывает');
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.equal(r.status, 200);
  assert.match(fetched[0][0], /offline-test\.html\?_=\d+$/); assert.equal(fetched[0][1].cache, 'no-store');
  const wasm = fire({ url: 'https://anna-spb.github.io/Perevodchik/vendor/wllama-4.1.0/compat/wllama.wasm', mode: 'cors', method: 'GET' });
  assert.ok(!wasm.stopped && wasm.resp, 'vendor/ отдаёт sw.js приложения, как раньше');
  const wr = await wasm.resp; assert.equal(wr.headers.get('Cache-Control'), 'max-age=600', 'заголовки движка не тронуты');
}

// 7. Копия движка с паузой: отличается от index-read-2315.js только добавленными строками паузы; пауза спит и считает.
{
  const g = f => JSON.parse(fs.readFileSync(new URL('../vendor/wllama-4.1.0/' + f, import.meta.url), 'utf8').match(/var LLAMA_CPP_WORKER_CODE = (".*");/)[1]);
  const a = g('index-read-2315.js').split('\n'), b = g('index-read-pause.js').split('\n');
  const left = [...b]; for (const line of a) { const k = left.indexOf(line); assert.ok(k >= 0, 'строка старого движка пропала: ' + line); left.splice(k, 1); }
  assert.ok(left.every(l => /labPause|labSleep|labAfterPause|labFree|labPieces|\[perevodchik pause\]|^\s*(\/\/|\}|\{|if|try|let|const|while|for|catch|msg|Atomics|return|n\+\+)/.test(l) || l.trim() === ''), 'добавлено только про паузу: ' + left.join(' / '));
  const outA = fs.readFileSync(new URL('../vendor/wllama-4.1.0/index-read-2315.js', import.meta.url), 'utf8').split('\n').filter(l => !l.startsWith('var LLAMA_CPP_WORKER_CODE'));
  const outB = fs.readFileSync(new URL('../vendor/wllama-4.1.0/index-read-pause.js', import.meta.url), 'utf8').split('\n').filter(l => !l.startsWith('var LLAMA_CPP_WORKER_CODE')).slice(1);
  // вне кода воркера: всё старое на месте и по порядку; добавлены только замер памяти (lab.heap) и экспорт проверок Safari
  const extra = []; let i = 0; for (const l of outB) { if (i < outA.length && l === outA[i]) i++; else extra.push(l); }
  assert.equal(i, outA.length, 'вне кода воркера старые строки на месте');
  assert.ok(extra.every(l => /perevodchik|labHeap|lab\.heap|^\s*isSupport(JSPI|MultiThread),$|return __async\(this, null, function\* \(\) \{|return JSON\.parse\(result\);|^\s*\}\);?$|^\s*\}$/.test(l)), 'добавлено вне воркера только про замер и проверки: ' + extra.join(' / '));
  // запуск в Node: середина файла — без паузы; кусок, дошедший до конца файла, — пауза 3 с один раз
  const code = g('index-read-pause.js');
  const body = code.slice(code.indexOf('const labPauseDone = {};'), code.indexOf('// Called from EM_JS stub in cpp/wllama-patch.cpp. Without async read'));
  const msgs = []; const selfObj = { LAB_READ: { sync: true, pauseAtEndMs: 3000, pingUrl: 'x' } };
  const fsFiles = { 'm.gguf': { size: 1000 } };
  const fn = new Function('self', 'msg', 'performance', 'fsFiles', body + '; return labPauseAtEnd;')(selfObj, (m) => msgs.push(m.args[0]), performance, fsFiles);
  // освобождение кусков чтения сразу
  const fr = new Function('self', 'msg', 'performance', 'fsFiles', code.slice(code.indexOf('const labPauseDone = {};'), code.indexOf('const labSleep')) + '; return { labFree, labPieces };')(selfObj, () => {}, performance, fsFiles);
  const piece = new Uint8Array(2 * 1048576); fr.labFree(piece); assert.equal(piece.buffer.byteLength, 0); assert.deepEqual(fr.labPieces, { pieces: 1, freed: 1, freedMB: 2, failed: 0 });
  let t0 = performance.now(); fn('m.gguf', 600); assert.ok(performance.now() - t0 < 50, 'середина файла — без паузы'); assert.equal(msgs.length, 0);
  t0 = performance.now(); fn('m.gguf', 1000); const took = performance.now() - t0;
  assert.ok(took >= 2900 && took < 4000, 'пауза 3 с: ' + took);
  assert.equal(msgs[0], '[pause] Файл дочитан, жду 3 с'); assert.match(msgs[1], /^\[pause\] Пауза окончена: 3\.\d с, Atomics\.wait$/);
  t0 = performance.now(); fn('m.gguf', 1000); assert.ok(performance.now() - t0 < 50, 'второй раз не ждёт'); assert.match(msgs[2], /после паузы движок ещё читает/);
}

console.log('offline-lab: все проверки прошли');
process.exit(0);
