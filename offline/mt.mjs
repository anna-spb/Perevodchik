// Перевод иврит → русский прямо на телефоне, без сети: Hy-MT3 1.8B Q4 (файл GGUF из «Файлов» айфона) на wllama 4.1.0.
// Загрузка — ровно как кнопка «с паузой перед стартом» на offline-test.html (версия «20 дек, 01:30», 8 из 9 удачных):
// синхронное чтение файла в воркере движка, 3 с паузы, когда файл дочитан, один поток, n_ctx 256.
// Каждый шаг пишется в журнал ДО начала: если iOS убьёт вкладку, после перезагрузки видно, где, и загрузка повторяется сама.
import { createJournal, isNoise } from './journal.mjs';
import { hyPrompt, cleanOut, maxTokensFor } from './prompts.mjs';

const safe = (f) => { try { return f(); } catch { return '?'; } };
export const PARAMS = { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1, n_parallel: 1 }; // n_parallel 1: один слот (wllama по умолчанию 4), префикс промпта переиспользуется
export const ENGINE = 'index-read-pause.js';
export const MAX_TRIES = 3; // счётчик обрывов загрузки подряд (для журнала)
export const RETRY_WAIT_MS = 30 * 1000; // после обрыва — не сама и не сразу: кнопка оживает через 30 с, пока iOS возвращает память
export const MAX_WORDS = 12; // длинную строку переводим кусками по ≤12 слов и показываем по мере готовности
export const RUN_LOAD = 'Загрузка перевода', RUN_WORK = 'Перевод', RUN_ASR = 'Запуск распознавания';
const K = { log: 'mt.journal.v1', run: 'mt.run.v1', tries: 'mt.tries', stored: 'mt.stored', ver: 'mt.ver' };
const FRESH_MS = 2 * 60 * 1000; // падение «только что»: открытие меньше чем через 2 мин
const DB = 'perevodchik-mt', STORE = 'f', KEY = 'gguf';

// ---------- IndexedDB: файл модели лежит в телефоне, чтобы после обрыва загрузить его снова без выбора ----------
function openDb(idb) {
  return new Promise((ok, no) => {
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function dbDo(idb, mode, fn) {
  const db = await openDb(idb);
  try {
    return await new Promise((ok, no) => {
      const tx = db.transaction(STORE, mode); const st = tx.objectStore(STORE); let res;
      const r = fn(st); if (r) r.onsuccess = () => { res = r.result; };
      tx.oncomplete = () => ok(res); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error || new Error('отменено'));
    });
  } finally { db.close(); }
}

// Убирает из записи журнала иврит и перевод, оставляя цифры
export function hideTalk(e) {
  if (e.i === undefined) return e;
  if (/^Перевожу строку/.test(e.s)) return { ...e, i: '(текст скрыт)' };
  if (e.k === 'crash' && /Перевожу строку/.test(e.s)) { const k = e.i.indexOf('после шага'); return { ...e, i: k < 0 ? '(текст скрыт)' : e.i.slice(k) }; }
  if (/^Строка \d+$/.test(e.s)) { const k = e.i.indexOf(' | '); if (k >= 0) return { ...e, i: e.i.slice(0, k) }; }
  return e;
}

export function splitWords(text, max = MAX_WORDS) {
  const w = String(text).trim().split(/\s+/).filter(Boolean); const out = [];
  for (let i = 0; i < w.length; i += max) out.push(w.slice(i, i + max).join(' '));
  return out;
}

// ui: { status(text, kind), err(step, msg), extra() → текст для журнала (журнал ошибок приложения),
//       beforeLoad() → промис: приложение докачивает распознавание иврита ДО того, как перевод займёт 1,3 ГБ }
// env: { storage, idb, importEngine(url), now, setTimeout } — подменяется в тестах
export function createMt(ver, ui, env = {}) {
  const ls = env.storage || globalThis.localStorage;
  const idb = 'idb' in env ? env.idb : globalThis.indexedDB;
  const importEngine = env.importEngine || ((u) => import(u));
  const J = createJournal(ls, env.now, { log: K.log, run: K.run });
  const get = (k) => { try { return ls.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { ls.setItem(k, v); } catch {} };
  let wll = null, state = 'none', loading = null, heartbeat = null, workRun = false, retryAt = 0;
  let chain = Promise.resolve(), lineNo = 0, queued = 0, epoch = 0; // epoch растёт на «Новой встрече»
  const status = (t, kind) => { try { ui.status(t, kind); } catch {} };
  // обрыв прошлого раза смотрим сразу при создании, до любых новых шагов (шаги распознавания пишутся раньше загрузки перевода)
  const crash = J.interrupted(); if (crash) J.acknowledge();
  const beat = (on) => { clearInterval(heartbeat); heartbeat = on ? setInterval(() => J.alive(document.visibilityState === 'visible'), 2000) : null; };

  async function envInfo() {
    const e = {}; const ua = navigator.userAgent || '';
    const m = ua.match(/OS (\d+)_(\d+)/); if (m) e.ios = m[1] + '.' + m[2];
    const v = ua.match(/Version\/([\d.]+)/); if (v) e.safari = v[1];
    e.homeScreen = !!(navigator.standalone || (globalThis.matchMedia && matchMedia('(display-mode: standalone)').matches));
    try { const q = await navigator.storage.estimate(); e.storageMB = Math.round(q.usage / 1048576); } catch {}
    return e;
  }

  async function stored() { // { file, name, size } или null
    if (!idb) return null;
    try { const v = await dbDo(idb, 'readonly', (st) => st.get(KEY)); return v && v.file && v.file.size ? v : null; } catch (e) { J.error('Не прочитала модель из памяти телефона', String(e && e.message || e)); return null; }
  }

  function logger() {
    let n = 0;
    const pass = (kind) => (...a) => {
      const t = a.map((x) => typeof x === 'string' ? x : (x && x.message) || JSON.stringify(x)).join(' ').trim();
      if (!t || n > 400) return;
      if (kind !== 'error' && isNoise({ s: 'движок', i: t })) return;
      n++;
      const pm = t.match(/^\[pause\] (.*)$/);
      if (pm) { const x = pm[1], k = x.indexOf(': '); if (/^Пауза окончена/.test(x)) J.step('Пауза окончена', (k > 0 ? x.slice(k + 2) + '; ' : '') + 'движок создаёт контекст'); else if (/^Файл дочитан/.test(x)) { J.step(x); status('Перевод: файл прочитан, пауза 3 с…', 'busy'); try { ui.onPeak && ui.onPeak(); } catch {} } else if (/^Память/.test(x)) J.note('Память перевода', x.replace(/^Память движка перевода: /, '')); else J.note('Пауза', x); return; }
      if (kind === 'error') J.error('движок', t); else J.note('движок', t);
    };
    return { debug: pass('log'), log: pass('log'), warn: pass('warn'), error: pass('error') };
  }

  async function load(file, source) {
    const e = await envInfo();
    J.startRun(RUN_LOAD, Object.assign({ version: ver, source, file: file.name, fileMB: Math.round(file.size / 1048576), try: (+get(K.tries) || 0) + 1 }, e));
    beat(true);
    const t0 = performance.now();
    J.step('Загружаю движок wllama 4.1.0', ENGINE + ', пауза 3 с, когда файл дочитан');
    status('Перевод: загружаю движок…', 'busy');
    globalThis.LAB_READ = { sync: true, pauseAtEndMs: 3000, pingUrl: new URL('pause-ping.txt', import.meta.url).href };
    const base = new URL('../vendor/wllama-4.1.0/', import.meta.url).href;
    const E = await importEngine(base + ENGINE + '?v=' + encodeURIComponent(ver)), { Wllama } = E;
    // Настройки из «Настроек» (по умолчанию как раньше): потоки перевода и сборка движка
    const o = (env.opts && env.opts()) || {}, threads = Math.max(1, Math.min(4, +o.threads || 1));
    const feat = { relaxedSIMD: safe(() => E.isSupportRelaxedSIMD()), JSPI: safe(() => E.isSupportJSPI()), isolated: !!globalThis.crossOriginIsolated,
      sharedMemory: E.isSupportMultiThread ? await E.isSupportMultiThread().catch(() => false) : '?', cores: (globalThis.navigator && navigator.hardwareConcurrency) || '?' };
    const main = o.wasm === 'main' && feat.relaxedSIMD === true;
    wll = new Wllama({ default: base + 'wllama.wasm' }, { logger: logger() });
    if (main) wll.setCompat(null); else wll.setCompat({ wasm: base + 'compat/wllama.wasm' });
    const params = Object.assign({}, PARAMS, { n_threads: threads });
    J.note('Движок перевода', (main ? 'основная сборка (relaxed SIMD)' : 'сборка compat' + (o.wasm === 'main' ? ' — основную просили, но relaxed SIMD в этом Safari нет' : '')) + '; потоков ' + threads
      + (threads > 1 && !(feat.isolated && feat.sharedMemory === true) ? ' — НЕ получится: страница не изолирована (crossOriginIsolated ' + feat.isolated + '), будет 1' : '')
      + '; ' + JSON.stringify(feat) + (o.capTokens ? '; длина ответа ограничена по длине строки' : ''));
    J.step('Гружу модель в движок', 'на процессор, ' + Math.round(file.size / 1048576) + ' МБ, ' + JSON.stringify(params));
    status('Перевод: читаю модель (' + Math.round(file.size / 1048576) + ' МБ)…', 'busy');
    await wll.loadModel([file], Object.assign({ log_level: 2 }, params));
    const sec = (performance.now() - t0) / 1000;
    J.step('Модель загружена', sec.toFixed(1) + ' с');
    J.finish({ loadSec: Math.round(sec), source });
    set(K.tries, '0');
    J.startRun(RUN_WORK, { version: ver }); workRun = true; // обрыв во время перевода тоже будет виден
    return sec;
  }

  // Запуск загрузки. file — только что выбранный файл (тогда он сначала сохраняется в телефоне), иначе — из памяти телефона.
  function start(file) {
    if (loading) return loading;
    loading = (async () => {
      state = 'loading';
      let src = file, source = 'выбранный файл';
      if (file) {
        if (idb) {
          J.note('Выбран файл модели', file.name + ', ' + Math.round(file.size / 1048576) + ' МБ');
          status('Перевод: сохраняю модель в телефоне (один раз)…', 'busy');
          const t0 = performance.now();
          try { await dbDo(idb, 'readwrite', (st) => st.put({ file, name: file.name, size: file.size, savedAt: Date.now() }, KEY)); set(K.stored, file.name); J.note('Модель сохранена в телефоне', ((performance.now() - t0) / 1000).toFixed(1) + ' с; после обрыва загрузится сама'); }
          catch (e) { J.error('Не сохранила модель в телефоне', String(e && e.message || e) + '; после обрыва файл придётся выбрать снова'); }
        }
      } else {
        const s = await stored();
        if (!s) { state = 'none'; set(K.stored, ''); status('', ''); return false; }
        src = s.file instanceof File ? s.file : new File([s.file], s.name || 'model.gguf'); source = 'память телефона';
      }
      if (ui.beforeLoad) {
        try { await ui.beforeLoad(); }
        catch (e) { J.error('Распознавание не скачалось до перевода', String(e && e.message || e) + '; перевод всё равно гружу'); }
      }
      try {
        const sec = await load(src, source);
        state = 'ready'; status('Перевод готов ✓ (загрузка ' + Math.round(sec) + ' с). Работает без сети.', 'ok');
        return true;
      } catch (e) {
        const msg = String(e && e.message || e);
        J.error('Загрузка перевода не удалась', msg); J.finish({ error: msg }); beat(false);
        try { ui.err('Перевод', msg); } catch {}
        try { wll && wll.exit(); } catch {} wll = null;
        state = 'failed'; status('Перевод не загрузился: ' + msg + '. Нажми «Загрузить перевод».', 'bad');
        return false;
      }
    })().finally(() => { loading = null; });
    return loading;
  }

  // При открытии: был ли обрыв; если модель в телефоне — грузим сами (после обрыва — не больше MAX_TRIES раз подряд).
  // Счётчик обрывов нужен только для автоповтора сразу после падения. При новой версии и при открытии не сразу после
  // падения (свежее — меньше FRESH_MS назад) он сбрасывается; о прошлых падениях — спокойная подсказка и кнопка, без автозагрузки.
  async function boot() {
    const now = (env.now || Date.now)();
    const c = crash, fresh = !!(c && now - (c.alive || c.stageAt || 0) < FRESH_MS);
    let tries = +get(K.tries) || 0;
    const hadFailures = tries > 0 || (c && !fresh);
    if (get(K.ver) !== ver) { if (tries) J.note('Счётчик обрывов сброшен', 'новая версия ' + ver); tries = 0; set(K.ver, ver); }
    if (!fresh && tries) { J.note('Счётчик обрывов сброшен', 'открыто не сразу после падения'); tries = 0; }
    if (fresh && c.candidate === RUN_LOAD) tries++;
    set(K.tries, String(tries));
    if (c) {
      const where = c.candidate === RUN_LOAD ? ' (при загрузке перевода' + (fresh ? ', ' + tries + '-й раз подряд)' : ')') : c.candidate === RUN_WORK ? ' (перевод был загружен)' : ' (при запуске распознавания)';
      try { ui.err('Перевод', 'вкладка оборвалась на шаге «' + c.stage + '»' + where + (fresh ? '' : ', ' + Math.round((now - (c.alive || 0)) / 60000) + ' мин назад')); } catch {}
    }
    J.note('Приложение открыто', 'версия ' + ver + (c ? (fresh ? ', сразу после падения' : ', прошлое падение было давно') : ''));
    const s = await stored();
    if (!s) { state = 'none'; if (fresh && c.candidate === RUN_LOAD) status('Загрузка перевода оборвалась. Выбери файл модели ещё раз.', 'bad'); return false; }
    // упало, когда перевод уже был в памяти (распознавание, «Слушать», перевод строки): сама не гружу, иначе упадёт по кругу
    if (fresh && c.candidate === RUN_WORK) {
      state = 'failed'; retryAt = (c.alive || c.stageAt || now) + RETRY_WAIT_MS; J.note('Перевод сама не гружу', 'только что упало на шаге «' + c.stage + '», когда перевод уже был загружен');
      status('Только что приложение упало на шаге «' + c.stage + '». Перевод сама не гружу: нажми «Загрузить перевод».', 'bad');
      return false;
    }
    // Только что упало на загрузке. Сразу повторять нельзя: 21 дек автоповторы через 8–10 с после обрыва падали 3 из 3,
    // память прошлой вкладки ещё не вернулась. Повтор только по кнопке и не раньше RETRY_WAIT_MS после обрыва.
    if (fresh && c.candidate === RUN_LOAD) {
      state = 'failed'; retryAt = (c.alive || c.stageAt || now) + RETRY_WAIT_MS;
      J.note('Сама не повторяю', 'загрузка оборвалась (' + tries + '-й раз подряд); кнопка «Загрузить перевод» оживёт через ' + Math.max(0, Math.ceil((retryAt - now) / 1000)) + ' с');
      status('Загрузка перевода оборвалась. Подожди, пока кнопка «Загрузить перевод» оживёт, и нажми её.', 'bad');
      return false;
    }
    if (hadFailures) { // открыла заново после прошлых падений: не гружу сама, чтобы она решала, когда
      state = 'failed'; J.note('Перевод сама не гружу', 'в прошлые разы загрузка обрывалась; жду кнопку');
      status('В прошлые разы загрузка перевода обрывалась. Нажми «Загрузить перевод», когда будешь готова.', '');
      return false;
    }
    return start(null);
  }

  // Перевод строки: по очереди, по одной; ждёт загрузку, если она идёт. null — перевода нет.
  // onPart(русский_пока, кусок, всего_кусков) — после каждого куска длинной строки, чтобы показывать по мере готовности
  function translate(he, onPart) {
    const id = ++lineNo, t0 = performance.now(), mine = epoch; queued++;
    const p = chain.then(async () => {
      if (loading) await loading;
      if (mine !== epoch || state !== 'ready' || !wll) return null;
      const wait = performance.now() - t0;
      J.step('Перевожу строку ' + id, he);
      const t1 = performance.now(); const outs = []; const tm = { cache_n: 0, prompt_n: 0, prompt_ms: 0, predicted_n: 0, predicted_ms: 0, got: false };
      const parts = splitWords(he);
      for (let k = 0; k < parts.length; k++) {
        if (mine !== epoch) return null;
        const cap = env.opts && env.opts().capTokens ? maxTokensFor(parts[k]) : 128; // ограничение длины ответа: модель иногда «досочиняет»
        const r = await wll.createChatCompletion({ messages: [{ role: 'user', content: hyPrompt(parts[k]) }], max_tokens: cap, temperature: 0 });
        outs.push(cleanOut(r && r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content || ''));
        const ti = r && r.timings; if (ti) { tm.got = true; for (const k of ['cache_n', 'prompt_n', 'prompt_ms', 'predicted_n', 'predicted_ms']) tm[k] += +ti[k] || 0; }
        if (onPart && k < parts.length - 1) { try { onPart(outs.join(' ').trim(), k + 1, parts.length); } catch {} }
      }
      const ms = performance.now() - t1, ru = outs.join(' ').trim();
      // время движка: промпт (префилл) и генерация отдельно, если движок их отдал
      const tt = tm.got ? '; промпт ' + tm.prompt_n + ' ток. (из кэша ' + tm.cache_n + ') ' + (tm.prompt_ms / 1000).toFixed(1) + ' с, ответ ' + tm.predicted_n + ' ток. ' + (tm.predicted_ms / 1000).toFixed(1) + ' с'
        + (tm.predicted_ms ? ' (' + (tm.predicted_n / tm.predicted_ms * 1000).toFixed(1) + ' ток/с)' : '') : '';
      J.note('Строка ' + id, (ms / 1000).toFixed(1) + ' с перевод, ' + (wait / 1000).toFixed(1) + ' с ждала очереди' + tt + ' | ' + ru);
      return { ru, ms, waitMs: wait };
    }).catch((e) => { const msg = String(e && e.message || e); J.error('Перевод строки ' + id + ' не удался', msg); try { ui.err('Перевод', msg); } catch {} return { ru: '', error: msg }; })
      .finally(() => { if (mine === epoch) queued--; });
    chain = p;
    return p;
  }

  // «Новая встреча»: всё, что ждёт в очереди, не переводится; идущий сейчас кусок досчитывается и отбрасывается
  function cancelQueue() { if (queued) J.note('Новая встреча', 'очередь перевода снята: ' + queued); epoch++; queued = 0; }

  async function share() {
    const e = await envInfo().catch(() => ({}));
    const noText = !!(env.opts && env.opts().noText);
    const head = 'Журнал переводчика, версия ' + ver + ', ' + new Date().toLocaleString('ru-RU') + '\n' + JSON.stringify(e);
    const full = head + (noText ? '\nтекст разговора убран' : '') + '\n\n— Перевод (Hy-MT3) —\n' + J.text(noText ? hideTalk : null) + '\n\n— Распознавание и ошибки приложения —\n' + ((ui.extra && ui.extra()) || 'ошибок нет');
    try {
      const f = new File([full], 'zhurnal-perevodchika.txt', { type: 'text/plain' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return 'shared'; }
    } catch (err) { if (err && err.name === 'AbortError') return 'cancel'; }
    try { await navigator.clipboard.writeText(full); return 'copied'; } catch {}
    return full;
  }

  async function forget() {
    if (idb) { try { await dbDo(idb, 'readwrite', (st) => st.delete(KEY)); } catch {} }
    set(K.stored, ''); set(K.tries, '0'); J.note('Модель удалена из памяти телефона');
  }

  // Уход со страницы: закрываем воркер движка сразу (exit() в wllama 4.1.0 доходит до terminate() синхронно)
  // и отмечаем, что это не обрыв.
  function onHide(persisted) {
    J.note('Страница скрывается', 'persisted=' + persisted);
    if (workRun) { J.finish({ closed: true }); workRun = false; }
    else if (state === 'loading') J.finish({ closed: 'во время загрузки' });
    beat(false);
    if (wll) { try { wll.exit(); } catch {} wll = null; state = 'none'; }
  }

  return {
    boot, start, translate, cancelQueue, share, forget, onHide, stored,
    get retryAt() { return retryAt; },
    heap: () => (wll && wll._labHeap ? wll._labHeap().catch(e => ({ error: String(e && e.message || e) })) : Promise.resolve(null)),
    get state() { return state; }, get loading() { return loading; }, get queued() { return queued; },
    hasStored: () => !!get(K.stored), journal: J,
    // шаги распознавания и микрофона пишутся в тот же журнал, до начала шага: обрыв на них тоже виден
    step: (a, b) => J.step(a, b), note: (a, b) => J.note(a, b), error: (a, b) => J.error(a, b),
    runAsr: () => J.startRun(RUN_ASR, { version: ver }), finishAsr: (r) => J.finish(r), get crash() { return crash; },
    startRun: (name, e) => J.startRun(name, Object.assign({ version: ver }, e || {})), finishRun: (r) => J.finish(r),
    // выгрузить перевод (для замера памяти распознавания одного): воркер движка закрывается сразу
    unload(why) { if (workRun) { J.finish({ unloaded: why }); workRun = false; } beat(false); if (wll) { try { wll.exit(); } catch {} wll = null; } state = 'none'; J.note('Перевод выгружен', why); },
  };
}
