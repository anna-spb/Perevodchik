// Проверка офлайн-перевода иврит → русский прямо в Safari на айфоне: Hy-MT3 из файла, один поток, 10 фраз.
// Главное здесь — журнал: каждый шаг пишется в localStorage ДО начала,
// поэтому, если iOS сбросит вкладку, после перезагрузки видно, на каком шаге это случилось.
import { createJournal, fmtMB, summarize, isNoise } from './journal.mjs';
import { PHRASES, checkMeaning } from './phrases.mjs';
import { hyPrompt, cleanOut } from './prompts.mjs';

export const VERSION = '20 дек, 01:30';
const J = createJournal(localStorage);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Единственный запуск — E, как в 19:00 (5 из 7 дошли до конца): копия движка из той версии (коммит 80f9b02),
// файл читается синхронно прямо в воркере движка, один поток.
export const RUN = {
  title: 'Hy-MT3: перевести 10 фраз (как в 19:00)',
  engine: 'index-read-2315.js',
  read: { sync: true },
  params: { n_ctx: 256, n_batch: 64, n_ubatch: 64, n_gpu_layers: 0, warmup: false, n_threads: 1 },
};

// Вторая кнопка: всё то же, плюс одна пауза. Движок index-read-pause.js = index-read-2315.js + пауза в синхронном чтении:
// когда чтение отдаёт движку конец файла модели, воркер спит pauseAtEndMs, и только потом движок создаёт контекст.
// Сон — Atomics.wait на маленькой общей памяти (без нагрузки на процессор); если Safari его не даёт — синхронные запросы к pause-ping.txt.
export const RUN_PAUSE = {
  title: 'Hy-MT3: то же, но с паузой перед стартом',
  engine: 'index-read-pause.js',
  read: { sync: true, pauseAtEndMs: 3000, pingUrl: new URL('pause-ping.txt', import.meta.url).href },
  params: RUN.params,
};

let busy = false, wll = null, heartbeat = null;

// ---------- окружение ----------
const SIMD_RELAXED = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 128, 2, 11]);
export async function snapshotEnv(nav = navigator) {
  const e = {};
  const ua = nav.userAgent || '';
  const m = ua.match(/OS (\d+)_(\d+)/); if (m) e.uaOs = m[1] + '.' + m[2];
  const v = ua.match(/Version\/([\d.]+)/); if (v) e.safari = v[1];
  // С Safari 26 в строке браузера версия iOS заморожена (18.x), настоящую показывает версия Safari.
  e.ios = e.safari && parseInt(e.safari, 10) >= 26 ? String(parseInt(e.safari, 10)) + ' (по версии Safari)' : e.uaOs;
  e.cores = nav.hardwareConcurrency;
  try { e.jspi = !!WebAssembly.Suspending; } catch { e.jspi = false; }
  try { e.relaxedSimd = WebAssembly.validate(SIMD_RELAXED); } catch { e.relaxedSimd = false; }
  e.standalone = !!(nav.standalone || (typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches));
  try { const s = await nav.storage.estimate(); e.storageUsedMB = Math.round(s.usage / 1048576); e.storageQuotaMB = Math.round(s.quota / 1048576); } catch {}
  return e;
}

function envText(e) {
  return [
    'iOS ' + (e.ios || '?') + ', Safari ' + (e.safari || '?') + (e.standalone ? ', с экрана «Домой»' : ', вкладка Safari'),
    'JSPI: ' + (e.jspi ? 'есть' : 'нет') + ', relaxed SIMD: ' + (e.relaxedSimd ? 'есть' : 'нет'),
    'Хранилище сайта: занято ' + (e.storageUsedMB ?? '?') + ' МБ из ' + (e.storageQuotaMB ?? '?') + ' МБ (Safari обновляет эту цифру с опозданием)',
    'Запрет back-forward cache: ' + (nostoreActive() ? 'действует' : 'ещё нет (заработает после обновления страницы)'),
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
  box.innerHTML = '<b>Прошлый запуск оборвался.</b><br>Последний начатый шаг: <b>' + esc(c.stage) + '</b>' + (c.stageInfo ? ' (' + esc(c.stageInfo) + ')' : '') +
    '<br>Через ' + c.secAfterStart + ' с после старта; после этого шага вкладка прожила ещё ≈' + c.secAliveAfterStage + ' с' +
    (c.hidden ? '<br><b>Ты в это время была в другом приложении</b> — iOS убивает тяжёлые скрытые вкладки.' : '') +
    (c.lastError ? '<br>Последняя ошибка: ' + esc(c.lastError) : (c.hidden ? '' : '<br>Ошибки страница не получила — так iOS сбрасывает вкладку по памяти.')) +
    '<br><small>Это было ' + (age < 1 ? 'только что' : age + ' мин назад') + '. Всё записано в журнал ниже.</small>';
  box.hidden = false;
  J.acknowledge();
}

// ---------- запрет back-forward cache ----------
// WebKit не кладёт в back-forward cache страницу, чей HTTPS-ответ несёт Cache-Control: no-store
// (BackForwardCache.cpp, canCacheLocalFrame). Обработчик unload в WebKit этому не мешает, а meta-тег заголовком не считается.
// GitHub Pages заголовок не даёт, поэтому его ставит offline-nostore-sw.js — только на ответ этой страницы.
// Действует со следующей загрузки страницы после установки.
const NOSTORE_SW = 'offline-nostore-sw.js';
function nostoreActive() { const c = navigator.serviceWorker && navigator.serviceWorker.controller; return !!(c && c.scriptURL.endsWith('/' + NOSTORE_SW)); }
async function registerNostore() {
  if (!('serviceWorker' in navigator)) { J.note('Запрет back-forward cache', 'service worker недоступен'); return; }
  if (nostoreActive()) return;
  try { await navigator.serviceWorker.register(NOSTORE_SW, { scope: 'offline-test.html', updateViaCache: 'none' }); J.note('Запрет back-forward cache', 'установлен, действует со следующей загрузки страницы'); }
  catch (e) { J.note('Запрет back-forward cache не установлен', String(e && (e.message || e))); }
  renderJournal();
}

// ---------- выгрузка ----------
// wllama 4.1.0: exit() закрывает воркер движка (worker.terminate()), вместе с ним уходит память движка ~1,3 ГБ.
async function unloadModel(why) {
  if (!wll) return;
  const w = wll; wll = null;
  const t0 = performance.now();
  try { await w.exit(); note('Модель выгружена', why + ', воркер движка закрыт за ' + Math.round(performance.now() - t0) + ' мс'); }
  catch (e) { note('Модель выгружена с ошибкой', why + ': ' + (e.message || e)); }
}

// ---------- запуск ----------
async function run(cfg) {
  if (busy) return;
  const file = $('gguf').files && $('gguf').files[0];
  if (!file) { setStatus('Сначала выбери файл .gguf кнопкой выше', true); return; }
  busy = true; $('run').disabled = true; $('run2').disabled = true;
  $('results').innerHTML = '';
  const env = await snapshotEnv();
  J.startRun(cfg.title, Object.assign({ version: VERSION }, env, { file: file.name, fileMB: Math.round(file.size / 1048576) }));
  heartbeat = setInterval(() => J.alive(document.visibilityState === 'visible'), 2000);
  $('stay').hidden = false;
  try { const p = await navigator.storage.persist(); note('Хранилище закреплено', String(p)); } catch {}
  try { await runModel(file, cfg); }
  catch (err) { fail('Остановилось', (err && (err.message || err)) + ''); J.finish({ error: String(err && err.message || err) }); }
  finally {
    clearInterval(heartbeat); heartbeat = null; $('stay').hidden = true;
    await unloadModel('после запуска');
    busy = false; $('run').disabled = false; $('run2').disabled = false; renderJournal();
  }
}

async function runModel(file, RUN) {
  step('Загружаю движок wllama 4.1.0', 'файл ' + file.name + ', ' + fmtMB(file.size));
  globalThis.LAB_READ = RUN.read;
  note('Чтение файла', 'синхронное чтение в воркере (FileReaderSync), без Asyncify' + (RUN.read.pauseAtEndMs ? '; пауза ' + (RUN.read.pauseAtEndMs / 1000) + ' с, когда файл дочитан' : ''));
  // ?v=версия: сервис-воркер приложения отдаёт vendor/ из кэша навсегда, без метки телефон взял бы старую копию.
  const { Wllama } = await import('../vendor/wllama-4.1.0/' + RUN.engine + '?v=' + encodeURIComponent(VERSION));
  const base = new URL('../vendor/wllama-4.1.0/', import.meta.url).href;
  let nativeLines = 0;
  const pass = (kind) => (...a) => {
    const t = a.map(x => typeof x === 'string' ? x : (x && x.message) || JSON.stringify(x)).join(' ').trim();
    if (!t || nativeLines > 500) return;
    if (kind !== 'error' && isNoise({ s: 'движок', i: t })) return;
    nativeLines++;
    // строки паузы из воркера — отдельными шагами журнала: «Файл дочитан, жду 3 с», «Пауза окончена»
    const pm = t.match(/^\[pause\] (.*)$/);
    if (pm) { const [, x] = pm; const k = x.indexOf(': '); if (/^Пауза окончена/.test(x)) step('Пауза окончена', (k > 0 ? x.slice(k + 2) + '; ' : '') + 'движок создаёт контекст'); else if (/^Файл дочитан/.test(x)) step(x); else note('Пауза', x); return; }
    if (kind === 'error') J.error('движок', t); else J.note('движок', t);
    if (/buffer size|CPU|KV|compute|error|fail|memory/i.test(t)) setStatus(t.slice(0, 160));
  };
  // Сообщения движка уровня INFO (размеры буферов) приходят как debug — пишем и их.
  wll = new Wllama({ default: base + 'wllama.wasm' }, { logger: { debug: pass('log'), log: pass('log'), warn: pass('warn'), error: pass('error') } });
  wll.setCompat({ wasm: base + 'compat/wllama.wasm' });
  step('Гружу модель в движок', 'на процессор, ' + fmtMB(file.size) + ', ' + JSON.stringify(RUN.params));
  const t0 = performance.now();
  await wll.loadModel([file], Object.assign({ log_level: 2 }, RUN.params));
  const loadMs = performance.now() - t0;
  step('Модель загружена', (loadMs / 1000).toFixed(1) + ' с');
  const times = []; let bad = 0;
  for (let i = 0; i < PHRASES.length; i++) {
    const he = PHRASES[i].he;
    step('Перевожу фразу ' + (i + 1), he);
    const t1 = performance.now();
    const r = await wll.createChatCompletion({ messages: [{ role: 'user', content: hyPrompt(he) }], max_tokens: 128, temperature: 0 });
    const out = cleanOut(r && r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content || '');
    const usage = r && r.usage;
    const ms = performance.now() - t1; times.push(ms);
    if (usage) note('Скорость фразы ' + (i + 1), 'промпт ' + usage.prompt_tokens + ' ток., ответ ' + usage.completion_tokens + ' ток., ' + (usage.completion_tokens / (ms / 1000)).toFixed(1) + ' ток/с');
    if (addRow(i, PHRASES[i], out, ms)) bad++;
  }
  summary(times, bad, loadMs);
}

function addRow(i, p, out, ms) {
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
  const s = 'Готово: ' + times.length + ' фраз, в среднем ' + (avg / 1000).toFixed(1) + ' с на фразу, с замечаниями ' + bad + '. Загрузка ' + (loadMs / 1000).toFixed(0) + ' с';
  setStatus(s); const sm = document.createElement('div'); sm.className = 'summary'; sm.textContent = s; $('results').prepend(sm);
  J.finish({ phrases: times.length, avgSec: +(avg / 1000).toFixed(2), flagged: bad, loadSec: Math.round(loadMs / 1000) });
}

// ---------- удалить копию модели из памяти сайта ----------
// Стирает файлы .gguf из памяти сайта (OPFS, туда их клала прежняя кнопка «Сохранить модель в память сайта»),
// старые копии движков проверки из кэша (vendor/wllama-4.1.0 и vendor/ort-*; нужные скачаются заново)
// и прежний service worker страницы fast.html. Кэши приложения, ключ Gemini и журнал не трогает.
export async function deleteSiteModel(env) {
  const log = [];
  try {
    const walk = async (dir, path) => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === 'directory') { await walk(h, path + name + '/'); continue; }
        if (!/\.gguf$/i.test(name)) continue;
        let size = 0; try { size = (await h.getFile()).size; } catch {}
        try { await dir.removeEntry(name); log.push('✓ удалён ' + path + name + ' (' + fmtMB(size) + ')'); } catch (e) { log.push('✖ ' + path + name + ': ' + e.message); }
      }
    };
    await walk(await env.storage.getDirectory(), '');
  } catch (e) { log.push('✖ память сайта: ' + e.message); }
  try {
    for (const name of await env.caches.keys()) {
      const c = await env.caches.open(name);
      for (const req of await c.keys()) {
        const u = typeof req === 'string' ? req : req.url;
        if (/\/vendor\/(wllama-4\.1\.0|ort-[^/]*)\//.test(u)) { await c.delete(req); log.push('✓ из кэша ' + name + ': ' + u.replace(/^.*\/vendor\//, 'vendor/')); }
      }
    }
  } catch (e) { log.push('✖ кэш: ' + e.message); }
  try {
    if (env.serviceWorker && env.serviceWorker.getRegistrations) {
      for (const r of await env.serviceWorker.getRegistrations()) if (/\/offline\/$/.test(r.scope)) { await r.unregister(); log.push('✓ снят service worker страницы fast.html'); }
    }
  } catch (e) { log.push('✖ service worker: ' + e.message); }
  return log;
}

async function onDelete() {
  if (busy) return;
  busy = true; $('run').disabled = true; $('run2').disabled = true; $('del').disabled = true;
  try {
    step('Удаляю модель из памяти сайта');
    const log = await deleteSiteModel({ storage: navigator.storage, caches: globalThis.caches, serviceWorker: navigator.serviceWorker });
    for (const l of log) note('Удаление', l);
    const bad = log.filter(l => l.startsWith('✖'));
    const freed = log.filter(l => /\.gguf/.test(l) && l.startsWith('✓')).length;
    setStatus(bad.length ? 'Не всё удалилось: ' + bad.join('; ') : freed ? 'Модель удалена из памяти сайта.' : 'Модели в памяти сайта не было, удалять нечего.', bad.length > 0);
    try { $('env').textContent = envText(await snapshotEnv()); } catch {}
  } catch (e) { fail('Удаление', e.message || String(e)); }
  finally { busy = false; $('run').disabled = false; $('run2').disabled = false; $('del').disabled = false; renderJournal(); }
}

// ---------- журнал наружу ----------
async function shareJournal() {
  const env = await snapshotEnv().catch(() => ({}));
  const head = 'Проверка офлайн-перевода, версия ' + VERSION + '\n' + envText(env);
  const full = head + '\n\n' + J.text();
  // Один файл: полный журнал .txt, без сводки рядом (иначе «Поделиться» отправляет два файла).
  try {
    const file = typeof File !== 'undefined' ? new File([full], 'zhurnal-perevoda.txt', { type: 'text/plain' }) : null;
    if (navigator.share && file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(full); setStatus('Журнал скопирован, вставь его в чат'); return; } catch {}
  $('dump').hidden = false; $('dump').value = full; $('dump').select();
}

export async function init() {
  $('ver').textContent = 'версия ' + VERSION;
  window.addEventListener('error', (e) => J.error('Ошибка страницы', (e.message || '') + ' ' + (e.filename || '') + ':' + (e.lineno || '')));
  window.addEventListener('unhandledrejection', (e) => J.error('Необработанный отказ', String(e.reason && (e.reason.message || e.reason))));
  // Уход со страницы или перезагрузка: закрываем воркер движка сразу. В wllama 4.1.0 exit() доходит до worker.terminate()
  // синхронно, ещё до первого await, то есть до того, как WebKit заморозит страницу в back-forward cache
  // (замороженный воркер WebKit не закрывает, а приостанавливает вместе с памятью: Worker::suspend, ReasonForSuspension::BackForwardCache).
  window.addEventListener('pagehide', (e) => {
    J.note('Страница скрывается (pagehide)', 'persisted=' + e.persisted + (e.persisted ? ' — Safari кладёт страницу в back-forward cache' : ''));
    if (wll) unloadModel('при уходе со страницы');
  });
  // persisted=true здесь значит: страницу достали из back-forward cache, а не загрузили заново.
  window.addEventListener('pageshow', (e) => {
    const nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
    J.note('Страница показана (pageshow)', 'persisted=' + e.persisted + ', тип перехода: ' + (nav.type || '?') + ', запрет back-forward cache: ' + (nostoreActive() ? 'действует' : 'ещё нет'));
    renderJournal();
  });
  registerNostore();
  document.addEventListener('visibilitychange', () => {
    const vis = document.visibilityState === 'visible';
    J.visibility(vis);
    J.note(busy ? (vis ? 'Вернулась на страницу посреди проверки' : 'Ушла со страницы посреди проверки — iOS может убить вкладку') : 'Видимость: ' + document.visibilityState);
  });
  showCrashBanner();
  $('run').textContent = RUN.title;
  $('run').onclick = () => run(RUN);
  $('run2').textContent = RUN_PAUSE.title;
  $('run2').onclick = () => run(RUN_PAUSE);
  $('del').onclick = onDelete;
  $('share').onclick = () => shareJournal();
  $('copySum').onclick = async () => { const t = summarize(J.entries()); try { await navigator.clipboard.writeText(t); setStatus('Сводка всех запусков скопирована'); } catch { $('dump').hidden = false; $('dump').value = t; $('dump').select(); } };
  $('clear').onclick = () => { if (busy) return; J.clear(); $('crash').hidden = true; renderJournal(); setStatus('Журнал очищен'); };
  $('gguf').onchange = () => { const f = $('gguf').files[0]; $('fname').textContent = f ? f.name + ', ' + fmtMB(f.size) : 'файл не выбран'; if (f) note('Выбран файл', f.name + ', ' + fmtMB(f.size)); };
  renderJournal();
  const env = await snapshotEnv();
  $('env').textContent = envText(env);
  J.note('Страница открыта', envText(env).replace(/\n/g, ' | '));
  renderJournal();
}
