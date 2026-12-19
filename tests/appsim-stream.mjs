import { JSDOM, VirtualConsole } from 'jsdom'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const html = fs.readFileSync(process.argv[2], 'utf8');
const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(String(e.stack || e))); vc.on('error', e => errs.push(String(e)));
const calls = []; let workers = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const old = { 'gm-key': 'AIzaTEST', 'gm-models': JSON.stringify(['gemini-3.8-flash', 'gemini-3.5-flash-lite']), 'gm-ok': JSON.stringify({ 'gemini-3.8-flash': 1, 'gemini-3.5-flash-lite': 1 }),
      'gm-mode': 'chunks', 'gm-mode-v': '2', 'gm-rank': '6', 'gm-model': 'gemini-3.8-flash', 'gm-tmodel': 'gemini-3.8-flash', 'gm-log': JSON.stringify([{ he: 'שלום', ru: '', wait: 1, t: 1 }]) };
    for (const [k, v] of Object.entries(old)) w.localStorage.setItem(k, v);
    w.fetch = async (url, o) => { const body = JSON.parse(o.body); const text = body.contents[0].parts.map(p => p.text || '').join('\n'); calls.push({ url, text, model: url.match(/models\/([^:]+)/)[1], at: Date.now() });
      await sleep(+(w.__delay || 200));
      const n = (text.match(/^\d+\. /gm) || []).length || 1; const src = text.split('\n').filter(l => /^\d+\. /.test(l)).map(l => l.replace(/^\d+\. /, ''));
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ru: src.map(x => 'RU(' + x + ')') }) }] } }] }) }; };
    w.Worker = class { constructor(u) { this.u = u; this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() { this.dead = 1; } };
    class Node { connect() {} disconnect() {} }
    w.AudioWorkletNode = class extends Node { constructor() { super(); this.port = { posted: [], postMessage: m => { this.port.posted.push(m); if (m === 'flush') setTimeout(() => this.port.onmessage({ data: 'flushed' }), 5); } }; w.__node = this; } };
    w.AudioContext = class { constructor() { this.state = 'running'; this.sampleRate = 48000; this.audioWorklet = { addModule: async u => { this.mod = u; } }; this.destination = new Node(); }
      createMediaStreamSource() { return new Node(); } createGain() { const g = new Node(); g.gain = {}; return g; } createScriptProcessor() { return new Node(); } close() {} resume() {} };
    Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: async c => { w.__gum = c; return { getTracks: () => [{ stop() {} }] }; } } });
    Object.defineProperty(w.navigator, 'wakeLock', { value: { request: async () => ({ release() {} }) } });
  } });
const w = dom.window, $ = s => w.document.querySelector(s);
await sleep(50);
assert.deepEqual(errs, [], 'page errors: ' + errs.join('\n'));
assert.equal($('#mode').value, 'stream', 'old users switched to stream mode');
assert.equal(w.localStorage.getItem('gm-key'), 'AIzaTEST', 'key kept');
assert.equal($('#streamset').style.display, 'flex'); assert.equal($('.chunkonly').style.display, 'none');
assert.match($('#ver').textContent, /19 дек/);
assert.match($('#log').textContent, /перевод не пришёл в прошлый раз/, 'old waiting line cleaned');
assert.equal(workers.length, 0, 'no download before first use');
// start
$('#go').click(); await sleep(20);
const wk = workers[0]; assert.ok(wk, 'worker made'); assert.equal(wk.sent[0].type, 'init'); assert.equal(wk.sent[0].opts.pause, 0.6);
assert.equal(w.__gum.audio.echoCancellation, false);
const node = w.__node; assert.ok(node, 'worklet used');
node.port.onmessage({ data: new Float32Array(1600).fill(0.01) }); // spoken before ready
wk.onmessage({ data: { type: 'progress', message: 'Скачиваю распознавание иврита: 10 из ≈72 МБ (один раз)…' } });
assert.match($('#st').textContent, /Скачиваю/); assert.match($('#asrst').textContent, /Скачиваю/, 'progress shown under the button'); assert.equal($('#asrget').disabled, true);
wk.onmessage({ data: { type: 'ready', ms: 900, fromNet: true } }); await sleep(10);
assert.equal(wk.sent[1].type, 'start'); assert.equal(wk.sent[2].type, 'audio', 'early sound flushed after start'); assert.equal(wk.sent[2].samples.length, 1600);
node.port.onmessage({ data: new Float32Array(1600) }); assert.equal(wk.sent[3].type, 'audio');
assert.equal(w.localStorage.getItem('st-asr-ok'), '1'); assert.match($('#asrget').textContent, /скачано ✓/); assert.equal($('#asrget').disabled, false);
// partial too short: no draft
wk.onmessage({ data: { type: 'partial', text: 'אני חושב' } }); await sleep(5);
assert.equal(calls.length, 0); assert.match($('#log').textContent, /אני חושב/, 'partial Hebrew visible');
// partial long enough: draft request at once
wk.onmessage({ data: { type: 'partial', text: 'אני חושב שזה לא' } }); await sleep(5);
assert.equal(calls.length, 1); assert.match(calls[0].text, /Человек ещё говорит/); assert.match(calls[0].text, /1\. אני חושב שזה לא/);
assert.equal(calls[0].model, 'gemini-3.5-flash-lite', 'drafts go to the other free flash model');
await sleep(260); assert.match($('#log .part .ru').textContent, /RU\(אני חושב שזה לא\) …/, 'draft shown under the phrase');
// same text ends: draft becomes final, no new request
wk.onmessage({ data: { type: 'final', text: 'אני חושב שזה לא', reason: 'pause' } }); await sleep(30);
assert.equal(calls.length, 1, 'no second request when draft covers phrase');
const ents = w.__t.streamT.streamStat; assert.equal(ents.draftHits, 1);
assert.match($('#log').textContent, /RU\(אני חושב שזה לא\)⏱ 0\.0 с/);
assert.equal($('#log .part'), null, 'partial row gone');
// new phrase: partial changes but draft gap (3 s) not passed -> no draft; final -> real translation with context
wk.onmessage({ data: { type: 'partial', text: 'בעשר וחצי אלא באחת עשרה' } }); await sleep(5); assert.equal(calls.length, 1, 'draft gap respected');
const t0 = Date.now();
wk.onmessage({ data: { type: 'final', text: 'לא בעשר וחצי אלא באחת עשרה ורבע', reason: 'pause' } }); await sleep(5);
assert.equal(calls.length, 2); assert.match(calls[1].text, /Переведи эту строку:\n1\. לא בעשר וחצי/); assert.match(calls[1].text, /→ RU\(אני חושב שזה לא\)/, 'context sent');
assert.equal(calls[1].model, 'gemini-3.8-flash', 'final goes to pinned model');
await sleep(260);
const last = JSON.parse(w.localStorage.getItem('gm-log')).pop(); assert.equal(last.ru, 'RU(לא בעשר וחצי אלא באחת עשרה ורבע)'); assert.ok(last.ms >= 150 && last.ms < 600, 'latency measured ' + last.ms);
assert.match($('#log').textContent, /⏱ 0\.[1-6] с/);
assert.match($('#cnt').textContent, /в среднем/);
// two finals quickly: second waits, then goes (batched or next) within ~1 s gap
w.__delay = 100;
wk.onmessage({ data: { type: 'final', text: 'אחת', reason: 'pause' } }); wk.onmessage({ data: { type: 'final', text: 'שתיים', reason: 'pause' } }); await sleep(1400);
const lg = JSON.parse(w.localStorage.getItem('gm-log')); console.log(JSON.stringify(lg.slice(-3)), calls.slice(2).map(c=>[c.model,c.text.slice(-40)])); assert.equal(lg.at(-2).ru, 'RU(אחת)'); assert.equal(lg.at(-1).ru, 'RU(שתיים)');
console.log('pacing: gaps', calls.slice(2).map((c, i, a) => i ? c.at - a[i - 1].at : 0));
// late draft for an ended phrase that matches -> finalizes before the translation returns
w.__delay = 400; await sleep(3100);
wk.onmessage({ data: { type: 'partial', text: 'מה עם ה דיפלוי היום' } }); await sleep(5);
const nDraft = calls.length; assert.match(calls.at(-1).text, /Человек ещё говорит/);
wk.onmessage({ data: { type: 'final', text: 'מה עם ה דיפלוי היום', reason: 'pause' } }); await sleep(5);
assert.equal(calls.length, nDraft + 1, 'final requested while draft in flight');
await sleep(450); const lg2 = JSON.parse(w.localStorage.getItem('gm-log')).at(-1); assert.equal(lg2.ru, 'RU(מה עם ה דיפלוי היום)'); assert.ok(lg2.ms < 450);
// stop: flush, finish, final tail
$('#go').click(); await sleep(20);
assert.ok(node.port.posted.includes('flush')); const fin = wk.sent.find(m => m.type === 'finish'); assert.ok(fin, 'finish sent');
wk.onmessage({ data: { type: 'final', text: 'סוף', reason: 'stop' } }); wk.onmessage({ data: { type: 'finished' } }); await sleep(1600);
assert.equal($('#go').textContent, 'Слушать'); assert.match($('#st').textContent, /Остановлено/);
assert.equal(JSON.parse(w.localStorage.getItem('gm-log')).at(-1).ru, 'RU(סוף)');
// second start reuses ready worker, no new init
$('#go').click(); await sleep(30); assert.equal(workers.length, 1); assert.equal(wk.sent.at(-1).type, 'start');
$('#go').click(); await sleep(20); wk.onmessage({ data: { type: 'finished' } }); await sleep(20);
// error from worker: shows message, stops
$('#go').click(); await sleep(30); wk.onmessage({ data: { type: 'error', message: 'не скачался encoder.int8.onnx (Load failed)' } }); await sleep(10);
assert.match($('#st').textContent, /huggingface\.co/); assert.match($('#asrst').textContent, /Не получилось: не скачался encoder/); assert.equal($('#asrget').disabled, false); assert.equal($('#go').textContent, 'Слушать');
// old chunk mode still starts
$('#mode').value = 'chunks'; $('#mode').dispatchEvent(new w.Event('change')); assert.equal($('.chunkonly').style.display, '');
$('#go').click(); await sleep(30); assert.equal($('#go').textContent, 'Стоп'); $('#go').click(); await sleep(10);
assert.deepEqual(errs, [], 'page errors: ' + errs.join('\n'));
// download button alone (fresh worker after the error): shows progress, then a silent worker is reported
workers = []; $('#asrget').click(); await sleep(10);
assert.equal(workers.length, 1); assert.equal(workers[0].sent[0].type, 'init'); assert.equal($('#asrget').textContent, 'Скачиваю, подожди…');
workers[0].onmessage({ data: { type: 'progress', message: 'Загружаю движок распознавания: 4 из 15 МБ…' } }); assert.match($('#asrst').textContent, /4 из 15 МБ/);
workers[0].onmessage({ data: { type: 'ready', ms: 10, fromNet: true } }); await sleep(10);
assert.match($('#asrst').textContent, /Готово/); assert.match($('#st').textContent, /готово/i);
console.log('appsim-stream: all checks passed');
process.exit(0);
