import { JSDOM, VirtualConsole } from 'jsdom'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const html = fs.readFileSync(process.argv[2], 'utf8');
const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(String(e.stack || e))); vc.on('error', e => errs.push(String(e)));
const calls = []; let workers = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    const old = { 'gm-models': JSON.stringify(['gemini-3.8-flash', 'gemini-3.5-flash-lite']), 'gm-ok': JSON.stringify({ 'gemini-3.8-flash': 1, 'gemini-3.5-flash-lite': 1 }),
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

assert.equal($('#streamset').style.display, 'flex'); assert.equal($('.chunkonly').style.display, 'none');
assert.match($('#ver').textContent, /19 дек/);
assert.match($('#log').textContent, /перевод не пришёл в прошлый раз/, 'old waiting line cleaned');
assert.equal(workers.length, 0, 'no download before first use');
$('#go').click(); await sleep(20); const wk = workers[0];
wk.onmessage({ data: { type: 'ready', ms: 1, fromNet: false } }); await sleep(10);
assert.match($('#st').textContent, /перевода не будет: в этом окне не вставлен ключ Gemini/); assert.equal($('#st').className, 'bad');
wk.onmessage({ data: { type: 'final', text: 'שלום לכולם', reason: 'pause' } }); await sleep(10);
assert.match($('#log').textContent, /в этом окне не вставлен ключ/); assert.match($('#log').textContent, /שלום לכולם/); assert.equal(calls.length, 0);
assert.equal($('#play').style.display, 'none');
assert.deepEqual(errs, []); console.log('appsim-nokey: ok'); process.exit(0);
