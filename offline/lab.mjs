// Проверка офлайн-перевода иврит → русский прямо в Safari на айфоне.
// Главное здесь — журнал: каждый шаг пишется в localStorage ДО начала,
// поэтому, если iOS сбросит вкладку, после перезагрузки видно, на каком шаге это случилось.
import { createJournal, fmtMB, summarize, isNoise, crashStreak, sincePrevRun } from './journal.mjs';
import { PHRASES, checkMeaning } from './phrases.mjs';
import { hyPrompt, maxTokensFor, cleanOut } from './prompts.mjs';
import { inventory, describe, cleanup, probeAccounting } from './storage.mjs';

export const VERSION = '20 дек, 00:25';
const J = createJournal(localStorage);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const CANDIDATES = [
  { id: 'e-1900', variant: 'E (как в 19:00)', kind: 'gguf', gpu: false, read: { sync: true }, engine: 'index-read-2315.js', title: 'E как в 19:00: Hy-MT3, синхронное чтение файла', note: 'Нужно выбрать файл в рамке. Ровно тот движок и те настройки, что у E в 19:00 (5 из 7 дошли до конца): копия движка из той версии, один поток.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'site-retry', kind: 'gguf', site: true, gpu: false, retry: 10, pulseMs: 250, title: 'Hy-MT3 из памяти сайта: сама повторяет загрузку до 10 раз', note: 'Файл не выбирать: модель берётся из памяти сайта (сначала один раз нажми «Сохранить модель в память сайта»). Если вкладка оборвётся на загрузке, после перезапуска страница сама начнёт загрузку снова, до 10 попыток. Ничего не нажимай, просто жди на странице.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'ab-b2', variant: 'B2', kind: 'gguf', gpu: false, read: { chunkMB: 4, yieldMs: 0, progress: true }, pulseMs: 250, title: 'B2: Hy-MT3, чтение без мусора + точный замер', note: 'Нужно выбрать файл в рамке. Файл читается кусками по 4 МБ в один и тот же буфер (без горы выброшенных кусков в памяти), журнал как в E2.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'ab-e2', variant: 'E2', kind: 'gguf', gpu: false, read: { sync: true, progress: true }, pulseMs: 250, title: 'E2: Hy-MT3, как E + точный замер загрузки', note: 'Нужно выбрать файл в рамке. Ровно E, только журнал подробнее: пульс 4 раза в секунду и сколько файла прочитано, чтобы увидеть, где именно обрывается.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'ab-e', variant: 'E', kind: 'gguf', gpu: false, read: { sync: true }, title: 'E: Hy-MT3, синхронное чтение файла', note: 'Нужно выбрать файл в рамке. Один поток, всё как в «Запасном», но файл читается синхронно прямо в воркере движка, без асинхронного переключения (Asyncify).',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'ab-a', variant: 'A', kind: 'gguf', gpu: false, title: 'A: Hy-MT3 как сейчас (контроль)', note: 'Нужно выбрать файл в рамке. Один поток, обычное чтение файла движком. С ним сравниваем B, C и D.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'ab-b', variant: 'B', kind: 'gguf', gpu: false, read: { chunkMB: 4, yieldMs: 0 }, title: 'B: Hy-MT3, чтение файла без мусора', note: 'То же, что A, но файл читается кусками по 4 МБ в один и тот же буфер, с паузой между кусками.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'ab-c', variant: 'C', kind: 'gguf', gpu: false, read: { chunkMB: 4, yieldMs: 0 }, quiet: true, title: 'C: Hy-MT3, как B + лёгкая страница', note: 'То же, что B, и журнал во время запуска не рисуется на странице (пишется только в память). Переводы появятся как обычно.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'ab-d', variant: 'D', kind: 'gguf', gpu: false, read: { chunkMB: 4, yieldMs: 0 }, quiet: true, warm: 1600, title: 'D: Hy-MT3, как C + прогрев памяти', note: 'Сначала занимаю и отпускаю 1,6 ГБ, чтобы телефон заранее освободил память, потом загрузка как в C.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'site-1t-plain', kind: 'gguf', site: true, settle: 3000, gpu: false, title: 'Hy-MT3 из памяти сайта: 1 поток, обычный вывод', note: 'Самый осторожный вариант: один поток, перевод целой строкой, как в первом удачном запуске (17:18). После загрузки 3 секунды паузы, чтобы браузер убрал мусор.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'hymt-cpu', kind: 'gguf', gpu: false, title: 'Запасной: Hy-MT3 из файла (как сработало в 17:45)', note: 'Нужно выбрать файл в рамке. Ровно тот запуск, что перевёл 10 из 10: на fast.html идёт в 2 потока, на обычной странице в один. Без перевода по словам.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false } },
  { id: 'site-t2', kind: 'gguf', site: true, settle: 3000, gpu: false, fast: true, stream: true, prompt: 'plain', title: 'Hy-MT3 из памяти сайта: 2 потока, перевод по словам', note: 'Файл не выбирать: модель берётся из памяти сайта (сначала один раз нажми «Сохранить модель в память сайта»). Читается прямо в движок, без промежуточных копий. Для fast.html.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 2 } },
  { id: 'site-t2-gloss', kind: 'gguf', site: true, settle: 3000, gpu: false, fast: true, stream: true, prompt: 'glossary', title: 'Hy-MT3 из памяти сайта: 2 потока + глоссарий', note: 'То же плюс деплой, прод, релиз в промпте, только если слово есть во фразе.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 2 } },
];

let busy = false, worker = null, wll = null, heartbeat = null;

// ---------- окружение ----------
const SIMD_RELAXED = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11]);
export async function snapshotEnv(nav = navigator) {
  const e = {};
  const ua = nav.userAgent || '';
  const m = ua.match(/OS (\d+)_(\d+)/); if (m) e.uaOs = m[1] + '.' + m[2];
  const v = ua.match(/Version\/([\d.]+)/); if (v) e.safari = v[1];
  // С Safari 26 в строке браузера версия iOS заморожена (18.x), настоящую показывает версия Safari.
  e.ios = e.safari && parseInt(e.safari, 10) >= 26 ? String(parseInt(e.safari, 10)) + ' (по версии Safari)' : e.uaOs;
  e.cores = nav.hardwareConcurrency; e.deviceMemoryGB = nav.deviceMemory;
  e.isolated = typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : undefined;
  e.sab = typeof SharedArrayBuffer !== 'undefined';
  try { e.jspi = !!WebAssembly.Suspending; } catch { e.jspi = false; }
  try { e.relaxedSimd = WebAssembly.validate(SIMD_RELAXED); } catch { e.relaxedSimd = false; }
  e.standalone = !!(nav.standalone || (typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches));
  e.webgpu = !!nav.gpu;
  if (nav.gpu) {
    try {
      const a = await nav.gpu.requestAdapter();
      if (a) {
        e.gpuMaxBufferMB = Math.round(a.limits.maxBufferSize / 1048576);
        e.gpuMaxStorageBindingMB = Math.round(a.limits.maxStorageBufferBindingSize / 1048576);
        e.gpuF16 = a.features.has('shader-f16');
        const info = a.info || {}; e.gpu = [info.vendor, info.architecture].filter(Boolean).join(' ') || 'есть';
      } else e.gpu = 'адаптер не выдан';
    } catch (err) { e.gpu = 'ошибка: ' + err.message; }
  }
  try { const s = await nav.storage.estimate(); e.storageUsedMB = Math.round(s.usage / 1048576); e.storageQuotaMB = Math.round(s.quota / 1048576); } catch {}
  try { e.persisted = await nav.storage.persisted(); } catch {}
  return e;
}

function envText(e) {
  return [
    'iOS ' + (e.ios || '?') + ', Safari ' + (e.safari || '?') + (e.standalone ? ', с экрана «Домой»' : ', вкладка Safari'),
    'WebGPU: ' + (e.webgpu ? 'есть' + (e.gpu ? ' (' + e.gpu + ')' : '') + (e.gpuMaxBufferMB ? ', буфер до ' + e.gpuMaxBufferMB + ' МБ' : '') + (e.gpuF16 ? ', f16' : '') : 'нет'),
    'JSPI: ' + (e.jspi ? 'есть' : 'нет') + ', relaxed SIMD: ' + (e.relaxedSimd ? 'есть' : 'нет') + ', потоки: ' + (e.isolated ? 'есть' : 'нет (один поток)'),
    'Хранилище сайта: занято ' + (e.storageUsedMB ?? '?') + ' МБ из ' + (e.storageQuotaMB ?? '?') + ' МБ' + (e.persisted ? ', закреплено' : ''),
  ].join('\n');
}

// ---------- журнал на экране ----------
let quiet = false; // вариант C: во время запуска журнал на страницу не рисуем, только в localStorage
function renderJournal() { if (quiet) return; $('journal').textContent = J.text().split('\n').slice(-80).join('\n'); $('journal').scrollTop = 1e9; }
function step(stage, info) { J.step(stage, info); setStatus(stage + (info ? ' — ' + (typeof info === 'string' ? info : JSON.stringify(info)) : '')); renderJournal(); }
function note(stage, info) { J.note(stage, info); renderJournal(); }
function fail(stage, info) { J.error(stage, info); setStatus('✖ ' + stage + ': ' + info, true); renderJournal(); }
function setStatus(t, bad) { const s = $('status'); s.textContent = t; s.className = bad ? 'status bad' : 'status'; }

function showCrashBanner() {
  const c = J.interrupted();
  if (!c) return;
  const box = $('crash');
  const age = Math.round((Date.now() - c.stageAt) / 60000);
  box.innerHTML = '<b>Прошлый запуск оборвался.</b><br>Проверка: ' + esc(c.candidate) +
    '<br>Последний начатый шаг: <b>' + esc(c.stage) + '</b>' + (c.stageInfo ? ' (' + esc(c.stageInfo) + ')' : '') +
    '<br>Через ' + c.secAfterStart + ' с после старта; после этого шага вкладка прожила ещё ≈' + c.secAliveAfterStage + ' с' +
    (c.hidden ? '<br><b>Ты в это время была в другом приложении</b> — iOS убивает тяжёлые скрытые вкладки, так что это не обязательно предел памяти. Запусти ещё раз и не уходи со страницы.' : '') +
    (c.lastError ? '<br>Последняя ошибка: ' + esc(c.lastError) : (c.hidden ? '' : '<br>Ошибки страница не получила — так iOS сбрасывает вкладку по памяти.')) +
    '<br><small>Это было ' + (age < 1 ? 'только что' : age + ' мин назад') + '. Всё записано в журнал ниже — нажми «Отправить журнал».</small>';
  box.hidden = false;
  J.acknowledge();
  return c;
}

// ---------- повтор загрузки после обрыва ----------
const RETRY_KEY = 'olab.retry.v1';
let retryState = null, retryTimer = null;
function readRetry() { try { return JSON.parse(localStorage.getItem(RETRY_KEY) || 'null'); } catch { return null; } }
function writeRetry(r) { try { if (r) localStorage.setItem(RETRY_KEY, JSON.stringify(r)); else localStorage.removeItem(RETRY_KEY); } catch {} }
function stopRetry(why) { if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; } writeRetry(null); retryState = null; if (why) { note('Повторы остановлены', why); setStatus('Повторы остановлены: ' + why); } $('retryStop').hidden = true; }

// ---------- запуск кандидата ----------
async function run(c, opts = {}) {
  if (busy) return;
  busy = true; setButtons(true);
  $('results').innerHTML = '';
  let file = null;
  if (c.kind === 'gguf' && !c.url && !c.site) {
    file = $('gguf').files && $('gguf').files[0];
    if (!file) { busy = false; setButtons(false); setStatus('Сначала выбери файл .gguf кнопкой выше', true); return; }
  }
  if (c.needIso && !globalThis.crossOriginIsolated) note('Потоков нет', 'страница без изоляции — движок пойдёт в один поток; для потоков открой offline/fast.html');
  const env = await snapshotEnv();
  const attempt = crashStreak(J.entries()) + 1, sincePrevSec = sincePrevRun(J.entries());
  if (c.retry) {
    const prev = readRetry();
    retryState = opts.auto && prev && prev.cid === c.id ? { cid: c.id, n: prev.n + 1, t0: prev.t0 } : { cid: c.id, n: 1, t0: Date.now() };
    writeRetry(retryState);
  } else retryState = null;
  J.startRun(c.title, Object.assign({ version: VERSION, cid: c.id, attempt, sincePrevSec, pulseMs: c.pulseMs || 2000 }, env, retryState ? { loadTry: retryState.n, loadTries: c.retry } : {}, file ? { file: file.name, fileMB: Math.round(file.size / 1048576) } : {}));
  quiet = !!c.quiet;
  heartbeat = setInterval(() => J.alive(document.visibilityState === 'visible'), c.pulseMs || 2000);
  $('stay').hidden = false;
  try { const p = await navigator.storage.persist(); note('Хранилище закреплено', String(p)); } catch {}
  if (retryState) { note('Попытка загрузки', retryState.n + ' из ' + c.retry + (opts.auto ? ' (сама, после обрыва)' : '')); setStatus('Попытка загрузки ' + retryState.n + ' из ' + c.retry + '. Не уходи со страницы.'); }
  try {
    if (c.kind === 'tf') await runTf(c);
    else if (c.kind === 'gguf') await runGguf(c, file);
    else await runProbe();
  } catch (err) {
    fail('Остановилось', (err && (err.message || err)) + '');
    J.finish({ error: String(err && err.message || err) });
    if (retryState) stopRetry('ошибка без обрыва вкладки, повторять бессмысленно');
  } finally {
    clearInterval(heartbeat); heartbeat = null; $('stay').hidden = true; quiet = false;
    if (worker) { worker.terminate(); worker = null; }
    if (wll) { try { await wll.exit(); } catch {} wll = null; }
    busy = false; setButtons(false); renderJournal();
  }
}

function addRow(i, p, out, ms, firstMs) {
  const issues = checkMeaning(p, out);
  const row = document.createElement('div');
  row.className = 'row' + (issues.length ? ' warn' : '');
  row.innerHTML = '<div class="he" dir="rtl">' + esc(p.he) + '</div><div class="out">' + esc(out || '—') + '</div><div class="ref">эталон: ' + esc(p.ru) + '</div><div class="meta">' + (ms / 1000).toFixed(1) + ' с' + (issues.length ? ' · ⚠ ' + esc(issues.join(', ')) : ' · ✓') + '</div>';
  $('results').appendChild(row);
  note('Фраза ' + (i + 1), (ms / 1000).toFixed(1) + ' с | ' + out + (issues.length ? ' | ⚠ ' + issues.join(', ') : ''));
  return issues.length;
}

function summary(times, bad, loadMs) {
  const avg = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
  const s = 'Готово: ' + times.length + ' фраз, в среднем ' + (avg / 1000).toFixed(1) + ' с на фразу, с замечаниями ' + bad + (loadMs ? '. Загрузка ' + (loadMs / 1000).toFixed(0) + ' с' : '');
  setStatus(s); const sm = document.createElement('div'); sm.className = 'summary'; sm.textContent = s; $('results').prepend(sm); J.finish({ phrases: times.length, avgSec: +(avg / 1000).toFixed(2), flagged: bad, loadSec: loadMs ? Math.round(loadMs / 1000) : undefined });
}

function runTf(c) {
  return new Promise((resolve, reject) => {
    step('Запускаю Worker', c.cfg.model);
    worker = new Worker(new URL('./tf-worker.mjs', import.meta.url), { type: 'module' });
    const times = []; let bad = 0, loadMs = 0, i = 0;
    const next = () => {
      if (i >= PHRASES.length) { summary(times, bad, loadMs); resolve(); return; }
      step('Отправляю фразу ' + (i + 1), PHRASES[i].he);
      worker.postMessage({ type: 'translate', id: i, text: PHRASES[i].he });
    };
    worker.onerror = (e) => reject(new Error('Worker: ' + (e.message || 'ошибка без текста')));
    worker.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'step') step(m.stage, m.info);
      else if (m.type === 'note') note(m.stage, m.info);
      else if (m.type === 'alive') J.alive();
      else if (m.type === 'progress') setStatus('Скачиваю: ' + fmtMB(m.loaded) + ' из ' + fmtMB(m.total) + ' (один раз)');
      else if (m.type === 'error') { fail(m.stage, m.info); reject(new Error(m.stage + ': ' + String(m.info).split('\n')[0])); }
      else if (m.type === 'loaded') { loadMs = m.ms; step('Модель загружена', (m.ms / 1000).toFixed(1) + ' с'); next(); }
      else if (m.type === 'result') { times.push(m.ms); bad += addRow(m.id, PHRASES[m.id], m.out, m.ms) ? 1 : 0; i++; next(); }
    };
    step('Прошу Worker загрузить модель', c.cfg.model + ' ' + c.cfg.dtype + ' ' + c.cfg.device);
    worker.postMessage({ type: 'load', cfg: c.cfg });
  });
}

// Вариант D: прогрев. Отдельный воркер занимает mb мегабайт настоящими (несжимаемыми) байтами и отпускает их,
// чтобы iOS заранее выгнала из памяти чужое. Потом пауза, и только потом настоящая загрузка.
const WARM_CODE = `onmessage = (e) => {
  const want = e.data.mb, keep = []; let x = 2463534242, got = 0;
  try {
    while (got < want) {
      const a = new Uint32Array(16 * 262144);
      for (let i = 0; i < a.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; a[i] = x >>> 0; }
      keep.push(a); got += 64;
      if (got % 256 === 0) postMessage({ got });
    }
  } catch (err) { postMessage({ got, err: String(err) }); }
  keep.length = 0; postMessage({ got, done: true });
};`;
async function warmUp(mb) {
  step('Прогрев памяти', 'занимаю ' + mb + ' МБ и отпускаю');
  const w = new Worker(URL.createObjectURL(new Blob([WARM_CODE], { type: 'text/javascript' })));
  await new Promise((res) => {
    w.onmessage = (e) => { const m = e.data || {}; J.alive(); setStatus('Прогрев: ' + m.got + ' МБ'); if (m.err) note('Прогрев', 'остановился на ' + m.got + ' МБ: ' + m.err); if (m.done) res(); };
    w.onerror = () => res();
  });
  w.terminate();
  note('Прогрев', 'занято и отпущено ' + mb + ' МБ, жду 3 с');
  await new Promise(r => setTimeout(r, 3000));
}

async function runGguf(c, file) {
  step('Загружаю движок wllama 4.1.0', c.url ? 'модель по ссылке ' + c.url : c.site ? 'модель из памяти сайта' : 'файл ' + file.name + ', ' + fmtMB(file.size));
  // c.lab: копия движка с замером памяти WASM в журнале ('[heap] ...') и ограничением общей памяти потоков.
  globalThis.LAB_MAX_MB = c.maxMB || 4096;
  globalThis.LAB_READ = c.read || null;
  if (c.read) note('Чтение файла', 'вариант ' + c.variant + ': ' + (c.read.sync ? 'синхронное чтение в воркере (FileReaderSync), без Asyncify' + (c.read.progress ? ', с замером' : '') : 'воркер сам читает файл кусками по ' + c.read.chunkMB + ' МБ в один буфер, пауза между кусками' + (c.read.progress ? ', с замером' : '')));
  if (c.warm) await warmUp(c.warm);
  // Свои копии движка грузим с ?v=версия: сервис-воркер приложения отдаёт vendor/ из кэша навсегда, и без метки телефон берёт старую копию.
  const V = '?v=' + encodeURIComponent(VERSION);
  const { Wllama } = await import(c.engine ? '../vendor/wllama-4.1.0/' + c.engine + V : c.lab ? '../vendor/wllama-4.1.0/index-lab.js' + V : c.read ? '../vendor/wllama-4.1.0/index-read.js' + V : '../vendor/wllama-4.1.0/index.js');
  const base = new URL('../vendor/wllama-4.1.0/', import.meta.url).href;
  let nativeLines = 0;
  const pass = (kind) => (...a) => {
    const t = a.map(x => typeof x === 'string' ? x : (x && x.message) || JSON.stringify(x)).join(' ').trim();
    if (!t || nativeLines > 500 || /^Loading "|Multithread enabled/.test(t) && nativeLines > 50) return;
    if (kind !== 'error' && isNoise({ s: 'движок', i: t })) return;
    nativeLines++;
    if (kind === 'error') J.error('движок', t); else J.note('движок', t);
    if (/buffer size|CPU|WebGPU|webgpu|offload|KV|compute|error|fail|memory|\[heap\]/i.test(t)) setStatus(t.slice(0, 160));
  };
  // Сообщения движка уровня INFO (размеры буферов, слои на видеочипе) приходят как debug — пишем и их.
  wll = new Wllama({ default: base + 'wllama.wasm' }, { logger: { debug: pass('log'), log: pass('log'), warn: pass('warn'), error: pass('error') } });
  wll.setCompat({ wasm: base + 'compat/wllama.wasm' });
  step('Гружу модель в движок', (c.gpu ? 'на видеочип' : 'на процессор') + ', ' + (file ? fmtMB(file.size) : c.site ? 'из памяти сайта' : c.sizeNote) + ', ' + JSON.stringify(c.params));
  const t0 = performance.now();
  if (c.url) {
    let shown = 0;
    await wll.loadModelFromUrl(c.url, Object.assign({ log_level: 2, useCache: true, progressCallback: ({ loaded, total }) => {
      setStatus('Скачиваю модель: ' + fmtMB(loaded) + ' из ' + fmtMB(total) + ' (один раз)');
      if (loaded - shown > 50 * 1048576) { shown = loaded; J.step('Скачано', fmtMB(loaded) + ' из ' + fmtMB(total)); }
    } }, c.params));
  } else if (c.site) {
    const { CacheManager } = await import('../vendor/wllama-4.1.0/index.js');
    step('Открываю модель из памяти сайта', SITE_URL);
    const blob = await new CacheManager().open(SITE_URL);
    if (!blob) throw new Error('модели нет в памяти сайта — сначала выбери файл и нажми «Сохранить модель в память сайта»');
    note('Модель из памяти сайта', fmtMB(blob.size));
    await wll.loadModel([blob], Object.assign({ log_level: 2 }, c.params));
  } else await wll.loadModel([file], Object.assign({ log_level: 2 }, c.params));
  const loadMs = performance.now() - t0;
  if (c.pulseMs) note('loadModel вернулся', 'через ' + (loadMs / 1000).toFixed(2) + ' с после начала загрузки');
  if (retryState) { note('Модель встала', 'с попытки ' + retryState.n + ' из ' + c.retry + ', с первой попытки прошло ' + Math.round((Date.now() - retryState.t0) / 1000) + ' с'); writeRetry(null); retryState = null; }
  step('Модель загружена', (loadMs / 1000).toFixed(1) + ' с');
  if (c.settle) { step('Пауза после загрузки', (c.settle / 1000) + ' с'); await new Promise(r => setTimeout(r, c.settle)); }
  const times = []; let bad = 0;
  const mode = c.prompt || 'plain';
  for (let i = 0; i < PHRASES.length; i++) {
    const he = PHRASES[i].he;
    step('Перевожу фразу ' + (i + 1), he + (c.stream ? ' (по токенам)' : ''));
    const req = { messages: [{ role: 'user', content: hyPrompt(he, mode) }], max_tokens: c.fast ? maxTokensFor(he) : 128, temperature: 0 };
    const t1 = performance.now();
    let out = '', firstMs = null, nTok = 0, usage = null;
    if (c.stream) {
      const live = document.createElement('div'); live.className = 'row live'; live.innerHTML = '<div class="he" dir="rtl"></div><div class="out"></div>';
      live.querySelector('.he').textContent = he; $('results').appendChild(live);
      await wll.createChatCompletion(Object.assign(req, { stream: true, onData: (ch) => {
        const d = ch && ch.choices && ch.choices[0] && ch.choices[0].delta && ch.choices[0].delta.content;
        if (ch && ch.usage) usage = ch.usage;
        if (!d) return;
        if (firstMs === null) firstMs = performance.now() - t1;
        nTok++; out += d; live.querySelector('.out').textContent = out;
      } }));
      live.remove();
    } else {
      const r = await wll.createChatCompletion(req);
      out = (r && r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content || '');
      usage = r && r.usage;
    }
    out = cleanOut(out);
    const ms = performance.now() - t1; times.push(ms);
    const tok = usage ? usage.completion_tokens : nTok;
    note('Скорость фразы ' + (i + 1), (firstMs !== null ? 'первое слово через ' + (firstMs / 1000).toFixed(1) + ' с, ' : '') + (usage ? 'промпт ' + usage.prompt_tokens + ' ток., ' : '') + 'ответ ' + tok + ' ток., ' + (tok && ms ? (tok / ((ms - (firstMs || 0)) / 1000)).toFixed(1) + ' ток/с' : ''));
    if (addRow(i, PHRASES[i], out, ms, firstMs)) bad++;
  }
  summary(times, bad, loadMs);
}

// Своя «ссылка» для файла из «Файлов»: под ней модель лежит в памяти сайта (OPFS) у движка wllama.
// Из OPFS движок читает веса прямо в свою память, без кусков-копий в JavaScript.
export const SITE_URL = 'https://local.perevodchik/Hy-MT3-1.8B-Q4_K_M.gguf';

async function saveToSite() {
  if (busy) return;
  const file = $('gguf').files && $('gguf').files[0];
  if (!file) { setStatus('Сначала выбери файл .gguf в рамке выше', true); return; }
  busy = true; setButtons(true);
  try {
    const { CacheManager } = await import('../vendor/wllama-4.1.0/index.js');
    const cm = new CacheManager();
    const key = await cm.getNameFromURL(SITE_URL);
    step('Сохраняю модель в память сайта', file.name + ', ' + fmtMB(file.size));
    let done = 0, shown = 0;
    const counter = new TransformStream({ transform(chunk, ctl) { done += chunk.byteLength; if (done - shown > 64 * 1048576) { shown = done; setStatus('Сохраняю в память сайта: ' + fmtMB(done) + ' из ' + fmtMB(file.size)); J.alive(); } ctl.enqueue(chunk); } });
    await cm.write(key, file.stream().pipeThrough(counter), { etag: '', originalSize: file.size, originalURL: SITE_URL });
    const size = await cm.getSize(key);
    if (size !== file.size) throw new Error('сохранилось ' + fmtMB(size) + ' вместо ' + fmtMB(file.size));
    note('Модель в памяти сайта', fmtMB(size)); setStatus('Готово: модель лежит в памяти сайта (' + fmtMB(size) + '). Файл больше выбирать не нужно.');
    await showSiteModel();
  } catch (e) { fail('Не сохранилось', e.message || String(e)); }
  finally { busy = false; setButtons(false); renderJournal(); }
}

const storageEnv = () => ({ caches: globalThis.caches, storage: navigator.storage, localStorage: globalThis.localStorage, indexedDB: globalThis.indexedDB });
async function hyKey() { try { const { CacheManager } = await import('../vendor/wllama-4.1.0/index.js'); return await new CacheManager().getNameFromURL(SITE_URL); } catch { return null; } }
async function showStorage() {
  const key = await hyKey();
  const text = describe(await inventory(storageEnv()), key);
  $('storage').textContent = text;
  J.note('Память сайта', text.replace(/\n/g, ' | '));
}
async function cleanStorage(keepHy) {
  if (busy) return; busy = true; setButtons(true);
  try {
    step(keepHy ? 'Удаляю лишнее, Hy-MT3 оставляю' : 'Удаляю всё лишнее вместе с сохранённой Hy-MT3');
    const r = await cleanup(storageEnv(), { hyKey: await hyKey(), keepHy });
    for (const l of r.log) J.note('Очистка', l);
    const left = describe(r.after, await hyKey());
    J.note('После очистки', left.replace(/\n/g, ' | '));
    $('storage').textContent = left;
    const bad = r.log.filter(l => l.startsWith('✖'));
    setStatus(r.log.length ? (bad.length ? 'Не всё удалилось: ' + bad.join('; ') : 'Удалено: ' + r.log.length + ' шт. Что осталось — список выше.') : 'Удалять нечего: лишнего нет, список выше.', bad.length > 0);
    await showSiteModel();
  } catch (e) { fail('Очистка', e.message || String(e)); } finally { busy = false; setButtons(false); renderJournal(); }
}

async function probeStorage() {
  if (busy) return; busy = true; setButtons(true);
  try {
    J.startRun('Проверка учёта места', Object.assign({ version: VERSION }, await snapshotEnv()));
    step('Пишу 100 МБ в файлы сайта, удаляю и смотрю, что считает Safari');
    const r = await probeAccounting(storageEnv(), (t) => { J.note('Учёт места', t); setStatus('Учёт места: ' + t); });
    const grew = r.written - r.before, freed = r.written - r.later;
    const verdict = grew < 50 ? 'Safari не посчитал запись — цифре «занято» верить нельзя'
      : freed >= 80 ? 'Safari честно освобождает место: висящие ' + r.before + ' МБ — не удалённые файлы, а что-то, чего страница не видит'
      : 'Safari НЕ вернул место после удаления: цифра «занято» отстаёт или копит удалённое';
    J.note('Вывод', verdict);
    J.finish({ probe: r });
    setStatus('Готово. ' + verdict + '. Нажми «Скопировать сводку».');
    await showStorage();
  } catch (e) { fail('Учёт места', e.message || String(e)); } finally { busy = false; setButtons(false); renderJournal(); }
}

async function showSiteModel() {
  try {
    const { CacheManager } = await import('../vendor/wllama-4.1.0/index.js');
    const cm = new CacheManager();
    const size = await cm.getSize(await cm.getNameFromURL(SITE_URL));
    $('sitemodel').textContent = size > 0 ? 'В памяти сайта: Hy-MT3, ' + fmtMB(size) : 'В памяти сайта модели пока нет';
  } catch (e) { $('sitemodel').textContent = 'Память сайта недоступна: ' + e.message; }
}

export function fillNoise(u32, seed) { // xorshift32: быстро и не сжимается
  let x = seed >>> 0 || 1;
  for (let i = 0; i < u32.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; u32[i] = x; }
  return x;
}

async function runProbe() {
  const STEP = 1024; // страниц по 64 КБ = 64 МБ
  let seed = 2463534242;
  step('Создаю память WASM', 'максимум 4 ГБ, каждый кусок заполняется случайными байтами');
  let mem;
  try { mem = new WebAssembly.Memory({ initial: 16, maximum: 65536 }); }
  catch (e) { note('С максимумом 4 ГБ не создалась', e.message); mem = new WebAssembly.Memory({ initial: 16, maximum: 32768 }); note('Создал с максимумом 2 ГБ'); }
  for (;;) {
    const before = mem.buffer.byteLength;
    step('Наращиваю память WASM', fmtMB(before) + ' → ' + fmtMB(before + STEP * 65536));
    try { mem.grow(STEP); } catch (e) { note('Рост отказан браузером', fmtMB(before) + ': ' + e.message); setStatus('Предел роста: ' + fmtMB(before) + ' (браузер отказал, вкладка жива)'); J.finish({ wasmMaxMB: Math.round(before / 1048576), how: 'отказ' }); return; }
    // Заполняем новые 64 МБ случайными байтами: одинаковые байты iOS сжимает почти до нуля,
    // и вкладка «держит» гигабайты, которых на деле не занимает. Шум не сжимается — это настоящий расход.
    step('Заполняю шумом', fmtMB(before) + ' → ' + fmtMB(mem.buffer.byteLength));
    fillNoise(new Uint32Array(mem.buffer, before), seed); seed = (seed * 1664525 + 1013904223) >>> 0;
    setStatus('Память WASM: ' + fmtMB(mem.buffer.byteLength));
    await new Promise(r => setTimeout(r, 120));
    if (mem.buffer.byteLength + STEP * 65536 > 4294967296) { J.finish({ wasmMaxMB: 4096, how: 'дошли до 4 ГБ' }); setStatus('Дошли до 4 ГБ, вкладка жива'); return; }
  }
}

// ---------- журнал наружу ----------
async function shareJournal(onlyLast) {
  const env = await snapshotEnv().catch(() => ({}));
  const head = 'Проверка офлайн-перевода, версия ' + VERSION + '\n' + envText(env);
  const short = head + '\n\n' + summarize(J.entries(), onlyLast);
  const full = head + '\n\n' + J.text();
  // Полный журнал — файлом (текстом он не пролезает), в сообщение — короткая сводка.
  try {
    if (navigator.share) {
      const file = typeof File !== 'undefined' ? new File([full], 'zhurnal-perevoda.txt', { type: 'text/plain' }) : null;
      if (!onlyLast && file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text: short }); return; }
      await navigator.share({ title: 'Журнал офлайн-перевода', text: short }); return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(short); setStatus('Сводка скопирована, вставь её в чат'); return; } catch {}
  $('dump').hidden = false; $('dump').value = short; $('dump').select();
}

function setButtons(dis) { document.querySelectorAll('button.cand').forEach(b => { b.disabled = dis; }); }

// Потоки в WASM требуют изоляции страницы (заголовки COOP/COEP). GitHub Pages их не ставит,
// поэтому на fast.html их добавляет свой service worker (offline/coi-sw.js, только для папки offline/).
export async function ensureIsolation(win = globalThis, nav = globalThis.navigator, store = globalThis.sessionStorage) {
  if (win.crossOriginIsolated) return 'isolated';
  if (!/\/offline\/fast\.html$/.test(win.location.pathname)) return 'not-fast-page';
  if (!nav.serviceWorker) { J.note('Изоляция', 'service worker недоступен'); return 'no-sw'; }
  const tries = +(store.getItem('olab.coi.tries') || 0);
  if (tries >= 2) { J.error('Изоляция не включилась', 'после ' + tries + ' перезагрузок crossOriginIsolated=false: Safari не принял заголовки от service worker'); return 'failed'; }
  store.setItem('olab.coi.tries', String(tries + 1));
  J.note('Включаю изоляцию', 'регистрирую coi-sw.js, попытка ' + (tries + 1));
  const reg = await nav.serviceWorker.register(new URL('./coi-sw.js', import.meta.url), { scope: new URL('./', import.meta.url).pathname });
  if (!nav.serviceWorker.controller || nav.serviceWorker.controller.scriptURL.indexOf('coi-sw.js') < 0 || tries > 0) {
    await new Promise(r => { const w = reg.installing || reg.waiting; if (!w || reg.active) return r(); w.addEventListener('statechange', () => { if (w.state === 'activated') r(); }); });
  }
  win.location.reload();
  return 'reloading';
}

export async function init() {
  $('ver').textContent = 'версия ' + VERSION;
  const iso = await ensureIsolation().catch(e => { J.error('Изоляция', e.message); return 'error'; });
  if (iso === 'reloading') return;
  if (iso === 'isolated') { try { sessionStorage.removeItem('olab.coi.tries'); } catch {} }
  window.addEventListener('error', (e) => J.error('Ошибка страницы', (e.message || '') + ' ' + (e.filename || '') + ':' + (e.lineno || '')));
  window.addEventListener('unhandledrejection', (e) => J.error('Необработанный отказ', String(e.reason && (e.reason.message || e.reason))));
  window.addEventListener('pagehide', () => J.note('Страница скрывается (pagehide)'));
  document.addEventListener('visibilitychange', () => {
    const vis = document.visibilityState === 'visible';
    J.visibility(vis);
    J.note(busy ? (vis ? 'Вернулась на страницу посреди проверки' : 'Ушла со страницы посреди проверки — iOS может убить вкладку') : 'Видимость: ' + document.visibilityState);
  });
  const crashed = showCrashBanner();
  const list = $('cands');
  for (const c of CANDIDATES) {
    const d = document.createElement('div'); d.className = 'cand-box';
    d.innerHTML = '<button class="cand">' + esc(c.title) + '</button><div class="cnote">' + esc(c.note) + '</div>';
    d.querySelector('button').onclick = () => run(c);
    list.appendChild(d);
  }
  $('save').onclick = saveToSite;
  if ($('retryStop')) $('retryStop').onclick = () => stopRetry('остановила вручную');
  // Автоповтор: прошлый запуск этой кнопки оборвался на загрузке — начинаем снова сами, без файла и без нажатий.
  const rs = readRetry();
  if (rs) {
    const c = CANDIDATES.find(x => x.id === rs.cid);
    const atLoad = crashed && /Гружу модель|Открываю модель|Загружаю движок/.test(crashed.stage || '');
    if (!c || !crashed || (crashed.env && crashed.env.cid !== rs.cid)) writeRetry(null);
    else if (!atLoad) { note('Повторы не нужны', 'оборвалось не на загрузке, а на шаге: ' + crashed.stage); writeRetry(null); }
    else if (rs.n >= c.retry) { note('Сдалась', 'загрузка обрывалась ' + rs.n + ' раз подряд'); setStatus('Загрузка оборвалась ' + rs.n + ' раз подряд, больше не повторяю. Нажми «Скопировать сводку».', true); writeRetry(null); }
    else {
      const left = 5;
      note('Повторю загрузку', 'попытка ' + (rs.n + 1) + ' из ' + c.retry + ' через ' + left + ' с');
      setStatus('Загрузка оборвалась на попытке ' + rs.n + '. Через ' + left + ' с сама начну попытку ' + (rs.n + 1) + ' из ' + c.retry + '. Ничего не нажимай.');
      $('retryStop').hidden = false;
      retryTimer = setTimeout(() => { retryTimer = null; $('retryStop').hidden = true; run(c, { auto: true }); }, left * 1000);
    }
  }
  $('clean').onclick = () => cleanStorage(true);
  $('cleanAll').onclick = () => cleanStorage(false);
  if ($('probeStore')) $('probeStore').onclick = () => probeStorage();
  showSiteModel(); showStorage().catch(() => {});
  $('share').onclick = () => shareJournal(false);
  $('shareLast').onclick = () => shareJournal(true);
  $('copySum').onclick = async () => { const t = summarize(J.entries(), false); try { await navigator.clipboard.writeText(t); setStatus('Сводка всех запусков скопирована'); } catch { $('dump').hidden = false; $('dump').value = t; $('dump').select(); } };
  $('clear').onclick = () => { if (busy) return; J.clear(); $('crash').hidden = true; renderJournal(); setStatus('Журнал очищен'); };
  $('gguf').onchange = () => { const f = $('gguf').files[0]; $('fname').textContent = f ? f.name + ', ' + fmtMB(f.size) : 'файл не выбран'; if (f) note('Выбран файл', f.name + ', ' + fmtMB(f.size)); };
  renderJournal();
  const env = await snapshotEnv();
  $('env').textContent = envText(env);
  note('Страница открыта', envText(env).replace(/\n/g, ' | '));
}
