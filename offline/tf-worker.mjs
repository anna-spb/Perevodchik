// Worker для моделей transformers.js (M2M100, NLLB, Gemma). Перевод только на телефоне.
// Главная страница получает от нас каждый шаг и пишет его в журнал ДО того, как шаг начнётся.
// transformers.js берётся с jsDelivr (точная версия 4.3.2): GitHub не даёт положить этот файл в репозиторий,
// его защита от утечек принимает имя класса в библиотеке за ключ. После первой загрузки Safari держит файл в кэше.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.js';

const send = (type, data) => postMessage(Object.assign({ type }, data || {}));
// Сообщения движка ONNX (предупреждения, ошибки) — в журнал страницы, не больше 150 строк.
let consoleLines = 0;
for (const k of ['log', 'info', 'warn', 'error']) {
  const orig = console[k] ? console[k].bind(console) : () => {};
  console[k] = (...a) => { orig(...a); if (consoleLines++ < 150) postMessage({ type: k === 'error' ? 'note' : 'note', stage: 'консоль ' + k, info: a.map(x => typeof x === 'string' ? x : (x && x.message) || String(x)).join(' ').slice(0, 300) }); };
}
const ORT = new URL('../vendor/ort-1.31.0-dev/', import.meta.url).href;
env.allowLocalModels = false;
env.useBrowserCache = true;
// Имя кэша начинается с perevodchik-ivrit-: sw.js приложения такие кэши не удаляет при обновлении.
env.cacheKey = 'perevodchik-ivrit-transformers-v1';
try {
  env.backends.onnx.wasm.wasmPaths = { mjs: ORT + 'ort-wasm-simd-threaded.asyncify.mjs', wasm: ORT + 'ort-wasm-simd-threaded.asyncify.wasm' };
  env.backends.onnx.wasm.numThreads = 1; // без COOP/COEP на GitHub Pages потоков всё равно нет
} catch (e) { send('note', { stage: 'Не удалось задать пути ORT', info: String(e) }); }

let pipe = null, cfg = null;
const files = {}; // file -> {loaded,total}
const onnxStarted = new Set(), onnxDone = new Set();
let lastShown = 0;

function onProgress(p) {
  if (!p || !p.status) return;
  if (p.status === 'initiate') { if (/\.onnx$/.test(p.file)) onnxStarted.add(p.file); send('step', { stage: 'Файл: начинаю ' + p.file }); }
  else if (p.status === 'download') send('step', { stage: 'Файл: скачиваю ' + p.file });
  else if (p.status === 'progress' && p.file) {
    files[p.file] = { loaded: p.loaded || 0, total: p.total || 0 };
    const sum = Object.values(files).reduce((a, f) => a + (f.loaded || 0), 0);
    const tot = Object.values(files).reduce((a, f) => a + (f.total || 0), 0);
    send('progress', { loaded: sum, total: tot, file: p.file });
    if (sum - lastShown > 50 * 1048576) { lastShown = sum; send('step', { stage: 'Скачано всего', info: Math.round(sum / 1048576) + ' из ' + Math.round(tot / 1048576) + ' МБ' }); }
  } else if (p.status === 'done') {
    send('step', { stage: 'Файл готов ' + p.file, info: files[p.file] ? Math.round(files[p.file].total / 1048576) + ' МБ' : '' });
    if (/\.onnx$/.test(p.file)) { onnxDone.add(p.file); if (onnxDone.size >= onnxStarted.size) send('step', { stage: 'Все веса на месте → создаю сессии ONNX (тут память растёт сильнее всего)', info: [...onnxDone].join(', ') }); }
  }
  else if (p.status === 'ready') send('step', { stage: 'Модель создана' });
}

async function load(c) {
  cfg = c;
  send('step', { stage: 'Загружаю библиотеку и модель', info: c.model + ' ' + c.dtype + ' ' + c.device });
  const t0 = performance.now();
  const opts = { dtype: c.dtype, device: c.device, progress_callback: onProgress };
  if (c.sessionOptions) opts.session_options = c.sessionOptions;
  // После всех файлов transformers создаёт сессии ONNX — это и есть момент, когда память растёт сильнее всего.
  const watchdog = setInterval(() => send('alive'), 2000);
  try {
    pipe = await pipeline(c.task, c.model, opts);
  } finally { clearInterval(watchdog); }
  send('loaded', { ms: Math.round(performance.now() - t0) });
}

async function translate(id, text) {
  const t0 = performance.now();
  let out;
  if (cfg.task === 'translation') {
    const r = await pipe(text, { src_lang: cfg.src, tgt_lang: cfg.tgt, max_new_tokens: 128, num_beams: 1 });
    out = r && r[0] && (r[0].translation_text || r[0].generated_text) || '';
  } else {
    const messages = [{ role: 'user', content: cfg.prompt + '\n\n' + text }];
    const r = await pipe(messages, { max_new_tokens: 128, do_sample: false });
    const g = r && r[0] && r[0].generated_text;
    out = Array.isArray(g) ? (g[g.length - 1].content || '') : String(g || '');
  }
  send('result', { id, out: String(out).trim(), ms: Math.round(performance.now() - t0) });
}

onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'load') await load(m.cfg);
    else if (m.type === 'translate') { send('step', { stage: 'Перевожу фразу ' + (m.id + 1) }); await translate(m.id, m.text); }
  } catch (err) {
    send('error', { stage: m.type === 'load' ? 'Загрузка упала' : 'Перевод упал', info: (err && (err.stack || err.message)) || String(err) });
  }
};
send('step', { stage: 'Worker запущен, библиотека загружена' });
