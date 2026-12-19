// Проверка офлайн-перевода иврит → русский прямо в Safari на айфоне.
// Главное здесь — журнал: каждый шаг пишется в localStorage ДО начала,
// поэтому, если iOS сбросит вкладку, после перезагрузки видно, на каком шаге это случилось.
import { createJournal, fmtMB, summarize, isNoise } from './journal.mjs';
import { PHRASES, checkMeaning } from './phrases.mjs';
import { hyPrompt, maxTokensFor, cleanOut } from './prompts.mjs';

export const VERSION = '19 дек, 20:50';
const J = createJournal(localStorage);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const CANDIDATES = [
  { id: 'probe', kind: 'probe', title: 'Замер: сколько памяти Safari даёт WASM (с настоящим заполнением)', note: 'Наращивает память по 64 МБ и заполняет её несжимаемым шумом, каждый шаг в журнале. Если вкладка сбросится — последний шаг и есть предел.' },
  { id: 'hymt-t2', kind: 'gguf', gpu: false, fast: true, stream: true, prompt: 'official', needIso: true, title: 'Hy-MT3 быстро: 2 потока, перевод по словам', note: 'Нужна страница fast.html (там включаются потоки). Перевод появляется по мере генерации, ответ ограничен длиной фразы.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 2 } },
  { id: 'hymt-t4', kind: 'gguf', gpu: false, fast: true, stream: true, prompt: 'official', needIso: true, title: 'Hy-MT3 быстро: 4 потока', note: 'То же, но 4 потока. Покажет, есть ли выигрыш от лишних ядер.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 4 } },
  { id: 'hymt-t2-gpu8', kind: 'gguf', gpu: true, fast: true, stream: true, prompt: 'official', needIso: true, title: 'Hy-MT3: 2 потока + 8 слоёв на видеочипе', note: 'Четверть слоёв на видеочип, остальное на процессоре. Памяти почти столько же, сколько у одной копии.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 8, token_embd_on_gpu: false, warmup: false, n_threads: 2 } },
  { id: 'hymt-t2-gloss', kind: 'gguf', gpu: false, fast: true, stream: true, prompt: 'glossary', needIso: true, title: 'Hy-MT3: 2 потока + глоссарий (деплой, прод, релиз)', note: 'В промпт добавляются только термины, которые есть во фразе. Проверяем, лечит ли это «развертывание» и «освобождение».',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 2 } },
  { id: 'qwen06', kind: 'gguf', url: 'https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf', sizeNote: '639 МБ', gpu: false, fast: true, stream: true, prompt: 'qwen', needIso: true,
    title: 'Для сравнения: лёгкая Qwen3 0.6B (2 потока)', note: 'Скачает один раз 639 МБ. Втрое меньше Hy-MT3, значит быстрее, но это не переводчик, а общая модель — иврит у неё, скорее всего, хуже. Проверяем честно.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 2 } },
  { id: 'hymt-1t', kind: 'gguf', gpu: false, fast: true, stream: true, prompt: 'official', lab: true, title: 'Hy-MT3 надёжно: 1 поток, перевод по словам', note: 'Как запуск, который у тебя сработал, плюс перевод по словам, короткий ответ и замер памяти в журнале. Работает и на этой странице, и на обычной.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'hymt-1t-gloss', kind: 'gguf', gpu: false, fast: true, stream: true, prompt: 'glossary', lab: true, title: 'Hy-MT3 надёжно: 1 поток + глоссарий', note: 'То же, плюс деплой, прод, релиз в промпте, только если слово есть во фразе.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 } },
  { id: 'hymt-t2-cap', kind: 'gguf', gpu: false, fast: true, stream: true, prompt: 'official', lab: true, maxMB: 1792, needIso: true, title: 'Hy-MT3: 2 потока, общая память ограничена 1,8 ГБ', note: 'Проверка догадки: в режиме потоков движок заказывает у Safari общую память на 4 ГБ, а на айфонах это известная причина сбросов. Здесь заказ 1,8 ГБ.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 2 } },
  { id: 'hymt-cpu', kind: 'gguf', gpu: false, title: 'Hy-MT3 на процессоре, одна копия весов', note: 'Веса читаются из файла кусками по 32 МБ прямо в память движка (≈1,3 ГБ), рабочая память маленькая. По замеру вкладке дают ≈2,2 ГБ — должно влезть. Будет медленнее видеочипа.',
    params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false } },
  { id: 'hymt-gpu', kind: 'gguf', gpu: true, title: 'Hy-MT3 из твоего файла, на видеочипе (WebGPU)', note: 'Ничего не скачивает: файл GGUF берётся из «Файлов». Веса уходят в видеопамять, а не в память WASM.',
    params: { n_ctx: 512, n_batch: 128, n_gpu_layers: 999 } },
  { id: 'hymt-gpu-lite', kind: 'gguf', gpu: true, title: 'Hy-MT3 на видеочипе, облегчённо', note: 'Меньше рабочей памяти: короткий контекст, маленькие пачки, без прогрева, таблица слов на процессоре.',
    params: { n_ctx: 256, n_batch: 32, n_ubatch: 32, n_gpu_layers: 999, token_embd_on_gpu: false, warmup: false } },
  { id: 'hymt-gpu-half', kind: 'gguf', gpu: true, title: 'Hy-MT3: половина на видеочипе, половина на процессоре', note: 'Делит веса пополам между видеопамятью и памятью WASM — проверяем, кто из двух упирается.',
    params: { n_ctx: 256, n_batch: 32, n_ubatch: 32, n_gpu_layers: 12, token_embd_on_gpu: false, warmup: false } },
  { id: 'm2m', kind: 'tf', title: 'M2M100 418M — прямо иврит→русский', note: 'Скачает один раз ≈630 МБ. Самая лёгкая из прямых моделей, качество скромное.',
    cfg: { task: 'translation', model: 'Xenova/m2m100_418M', dtype: 'q8', device: 'wasm', src: 'he', tgt: 'ru' } },
  { id: 'm2m-lean', kind: 'tf', title: 'M2M100 экономно (меньше копий в памяти)', note: 'Те же файлы из кэша. Без оптимизации графа и без запаса памяти у движка — пик загрузки ниже.',
    cfg: { task: 'translation', model: 'Xenova/m2m100_418M', dtype: 'q8', device: 'wasm', src: 'he', tgt: 'ru',
      sessionOptions: { graphOptimizationLevel: 'disabled', enableCpuMemArena: false, enableMemPattern: false, extra: { session: { disable_prepacking: '1' } } } } },
  { id: 'm2m-gpu', kind: 'tf', title: 'M2M100 на видеочипе (WebGPU)', note: 'Скачает другие файлы, ≈730 МБ. Веса уходят в видеопамять.',
    cfg: { task: 'translation', model: 'Xenova/m2m100_418M', dtype: 'q4f16', device: 'webgpu', src: 'he', tgt: 'ru',
      sessionOptions: { enableCpuMemArena: false, enableMemPattern: false } } },
  { id: 'nllb', kind: 'tf', title: 'NLLB-200 600M — прямо иврит→русский', note: 'Скачает один раз ≈900 МБ. Модель Meta для перевода, без английского посредника.',
    cfg: { task: 'translation', model: 'Xenova/nllb-200-distilled-600M', dtype: 'q8', device: 'wasm', src: 'heb_Hebr', tgt: 'rus_Cyrl' } },
  { id: 'gemma', kind: 'tf', title: 'Gemma 3 1B на видеочипе (WebGPU)', note: 'Скачает один раз ≈770 МБ. Маленькая языковая модель, иврит у неё слабый — проверяем для сравнения.',
    cfg: { task: 'text-generation', model: 'onnx-community/gemma-3-1b-it-ONNX', dtype: 'q4f16', device: 'webgpu',
      prompt: 'Translate the following Hebrew text into Russian. Output only the Russian translation, nothing else.' } },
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
function renderJournal() { $('journal').textContent = J.text().split('\n').slice(-80).join('\n'); $('journal').scrollTop = 1e9; }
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
}

// ---------- запуск кандидата ----------
async function run(c) {
  if (busy) return;
  busy = true; setButtons(true);
  $('results').innerHTML = '';
  let file = null;
  if (c.kind === 'gguf' && !c.url) {
    file = $('gguf').files && $('gguf').files[0];
    if (!file) { busy = false; setButtons(false); setStatus('Сначала выбери файл .gguf кнопкой выше', true); return; }
  }
  if (c.needIso && !globalThis.crossOriginIsolated) note('Потоков нет', 'страница без изоляции — движок пойдёт в один поток; для потоков открой offline/fast.html');
  const env = await snapshotEnv();
  J.startRun(c.title, Object.assign({ version: VERSION }, env, file ? { file: file.name, fileMB: Math.round(file.size / 1048576) } : {}));
  heartbeat = setInterval(() => J.alive(document.visibilityState === 'visible'), 2000);
  $('stay').hidden = false;
  try { const p = await navigator.storage.persist(); note('Хранилище закреплено', String(p)); } catch {}
  try {
    if (c.kind === 'tf') await runTf(c);
    else if (c.kind === 'gguf') await runGguf(c, file);
    else await runProbe();
  } catch (err) {
    fail('Остановилось', (err && (err.message || err)) + '');
    J.finish({ error: String(err && err.message || err) });
  } finally {
    clearInterval(heartbeat); heartbeat = null; $('stay').hidden = true;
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

async function runGguf(c, file) {
  step('Загружаю движок wllama 4.1.0', c.url ? 'модель по ссылке ' + c.url : 'файл ' + file.name + ', ' + fmtMB(file.size));
  // c.lab: копия движка с замером памяти WASM в журнале ('[heap] ...') и ограничением общей памяти потоков.
  globalThis.LAB_MAX_MB = c.maxMB || 4096;
  const { Wllama } = await import(c.lab ? '../vendor/wllama-4.1.0/index-lab.js' : '../vendor/wllama-4.1.0/index.js');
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
  step('Гружу модель в движок', (c.gpu ? 'на видеочип' : 'на процессор') + ', ' + (file ? fmtMB(file.size) : c.sizeNote) + ', ' + JSON.stringify(c.params));
  const t0 = performance.now();
  if (c.url) {
    let shown = 0;
    await wll.loadModelFromUrl(c.url, Object.assign({ log_level: 2, useCache: true, progressCallback: ({ loaded, total }) => {
      setStatus('Скачиваю модель: ' + fmtMB(loaded) + ' из ' + fmtMB(total) + ' (один раз)');
      if (loaded - shown > 50 * 1048576) { shown = loaded; J.step('Скачано', fmtMB(loaded) + ' из ' + fmtMB(total)); }
    } }, c.params));
  } else await wll.loadModel([file], Object.assign({ log_level: 2 }, c.params));
  const loadMs = performance.now() - t0;
  step('Модель загружена', (loadMs / 1000).toFixed(1) + ' с');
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
  showCrashBanner();
  const list = $('cands');
  for (const c of CANDIDATES) {
    const d = document.createElement('div'); d.className = 'cand-box';
    d.innerHTML = '<button class="cand">' + esc(c.title) + '</button><div class="cnote">' + esc(c.note) + '</div>';
    d.querySelector('button').onclick = () => run(c);
    list.appendChild(d);
  }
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
