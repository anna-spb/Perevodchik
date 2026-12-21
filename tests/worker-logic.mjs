// asr-worker.js message logic with a fake engine: partials, endpoint finals, stop tail, phrase timing.
import vm from 'node:vm'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const repo = process.argv[2]; const msgs = [];
const ctx = { WorkerGlobalScope: function () {}, location: { href: 'http://app.local/asr-worker.js' }, postMessage: m => msgs.push(m), console, performance, Response, URL, Float32Array, Uint8Array, Uint32Array, ArrayBuffer, Date, Math, JSON, setTimeout,
  fetch: async u => new Response(new Uint8Array(String(u).includes('wasm') ? 8 : 3), { headers: { 'content-length': String(String(u).includes('wasm') ? 8 : 3) } }) };
ctx.self = ctx; vm.createContext(ctx);
ctx.importScripts = () => {
  ctx.createSherpaModule = async () => ({ FS: { writeFile() {}, unlink() {} }, HEAPU8: new Uint8Array(1 << 20) });
  ctx.createOnlineRecognizer = () => ({
    createStream: () => ({ heard: 0, quiet: 0, words: [], acceptWaveform(sr, s) { (ctx.rates ||= []).push(sr); const loud = s.some(x => Math.abs(x) > 0.1); if (loud) { this.heard += s.length; this.quiet = 0; } else this.quiet += s.length; this.fin = false; }, inputFinished() { this.fin = true; }, free() {} }),
    isReady: () => false, decode() {},
    getResult: st => ({ text: Array(Math.floor(st.heard / 16000)).fill('מילה').join(' ') }),
    isEndpoint: st => (st.heard > 0 && st.quiet >= 0.6 * 16000) || st.heard >= 12 * 16000,
    reset: st => { st.heard = 0; st.quiet = 0; },
  });
};
vm.runInContext(fs.readFileSync(repo + '/asr-worker.js', 'utf8'), ctx);
const post = d => ctx.onmessage({ data: d }); const tick = () => new Promise(r => setTimeout(r, 5));
post({ type: 'audio', samples: new Float32Array(1600) }); // before init: ignored, no crash
post({ type: 'init', opts: {} }); for (let i = 0; i < 20 && !msgs.find(m => m.type === 'ready' || m.type === 'error'); i++) await tick();
if (!msgs.find(m => m.type === 'ready')) console.log(JSON.stringify(msgs.filter(m => m.type === 'error')));
assert.ok(msgs.find(m => m.type === 'ready'));
post({ type: 'start' });
const loud = () => post({ type: 'audio', samples: new Float32Array(1600).fill(0.5) }), quiet = () => post({ type: 'audio', samples: new Float32Array(1600) });
for (let i = 0; i < 25; i++) loud(); for (let i = 0; i < 6; i++) quiet(); for (let i = 0; i < 12; i++) loud();
post({ type: 'finish' }); await tick(); await tick();
const parts = msgs.filter(m => m.type === 'partial' && m.text).map(m => m.text.split(' ').length), finals = msgs.filter(m => m.type === 'final');
assert.deepEqual(parts, [1, 2, 1], 'partials grow word by word, new phrase starts over');
assert.equal(finals.length, 2); assert.equal(finals[0].reason, 'pause'); assert.equal(finals[0].text.split(' ').length, 2);
assert.equal(finals[1].reason, 'stop'); assert.equal(finals[1].text, 'מילה', 'tail phrase kept on stop');
assert.ok(Math.abs(finals[0].audioAt - 3.1) < 0.01 && Math.abs(finals[1].startAt - 3.1) < 0.01);
assert.ok(msgs.find(m => m.type === 'finished')); assert.ok(msgs.some(m => m.type === 'speed'));
assert.ok(!msgs.some(m => m.type === 'error'), JSON.stringify(msgs.filter(m => m.type === 'error')));
// The phone's own rate goes in as is (sherpa resamples): every piece and the stop tail use that same rate,
// because sherpa-onnx exits when the rate changes on one stream; audio time is counted at that rate.
msgs.length = 0; ctx.rates = [];
post({ type: 'start', rate: 48000 });
for (let i = 0; i < 10; i++) post({ type: 'audio', samples: new Float32Array(4800).fill(0.5), rate: 48000 });
post({ type: 'finish' }); await tick(); await tick();
assert.ok(ctx.rates.length === 11 && ctx.rates.every(r => r === 48000), 'all pieces and the tail at 48 kHz: ' + ctx.rates);
const fin48 = msgs.find(m => m.type === 'finished'); assert.ok(Math.abs(fin48.audioSec - 1.8) < 0.01, 'audio time at 48 kHz: ' + fin48.audioSec);
// A phrase that runs into maxSec (12 s by default) is reported as cut by length, not as a pause.
msgs.length = 0; ctx.rates = [];
post({ type: 'start' });
for (let i = 0; i < 125; i++) loud();
await tick(); await tick();
const cutF = msgs.filter(m => m.type === 'final'); assert.equal(cutF.length, 1); assert.equal(cutF[0].reason, 'length');
assert.ok(ctx.rates.every(r => r === 16000), 'old path stays 16 kHz');
assert.ok(!msgs.some(m => m.type === 'error'));
console.log('worker-logic: ok');
