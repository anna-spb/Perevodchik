// capture16.js: raw mode (default) posts the phone's own rate untouched in 100 ms pieces; old mode averages to 16 kHz.
import vm from 'node:vm'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const code = fs.readFileSync(new URL('../capture16.js', import.meta.url), 'utf8');
function make(raw, rate = 48000) {
  const ctx = { sampleRate: rate, Float32Array, Math, registerProcessor: (n, C) => { ctx.C = C; } };
  ctx.AudioWorkletProcessor = class { constructor() { this.port = { posted: [], postMessage(m, tr) { this.posted.push(tr ? structuredClone(m, { transfer: tr }) : m); } }; } /* transfer detaches the buffer, as in Safari */ };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return new ctx.C({ processorOptions: { raw } });
}
const sig = Float32Array.from({ length: 48000 }, (_, i) => Math.sin(i / 7) * 0.5 + (i % 2 ? 0.1 : -0.1));
function feed(p) { for (let i = 0; i < sig.length; i += 128) p.process([[sig.slice(i, i + 128)]]); p.port.onmessage({ data: 'flush' }); return p.port.posted; }
{
  const out = feed(make(true)); assert.equal(out.at(-1), 'flushed');
  const pieces = out.slice(0, -1); assert.ok(pieces.slice(0, -1).every(x => x.length === 4800), '100 ms pieces at 48 kHz');
  const all = Float32Array.from(pieces.flatMap(x => Array.from(x)));
  assert.equal(all.length, 48000); assert.deepEqual(all, sig, 'samples untouched');
}
{
  const out = feed(make(false)).slice(0, -1); const n = out.reduce((a, x) => a + x.length, 0);
  assert.equal(n, 16000, 'old path: 16 kHz'); assert.ok(out[0].length === 1600);
  assert.ok(Math.abs(out[0][5] - (sig[15] + sig[16] + sig[17]) / 3) < 1e-6, 'old path averages 3 samples');
}
{ // a stereo input is mixed to mono in raw mode too
  const p = make(true); const a = new Float32Array(128).fill(0.2), b = new Float32Array(128).fill(0.6);
  for (let i = 0; i < 38; i++) p.process([[a, b]]); assert.ok(Math.abs(p.port.posted[0][0] - 0.4) < 1e-6);
}
console.log('capture: все проверки прошли');
