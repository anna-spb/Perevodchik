// Проверка страницы offline-test.html в Node (jsdom): журнал, плашка об обрыве, ход проверки с поддельным Worker.
// Запуск: NODE_PATH=<папка с jsdom>/node_modules node tests/offline-lab.mjs
// Настоящие модели здесь не грузятся: это проверка логики, а не перевода.
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createJournal, summarize, isNoise } from '../offline/journal.mjs';
import { PHRASES, checkMeaning } from '../offline/phrases.mjs';
import { hyPrompt, termsFor, maxTokensFor } from '../offline/prompts.mjs';
import { inventory, cleanup, describe } from '../offline/storage.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
class MemStore { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

// 1. Журнал переживает «сброс вкладки»: новый объект на том же хранилище видит последний начатый шаг.
{
  const st = new MemStore(); let t = 1000;
  const a = createJournal(st, () => t);
  a.startRun('NLLB', { ios: '27.2' });
  t += 5000; a.step('Скачано всего', '400 из 895 МБ');
  t += 3000; a.step('Модель создана');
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
  b.startRun('M2M', {}); b.step('x'); b.finish({ ok: 1 });
  assert.equal(createJournal(st).interrupted(), null, 'законченный запуск — не обрыв');
}
// 1б. Журнал не растёт бесконечно.
{ const st = new MemStore(); const j = createJournal(st); for (let i = 0; i < 1000; i++) j.note('n' + i); assert.equal(j.entries().length, 700); }

// 2. Проверка смысла.
assert.deepEqual(checkMeaning(PHRASES[0], 'Встреча не в 10:30, а в 11:15.'), []);
assert.deepEqual(checkMeaning(PHRASES[0], 'Встреча в 10:30, а не в 11:00'), ['нет «11:15»']);
assert.ok(checkMeaning(PHRASES[5], 'Отправляйте версию клиенту до воскресенья').includes('нет «не»'));
assert.ok(checkMeaning(PHRASES[7], 'This is not a bug').includes('английские слова'));
assert.equal(PHRASES.length, 10);

// 2б. Промпты Hy-MT3 и глоссарий: в промпт попадают только термины из фразы.
assert.deepEqual(termsFor(PHRASES[2].he), [['deploy', 'деплой'], ['production', 'прод']]);
assert.deepEqual(termsFor(PHRASES[0].he), []);
assert.match(hyPrompt(PHRASES[8].he, 'glossary'), /השחרור translates to релиз/);
assert.ok(!/Reference/.test(hyPrompt(PHRASES[0].he, 'glossary')), 'без терминов — обычный промпт');
assert.ok(hyPrompt(PHRASES[0].he, 'official').endsWith(PHRASES[0].he));
assert.equal(maxTokensFor('קצר'), 24);

// 3. Страница в jsdom.
const html = fs.readFileSync(new URL('../offline-test.html', import.meta.url), 'utf8');
async function openPage(store, workerBehaviour) {
  const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/offline-test.html', pretendToBeVisual: true });
  const w = dom.window;
  const workers = [];
  w.Worker = class {
    constructor(u, o) { this.u = String(u); this.o = o; workers.push(this); workerBehaviour(this); }
    postMessage(m) { (this.sent = this.sent || []).push(m); this.onsend && this.onsend(m); }
    terminate() { this.dead = true; }
  };
  const nav = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
    hardwareConcurrency: 6, storage: { estimate: async () => ({ usage: 80e6, quota: 4e10 }), persisted: async () => false, persist: async () => true },
    gpu: { requestAdapter: async () => ({ limits: { maxBufferSize: 1073741824, maxStorageBufferBindingSize: 1073741824 }, features: new Set(['shader-f16']), info: { vendor: 'apple', architecture: 'common-3' } }) } };
  for (const k of ['window', 'document', 'HTMLElement', 'Node']) globalThis[k] = w[k];
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  globalThis.Worker = w.Worker; globalThis.matchMedia = () => ({ matches: false });
  const lab = await import('../offline/lab.mjs?' + Math.random());
  // Кнопки ONNX-моделей со страницы убраны (на айфоне не грузятся), но путь через Worker проверяем тестовыми кнопками.
  lab.CANDIDATES.push(
    { id: 't-m2m', kind: 'tf', title: 'TEST M2M100', note: '', cfg: { task: 'translation', model: 'Xenova/m2m100_418M', dtype: 'q8', device: 'wasm', src: 'he', tgt: 'ru' } },
    { id: 't-nllb', kind: 'tf', title: 'TEST NLLB-200', note: '', cfg: { task: 'translation', model: 'Xenova/nllb-200-distilled-600M', dtype: 'q8', device: 'wasm', src: 'heb_Hebr', tgt: 'rus_Cyrl' } });
  await lab.init();
  return { w, doc: w.document, workers, lab };
}

// 3а. Обычный прогон: модель «загружается», все 10 фраз переведены, запуск закрыт.
{
  const store = new MemStore();
  const p = await openPage(store, (wk) => {
    wk.onsend = (m) => setTimeout(() => {
      if (m.type === 'load') {
        wk.onmessage({ data: { type: 'step', stage: 'Файл: скачиваю onnx/encoder_model_quantized.onnx' } });
        wk.onmessage({ data: { type: 'progress', loaded: 300e6, total: 632e6 } });
        wk.onmessage({ data: { type: 'loaded', ms: 4200 } });
      } else if (m.type === 'translate') {
        const out = PHRASES[m.id].ru.replace(' (как говорит распознавание, без цифр)', '');
        wk.onmessage({ data: { type: 'result', id: m.id, out, ms: 900 } });
      }
    }, 2);
  });
  assert.match(p.doc.getElementById('env').textContent, /iOS 27 \(по версии Safari\)/);
  assert.match(p.doc.getElementById('env').textContent, /WebGPU: есть \(apple common-3\), буфер до 1024 МБ, f16/);
  const btn = [...p.doc.querySelectorAll('button.cand')].find(b => /TEST M2M100/.test(b.textContent));
  btn.click();
  for (let i = 0; i < 100 && !/Готово/.test(p.doc.getElementById('status').textContent); i++) await sleep(20);
  assert.match(p.doc.getElementById('status').textContent, /Готово: 10 фраз, в среднем 0\.9 с/);
  assert.equal(p.doc.querySelectorAll('#results .row').length, 10);
  assert.equal(p.workers[0].o.type, 'module');
  assert.ok(p.workers[0].dead, 'Worker закрыт после прогона — память освобождается');
  const text = createJournal(store).text();
  assert.match(text, /Фраза 10 \| 0\.9 с \| Давайте назначим/);
  assert.equal(createJournal(store).interrupted(), null);
}

// 3б. «Сброс вкладки» посреди загрузки: следующее открытие показывает плашку с последним шагом.
{
  const store = new MemStore();
  const p = await openPage(store, (wk) => {
    wk.onsend = (m) => { if (m.type === 'load') setTimeout(() => wk.onmessage({ data: { type: 'step', stage: 'Файл готов onnx/decoder_model_merged_quantized.onnx', info: '476 МБ' } }), 2); /* дальше тишина: вкладку «убили» */ };
  });
  [...p.doc.querySelectorAll('button.cand')].find(b => /TEST NLLB/.test(b.textContent)).click();
  await sleep(100);
  assert.equal(p.doc.getElementById('stay').hidden, false, 'во время проверки видна просьба не уходить');
  Object.defineProperty(p.doc, 'visibilityState', { value: 'hidden', configurable: true });
  p.doc.dispatchEvent(new p.w.Event('visibilitychange'));
  await sleep(50);
  const again = await openPage(store, () => {});
  const banner = again.doc.getElementById('crash');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /Последний начатый шаг: Файл готов onnx\/decoder_model_merged_quantized\.onnx \(476 МБ\)/);
  assert.match(banner.textContent, /TEST NLLB-200/);
  assert.match(banner.textContent, /была в другом приложении/);
  assert.match(createJournal(store).text(), /Ушла со страницы посреди проверки/);
  assert.match(createJournal(store).text(), /страница была скрыта/);
  const third = await openPage(store, () => {});
  assert.equal(third.doc.getElementById('crash').hidden, true, 'плашка показывается один раз');
}

// 3в. GGUF без выбранного файла не запускается и не пишет ложный запуск.
{
  const store = new MemStore();
  const p = await openPage(store, () => {});
  [...p.doc.querySelectorAll('button.cand')].find(b => /Запасной: Hy-MT3 из файла/.test(b.textContent)).click();
  await sleep(20);
  assert.match(p.doc.getElementById('status').textContent, /Сначала выбери файл/);
  assert.equal(createJournal(store).interrupted(), null);
  const titles = [...p.doc.querySelectorAll('button.cand')].map(b => b.textContent);
  assert.ok(titles[0].startsWith('Сохранить модель в память сайта'), 'первая кнопка — сохранить модель');
  assert.ok(titles.some(t => /Удалить лишнее, Hy-MT3 оставить/.test(t)) && titles.some(t => /вместе с сохранённой Hy-MT3/.test(t)));
  assert.ok(/^E как в 19:00/.test(titles.filter(t => !/^Сохранить|^Удалить|^Остановить|^Проверить/.test(t))[0]), 'первым запуском идёт E как в 19:00');
  assert.ok(!titles.some(t => /видеочип|Qwen|Gemma|Замер/.test(t)), 'лишних кнопок нет');
}


// 3г. Автоповтор: прошлый запуск «сама повторяет загрузку» оборвался на загрузке — страница сама ставит следующую попытку.
{
  const store = new MemStore();
  const j = createJournal(store);
  j.startRun('Hy-MT3 из памяти сайта: сама повторяет загрузку до 10 раз', { cid: 'site-retry', loadTry: 1, loadTries: 10 });
  j.step('Гружу модель в движок', 'на процессор, из памяти сайта');
  store.setItem('olab.retry.v1', JSON.stringify({ cid: 'site-retry', n: 1, t0: Date.now() - 5000 }));
  const p = await openPage(store, () => {});
  assert.match(p.doc.getElementById('status').textContent, /Через 5 с сама начну попытку 2 из 10/);
  assert.equal(p.doc.getElementById('retryStop').hidden, false);
  p.doc.getElementById('retryStop').click();
  assert.equal(store.getItem('olab.retry.v1'), null, 'остановка стирает счётчик');
  assert.match(p.doc.getElementById('status').textContent, /Повторы остановлены/);
  // обрыв не на загрузке: повторов нет
  const j2 = createJournal(store);
  j2.startRun('Hy-MT3 из памяти сайта: сама повторяет загрузку до 10 раз', { cid: 'site-retry' });
  j2.step('Перевожу фразу 3', '...');
  store.setItem('olab.retry.v1', JSON.stringify({ cid: 'site-retry', n: 2, t0: 0 }));
  const p2 = await openPage(store, () => {});
  assert.equal(p2.doc.getElementById('retryStop').hidden, true);
  assert.equal(store.getItem('olab.retry.v1'), null);
  assert.match(createJournal(store).text(), /Повторы не нужны/);
  // десятая попытка оборвалась: сдаётся
  const j3 = createJournal(store);
  j3.startRun('Hy-MT3 из памяти сайта: сама повторяет загрузку до 10 раз', { cid: 'site-retry' });
  j3.step('Гружу модель в движок', '');
  store.setItem('olab.retry.v1', JSON.stringify({ cid: 'site-retry', n: 10, t0: 0 }));
  const p3 = await openPage(store, () => {});
  assert.match(p3.doc.getElementById('status').textContent, /больше не повторяю/);
  assert.equal(store.getItem('olab.retry.v1'), null);
}

// 4. Изоляция для потоков: регистрируем свой service worker только на fast.html и не уходим в бесконечные перезагрузки.
{
  const store = new MemStore();
  const p = await openPage(store, () => {});
  const mk = (path, iso, ss) => {
    let reloaded = 0, registered = null;
    const win = { crossOriginIsolated: iso, location: { pathname: path, reload: () => { reloaded++; } } };
    const nav = { serviceWorker: { controller: null, register: async (u, o) => { registered = { u: String(u), o }; return { active: {} }; } } };
    return { win, nav, ss, get reloaded() { return reloaded; }, get registered() { return registered; } };
  };
  const ss = new MemStore();
  let t = mk('/Perevodchik/offline/fast.html', false, ss);
  assert.equal(await p.lab.ensureIsolation(t.win, t.nav, ss), 'reloading');
  assert.match(t.registered.u, /offline\/coi-sw\.js$/);
  assert.match(t.registered.o.scope, /\/offline\/$/);
  assert.equal(t.reloaded, 1);
  t = mk('/Perevodchik/offline/fast.html', false, ss); assert.equal(await p.lab.ensureIsolation(t.win, t.nav, ss), 'reloading');
  t = mk('/Perevodchik/offline/fast.html', false, ss); assert.equal(await p.lab.ensureIsolation(t.win, t.nav, ss), 'failed', 'после двух попыток сдаёмся');
  assert.equal(t.reloaded, 0);
  t = mk('/Perevodchik/offline-test.html', false, new MemStore()); assert.equal(await p.lab.ensureIsolation(t.win, t.nav, new MemStore()), 'not-fast-page');
  t = mk('/Perevodchik/offline/fast.html', true, new MemStore()); assert.equal(await p.lab.ensureIsolation(t.win, t.nav, new MemStore()), 'isolated');
}

// 5. Сводка для отправки: служебный дамп движка выкинут, по запуску — загрузка, переводы, обрыв, память.
{
  const st = new MemStore(); let t = Date.UTC(2026, 11, 19, 15, 18);
  const j = createJournal(st, () => (t += 1000));
  j.startRun('Hy-MT3 надёжно: 1 поток', { version: '19 дек, 20:50', isolated: false });
  for (let i = 0; i < 300; i++) j.note('движок', 'llama_model_loader: - kv  ' + i + ': general.x str = y');
  j.note('движок', 'print_info: n_layer = 32');
  j.note('движок', 'load_tensors:          CPU model buffer size =  1281.11 MiB');
  j.note('движок', '[heap] 1408 MB (file read)');
  j.step('Модель загружена', '4.0 с');
  j.note('Фраза 1', '7.6 с | Встреча не в 10:30, а в 11:15.');
  j.note('Скорость фразы 1', 'первое слово через 2.1 с, ответ 14 ток., 2.5 ток/с');
  j.finish({ phrases: 1, avgSec: 7.6 });
  j.startRun('Hy-MT3: 2 потока', { version: '19 дек, 20:50', isolated: true });
  j.step('Гружу модель в движок', 'на процессор');
  const j2 = createJournal(st, () => (t += 1000)); j2.acknowledge();
  const sum = summarize(j2.entries());
  assert.match(sum, /■ Hy-MT3 надёжно: 1 поток .*потоки: нет/);
  assert.match(sum, /загрузка: 4\.0 с/);
  assert.match(sum, /1\) 7\.6 с \| Встреча не в 10:30, а в 11:15\./);
  assert.match(sum, /память WASM до 1408 МБ/);
  assert.match(sum, /■ Hy-MT3: 2 потока .*потоки: есть\)\n‼ оборвался: Гружу модель в движок/);
  assert.ok(!/general\.x/.test(sum));
  assert.ok(!/general\.x/.test(j2.text()), 'дамп выкинут и из полного журнала');
  assert.match(j2.text(), /CPU model buffer size/);
  assert.equal(summarize(j2.entries(), true).split('■').length, 2, 'только последний запуск');
  assert.ok(sum.length < 2000);
}

// 6. Память сайта: опись и очистка. Кэши приложения и localStorage не трогаем; Hy-MT3 — по выбору.
{
  const mkResp = (len) => ({ headers: { get: (h) => h === 'content-length' ? String(len) : null } });
  const store = { 'perevodchik-v4': { a: 1000 }, 'perevodchik-vendor-sherpa-1.13.7': { w: 27e6 }, 'perevodchik-ivrit-zipformer-v1': { e: 70e6 }, 'perevodchik-ivrit-transformers-v1': { enc: 288e6, dec: 344e6 } };
  const cs = { keys: async () => Object.keys(store), open: async (n) => ({ keys: async () => Object.keys(store[n]), match: async (k) => mkResp(store[n][k]) }), delete: async (n) => { const had = n in store; delete store[n]; return had; } };
  const mkDir = (files, dirs = {}) => {
    const d = { kind: 'directory', files, dirs,
      async *entries() { for (const [n, sz] of Object.entries(files)) yield [n, { kind: 'file', getFile: async () => ({ size: sz }) }]; for (const [n, sub] of Object.entries(dirs)) yield [n, sub]; },
      removeEntry: async (n) => { if (!(n in files)) throw new Error('нет такого'); delete files[n]; } };
    return d;
  };
  const cacheDir = mkDir({ 'abc_Hy-MT3.gguf': 1286e6, '__metadata__abc_Hy-MT3.gguf': 200, 'def_Qwen3-0.6B-Q8_0.gguf': 639e6, '__metadata__def_Qwen3-0.6B-Q8_0.gguf': 200 });
  const root = mkDir({}, { cache: cacheDir });
  const ls = new MemStore(); ls.setItem('gm-key', 'AIza'); ls.setItem('olab.journal.v1', '[]');
  Object.defineProperty(ls, 'length', { get: () => ls.m.size }); ls.key = (i) => [...ls.m.keys()][i];
  const dbs = ['ort-cache']; const idb = { databases: async () => dbs.map(name => ({ name })), deleteDatabase: (n) => { const r = {}; setTimeout(() => { dbs.splice(dbs.indexOf(n), 1); r.onsuccess(); }, 1); return r; } };
  const env = { caches: cs, storage: { estimate: async () => ({ usage: 2.7e9 }), getDirectory: async () => root }, localStorage: ls, indexedDB: idb };
  const inv = await inventory(env);
  assert.equal(inv.caches.length, 4); assert.equal(inv.opfs.length, 4);
  assert.match(describe(inv, 'abc_Hy-MT3'), /cache\/abc_Hy-MT3\.gguf: 1226 МБ — сохранённая Hy-MT3/);
  const r = await cleanup(env, { hyKey: 'abc_Hy-MT3', keepHy: true });
  assert.deepEqual(Object.keys(store).sort(), ['perevodchik-ivrit-zipformer-v1', 'perevodchik-v4', 'perevodchik-vendor-sherpa-1.13.7']);
  assert.deepEqual(Object.keys(cacheDir.files).sort(), ['__metadata__abc_Hy-MT3.gguf', 'abc_Hy-MT3.gguf']);
  assert.equal(dbs.length, 0);
  assert.equal(ls.getItem('gm-key'), 'AIza', 'ключ Gemini на месте');
  assert.ok(r.log.some(l => /✓ удалён кэш perevodchik-ivrit-transformers-v1 \(603 МБ\)/.test(l)));
  await cleanup(env, { hyKey: 'abc_Hy-MT3', keepHy: false });
  assert.equal(Object.keys(cacheDir.files).length, 0, 'Hy-MT3 удаляется только второй кнопкой');
}


{ // учёт места: проба пишет, удаляет, читает estimate; describe показывает невидимое
  const st = await import('../offline/storage.mjs');
  let usage = 1411 * 1048576; const files = new Map();
  const root = { async getFileHandle(n) { return { async createWritable() { let sz = 0; return { async write(c) { sz += c.length; }, async close() { files.set(n, sz); usage += sz; } }; } }; },
    async removeEntry(n) { usage -= files.get(n); files.delete(n); }, async *entries() {} };
  const env = { storage: { estimate: async () => ({ usage }), getDirectory: async () => root } };
  const notes = []; const r = await st.probeAccounting(env, t => notes.push(t), async () => {});
  assert.equal(r.written - r.before, 100); assert.equal(r.later, r.before); assert.equal(notes.length, 4);
  const inv = { total: 1411, caches: [{ name: 'perevodchik-v4', mb: 0, files: 11, noLen: 0, app: true }], opfs: [], idb: [], idbChecked: true, ls: { keys: 19, kb: 173 }, errors: [] };
  const d = st.describe(inv, null);
  assert.match(d, /файлов нет/); assert.match(d, /баз нет/); assert.match(d, /ещё 1411 МБ, которых страница не видит/);
}


{ // попытка подряд: считаем оборванные запуски подряд за 20 минут
  const { crashStreak } = await import('../offline/journal.mjs');
  const t = 1e12; const run = (dt) => ({ k: 'run', s: 'Запуск: X', t: t + dt });
  const E = [run(0), { k: 'run', s: 'Конец: X', t: t + 1 }, run(60000), { k: 'crash', s: 'Прошлый запуск оборвался на шаге: Y', t: t + 70000 }, run(80000), { k: 'crash', s: 'Прошлый…', t: t + 90000 }];
  assert.equal(crashStreak(E, t + 100000), 2);
  assert.equal(crashStreak(E.slice(0, 2), t + 100000), 0);
  assert.equal(crashStreak(E, t + 3600000), 0);
  const lab = await import('../offline/lab.mjs');
  assert.equal(lab.CANDIDATES[0].id, 'e-1900'); assert.equal(lab.CANDIDATES[0].engine, 'index-read-2315.js');
  lab.CANDIDATES.shift();
  assert.equal(lab.CANDIDATES[0].id, 'site-retry'); assert.equal(lab.CANDIDATES[0].retry, 10);
  lab.CANDIDATES.shift();
  const ids = lab.CANDIDATES.map(c => c.id);
  assert.deepEqual(ids.slice(0, 7), ['ab-b2', 'ab-e2', 'ab-e', 'ab-a', 'ab-b', 'ab-c', 'ab-d']);
  assert.ok(lab.CANDIDATES[0].read.chunkMB === 4 && lab.CANDIDATES[0].read.progress && lab.CANDIDATES[1].read.progress && lab.CANDIDATES[1].pulseMs === 250 && lab.CANDIDATES[2].read.sync && !lab.CANDIDATES[3].read && lab.CANDIDATES[4].read && lab.CANDIDATES[5].quiet && lab.CANDIDATES[6].warm);
  const { sincePrevRun } = await import('../offline/journal.mjs');
  assert.equal(sincePrevRun([{ k: 'run', s: 'Запуск: X', t: 0 }, { k: 'note', s: 'n', t: 5000 }, { k: 'crash', s: 'c', t: 60000 }], 65000), 60);
  assert.equal(sincePrevRun([], 1), null);
}

console.log('offline-lab: все проверки прошли');
process.exit(0);
