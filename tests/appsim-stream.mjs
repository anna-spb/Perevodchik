// The page in jsdom with a fake microphone and a fake recognizer worker. Run: node tests/appsim-stream.mjs index.html (needs jsdom).
import { JSDOM, VirtualConsole } from 'jsdom'; import fs from 'node:fs'; import assert from 'node:assert/strict';
const html = fs.readFileSync(process.argv[2], 'utf8');
const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(String(e.stack || e))); vc.on('error', e => errs.push(String(e)));
const nets = []; let workers = [];
const noMt = { cancelQueue() {},  state: 'none', loading: null, queued: 0, hasStored: () => false, boot: async () => false, onHide() {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dom = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    for (const [k, v] of Object.entries({ 'gm-key': 'AIzaOLD', 'gm-fs': '31', 'gm-mode': 'chunks', 'gm-log': '[{"he":"x","ru":"y"}]' })) w.localStorage.setItem(k, v);
    w.fetch = async u => { nets.push(String(u)); throw new Error('no network in this app'); };
    w.Worker = class { constructor(u) { this.u = u; this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() { this.dead = 1; } };
    class Node { connect() {} disconnect() {} }
    w.AudioWorkletNode = class extends Node { constructor(c, n, o) { super(); this.opts = o; this.port = { posted: [], postMessage: m => { this.port.posted.push(m); if (m === 'flush') setTimeout(() => this.port.onmessage({ data: 'flushed' }), 5); } }; w.__node = this; } };
    w.AudioContext = class { constructor() { this.state = 'running'; this.sampleRate = 48000; this.audioWorklet = { addModule: async () => {} }; this.destination = new Node(); }
      createMediaStreamSource() { return new Node(); } createGain() { const g = new Node(); g.gain = {}; return g; } createScriptProcessor() { return new Node(); } close() {} resume() {} };
    Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: async c => { w.__gum = c; return { getTracks: () => [{ stop() {} }] }; } } });
    Object.defineProperty(w.navigator, 'wakeLock', { value: { request: async () => ({ release() {} }) } });
    w.__mtImport = async () => ({ createMt: () => noMt }); // перевода нет: модель не выбрана (перевод проверяет tests/app-mt.mjs)
  } });
const w = dom.window, $ = s => w.document.querySelector(s);
await sleep(30);
assert.deepEqual(errs, [], 'page errors: ' + errs.join('\n'));
// nothing of Gemini is left on the page
const text = w.document.body.textContent;
for (const word of ['Gemini', 'Ключ', 'Итог встречи', 'Прослушать', 'Режим перевода', 'модель, которая']) assert.ok(!text.includes(word), 'left over: ' + word);
assert.equal(w.document.querySelectorAll('button').length, 12, 'buttons: A−, A+, Слушать, Загрузить перевод, Копировать, Новая встреча, Скачать, Замер памяти, Поделиться журналом, Удалить модель, 2 in the journal');
assert.equal($('#mtload').style.display, 'none', 'без модели в телефоне — только выбор файла'); assert.notEqual($('#mtpick').style.display, 'none');
assert.match($('#ver').textContent, /26 дек/);
assert.equal(w.getComputedStyle(w.document.documentElement).getPropertyValue('--fs'), '31px', 'font size kept');
assert.equal(workers.length, 0, 'no download before first use');
// listen
$('#go').click(); await sleep(20);
const wk = workers[0]; assert.equal(wk.sent[0].type, 'init'); assert.equal(wk.sent[0].opts.pause, 0.6); assert.equal(wk.sent[0].opts.maxSec, 6, 'фраза не длиннее 6 с'); assert.equal(w.__gum.audio.echoCancellation, false);
w.__node.port.onmessage({ data: new Float32Array(1600).fill(0.01) }); // spoken before ready
wk.onmessage({ data: { type: 'progress', message: 'Скачиваю распознавание иврита: 10 из ≈72 МБ (один раз)…' } });
assert.match($('#asrst').textContent, /Скачиваю/); assert.match($('#st').textContent, /Скачиваю/); assert.equal($('#asrget').disabled, true);
wk.onmessage({ data: { type: 'ready', ms: 900, fromNet: true } }); await sleep(10);
assert.equal(wk.sent[1].type, 'start'); assert.equal(wk.sent[2].type, 'audio', 'early sound goes to the recognizer');
assert.equal(w.__node.opts.processorOptions.raw, true, 'по умолчанию звук без нашего усреднения');
assert.equal(wk.sent[1].rate, 48000, 'распознавание получает частоту телефона'); assert.equal(wk.sent[2].rate, 48000); assert.match($('#asrget').textContent, /скачано ✓/);
// partial grows, final becomes a line, partial row goes
wk.onmessage({ data: { type: 'partial', text: 'אז בוא' } }); assert.equal($('#log .part').textContent, 'אז בוא');
wk.onmessage({ data: { type: 'partial', text: 'אז בוא נגיד את האמת' } }); assert.equal($('#log .part').textContent, 'אז בוא נגיד את האמת');
wk.onmessage({ data: { type: 'final', text: 'אז בוא נגיד את האמת', reason: 'pause' } });
assert.equal($('#log .part'), null); const rows = w.document.querySelectorAll('#log .e'); assert.equal(rows.length, 1); assert.match(rows[0].textContent, /^אז בוא נגיד את האמת\d\d:\d\d$/); assert.equal(rows[0].dir, 'rtl');
wk.onmessage({ data: { type: 'partial', text: 'מה' } }); wk.onmessage({ data: { type: 'final', text: 'מה עם הדיפלוי', reason: 'pause' } });
wk.onmessage({ data: { type: 'speed', rtf: 0.12 } }); assert.match($('#cnt').textContent, /12% времени речи\. Фраз: 2/);
assert.deepEqual(JSON.parse(w.localStorage.getItem('st-lines')).map(x => x.he), ['אז בוא נגיד את האמת', 'מה עם הדיפלוי']);
// stop and an immediate new start: the new run keeps listening
$('#go').click(); await sleep(1); $('#go').click(); await sleep(10);
assert.ok(wk.sent.some(m => m.type === 'finish'));
wk.onmessage({ data: { type: 'final', text: 'סוף', reason: 'stop' } }); wk.onmessage({ data: { type: 'finished' } }); await sleep(50);
assert.equal($('#go').textContent, 'Стоп'); assert.equal(wk.sent.at(-1).type, 'start');
w.__node.port.onmessage({ data: new Float32Array(1600) }); assert.equal(wk.sent.at(-1).type, 'audio');
$('#go').click(); await sleep(20); wk.onmessage({ data: { type: 'finished' } }); await sleep(20);
assert.match($('#st').textContent, /Остановлено/); assert.equal(workers.length, 1, 'one worker for all runs');
// A/B: the old 16 kHz averaging, from Settings, on the next press
$('#oldds').checked = true; $('#oldds').onchange(); assert.equal(w.localStorage.getItem('asr-oldds'), '1');
$('#go').click(); await sleep(20);
assert.equal(w.__node.opts.processorOptions.raw, false, 'старый путь: усреднение в ворклете'); assert.equal(wk.sent.at(-1).type, 'start'); assert.equal(wk.sent.at(-1).rate, 16000);
w.__node.port.onmessage({ data: new Float32Array(1600) }); assert.equal(wk.sent.at(-1).rate, 16000);
$('#go').click(); await sleep(20); wk.onmessage({ data: { type: 'finished' } }); await sleep(20);
$('#oldds').checked = false; $('#oldds').onchange();
// recognizer error: told under the button and in the journal
$('#go').click(); await sleep(20); wk.onmessage({ data: { type: 'error', message: 'не скачался encoder.int8.onnx (Load failed)' } }); await sleep(10);
assert.match($('#st').textContent, /huggingface\.co/); assert.match($('#asrst').textContent, /Не получилось/); assert.equal($('#go').textContent, 'Слушать'); assert.equal($('#errn').textContent, '1');
// new meeting needs two taps
$('#clr').click(); assert.equal(JSON.parse(w.localStorage.getItem('st-lines')).length, 3); $('#clr').click(); assert.equal(JSON.parse(w.localStorage.getItem('st-lines')).length, 0);
// next page load: the model is in the phone, so it gets ready quietly
const dom2 = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w2) { w2.__mtImport = async () => ({ createMt: () => noMt }); w2.localStorage.setItem('st-asr-ok', '1'); w2.Worker = class { constructor() { this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() {} }; } });
await sleep(20); assert.equal(workers.at(-1).sent[0].type, 'init', 'warm start on load');
assert.ok(nets.every(u => /(^|\/)version\.txt\?_=\d+$/.test(u)), 'the page itself fetched only its version: ' + nets.join(' '));
assert.equal(fs.readFileSync(new URL('../version.txt', import.meta.url), 'utf8').trim(), html.match(/const VER = '([^']+)'/)[1], 'version.txt = VER');
assert.deepEqual(errs, [], 'page errors: ' + errs.join('\n'));
// после падения открылась старая копия: version.txt новее → одна перезагрузка, второй раз — подсказка вместо цикла
for (const already of [false, true]) {
  let reloads = 0;
  const d3 = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w3) {
    w3.__mtImport = async () => ({ createMt: () => noMt }); w3.Worker = class { postMessage() {} terminate() {} };
    w3.fetch = async () => ({ ok: true, text: async () => '99 дек, 99:99' }); w3.__reload = () => { reloads++; };
    if (already) w3.sessionStorage.setItem('ver-reload', '99 дек, 99:99'); } });
  await sleep(30);
  if (!already) assert.equal(reloads, 1, 'старая копия: перезагрузка');
  else { assert.equal(reloads, 0, 'не зацикливается'); assert.match(d3.window.document.querySelector('#st').textContent, /Открылась старая версия.*99 дек, 99:99.*Закрой вкладку/); }
}
// После обрыва загрузки: кнопка «Загрузить перевод» с обратным отсчётом, нажатие до срока ничего не делает
{
  const started = [];
  const failedMt = { state: 'failed', loading: null, queued: 0, retryAt: Date.now() + 2500, hasStored: () => true, boot: async () => false, onHide() {}, start: async () => { started.push(1); return false; } };
  const d4 = new JSDOM(html, { url: 'https://anna-spb.github.io/Perevodchik/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w4) { w4.__mtImport = async () => ({ createMt: () => failedMt }); w4.Worker = class { postMessage() {} terminate() {} }; } });
  await sleep(60); const b = d4.window.document.querySelector('#mtload');
  assert.notEqual(b.style.display, 'none'); assert.equal(b.disabled, true); assert.match(b.textContent, /Загрузить перевод \(через [23] с\)/);
  b.disabled = false; b.click(); await sleep(10); assert.equal(started.length, 0, 'до срока не грузит');
  await sleep(2800); assert.equal(b.disabled, false); assert.equal(b.textContent, 'Загрузить перевод');
  b.click(); await sleep(10); assert.equal(started.length, 1, 'после срока грузит');
}
console.log('appsim-stream: all checks passed'); process.exit(0);
