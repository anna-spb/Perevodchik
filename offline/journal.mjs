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
        const alive = Math.round((run.alive - run.stageAt) / 1000);
        const where = run.visible === false ? 'страница была скрыта (ушла в другое приложение) с ' + new Date(run.hiddenAt || run.alive).toTimeString().slice(0, 8) : 'страница была на экране';
        add('crash', 'Прошлый запуск оборвался на шаге: ' + run.stage, (run.stageInfo ? run.stageInfo + '; ' : '') + 'после шага вкладка прожила ещё ≈' + alive + ' с; ' + where);
        run.finished = true; run.result = 'оборвался'; write(KEY_RUN, run);
      }
    },
    clear() { entries = []; try { storage.removeItem(KEY_LOG); storage.removeItem(KEY_RUN); } catch {} },
    text() {
      const pad = n => String(n).padStart(2, '0');
      const ts = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); };
      return entries.map(e => ts(e.t) + ' ' + ({ run: '■', step: '→', note: '·', error: '✖', crash: '‼' }[e.k] || '?') + ' ' + e.s + (e.i ? ' | ' + e.i : '')).join('\n');
    },
  };
}

export function fmtMB(bytes) { return bytes == null || isNaN(bytes) ? '?' : (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' МБ'; }
