import { JSDOM, VirtualConsole } from 'jsdom'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const html = fs.readFileSync(process.argv[2], 'utf8');
const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(String(e.stack || e))); vc.on('error', e => errs.push(String(e)));
const calls = []; let workers = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MODELS = ['gemini-4-helium', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-transcribe', 'gemini-3.5-flash-lite'];
const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const ok = Object.fromEntries(MODELS.map(m => [m, 1]));
    const old = { 'gm-key': 'AIzaTEST', 'gm-models': JSON.stringify(MODELS), 'gm-ok': JSON.stringify(ok), 'gm-mode': 'chunks', 'gm-mode-v': '2', 'gm-rank': '6',
      'gm-model': 'gemini-4-helium', 'gm-tmodel': 'gemini-3.5-transcribe', 'gm-log': JSON.stringify([{ he: 'שלום', ru: '', wait: 1, t: 1 }]) };
    for (const [k, v] of Object.entries(old)) w.localStorage.setItem(k, v);
    w.__beh = {};
    w.fetch = async (url, o) => {
      if (/models\?pageSize/.test(url)) return { ok: true, status: 200, json: async () => ({ models: MODELS.map(n => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }) };
      const body = JSON.parse(o.body); const text = body.contents[0].parts.map(p => p.text || '').join('\n'); const model = url.match(/models\/([^:]+)/)[1];
      const c = { url, text, model, at: Date.now() };
      if (text === 'Ответь одним словом: да') return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'да' }] } }] }) };
      calls.push(c);
      const beh = w.__beh[model] || w.__beh['*'] || 'ok';
      const wait = ms => new Promise((r, no) => { const t = setTimeout(r, ms); o.signal && o.signal.addEventListener('abort', () => { clearTimeout(t); c.aborted = 1; no(new w.DOMException('aborted', 'AbortError')); }); });
      if (beh === '503') { await wait(50); return { ok: false, status: 503, json: async () => ({ error: { code: 503, message: 'This model is currently experiencing high demand.' } }) }; }
      if (beh === '429zero') { await wait(50); return { ok: false, status: 429, json: async () => ({ error: { code: 429, message: 'You exceeded your current quota. Quota exceeded for metric: x, limit: 0, model: y' } }) }; }
      await wait(beh === 'slow' ? 3000 : +(w.__delay || 200));
      const src = text.split('\n').filter(l => /^\d+\. /.test(l)).map(l => l.replace(/^\d+\. /, ''));
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ru: src.map(x => (/Человек ещё говорит/.test(text) ? 'DRAFT(' : 'RU(') + x + ')') }) }] } }] }) };
    };
    w.Worker = class { constructor(u) { this.u = u; this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() { this.dead = 1; } };
    class Node { connect() {} disconnect() {} }
    w.AudioWorkletNode = class extends Node { constructor() { super(); this.port = { posted: [], postMessage: m => { this.port.posted.push(m); if (m === 'flush') setTimeout(() => this.port.onmessage({ data: 'flushed' }), 5); } }; w.__node = this; } };
    w.AudioContext = class { constructor() { this.state = 'running'; this.sampleRate = 48000; this.audioWorklet = { addModule: async u => { this.mod = u; } }; this.destination = new Node(); }
      createMediaStreamSource() { return new Node(); } createGain() { const g = new Node(); g.gain = {}; return g; } createScriptProcessor() { return new Node(); } close() {} resume() {} };
    Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: async c => { w.__gum = c; return { getTracks: () => [{ stop() {} }] }; } } });
    Object.defineProperty(w.navigator, 'wakeLock', { value: { request: async () => ({ release() {} }) } });
  } });
const w = dom.window, $ = s => w.document.querySelector(s);
const log = () => JSON.parse(w.localStorage.getItem('gm-log'));
await sleep(200); // rank 7 migration reloads and probes the key's models
assert.deepEqual(errs, [], 'page errors: ' + errs.join('\n'));
assert.equal($('#mode').value, 'stream', 'old users switched to stream mode');
assert.equal(w.localStorage.getItem('gm-key'), 'AIzaTEST', 'key kept');
assert.ok(!JSON.parse(w.localStorage.getItem('gm-models')).includes('gemini-3.5-transcribe'), 'transcribe model never in the list');
assert.equal(w.localStorage.getItem('gm-tmodel'), 'gemini-3.8-flash', 'translation: strongest free Flash, not transcribe, not unknown helium');
assert.deepEqual([...$('#tmodel').options].map(o => o.value).slice(0, 1), ['gemini-4-helium']);
assert.equal($('#streamset').style.display, 'flex'); assert.equal($('.chunkonly').style.display, 'none');
assert.match($('#log').textContent, /перевод не пришёл в прошлый раз/, 'old waiting line cleaned');
calls.length = 0;
// start
$('#go').click(); await sleep(20);
const wk = workers[0]; assert.equal(wk.sent[0].type, 'init');
const node = w.__node; node.port.onmessage({ data: new Float32Array(1600).fill(0.01) });
wk.onmessage({ data: { type: 'progress', message: 'Скачиваю распознавание иврита: 10 из ≈72 МБ (один раз)…' } });
assert.match($('#asrst').textContent, /Скачиваю/); assert.equal($('#asrget').disabled, true);
wk.onmessage({ data: { type: 'ready', ms: 900, fromNet: true } }); await sleep(10);
assert.equal(wk.sent[1].type, 'start'); assert.equal(wk.sent[2].type, 'audio', 'early sound flushed after start');
assert.match($('#asrget').textContent, /скачано ✓/);
// draft while speaking, then the final always gets its own translation (the bug: a draft «правду» was kept as final)
wk.onmessage({ data: { type: 'partial', text: 'אז בוא' } }); await sleep(5); assert.equal(calls.length, 0, 'under 3 words: no draft');
wk.onmessage({ data: { type: 'partial', text: 'אז בוא נגיד את האמת' } }); await sleep(5);
assert.equal(calls.length, 1); assert.match(calls[0].text, /Человек ещё говорит/); assert.equal(calls[0].model, 'gemini-3.7-flash', 'draft on the other Flash');
await sleep(260); assert.match($('#log .part .ru').textContent, /DRAFT\(אז בוא נגיד את האמת\) …/);
wk.onmessage({ data: { type: 'final', text: 'אז בוא נגיד את האמת', reason: 'pause' } }); await sleep(10);
assert.equal(calls.length, 2, 'final translated even when the draft had the same words'); assert.equal(calls[1].model, 'gemini-3.8-flash');
assert.match($('#log').textContent, /DRAFT\(אז בוא נגיד את האמת\) …/, 'draft shown faded meanwhile');
await sleep(260); assert.equal(log().at(-1).ru, 'RU(אז בוא נגיד את האמת)'); assert.ok(log().at(-1).ms >= 150 && log().at(-1).ms < 600);
// a late draft for an ended phrase never replaces the final
await sleep(3100); w.__delay = 400;
wk.onmessage({ data: { type: 'partial', text: 'מה עם ה דיפלוי היום' } }); await sleep(5); assert.match(calls.at(-1).text, /Человек ещё говорит/);
wk.onmessage({ data: { type: 'final', text: 'מה עם ה דיפלוי היום', reason: 'pause' } }); await sleep(600);
assert.equal(log().at(-1).ru, 'RU(מה עם ה דיפלוי היום)');
// two lines ending together go in one request
w.__delay = 100; const n0 = calls.length;
wk.onmessage({ data: { type: 'final', text: 'אחת', reason: 'pause' } }); wk.onmessage({ data: { type: 'final', text: 'שתיים', reason: 'pause' } }); await sleep(450);
assert.equal(log().at(-2).ru, 'RU(אחת)'); assert.equal(log().at(-1).ru, 'RU(שתיים)'); assert.ok(calls.length - n0 <= 2, 'batched');
// pinned model silent: after 1.5 s the next Flash is asked too, first answer wins
w.__beh = { 'gemini-3.8-flash': 'slow' }; const n1 = calls.length;
wk.onmessage({ data: { type: 'final', text: 'לא בעשר וחצי אלא באחת עשרה', reason: 'pause' } }); await sleep(1900);
const c1 = calls.slice(n1); assert.deepEqual(c1.map(c => c.model), ['gemini-3.8-flash', 'gemini-3.7-flash']); assert.ok(c1[1].at - c1[0].at >= 1400 && c1[1].at - c1[0].at < 1700, 'hedge after 1.5 s');
assert.equal(log().at(-1).ru, 'RU(לא בעשר וחצי אלא באחת עשרה)'); assert.ok(log().at(-1).ms < 1900, 'ms ' + log().at(-1).ms); assert.ok(c1[0].aborted, 'slow request cancelled');
// every model overloaded: line says paused, status says so, Hebrew stays; when Google answers again the line is translated
await sleep(50); w.__beh = { '*': '503' };
for (const m of ['gemini-3.8-flash', 'gemini-3.7-flash']) w.__t.used.tr = '';
wk.onmessage({ data: { type: 'final', text: 'זה חשוב', reason: 'pause' } }); await sleep(400);
assert.match($('#st').textContent, /Google перегружен, перевод на паузе/); assert.match($('#log').textContent, /перевод на паузе: Google перегружен/); assert.match($('#log').textContent, /זה חשוב/);
w.__beh = {}; w.__t.busyClear(); await sleep(4600);
assert.equal(log().at(-1).ru, 'RU(זה חשוב)', 'paused line translated after recovery'); assert.match($('#st').textContent, /снова отвечает/);
// a paid-only model (429 limit 0) is marked and not asked again
w.__beh = { 'gemini-3.8-flash': '429zero' }; const n2 = calls.length;
wk.onmessage({ data: { type: 'final', text: 'בדיקה', reason: 'pause' } }); await sleep(500);
assert.equal(JSON.parse(w.localStorage.getItem('gm-bad'))['gemini-3.8-flash'], 'paid'); assert.equal(log().at(-1).ru, 'RU(בדיקה)'); w.__beh = {};
// stop and an immediate new start: the new run must keep listening (the second-run bug)
$('#go').click(); await sleep(1); $('#go').click(); await sleep(10);
wk.onmessage({ data: { type: 'final', text: 'סוף', reason: 'stop' } }); wk.onmessage({ data: { type: 'finished' } }); await sleep(100);
assert.equal($('#go').textContent, 'Стоп'); assert.equal(wk.sent.at(-1).type, 'start', 'new run started after the old one finished');
node.port.onmessage({ data: new Float32Array(1600) }); w.__node.port.onmessage({ data: new Float32Array(1600) }); assert.equal(wk.sent.at(-1).type, 'audio', 'sound goes to the recognizer in the new run');
$('#go').click(); await sleep(20); wk.onmessage({ data: { type: 'finished' } }); await sleep(800);
assert.equal(log().find(e => e.he === 'סוף').ru, 'RU(סוף)');
// error from worker
$('#go').click(); await sleep(30); wk.onmessage({ data: { type: 'error', message: 'не скачался encoder.int8.onnx (Load failed)' } }); await sleep(10);
assert.match($('#st').textContent, /huggingface\.co/); assert.match($('#asrst').textContent, /Не получилось/); assert.equal($('#go').textContent, 'Слушать');
// prompt keeps the clear part of a partly unclear line
assert.match(w.__t.trPrompt(), /переведи то, что понятно/);
// old chunk mode still starts
$('#mode').value = 'chunks'; $('#mode').dispatchEvent(new w.Event('change')); $('#go').click(); await sleep(30); assert.equal($('#go').textContent, 'Стоп'); $('#go').click(); await sleep(10);
assert.deepEqual(errs, [], 'page errors: ' + errs.join('\n'));
console.log('appsim-stream: all checks passed'); process.exit(0);
