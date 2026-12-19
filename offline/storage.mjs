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
  try { if (idb && idb.databases) inv.idb = (await idb.databases()).map(d => d.name); } catch (e) { inv.errors.push('IndexedDB: ' + e.message); }
  return inv;
}

export function describe(inv, hyKey) {
  const lines = [];
  if (inv.total != null) lines.push('Всего у сайта: ' + inv.total + ' МБ (Safari обновляет эту цифру с опозданием)');
  for (const c of inv.caches) lines.push('· кэш ' + c.name + ': ' + c.mb + ' МБ, файлов ' + c.files + (c.noLen ? ' (у ' + c.noLen + ' размер неизвестен)' : '') + (c.app ? ' — нужен приложению' : ' — лишний'));
  for (const f of inv.opfs) lines.push('· файл ' + f.path + ': ' + MB(f.size) + ' МБ' + (hyKey && f.path.includes(hyKey) ? ' — сохранённая Hy-MT3' : ''));
  for (const n of inv.idb) lines.push('· база IndexedDB ' + n + ' — приложению не нужна');
  lines.push('· localStorage: ключей ' + inv.ls.keys + ', ' + inv.ls.kb + ' КБ (ключ Gemini, настройки, журнал — не трогаем)');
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
