// Перевод в приложении (offline/mt.mjs + index.html) с поддельным движком wllama и поддельным IndexedDB.
// Запуск: node tests/app-mt.mjs (нужен jsdom). Настоящая модель тут не грузится: проверяется порядок шагов, журнал, обрывы, интерфейс.
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createMt, splitWords, PARAMS, ENGINE, RETRY_WAIT_MS } from '../offline/mt.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class MemStore { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
globalThis.document = globalThis.document || { visibilityState: 'visible' };

// поддельный IndexedDB: одно хранилище, get/put/delete
function fakeIdb() {
  const data = new Map();
  return { data, open() {
    const req = {};
    setTimeout(() => {
      const db = { objectStoreNames: { contains: () => true }, createObjectStore() {}, close() {},
        transaction() {
          const tx = {}; const ops = [];
          const mk = (f) => { const r = {}; ops.push(() => { r.result = f(); r.onsuccess && r.onsuccess(); }); return r; };
          tx.objectStore = () => ({ get: (k) => mk(() => data.get(k)), put: (v, k) => mk(() => { data.set(k, v); }), delete: (k) => mk(() => { data.delete(k); }) });
          setTimeout(() => { ops.forEach((o) => o()); tx.oncomplete && tx.oncomplete(); }, 1);
          return tx;
        } };
      req.result = db; req.onupgradeneeded && req.onupgradeneeded(); req.onsuccess && req.onsuccess();
    }, 1);
    return req;
  } };
}

// поддельный движок: запоминает, как его создали; loadModel можно «повесить», чтобы изобразить смерть вкладки
function fakeEngine(opts = {}) {
  const seen = { urls: [], loads: [], prompts: [], exits: 0 };
  const importEngine = async (url) => {
    seen.urls.push(url); seen.read = JSON.parse(JSON.stringify(globalThis.LAB_READ));
    class Wllama {
      constructor(paths, cfg) { seen.paths = paths; this.log = cfg.logger; }
      setCompat(c) { seen.compat = c; }
      async loadModel(files, p) {
        seen.loads.push({ name: files[0].name, size: files[0].size, p });
        this.log.log('[pause] Файл дочитан, жду 3 с'); this.log.log('[pause] Память движка перевода: 1344 МБ wasm, записано ≈1290 МБ (замер 80 мс)'); this.log.log('[pause] Пауза окончена: 3.0 с, Atomics.wait');
        if (opts.hang) return new Promise(() => {});
        if (opts.fail) throw new Error('memory');
      }
      async createChatCompletion(req) { const t = req.messages[0].content; seen.prompts.push(t); seen.maxTokens = req.max_tokens; return { choices: [{ message: { content: '<think></think>RU(' + t.split('\n\n')[1].split(' ').length + ')' } }], timings: opts.timings }; }
      exit() { seen.exits++; return Promise.resolve(); }
    }
    return { Wllama, isSupportRelaxedSIMD: () => !!opts.relaxed, isSupportJSPI: () => false, isSupportMultiThread: async () => !!opts.shared };
  };
  return { seen, importEngine };
}
const statusLog = [];
const ui = { status: (t, k) => statusLog.push([t, k]), err: (s, m) => statusLog.push(['ERR', s + ': ' + m]), extra: () => 'журнал ошибок приложения' };
const model = () => new File([new Uint8Array(1000)], 'Hy-MT3-1.8B-Q4_K_M.gguf');

// 1. Длинные строки режутся по 25 слов
assert.deepEqual(splitWords('a b c', 2), ['a b', 'c']);
assert.equal(splitWords(Array(60).fill('מילה').join(' ')).length, 5, 'по 12 слов');

// 2. Выбранный файл: сохраняется в телефоне, грузится как кнопка «с паузой перед стартом», переводит по очереди
{
  const store = new MemStore(), idb = fakeIdb(), eng = fakeEngine();
  const mt = createMt('21 дек, 09:30', ui, { storage: store, idb, importEngine: eng.importEngine });
  assert.equal(await mt.start(model()), true);
  assert.equal(mt.state, 'ready');
  assert.match(eng.seen.urls[0], new RegExp('/vendor/wllama-4\\.1\\.0/' + ENGINE.replace('.', '\\.') + '\\?v=21'));
  assert.equal(eng.seen.read.sync, true); assert.equal(eng.seen.read.pauseAtEndMs, 3000); assert.match(eng.seen.read.pingUrl, /offline\/pause-ping\.txt$/);
  assert.deepEqual(eng.seen.loads[0].p, Object.assign({ log_level: 2 }, PARAMS));
  assert.deepEqual(PARAMS, { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1, n_parallel: 1 }, 'параметры как в 01:30');
  assert.match(eng.seen.compat.wasm, /compat\/wllama\.wasm$/);
  assert.equal(idb.data.get('gguf').name, 'Hy-MT3-1.8B-Q4_K_M.gguf', 'файл лёг в телефон');
  const text = mt.journal.text();
  for (const s of ['Модель сохранена в телефоне', 'Память перевода | 1344 МБ wasm, записано ≈1290 МБ', 'Загружаю движок wllama 4.1.0', 'Гружу модель в движок', 'Файл дочитан, жду 3 с', 'Пауза окончена | 3.0 с, Atomics.wait; движок создаёт контекст', 'Модель загружена'])
    assert.ok(text.includes(s), 'в журнале нет: ' + s);
  // две строки подряд: вторая ждёт первую; длинная — кусками
  const parts = []; const p1 = mt.translate('שלום לכולם'); await Promise.resolve(); const p2 = mt.translate(Array(30).fill('מילה').join(' '), (soFar, k, n) => parts.push([soFar, k, n]));
  assert.equal(mt.queued, 2);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.ru, 'RU(2)'); assert.equal(r2.ru, 'RU(12) RU(12) RU(6)');
  assert.deepEqual(parts, [['RU(12)', 1, 3], ['RU(12) RU(12)', 2, 3]], 'русский по мере готовности'); assert.ok(r1.ms >= 0 && r2.waitMs >= 0);
  assert.equal(eng.seen.prompts[0], 'Translate the following text into Russian.\n\nשלום לכולם');
  assert.equal(mt.queued, 0);
  assert.match(mt.journal.text(), /Строка 1 \| [\d.]+ с перевод, [\d.]+ с ждала очереди \| RU\(2\)/);
  // закрыла страницу — не обрыв, движок закрыт
  mt.onHide(false); assert.equal(eng.seen.exits, 1);
  const again = createMt('21 дек, 09:30', ui, { storage: store, idb, importEngine: fakeEngine().importEngine });
  await again.boot(); assert.ok(!statusLog.some(([a]) => a === 'ERR'), 'обрыва не было'); assert.equal(again.state, 'ready', 'при открытии модель из телефона грузится сама');
  again.onHide(false);
}

// 3. Вкладка умерла при загрузке: при следующем открытии сама НЕ повторяет (повтор сразу после обрыва падал 3 из 3),
// кнопка оживает через RETRY_WAIT_MS после обрыва; по кнопке грузит, удачная загрузка сбрасывает счётчик
{
  const store = new MemStore(), idb = fakeIdb();
  const first = createMt('v', ui, { storage: store, idb, importEngine: fakeEngine({ hang: true }).importEngine });
  first.start(model()); await sleep(30); // «вкладка умерла» на шаге загрузки
  const died = first.journal.interrupted(); assert.match(died.stage, /Пауза окончена/);
  let t = Date.now();
  const mt = createMt('v', ui, { storage: store, idb, importEngine: fakeEngine().importEngine, now: () => t });
  statusLog.length = 0; assert.equal(await mt.boot(), false);
  assert.equal(mt.state, 'failed', 'сама не грузит'); assert.ok(!/Повторяю загрузку сама/.test(mt.journal.text()));
  assert.match(mt.journal.text(), /Сама не повторяю \| загрузка оборвалась \(1-й раз подряд\); кнопка «Загрузить перевод» оживёт через (29|30) с/);
  assert.equal(mt.retryAt, died.alive + RETRY_WAIT_MS, 'кнопка оживает через 30 с после обрыва');
  assert.match(statusLog.at(-1)[0], /оборвалась\. Подожди, пока кнопка/);
  assert.ok(statusLog.some(([a, b]) => a === 'ERR' && /оборвалась на шаге/.test(b)), 'обрыв в журнале ошибок');
  assert.equal(await mt.start(null), true); assert.equal(mt.state, 'ready');
  assert.equal(store.getItem('mt.tries'), '0'); mt.onHide(false);
}

// 3б. Упало, когда перевод уже был в памяти (на распознавании или «Слушать»): при следующем открытии перевод сама не грузит
{
  const store = new MemStore(), idb = fakeIdb();
  const a = createMt('v', ui, { storage: store, idb, importEngine: fakeEngine().importEngine });
  await a.start(model()); a.step('Нажала «Слушать»: включаю микрофон'); // «вкладка умерла»
  statusLog.length = 0;
  const eng2 = fakeEngine(); const b = createMt('v', ui, { storage: store, idb, importEngine: eng2.importEngine });
  assert.equal(await b.boot(), false); assert.equal(b.state, 'failed'); assert.equal(eng2.seen.urls.length, 0, 'движок не грузился');
  assert.match(statusLog.at(-1)[0], /упало на шаге «Нажала «Слушать»: включаю микрофон»\. Перевод сама не гружу: нажми «Загрузить перевод»/);
  assert.match(b.journal.text(), /Перевод сама не гружу/);
  assert.equal(await b.start(null), true, 'по кнопке грузится');
  // журнал прогона пережил «краш»
  assert.match(b.journal.text(), /Нажала «Слушать»/);
}

// 3в. Открыла не сразу после падений (например, после перезагрузки телефона) или новая версия: счётчик сброшен,
// красного «оборвалась 5 раз» нет, сама не грузит, спокойная подсказка и кнопка
{
  const store = new MemStore(), idb = fakeIdb(); let clock = Date.now();
  const a = createMt('v1', ui, { storage: store, idb, importEngine: fakeEngine({ hang: true }).importEngine, now: () => clock });
  a.start(model()); await sleep(30); store.setItem('mt.tries', '5'); store.setItem('mt.ver', 'v1'); // «вкладка умерла», в счётчике 5 с прошлых раз
  clock += 10 * 60 * 1000; statusLog.length = 0;
  const eng = fakeEngine(); const b = createMt('v1', ui, { storage: store, idb, importEngine: eng.importEngine, now: () => clock });
  assert.equal(await b.boot(), false); assert.equal(eng.seen.urls.length, 0, 'сама не грузит');
  assert.equal(store.getItem('mt.tries'), '0', 'счётчик сброшен');
  assert.deepEqual(statusLog.at(-1), ['В прошлые разы загрузка перевода обрывалась. Нажми «Загрузить перевод», когда будешь готова.', ''], 'без красного');
  assert.match(b.journal.text(), /Счётчик обрывов сброшен \| открыто не сразу после падения/);
  assert.equal(await b.start(null), true, 'по кнопке грузится'); b.onHide(false);
  // новая версия после свежего падения с большим счётчиком: счёт с нуля, но сама не повторяет — кнопка через 30 с
  const c = createMt('v1', ui, { storage: store, idb, importEngine: fakeEngine({ hang: true }).importEngine, now: () => clock });
  c.start(null); await sleep(30); store.setItem('mt.tries', '7');
  const eng2 = fakeEngine(); const d = createMt('v2', ui, { storage: store, idb, importEngine: eng2.importEngine, now: () => clock + 5000 });
  assert.equal(await d.boot(), false); assert.equal(eng2.seen.urls.length, 0, 'сама не грузит'); assert.match(d.journal.text(), /новая версия v2/);
  assert.match(d.journal.text(), /Сама не повторяю \| загрузка оборвалась \(1-й раз подряд\)/, 'счёт с нуля');
  assert.equal(await d.start(null), true); assert.equal(store.getItem('mt.tries'), '0', 'удачная загрузка'); d.onHide(false);
}

// 3г. Настройки: потоки, сборка движка, предел длины ответа; время промпта и генерации в журнале
{
  let o = { threads: 2, wasm: 'main', capTokens: true };
  const eng = fakeEngine({ relaxed: false, shared: false, timings: { cache_n: 12, prompt_n: 20, prompt_ms: 700, predicted_n: 8, predicted_ms: 4000 } });
  const mt = createMt('v', ui, { storage: new MemStore(), idb: fakeIdb(), importEngine: eng.importEngine, opts: () => o });
  assert.equal(await mt.start(model()), true);
  assert.equal(eng.seen.loads[0].p.n_threads, 2, 'потоки заданы явно'); assert.equal(eng.seen.loads[0].p.n_parallel, 1);
  assert.match(eng.seen.compat.wasm, /compat\/wllama\.wasm$/, 'relaxed SIMD нет — остаётся compat');
  const j = mt.journal.text();
  assert.match(j, /Движок перевода \| сборка compat — основную просили, но relaxed SIMD в этом Safari нет; потоков 2 — НЕ получится: страница не изолирована/);
  assert.match(j, /"relaxedSIMD":false,"JSPI":false/);
  const r = await mt.translate('שלום לכולם היום'); assert.equal(r.ru, 'RU(3)'); assert.equal(eng.seen.maxTokens, 24, 'длина ответа ограничена');
  assert.match(mt.journal.text(), /промпт 20 ток\. \(из кэша 12\) 0\.7 с, ответ 8 ток\. 4\.0 с \(2\.0 ток\/с\)/);
  mt.onHide(false);
  o = { threads: 1, wasm: 'main', capTokens: false };
  const eng2 = fakeEngine({ relaxed: true });
  const mt2 = createMt('v', ui, { storage: new MemStore(), idb: fakeIdb(), importEngine: eng2.importEngine, opts: () => o });
  assert.equal(await mt2.start(model()), true); assert.equal(eng2.seen.compat, null, 'relaxed SIMD есть — основная сборка');
  await mt2.translate('שלום'); assert.equal(eng2.seen.maxTokens, 128); mt2.onHide(false);
}

// 4. Ошибка загрузки (не обрыв): видно сообщение, перевода нет, строки не ждут вечно
{
  statusLog.length = 0;
  const mt = createMt('v', ui, { storage: new MemStore(), idb: null, importEngine: fakeEngine({ fail: true }).importEngine });
  assert.equal(await mt.start(model()), false); assert.equal(mt.state, 'failed');
  assert.match(statusLog.at(-1)[0], /Перевод не загрузился: memory/);
  assert.equal(await mt.translate('שלום'), null);
}

// 5. Приложение: выбрала файл → перевод готов → распознанная строка получает русский перевод и ⏱
{
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', (e) => errs.push(String(e.stack || e)));
  const workers = []; const order = []; const eng = fakeEngine(); const cached = new Set();
  const loggedEngine = async (u) => { order.push('перевод: движок'); return eng.importEngine(u); };
  const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.caches = { open: async () => ({ match: async (k) => cached.has(k) ? { headers: { get: () => '100' } } : undefined }) };
      w.Worker = class { constructor() { this.sent = []; workers.push(this); }
        postMessage(m) { this.sent.push(m);
          if (m.type === 'fetch') { order.push('распознавание: скачивание'); setTimeout(() => { this.onmessage({ data: { type: 'progress', message: 'Скачиваю распознавание иврита: 10 из ≈72 МБ (один раз)…' } });
            for (const f of ['tokens.txt', 'decoder.int8.onnx', 'joiner.int8.onnx', 'encoder.int8.onnx']) { cached.add('https://model.local/' + f); this.onmessage({ data: { type: 'stored', file: f, bytes: 5e6, how: 'потоком' } }); }
            order.push('распознавание: скачано'); this.onmessage({ data: { type: 'fetched' } }); }, 5); }
          if (m.type === 'init') { order.push('распознавание: запуск'); setTimeout(() => this.onmessage({ data: { type: 'ready', ms: 900, heapMB: 512, usedMB: 187, scanMs: 120, freedMB: 87 } }), 5); }
          if (m.type === 'heap') setTimeout(() => this.onmessage({ data: { type: 'heap', heapMB: 512, usedMB: 99 } }), 1);
        }
        terminate() { this.dead = 1; } };
      w.__mtImport = async () => ({ createMt: (ver, u) => createMt(ver, u, { storage: w.localStorage, idb: fakeIdb(), importEngine: loggedEngine }) });
    } });
  const w = dom.window, $ = (s) => w.document.querySelector(s);
  globalThis.document = w.document;
  await sleep(30);
  assert.equal($('#mtload').style.display, 'none'); assert.notEqual($('#mtpick').style.display, 'none');
  Object.defineProperty($('#mtfile'), 'files', { value: [model()], configurable: true });
  $('#mtfile').dispatchEvent(new w.Event('change')); await sleep(400);
  assert.match($('#mtst').textContent, /через 3 с гружу перевод/, 'распознавание готово, ждём 3 с');
  assert.match(w.__t.mt.journal.text(), /Жду (2\.\d|3) с перед загрузкой перевода/, 'полные 3 с от нажатия');
  assert.deepEqual(order, ['распознавание: запуск'], 'перевод ещё не начинал грузиться');
  await sleep(3000);
  assert.match($('#mtst').textContent, /Перевод готов ✓/); assert.equal($('#mtpick').style.display, 'none');
  assert.deepEqual(order, ['распознавание: запуск', 'перевод: движок'], 'порядок: сначала распознавание (меньший), потом перевод; распознавание не выгружается');
  assert.equal(workers.length, 1); assert.ok(!workers[0].dead, 'распознавание осталось в памяти');
  const jt = w.__t.mt.journal.text();
  for (const x of ['Загружаю распознавание иврита в воркер', 'Распознавание готово | 0.9 с, из телефона; память распознавания: 512 МБ wasm, записано ≈187 МБ', 'Жду 3 с перед загрузкой перевода', 'Память распознавания на пике перевода | 512 МБ wasm, записано ≈99 МБ', 'временные буферы освобождены сразу: 87 МБ', 'Модель загружена'])
    assert.ok(jt.includes(x), 'в журнале нет: ' + x);
  assert.ok(jt.indexOf('Распознавание готово') < jt.indexOf('Гружу модель в движок'));
  // распознавание: одна строка
  w.__t.onAsr({ type: 'final', text: 'שלום לכולם היום' });
  assert.match($('#log .e').textContent, /перевожу…/);
  await sleep(30);
  const row = $('#log .e');
  assert.equal(row.querySelector('.ru').textContent, 'RU(3)'); assert.equal(row.querySelector('.he').textContent, 'שלום לכולם היום');
  assert.match(row.querySelector('.tm').textContent, /⏱ перевод \d+\.\d с/);
  assert.equal(JSON.parse(w.localStorage.getItem('st-lines'))[0].ru, 'RU(3)', 'перевод сохранён');
  // строка без букв не переводится; короткие строки не склеиваются с соседними
  w.__t.onAsr({ type: 'final', text: '.' }); await sleep(30);
  let rows = [...w.document.querySelectorAll('#log .e')]; assert.equal(rows.at(-1).querySelector('.ru'), null, '«.» без перевода'); assert.equal(rows.at(-1).textContent.slice(0, 1), '.');
  w.__t.onAsr({ type: 'final', text: 'לא' }); w.__t.onAsr({ type: 'final', text: 'זה מה שרציתי' }); await sleep(30);
  rows = [...w.document.querySelectorAll('#log .e')];
  assert.equal(rows.at(-2).querySelector('.ru').textContent, 'RU(1)', '«нет» переведено отдельно'); assert.equal(rows.at(-1).querySelector('.ru').textContent, 'RU(3)');
  // журнал без текста разговора
  { let shared = ''; Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (t) => { shared = t; } }, configurable: true });
    await w.__t.mt.share(); assert.match(shared, /שלום/); assert.match(shared, /RU\(3\)/); }
  { const m2 = createMt('v', ui, { storage: w.localStorage, idb: null, opts: () => ({ noText: true }) });
    let shared = ''; Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (t) => { shared = t; } }, configurable: true });
    await m2.share(); assert.match(shared, /Строка 1 \| [\d.]+ с перевод/); assert.ok(!/[\u0590-\u05ff]/.test(shared), 'иврит в журнале'); assert.ok(!/RU\(/.test(shared), 'перевод в журнале'); }
  w.__t.onAsr({ type: 'final', text: Array(20).fill('מילה').join(' ') }); await sleep(30);
  const long = [...w.document.querySelectorAll('#log .e')].at(-1).querySelector('.ru').textContent;
  assert.equal(long, 'RU(12) RU(8)', 'длинная строка: два куска, в конце без «…»');
  assert.ok(!('more' in JSON.parse(w.localStorage.getItem('st-lines')).at(-1)));
  // «Копировать» несёт и перевод
  let copied = ''; Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  $('#copy').click(); await sleep(5); assert.match(copied, /שלום לכולם היום\n\s+RU\(3\)/);
  // «Новая встреча» снимает очередь
  const q = [w.__t.mt.translate('אחת שתיים'), w.__t.mt.translate('שלוש ארבע')];
  $('#clr').click(); $('#clr').click();
  assert.equal(w.__t.mt.queued, 0); assert.deepEqual(await Promise.all(q), [null, null]); assert.equal(w.document.querySelectorAll('#log .e').length, 0);
  assert.equal((await w.__t.mt.translate('שלום לך')).ru, 'RU(2)', 'после новой встречи переводит');
  assert.deepEqual(errs, [], 'ошибки страницы: ' + errs.join('\n'));
}

// 6. «Замер памяти распознавания»: перевод выгружается, 4 варианта по очереди, у каждого свой воркер и свои настройки,
// в журнале память и скорость; обычное распознавание потом без настроек
{
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', (e) => errs.push(String(e.stack || e)));
  const workers = []; const eng = fakeEngine(); const cached = new Set(['tokens.txt', 'decoder.int8.onnx', 'joiner.int8.onnx', 'encoder.int8.onnx'].map((f) => 'https://model.local/' + f));
  const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.caches = { open: async () => ({ match: async (k) => cached.has(k) ? { headers: { get: () => '100' } } : undefined }) };
      w.Worker = class { constructor() { this.sent = []; workers.push(this); }
        postMessage(m) { this.sent.push(m); const a = (d, t = 1) => setTimeout(() => this.onmessage && this.onmessage({ data: d }), t);
          const cfg = this.sent[0] && this.sent[0].opts && this.sent[0].opts.ortConfig;
          if (m.type === 'init') { if (cfg) a({ type: 'log', text: 'Provider config: EnableCpuMemArena=0' }); a({ type: 'ready', ms: 800, heapMB: 512, usedMB: cfg ? 70 : 98 }, 3); }
          if (m.type === 'finish') a({ type: 'finished', rtf: cfg ? 0.15 : 0.12 });
          if (m.type === 'heap') a({ type: 'heap', heapMB: 512, usedMB: cfg ? 72 : 101 }, 2); }
        terminate() { this.dead = 1; } };
      w.__mtImport = async () => ({ createMt: (ver, u) => createMt(ver, u, { storage: w.localStorage, idb: fakeIdb(), importEngine: eng.importEngine }) });
    } });
  const w = dom.window, $ = (s) => w.document.querySelector(s);
  globalThis.document = w.document;
  await sleep(40);
  Object.defineProperty($('#mtfile'), 'files', { value: [model()], configurable: true });
  $('#mtfile').dispatchEvent(new w.Event('change')); await sleep(3300);
  assert.equal(w.__t.mt.state, 'ready');
  const before = workers.length;
  $('#asrmem').click(); await sleep(7000);
  assert.equal(w.__t.mt.state, 'none', 'перевод выгружен на время замера'); assert.equal(eng.seen.exits, 1);
  const m = workers.slice(before, before + 4);
  assert.deepEqual(m.map((x) => x.sent[0].opts.ortConfig), [null, 'EnableCpuMemArena=0\nDEBUG=1\n', 'SessionConfig.session.disable_prepacking=1\nDEBUG=1\n', 'EnableCpuMemArena=0\nEnableMemPattern=0\nSessionConfig.session.disable_prepacking=1\nDEBUG=1\n']);
  assert.ok(m.every((x) => x.dead), 'каждый вариант закрыт');
  assert.ok(m.every((x) => x.sent.filter((y) => y.type === 'audio').length === 100), '10 с звука каждому');
  const jt = w.__t.mt.journal.text();
  assert.match(jt, /Замер: как сейчас \| после загрузки записано ≈98 МБ, после 10 с звука ≈101 МБ \(wasm 512 МБ\); загрузка 0\.8 с; распознавание тратит 12% времени речи/);
  assert.match(jt, /Замер: sherpa \| Provider config: EnableCpuMemArena=0/);
  assert.match(jt, /Замер памяти распознавания: итог \| как сейчас: ≈101 МБ, 12%; без arena: ≈72 МБ, 15%; без prepack: ≈72 МБ, 15%; без arena и prepack: ≈72 МБ, 15%/);
  const last = workers.at(-1); assert.equal(last.sent[0].type, 'init'); assert.equal(last.sent[0].opts.ortConfig, undefined, 'обычное распознавание — по умолчанию');
  assert.match($('#st').textContent, /Замер готов/);
  assert.deepEqual(errs, [], errs.join('\n'));
}

console.log('app-mt: все проверки прошли');
process.exit(0);
