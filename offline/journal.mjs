// Журнал проверки офлайн-перевода. Каждый шаг пишется в localStorage ДО того, как начаться,
// поэтому если iOS убьёт вкладку, после перезагрузки видно последний начатый шаг.
// storage: объект с getItem/setItem/removeItem (localStorage или подделка в тестах).
export const KEY_LOG = 'olab.journal.v1';
export const KEY_RUN = 'olab.run.v1';
const MAX_ENTRIES = 700, MAX_LINE = 400;

export function createJournal(storage, now = () => Date.now()) {
  const read = (k, d) => { try { const v = storage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const write = (k, v) => { try { storage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  let entries = read(KEY_LOG, []);
  if (!Array.isArray(entries)) entries = [];

  function add(kind, stage, info) {
    const e = { t: now(), k: kind, s: String(stage).slice(0, 120) };
    if (info !== undefined && info !== null && info !== '') e.i = String(typeof info === 'string' ? info : JSON.stringify(info)).slice(0, MAX_LINE);
    entries.push(e);
    if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
    if (!write(KEY_LOG, entries)) { entries = entries.slice(-150); write(KEY_LOG, entries); }
    return e;
  }

  return {
    entries: () => entries.slice(),
    // Новый запуск кандидата. env — снимок окружения (WebGPU, память и т.д.).
    startRun(candidate, env) {
      const run = { id: now().toString(36), candidate, started: now(), stage: 'старт', stageAt: now(), alive: now(), finished: false, env };
      write(KEY_RUN, run);
      add('run', 'Запуск: ' + candidate, env);
      return run;
    },
    // Шаг: пишем ДО начала. info — что известно на этот момент (байты, размеры).
    step(stage, info) {
      const run = read(KEY_RUN, null);
      if (run && !run.finished) { run.stage = String(stage).slice(0, 120); run.stageInfo = info === undefined ? undefined : String(typeof info === 'string' ? info : JSON.stringify(info)).slice(0, MAX_LINE); run.stageAt = now(); run.alive = now(); write(KEY_RUN, run); }
      return add('step', stage, info);
    },
    note(stage, info) { return add('note', stage, info); },
    error(stage, info) { const run = read(KEY_RUN, null); if (run && !run.finished) { run.lastError = String(info).slice(0, MAX_LINE); write(KEY_RUN, run); } return add('error', stage, info); },
    // Пульс раз в пару секунд: по нему видно, сколько вкладка прожила после последнего шага.
    alive(visible) { const run = read(KEY_RUN, null); if (run && !run.finished) { run.alive = now(); if (visible !== undefined) run.visible = visible; write(KEY_RUN, run); } },
    // Запомнить, что страницу скрыли/вернули посреди шага: iOS охотно убивает скрытую тяжёлую вкладку.
    visibility(visible) { const run = read(KEY_RUN, null); if (run && !run.finished) { run.visible = visible; if (!visible) run.hiddenAt = now(); write(KEY_RUN, run); } },
    finish(result) { const run = read(KEY_RUN, null); if (run) { run.finished = true; run.result = result; run.ended = now(); write(KEY_RUN, run); } add('run', 'Конец: ' + (run ? run.candidate : '?'), result); },
    // Если прошлый запуск не дошёл до finish — вкладку оборвали. Возвращает описание или null.
    interrupted() {
      const run = read(KEY_RUN, null);
      if (!run || run.finished) return null;
      return { candidate: run.candidate, stage: run.stage, stageInfo: run.stageInfo, stageAt: run.stageAt, alive: run.alive, started: run.started,
        secAfterStart: Math.round((run.stageAt - run.started) / 1000), secAliveAfterStage: Math.round((run.alive - run.stageAt) / 1000), lastError: run.lastError, env: run.env,
      hidden: run.visible === false, hiddenAt: run.hiddenAt };
    },
    // Отметить обрыв как увиденный (чтобы не показывать его снова после следующего успешного запуска).
    acknowledge() {
      const run = read(KEY_RUN, null);
      if (run && !run.finished) {
        const alive = run.env && run.env.pulseMs < 1000 ? ((run.alive - run.stageAt) / 1000).toFixed(2) : Math.round((run.alive - run.stageAt) / 1000);
        const where = run.visible === false ? 'страница была скрыта (ушла в другое приложение) с ' + new Date(run.hiddenAt || run.alive).toTimeString().slice(0, 8) : 'страница была на экране';
        add('crash', 'Прошлый запуск оборвался на шаге: ' + run.stage, (run.stageInfo ? run.stageInfo + '; ' : '') + 'после шага вкладка прожила ещё ≈' + alive + ' с; ' + where);
        run.finished = true; run.result = 'оборвался'; write(KEY_RUN, run);
      }
    },
    clear() { entries = []; try { storage.removeItem(KEY_LOG); storage.removeItem(KEY_RUN); } catch {} },
    text() {
      const pad = n => String(n).padStart(2, '0');
      const ts = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); };
      return entries.filter(e => !isNoise(e)).map(e => ts(e.t) + ' ' + ({ run: '■', step: '→', note: '·', error: '✖', crash: '‼' }[e.k] || '?') + ' ' + e.s + (e.i ? ' | ' + e.i : '')).join('\n');
    },
  };
}

// Служебный дамп движка, который раздувает журнал и ничего не говорит о причине: в журнал не пишем и при отправке выкидываем.
const NOISE = /^(llama_model_loader: - kv|llama_model_loader: Dumping|llama_model_loader: - type|print_info:|load: (?!.*error)|llama_context: (?!.*(buffer|error|fail))|llama_kv_cache: (?!.*(buffer|size))|resolve_fused_ops: (resolving|fused)|srv +update|Loading "|Calling wllamaStart|Using async file read|Loading model\.\.\.|sched_reserve: (graph|reserving))/;
export function isNoise(e) { return e && e.s === 'движок' && NOISE.test(e.i || ''); }

// Короткая сводка по запускам: модель, потоки, загрузка, скорость, переводы, где оборвалось, память.
export function summarize(entries, onlyLast = false) {
  const runs = []; let cur = null;
  for (const e of entries) {
    if (e.k === 'run' && /^Запуск: /.test(e.s)) {
      let env = {}; try { env = JSON.parse(e.i || '{}'); } catch {}
      cur = { name: e.s.slice(8), t: e.t, env, phrases: [], speed: [], heap: 0, end: null, crash: null, load: null, notes: [] }; runs.push(cur); continue;
    }
    if (e.k === 'crash') { const r = runs[runs.length - 1]; if (r && !r.end) r.crash = e.s.replace('Прошлый запуск оборвался на шаге: ', '') + (e.i ? ' | ' + e.i : ''); continue; }
    if (!cur) continue;
    if (e.k === 'run' && /^Конец: /.test(e.s)) { cur.end = e.i || 'готово'; continue; }
    if (e.s === 'Модель загружена') cur.load = e.i;
    else if (/^Фраза \d+$/.test(e.s)) cur.phrases.push(e.s.replace('Фраза ', '') + ') ' + e.i);
    else if (/^Скорость фразы/.test(e.s)) cur.speed.push(e.i);
    else if (e.s === 'движок' && /\[heap\] (\d+)/.test(e.i || '')) cur.heap = Math.max(cur.heap, +RegExp.$1);
    else if (e.k === 'error' || /Multithread enabled|Изоляция|Потоков нет|^Учёт места|^Вывод|\[read\]|^Прогрев|^Чтение файла|^loadModel|^Попытка загрузки|^Модель встала|^Сдалась|^Повтор|OPFS/.test((e.s || '') + ' ' + (e.i || ''))) { const line = e.s + (e.i ? ': ' + e.i : ''); const last = cur.notes[cur.notes.length - 1]; if (/\[read\] прочитано/.test(line) && last && /\[read\] прочитано/.test(last)) cur.notes[cur.notes.length - 1] = line; else cur.notes.push(line); }
  }
  const pad = n => String(n).padStart(2, '0');
  const ts = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const pick = onlyLast ? runs.slice(-1) : runs;
  return pick.map(r => [
    '■ ' + r.name + ' (' + ts(r.t) + ', версия ' + (r.env.version || '?') + ', потоки: ' + (r.env.isolated ? 'есть' : 'нет') + (r.env.loadTry ? ', попытка загрузки ' + r.env.loadTry + ' из ' + r.env.loadTries : r.env.attempt ? ', попытка подряд ' + r.env.attempt : '') + (r.env.sincePrevSec != null ? ', с конца прошлого запуска ' + r.env.sincePrevSec + ' с' : '') + ')',
    r.load ? 'загрузка: ' + r.load : '',
    r.crash ? '‼ оборвался: ' + r.crash : (r.end ? 'итог: ' + r.end : 'не закончен'),
    r.heap ? 'память WASM до ' + r.heap + ' МБ' : '',
    ...r.notes.slice(0, 12).map(n => '· ' + n.slice(0, 300)),
    ...r.phrases,
    r.speed.length ? 'скорость: ' + r.speed.join(' / ') : '',
  ].filter(Boolean).join('\n')).join('\n\n');
}

export function fmtMB(bytes) { return bytes == null || isNaN(bytes) ? '?' : (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' МБ'; }

// Сколько запусков подряд перед этим оборвались (только за последние 20 минут): «попытка подряд N» = это число + 1.
export function crashStreak(entries, now = Date.now()) {
  const runs = []; let cur = null;
  for (const e of entries) {
    if (e.k === 'run' && /^Запуск: /.test(e.s)) { cur = { t: e.t, end: false, crash: false }; runs.push(cur); continue; }
    if (!cur) continue;
    if (e.k === 'crash') cur.crash = true;
    if (e.k === 'run' && /^Конец: /.test(e.s)) cur.end = true;
  }
  let n = 0;
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    if (now - r.t > 20 * 60000) break;
    if (r.crash && !r.end) n++; else break;
  }
  return n;
}

// Секунд с последней записи прошлого запуска (его конец или последний шаг перед обрывом) до сейчас.
export function sincePrevRun(entries, now = Date.now()) {
  let last = -1;
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].k === 'run' && /^Запуск: /.test(entries[i].s)) { last = i; break; }
  if (last < 0) return null;
  let t = entries[last].t;
  for (let i = last + 1; i < entries.length; i++) if (entries[i].k !== 'crash') t = Math.max(t, entries[i].t);
  return Math.round((now - t) / 1000);
}
