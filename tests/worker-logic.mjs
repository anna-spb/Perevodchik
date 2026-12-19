// asr-worker.js message logic with a fake engine: partials, endpoint finals, stop tail, phrase timing.
import vm from 'node:vm'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const repo = process.argv[2]; const msgs = [];
const ctx = { WorkerGlobalScope: function () {}, location: { href: 'http://app.local/asr-worker.js' }, postMessage: m => msgs.push(m), console, performance, Response, URL, Float32Array, Uint8Array, setTimeout,
  fetch: async u => new Response(new Uint8Array(String(u).includes('wasm') ? 8 : 3), { headers: { 'content-length': String(String(u).includes('wasm') ? 8 : 3) } }) };
ctx.self = ctx; vm.createContext(ctx);
ctx.importScripts = () => {
  ctx.createSherpaModule = async () => ({ FS: { writeFile() {}, unlink() {} } });
  ctx.createOnlineRecognizer = () => ({
    createStream: () => ({ heard: 0, quiet: 0, words: [], acceptWaveform(sr, s) { const loud = s.some(x => Math.abs(x) > 0.1); if (loud) { this.heard += s.length; this.quiet = 0; } else this.quiet += s.length; this.fin = false; }, inputFinished() { this.fin = true; }, free() {} }),
    isReady: () => false, decode() {},
    getResult: st => ({ text: Array(Math.floor(st.heard / 16000)).fill('מילה').join(' ') }),
    isEndpoint: st => st.heard > 0 && st.quiet >= 0.6 * 16000,
    reset: st => { st.heard = 0; st.quiet = 0; },
  });
};
vm.runInContext(fs.readFileSync(repo + '/asr-worker.js', 'utf8'), ctx);
const post = d => ctx.onmessage({ data: d }); const tick = () => new Promise(r => setTimeout(r, 5));
post({ type: 'audio', samples: new Float32Array(1600) }); // before init: ignored, no crash
post({ type: 'init', opts: {} }); await tick(); await tick();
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
console.log('worker-logic: ok');
