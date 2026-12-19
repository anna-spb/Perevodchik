// Всё, что сайт хранит на телефоне: localStorage, Cache Storage, OPFS (файлы движка), IndexedDB.
// Удаление: только то, что оставили проверки. Не трогаем кэши основного приложения и localStorage
// (там ключ Gemini, настройки приложения и журнал проверок).
export const APP_CACHES = /^(perevodchik-v\d+|perevodchik-vendor-|perevodchik-ivrit-zipformer)/;
const MB = (b) => Math.round((b || 0) / 1048576);

async function walk(dir, path, out) {
  for await (const [name, h] of dir.entries()) {
    if (h.kind === 'file') { let size = 0; try { size = (await h.getFile()).size; } catch {} out.push({ path: path + name, size, parent: dir, name }); }
    else await walk(h, path + name + '/', out);
  }
}

export async function inventory(env) {
  const { caches: cs, storage, localStorage: ls, indexedDB: idb } = env;
  const inv = { caches: [], opfs: [], idb: [], ls: { keys: 0, kb: 0 }, total: null, errors: [] };
  try { const e = await storage.estimate(); inv.total = MB(e.usage); } catch (e) { inv.errors.push('estimate: ' + e.message); }
  try { let n = 0; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); n += (k.length + (ls.getItem(k) || '').length) * 2; } inv.ls = { keys: ls.length, kb: Math.round(n / 1024) }; } catch (e) { inv.errors.push('localStorage: ' + e.message); }
  try {
    for (const name of await cs.keys()) {
      const c = await cs.open(name); let sum = 0, files = 0, noLen = 0;
      for (const req of await c.keys()) { files++; const r = await c.match(req); const len = +(r && (r.headers.get('content-length') || r.headers.get('x-len'))) || 0; if (len) sum += len; else noLen++; }
      inv.caches.push({ name, mb: MB(sum), files, noLen, app: APP_CACHES.test(name) });
    }
  } catch (e) { inv.errors.push('Cache Storage: ' + e.message); }
  try { const root = await storage.getDirectory(); const out = []; await walk(root, '', out); inv.opfs = out; } catch (e) { inv.errors.push('OPFS: ' + e.message); }
  inv.idbChecked = false;
  try { if (idb && idb.databases) { inv.idb = (await idb.databases()).map(d => d.name); inv.idbChecked = true; } } catch (e) { inv.errors.push('IndexedDB: ' + e.message); }
  return inv;
}

export function describe(inv, hyKey) {
  const lines = [];
  if (inv.total != null) lines.push('Всего у сайта: ' + inv.total + ' МБ (Safari обновляет эту цифру с опозданием)');
  for (const c of inv.caches) lines.push('· кэш ' + c.name + ': ' + c.mb + ' МБ, файлов ' + c.files + (c.noLen ? ' (у ' + c.noLen + ' размер неизвестен)' : '') + (c.app ? ' — нужен приложению' : ' — лишний'));
  for (const f of inv.opfs) lines.push('· файл ' + f.path + ': ' + MB(f.size) + ' МБ' + (hyKey && f.path.includes(hyKey) ? ' — сохранённая Hy-MT3' : ''));
  if (!inv.opfs.length) lines.push('· файлы движка (OPFS): проверила все папки — файлов нет');
  for (const n of inv.idb) lines.push('· база IndexedDB ' + n + ' — приложению не нужна');
  if (inv.idbChecked && !inv.idb.length) lines.push('· базы IndexedDB: проверила — баз нет');
  lines.push('· localStorage: ключей ' + inv.ls.keys + ', ' + inv.ls.kb + ' КБ (ключ Gemini, настройки, журнал — не трогаем)');
  if (inv.total != null) {
    const seen = inv.caches.reduce((a, c) => a + c.mb, 0) + MB(inv.opfs.reduce((a, f) => a + f.size, 0)) + Math.round(inv.ls.kb / 1024);
    const hidden = inv.total - seen;
    if (hidden > 50) lines.push('‼ Safari считает за сайтом ещё ' + hidden + ' МБ, которых страница не видит ни в одном хранилище');
  }
  for (const e of inv.errors) lines.push('✖ ' + e);
  return lines.join('\n');
}

// keepHy: оставить сохранённую Hy-MT3 (её файл и метаданные). Возвращает список действий с результатом.
export async function cleanup(env, { hyKey, keepHy }) {
  const log = [];
  const inv = await inventory(env);
  for (const c of inv.caches) if (!c.app) {
    try { const ok = await env.caches.delete(c.name); log.push((ok ? '✓ удалён кэш ' : '? кэша не было: ') + c.name + ' (' + c.mb + ' МБ)'); }
    catch (e) { log.push('✖ кэш ' + c.name + ': ' + e.message); }
  }
  for (const f of inv.opfs) {
    if (keepHy && hyKey && f.path.includes(hyKey)) continue;
    try { await f.parent.removeEntry(f.name); log.push('✓ удалён файл ' + f.path + ' (' + MB(f.size) + ' МБ)'); }
    catch (e) { log.push('✖ файл ' + f.path + ': ' + e.message); }
  }
  for (const n of inv.idb) {
    try { await new Promise((res, rej) => { const r = env.indexedDB.deleteDatabase(n); r.onsuccess = res; r.onerror = () => rej(r.error || new Error('ошибка')); r.onblocked = () => rej(new Error('база занята другой вкладкой')); }); log.push('✓ удалена база ' + n); }
    catch (e) { log.push('✖ база ' + n + ': ' + e.message); }
  }
  const after = await inventory(env);
  return { log, before: inv, after };
}

// Проверка учёта места: пишет 100 МБ случайных байт в OPFS, удаляет и смотрит, что Safari пишет в estimate().
export async function probeAccounting(env, note, wait = (ms) => new Promise(r => setTimeout(r, ms))) {
  const est = async () => MB((await env.storage.estimate()).usage);
  const root = await env.storage.getDirectory();
  const r = { before: await est() };
  note('до записи: ' + r.before + ' МБ');
  const fh = await root.getFileHandle('olab-probe.bin', { create: true });
  const w = await fh.createWritable();
  const chunk = new Uint8Array(4 << 20); let x = 2463534242;
  for (let i = 0; i < 25; i++) { for (let j = 0; j < chunk.length; j++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; chunk[j] = x & 255; } await w.write(chunk); }
  await w.close();
  r.written = await est(); note('записала 100 МБ: ' + r.written + ' МБ');
  await root.removeEntry('olab-probe.bin');
  r.deleted = await est(); note('сразу после удаления: ' + r.deleted + ' МБ');
  await wait(15000);
  r.later = await est(); note('через 15 с после удаления: ' + r.later + ' МБ');
  return r;
}
