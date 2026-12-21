// Hebrew speech recognition on the phone itself.
// Model: ivrit.ai Zipformer2 66M streaming Hebrew (CC BY 4.0, https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he).
// Engine: sherpa-onnx v1.13.7 WebAssembly (Apache-2.0, https://github.com/k2-fsa/sherpa-onnx).
// Sound never leaves the phone: this worker gets 16 kHz samples and sends back text only.
'use strict';
const VENDOR = new URL('vendor/sherpa-1.13.7/', self.location.href);
const DEFAULT_BASES = [
  'https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he/resolve/main/sherpa-onnx/',
  'https://huggingface.co/thewh1teagle/zipformer2-66m-streaming-he/resolve/main/sherpa-onnx/',
];
const FILES = ['tokens.txt', 'decoder.int8.onnx', 'joiner.int8.onnx', 'encoder.int8.onnx'];
const CACHE = 'perevodchik-ivrit-zipformer-v1';
const send = (type, extra) => postMessage(Object.assign({ type }, extra || {}));

let M = null, recognizer = null, stream = null, creating = null;
let lastPartial = '', audioSec = 0, busySec = 0, segStart = 0, inRate = 16000, maxSec = 12;

// Free a temporary buffer at once: ArrayBuffer.prototype.transfer(0) releases the old contents right away in JSC,
// instead of leaving them for the garbage collector of this (mostly idle) worker. Returns the MB freed.
function freeNow(u8) {
  try { const b = u8 && (u8.buffer || u8); const n = b.byteLength; if (b.transfer && n) { b.transfer(0); return n / 1048576; } } catch (_) {}
  return 0;
}

async function readAll(r, label) { // whole body, with a progress line every 2 MB
  if (!r.body || !r.body.getReader) return new Uint8Array(await r.arrayBuffer());
  const rd = r.body.getReader(), parts = []; let got = 0, shown = 0;
  for (;;) {
    const { done: end, value } = await rd.read(); if (end) break;
    parts.push(value); got += value.length;
    if (got - shown > 2e6) { shown = got; send('progress', { message: label(got) }); }
  }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; freeNow(p); }
  return buf;
}

async function fileBytes(cache, name, bases, done, total) {
  const key = 'https://model.local/' + name;
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) {
      const want = +hit.headers.get('x-len');
      const buf = await hit.arrayBuffer().catch(() => null);
      if (buf && buf.byteLength && buf.byteLength === want) return { bytes: new Uint8Array(buf), cached: true };
      await cache.delete(key).catch(() => {});
    }
  }
  let lastErr = null;
  for (const base of bases) {
    try {
      const r = await fetch(base + name, { credentials: 'omit', mode: 'cors' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const len = +r.headers.get('content-length') || 0;
      send('progress', { message: 'Скачиваю распознавание иврита: ' + Math.round(done / 1e6) + ' из ≈' + Math.round(total / 1e6) + ' МБ (один раз)…' });
      const buf = await readAll(r, got => 'Скачиваю распознавание иврита: ' + Math.round((done + got) / 1e6) + ' из ≈' + Math.round(total / 1e6) + ' МБ (один раз)…');
      if (len && buf.length !== len) throw new Error('файл пришёл не целиком');
      if (!buf.length) throw new Error('пустой файл');
      if (cache) await cache.put(key, new Response(buf, { headers: { 'x-len': String(buf.length), 'content-type': 'application/octet-stream' } })).catch(() => {});
      return { bytes: buf, cached: false };
    } catch (e) { lastErr = e; }
  }
  throw new Error('не скачался ' + name + ' (' + (lastErr && lastErr.message || lastErr) + ')');
}

// Download only, no engine: the app gets the model into the phone's cache BEFORE the translator takes 1.3 GB,
// so a download never runs on top of it. Each file goes from the network straight into the cache as a stream
// (no whole copy in this worker); a file that came short is deleted. Without streams it falls back to fileBytes.
async function fetchOnly(opts) {
  const cache = self.caches ? await self.caches.open(CACHE).catch(() => null) : null;
  if (!cache) throw new Error('кэш недоступен, модель не сохранить');
  const bases = (opts && opts.bases) || DEFAULT_BASES, files = (opts && opts.files) || FILES, TOTAL = 72.3e6;
  let done = 0, fetched = 0;
  for (const name of files) {
    const key = 'https://model.local/' + name;
    const hit = await cache.match(key).catch(() => null);
    if (hit && +hit.headers.get('x-len')) { done += +hit.headers.get('x-len'); continue; }
    send('progress', { message: 'Скачиваю распознавание иврита: ' + Math.round(done / 1e6) + ' из ≈' + Math.round(TOTAL / 1e6) + ' МБ (один раз)…', file: name });
    let ok = false, lastErr = null;
    for (const base of bases) {
      try {
        const r = await fetch(base + name, { credentials: 'omit', mode: 'cors' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const len = +r.headers.get('content-length') || 0;
        if (len && r.body && r.body.pipeThrough && typeof TransformStream !== 'undefined') {
          let got = 0, shown = 0; const at = done;
          const count = new TransformStream({ transform(chunk, ctl) {
            got += chunk.length;
            if (got - shown > 2e6) { shown = got; send('progress', { message: 'Скачиваю распознавание иврита: ' + Math.round((at + got) / 1e6) + ' из ≈' + Math.round(TOTAL / 1e6) + ' МБ (один раз)…' }); }
            ctl.enqueue(chunk);
          } });
          try {
            await cache.put(key, new Response(r.body.pipeThrough(count), { headers: { 'x-len': String(len), 'content-type': 'application/octet-stream' } }));
          } catch (e) { await cache.delete(key).catch(() => {}); throw e; }
          if (got !== len) { await cache.delete(key).catch(() => {}); throw new Error('файл пришёл не целиком'); }
          done += len; send('stored', { file: name, bytes: len, how: 'потоком' });
        } else {
          const { bytes } = await fileBytes(cache, name, [base], done, TOTAL);
          done += bytes.length; send('stored', { file: name, bytes: bytes.length, how: 'целиком' });
        }
        ok = true; fetched++; break;
      } catch (e) { lastErr = e; }
    }
    if (!ok) throw new Error('не скачался ' + name + ' (' + (lastErr && lastErr.message || lastErr) + ')');
  }
  send('fetched', { fetched });
}

async function create(opts) {
  maxSec = (opts && opts.maxSec) || 12;
  if (recognizer) return;
  const t0 = Date.now();
  send('progress', { message: 'Загружаю движок распознавания…' });
  const wr = await fetch(new URL('sherpa-onnx.wasm', VENDOR).href);
  if (!wr.ok) throw new Error('нет движка (HTTP ' + wr.status + ')');
  const wasm = await readAll(wr, got => 'Загружаю движок распознавания: ' + Math.round(got / 1e6) + ' из 15 МБ…');
  send('progress', { message: 'Готовлю движок распознавания…' });
  importScripts(new URL('sherpa-onnx-wasm-web.js', VENDOR).href, new URL('sherpa-onnx-asr.js', VENDOR).href);
  // sherpa prints its own provider-config lines to stderr: passed on, so the journal shows the settings were applied
  const say = t => { if (/Provider|config|Config|prepack|arena|Arena/.test(String(t))) send('log', { text: String(t).slice(0, 300) }); };
  M = await self.createSherpaModule({ wasmBinary: wasm, print: say, printErr: say });
  let freedMB = freeNow(wasm); // the engine is compiled: its 15 MB of bytes are not needed any more
  const cache = self.caches ? await self.caches.open(CACHE).catch(() => null) : null;
  const bases = (opts && opts.bases) || DEFAULT_BASES;
  let done = 0, fromNet = false;
  const TOTAL = 72.3e6;
  const files = (opts && opts.files) || FILES; // tests swap in another model
  const held = [];
  for (const name of files) {
    let { bytes, cached } = await fileBytes(cache, name, bases, done, TOTAL);
    if (!cached) fromNet = true;
    done += bytes.length;
    M.FS.writeFile('/' + name, bytes, { canOwn: true }); // MEMFS keeps this very buffer: no second JS copy of the model
    held.push(bytes); bytes = null;
  }
  send('progress', { message: 'Запускаю распознавание иврита…' });
  const cfg = {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: '/encoder.int8.onnx', decoder: '/decoder.int8.onnx', joiner: '/joiner.int8.onnx' },
      tokens: '/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0, modelType: 'zipformer2',
    },
    decodingMethod: 'greedy_search', maxActivePaths: 4, enableEndpoint: 1,
    // a phrase ends after 0.6 s of quiet once words were heard; a phrase longer than `maxSec` is cut anyway
    rule1MinTrailingSilence: 2.0, rule2MinTrailingSilence: (opts && opts.pause) || 0.6, rule3MinUtteranceLength: (opts && opts.maxSec) || 12,
  };
  if (opts && opts.modelConfig) cfg.modelConfig = opts.modelConfig;
  // onnxruntime settings without rebuilding: sherpa-onnx reads «cpu:<file>» as provider plus a key=value file
  // (sherpa-onnx/csrc/session.cc, SplitProviderAndConfig): EnableCpuMemArena, EnableMemPattern, SessionConfig.<ort key>.
  // Only the memory check in Settings sends ortConfig; normal use keeps the defaults.
  if (opts && opts.ortConfig) { M.FS.writeFile('/ort.cfg', opts.ortConfig); cfg.modelConfig.provider = 'cpu:/ort.cfg'; }
  recognizer = createOnlineRecognizer(M, cfg);
  for (const name of files) { try { M.FS.unlink('/' + name); } catch (_) {} } // the engine holds its own copy now
  for (const b of held) freedMB += freeNow(b); // the model files in JS: freed now, not at the next garbage collection
  held.length = 0;
  send('ready', Object.assign({ ms: Date.now() - t0, fromNet, freedMB: Math.round(freedMB) }, heapStats(M.HEAPU8)));
}

// How much of the wasm memory was really written: 64 KB pages with any non-zero byte (untouched pages are all zero
// and are not counted by iOS). A page written with zeros only is missed, so this is a lower bound.
function heapStats(u8) {
  const t = Date.now(), w = new Uint32Array(u8.buffer, 0, u8.byteLength >>> 2), PAGE = 16384;
  let used = 0;
  for (let p = 0; p < w.length; p += PAGE) { const end = Math.min(w.length, p + PAGE); for (let i = p; i < end; i++) if (w[i]) { used++; break; } }
  return { heapMB: Math.round(u8.byteLength / 1048576), usedMB: Math.round(used * 65536 / 1048576), scanMs: Date.now() - t };
}

const textOf = r => String(r && (typeof r === 'string' ? JSON.parse(r).text : r.text) || '').trim();
// rate: what the page sends (the phone's own rate, or 16000 on the old path). One stream must keep one rate:
// sherpa-onnx exits if the rate changes on a stream that has a resampler.
function decode(samples, rate) {
  const t = performance.now();
  stream.acceptWaveform(rate || inRate, samples);
  for (let i = 0; recognizer.isReady(stream) && i < 400; i++) recognizer.decode(stream);
  busySec += (performance.now() - t) / 1000; audioSec += samples.length / (rate || inRate);
}
function endPhrase(reason) {
  const text = textOf(recognizer.getResult(stream));
  if (text) send('final', { text, reason, audioAt: audioSec, startAt: segStart });
  recognizer.reset(stream); lastPartial = ''; segStart = audioSec;
  send('partial', { text: '' });
}

let chain = Promise.resolve(), n = 0;
onmessage = ({ data: d }) => {
  chain = chain.then(async () => {
    if (d.type === 'fetch') { await fetchOnly(d.opts); return; }
    if (d.type === 'heap') { send('heap', M ? heapStats(M.HEAPU8) : {}); return; }
    if (d.type === 'init') { if (!creating) creating = create(d.opts).catch(e => { creating = null; throw e; }); await creating; return; }
    if (!recognizer) return;
    if (d.type === 'start') { if (stream) stream.free(); stream = recognizer.createStream(); inRate = d.rate || 16000; lastPartial = ''; audioSec = busySec = segStart = 0; n = 0; return; }
    if (d.type === 'audio' && stream) {
      inRate = d.rate || inRate; decode(d.samples, inRate);
      if (recognizer.isEndpoint(stream)) endPhrase(audioSec - segStart >= maxSec - 0.3 ? 'length' : 'pause'); // rule3 = phrase hit maxSec
      else {
        const p = textOf(recognizer.getResult(stream));
        if (p !== lastPartial) { lastPartial = p; send('partial', { text: p, audioAt: audioSec }); }
      }
      if (++n % 20 === 0) send('speed', { rtf: audioSec ? busySec / audioSec : 0, audioSec });
      return;
    }
    if (d.type === 'cut' && stream) { endPhrase('cut'); return; }
    if (d.type === 'finish') {
      if (stream) {
        decode(new Float32Array(Math.round(inRate * 0.8)), inRate);
        stream.inputFinished();
        for (let i = 0; recognizer.isReady(stream) && i < 400; i++) recognizer.decode(stream);
        const text = textOf(recognizer.getResult(stream));
        if (text) send('final', { text, reason: 'stop', audioAt: audioSec, startAt: segStart });
        stream.free(); stream = null;
      }
      send('finished', { rtf: audioSec ? busySec / audioSec : 0, audioSec });
    }
  }).catch(e => send('error', { message: String(e && e.message || e) }));
};
