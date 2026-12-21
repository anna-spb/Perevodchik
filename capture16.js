// Microphone -> mono in 100 ms pieces for the on-phone recognizer (AudioWorklet).
// raw (default): the phone's own rate, untouched; sherpa-onnx resamples to 16 kHz with its windowed-sinc filter.
// old: our own 16 kHz by averaging 3 samples (weak anti-aliasing), kept only as the A/B switch in Settings.
class Capture16 extends AudioWorkletProcessor {
  constructor(o) {
    super(); this.raw = !!(o && o.processorOptions && o.processorOptions.raw); this.rlen = Math.round(sampleRate / 10); if (this.raw) this.rbuf = new Float32Array(this.rlen);
    this.step = sampleRate / 16000; this.left = this.step; this.sum = 0; this.buf = new Float32Array(1600); this.i = 0; this.stopping = false;
    this.port.onmessage = ({ data }) => {
      if (data !== 'flush') return;
      this.stopping = true;
      const b = this.raw ? this.rbuf : this.buf;
      if (this.i) { const tail = b.slice(0, this.i); this.port.postMessage(tail, [tail.buffer]); }
      this.port.postMessage('flushed');
    };
  }
  process(inputs) {
    if (this.stopping) return false;
    const ch = inputs[0], x = ch && ch[0]; if (!x) return true;
    for (let f = 0; f < x.length; f++) {
      let s = 0; for (let c = 0; c < ch.length; c++) s += ch[c][f] / ch.length;
      if (this.raw) {
        this.rbuf[this.i++] = s;
        if (this.i === this.rlen) { this.port.postMessage(this.rbuf, [this.rbuf.buffer]); this.rbuf = new Float32Array(this.rlen); this.i = 0; } // after the transfer rbuf is detached (length 0): size from rlen
        continue;
      }
      let rest = 1;
      while (rest > 1e-7) {
        const u = Math.min(rest, this.left); this.sum += s * u; rest -= u; this.left -= u;
        if (this.left < 1e-7) {
          this.buf[this.i++] = this.sum / this.step; this.left = this.step; this.sum = 0;
          if (this.i === this.buf.length) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(1600); this.i = 0; }
        }
      }
    }
    return true;
  }
}
registerProcessor('capture16', Capture16);
