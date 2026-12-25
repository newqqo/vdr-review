'use strict';
// Fixed Node entry point for test_vdr_sound.py: the sound of a recording in the waveform, the player and the video. Every sound is made here.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const src = name => path.resolve(__dirname, '../scripts/vdr_review/src', name), read = name => fs.readFileSync(src(name), 'utf8');
const sha256 = async b => createHash('sha256').update(Buffer.from(b)).digest('hex');
global.DSP = require(src('dsp.js')); global.VDRListen = require(src('listen.js')); global.VDRMp4 = require(src('mp4.js')); global.VDRProject = { sha256 };
const S = require(src('stream.js')), PLAYER = require(src('player.js')), W0 = Date.UTC(2031, 0, 1);
const pause = () => new Promise(done => setTimeout(done, 0));

/** Files laid end to end, each of so many samples: hiss, and a tone where `tone` says so. */
async function store(rate, lengths, tone, codec = 'pcm') {
  const files = [], sounds = new Map();
  let at = 0, seed = 1;
  // Records of several minutes exist in one format only; its decoder is replaced by the sound made here.
  global.VDRHldb = { decodeOgg: async bytes => sounds.get(new Uint8Array(bytes.buffer || bytes)[0]).slice() };
  for (const [i, samples] of lengths.entries()) {
    const pcm = Int16Array.from({ length: samples }, (_, k) => {
      seed = seed * 48271 % 2147483647;
      const t = (at + k) / rate;
      return (seed / 1073741824 - 1) * 60 + (tone(t) ? 9000 * Math.sin(2 * Math.PI * 1000 * t) : 0);
    });
    sounds.set(i, pcm);
    const bytes = codec === 'pcm' ? pcm.buffer : new Uint8Array([i]).buffer;
    files.push({ path: 'f' + i, start: W0 + at / rate * 1000, nameT: W0, duration: samples / rate, rate, codec, md5: '', member: 'm', blockId: i, sha256: await sha256(bytes), size: bytes.byteLength,
      file: { size: bytes.byteLength, arrayBuffer: async () => bytes.slice(0) } });
    at += samples;
  }
  return S.createStore({ audio: { A: files }, W0, W1: W0 + at / rate * 1000, decodeAudio: null });
}
/** Runs of bins with sound, in seconds, and the number of bins that were never read. */
async function bands(s, seconds) {
  await s.ensureEnvelopes(['A'], 0, seconds);
  const { env, envKnown } = s.channels.A, out = [];
  let from = -1, unread = 0;
  for (let k = 0; k <= env.length; k++) {
    if (k < env.length && !envKnown[k]) unread++;
    const on = k < env.length && envKnown[k] && env[k] > 120;
    if (on && from < 0) from = k;
    if (!on && from >= 0) { out.push([from / DSP.ENV_RATE, k / DSP.ENV_RATE]); from = -1; }
  }
  return { bands: out, unread };
}
/** An element that behaves as the standard says: at its end it stops by itself, and playing on starts it again from 0. */
class Media extends EventTarget {
  constructor() { super(); Object.assign(this, { src: '', volume: 1, muted: false, playbackRate: 1, paused: true, readyState: 0, currentTime: 0, seconds: 60 }); }
  get ended() { return this.currentTime >= this.seconds; }
  load() { this.currentTime = 0; this.paused = true; if (this.src) setTimeout(() => { this.readyState = 4; this.dispatchEvent(new Event('loadedmetadata')); }, 0); }
  async play() { if (this.ended) this.currentTime = 0; this.paused = false; }
  pause() { this.paused = true; }
  removeAttribute() { this.src = ''; }
}
/** The sound part and the start of the video export, with a store of its own. */
function video({ seconds, readRange, cancel = { hidden: true }, made = [], channels = ['A'], ofs = () => 0, sides = {}, wav = null }) {
  const nodes = { exportCancel: cancel }, $ = id => nodes[id] ||= { disabled: false }, said = [], saved = [], told = [];
  global.VideoEncoder ||= class {}; global.AudioEncoder ||= class {};
  const text = read('export_video.js').replace('const videoConfig = await hear();', 'made.push(await sound(names, from, to, ok)); made.zero = zero; return new Blob([]);');
  const uiError = (key, params) => Object.assign(new Error(key), { uiKey: key, params });
  class Offline { async decodeAudioData(bytes) { wav?.(bytes); return (bytes.byteLength - 44) / 2; } }
  Function('VDRViewUtil', 'OfflineAudioContext', 'VDRI18n', 'made', text + ';return VDRExportVideo')({}, Offline, { getLocale: () => 'en' }, made).create({ $, osel: { value: '' }, tr: (k, p) => JSON.stringify([k, p]), esc: x => x, html: (id, f) => { said.push(f()); }, text: (id, k) => { said.push(k); },
    errorText: e => e.uiKey + (e.params?.file ? ' ' + e.params.file : ''), uiError, fmtDT: () => '2031-01-01 00:00:00', CHS: {}, DUR: 3600, NAME: 'X', timeAt: place => W0 / 1000 + place + ofs(),
    au: { mix: { sides }, pause() {} }, store: { readRange }, range: { seconds: () => seconds, channels: () => channels }, downloadArchive(name) { saved.push(name); }, downloaded(name) { told.push(name); } });
  return { run: nodes.exportVideo.onclick, said, made, saved, told };
}

const cases = {
  // One second of tone every five, over files that are no whole number of bins long, and over long files at a rate where a bin is no whole number of samples.
  async bins() {
    const tone = t => t % 5 >= 2 && t % 5 < 3;
    const short = await store(16000, [240300, 239700, 240500, 239500], tone), long = await store(22050, [22050 * 300], tone, 'ogg');
    return { short: await bands(short, 60), long: await bands(long, 300) };
  },
  // Stopped exactly where a minute of sound ends, then played on.
  async tones() {
    // Ten seconds of hiss with 2,400 Hz or a voice (harmonics of a pitch that moves) from 4 to 6 s, at several sampling rates.
    const parts = [t => 0.5 * Math.sin(2 * Math.PI * 2400 * t),
      t => Math.sin(2 * Math.PI * 260 * t) * 0.02 + 0.5 * Math.sin(2 * Math.PI * 520 * t), // a high voice with one strong overtone
      t => { const p = 2 * Math.PI * (130 * t + 8 * Math.sin(5 * t)); let v = 0; for (let k = 1; k < 20; k++) v += Math.sin(k * p) / k; return 0.25 * v; }];
    const make = (part, rate) => { let seed = 1; return Int16Array.from({ length: rate * 10 }, (_, i) => { seed = seed * 48271 % 2147483647; const t = i / rate; return (t >= 4 && t < 6 ? 32000 * part(t) : 0) + (seed / 1073741824 - 1) * 60; }); };
    const count = (part, rate) => { const pcm = make(part, rate), env = DSP.envelope(pcm, rate), tones = DSP.tones(pcm, rate, env);
      return [env.filter(x => x > 64).length, tones.filter(Boolean).length, [...new Set(tones)].filter(Boolean).map(x => x * DSP.TONE_STEP)]; };
    const beep = [8000, 11025, 14000, 16000, 22050, 24000].map(rate => count(parts[0], rate)), voice = count(parts[2], 14000), high = count(parts[1], 16000), quiet = count(() => 0, 8000);
    // In a store: read whole by a worker, in the page, and again at the place it has in the recording.
    const rate = 8000, tone = t => t >= 2 && t < 4 || t >= 9 && t < 9.5, player = await store(rate, [5.02 * rate, 7 * rate], tone);
    await player.readRange('A', 0, 12);
    const codes = player.channels.A.tones, at = Array.from(codes, (x, k) => x ? k / 20 : null).filter(x => x != null);
    return { beep, voice, high, quiet, length: codes.length, first: at[0], last: at.at(-1), some: at.length, code: codes[60] * DSP.TONE_STEP };
  },
  // The spectrum by the kernel against the same butterflies one after another, every bit of both parts; what one caller leaves behind does not reach the next.
  async fourier() {
    const out = {};
    for (const n of [8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096]) {
      const { re, im, order, run } = DSP.fourier(n), cos = Float64Array.from({ length: n / 2 }, (_, i) => Math.cos(2 * Math.PI * i / n)), sin = Float64Array.from({ length: n / 2 }, (_, i) => Math.sin(2 * Math.PI * i / n));
      let seed = n, same = 0;
      const next = () => { seed = seed * 48271 % 2147483647; return seed / 1073741824 - 1; };
      const sounds = [next, () => 0, () => (next() > 0 ? 32767 : -32768), i => (i === 3 ? 1 : -0), () => next() * 1e-310, i => 20000 * Math.sin(i * 0.3), i => (i & 1 ? next() * 1e9 : next() * 1e-9)];
      for (const sound of sounds) {
        const x = new Float64Array(n), y = new Float64Array(n);
        for (let i = 0; i < n; i++) { re[order[i]] = x[order[i]] = sound(i); im[order[i]] = y[order[i]] = sound(n - i); }
        for (let len = 2; len <= n; len *= 2) for (let i = 0; i < n; i += len) for (let j = 0; j < len / 2; j++) {
          const a = i + j, b = a + len / 2, c = cos[j * n / len], s = sin[j * n / len], r = x[b] * c + y[b] * s, q = y[b] * c - x[b] * s;
          x[b] = x[a] - r; y[b] = y[a] - q; x[a] += r; y[a] += q;
        }
        run();
        const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
        if (bytes(re).equals(bytes(x)) && bytes(im).equals(bytes(y))) same++;
      }
      out[n] = [same, sounds.length, new Set(order).size];
    }
    // A cosine of 5 periods has its two lines at 5 and n - 5.
    const { re, im, order, run } = DSP.fourier(256);
    for (let i = 0; i < 256; i++) { re[order[i]] = Math.cos(2 * Math.PI * 5 * i / 256); im[order[i]] = 0; }
    run(); out.lines = Array.from(re, (v, k) => Math.hypot(v, im[k]) > 1 ? [k, Math.round(v)] : null).filter(Boolean);
    return out;
  },
  async border() {
    const element = new Media(), quiet = { duration: 180, channels: { A: { rate: 8000 } }, readRange: async (ch, a, b) => ({ pcm: new Int16Array(Math.round((b - a) * 8000)), rate: 8000, start: a, end: b }) };
    global.URL.createObjectURL = () => 'blob:x'; global.URL.revokeObjectURL = () => {};
    const player = PLAYER.create({ element, store: quiet, channel: 'A' });
    await player.ready;
    const out = [];
    for (const at of [59.5, 60]) {
      player.currentTime = 57; await pause(); await pause();
      await player.play();
      element.currentTime = at - Math.floor(57 / 60) * 60; player.pause();
      const stopped = player.currentTime;
      await player.play(); await pause();
      out.push([stopped, player.currentTime, player.paused]); player.pause();
    }
    player.destroy();
    return out;
  },
  // The last piece of the sound is repeated: the page goes back while the browser tells its last position, and "ended" still follows. The second time nobody goes back.
  async again() {
    const element = new Media(), told = [], out = [], silence = { duration: 100, channels: { A: { rate: 8000 } }, readRange: async (ch, a, b) => ({ pcm: new Int16Array(Math.round((b - a) * 8000)), rate: 8000, start: a, end: b }) };
    global.URL.createObjectURL = () => 'blob:x'; global.URL.revokeObjectURL = () => {};
    const player = PLAYER.create({ element, store: silence, channel: 'A' });
    await player.ready; player.currentTime = 96; await pause(); await pause(); await player.play(); element.seconds = 40;
    for (const type of ['pause', 'ended']) player.addEventListener(type, () => told.push(type));
    let back = 1;
    player.addEventListener('timeupdate', () => { if (player.currentTime >= 99.9 && back-- > 0) player.currentTime = 95.85; });
    for (let i = 0; i < 2; i++) {
      element.currentTime = 40; element.paused = true;   // at its end the element stops by itself
      for (const type of ['timeupdate', 'ended']) element.dispatchEvent(new Event(type));
      await pause(); out.push([Math.round(player.currentTime * 100) / 100, player.paused, element.paused, told.splice(0)]);
    }
    player.destroy();
    return out;
  },
  async video() {
    const asked = [], readRange = async (name, a, b) => {
      const n = Math.round(b * 8000) - Math.round(a * 8000);
      if (n <= 0 || b - a > 60 + 1e-8) throw Error('range ' + a + ' ' + b);
      asked.push(b - a); return { pcm: new Int16Array(n), rate: 8000, unread: a <= 1000 && b > 1000 ? ['f7'] : [], qa: { bad: [{ file: 'f7', reason: 'broken' }] } };
    };
    const out = {};
    // A window that starts at a fraction of a second: the length is whole, its sum in floating point is not.
    const run = async (name, from, to, more = {}) => { asked.length = 0; const v = video({ seconds: [from, to], readRange, ...more }); await v.run(); out[name] = [v.said.at(-1), v.made[0] ?? null, asked.length, v.told.length]; };
    await run('minute', 253.665, 253.665 + 60.00000000000003);
    await run('ten', 447.842 - 400, 447.842 - 400 + 600.0000000000001);
    await run('longer', 0, 601);
    await run('part', 10.5, 85.25);
    await run('damaged', 990, 1010);
    await run('busy', 0, 60, { cancel: { hidden: false } });
    // A clock correction that comes while the sound is read: the pictures keep the one there was when the button was pressed, as the name of the file does.
    let shift = 5;
    const corrected = video({ seconds: [0, 60], readRange: async (...x) => { shift = 62.5; return readRange(...x); }, ofs: () => shift }); await corrected.run(); out.corrected = [corrected.made.zero - W0 / 1000, shift];
    // Two minutes and a bit, each channel in its ear: what the browser is given is the head and then every sample once, in order.
    const value = (name, i) => (i % 9973) * (name === 'A' ? 1 : -1), exact = async (name, a, b) => { const from = Math.round(a * 8000); return { pcm: Int16Array.from({ length: Math.round(b * 8000) - from }, (_, i) => value(name, from + i)), rate: 8000, unread: [], qa: { bad: [] } }; };
    out.wav = [];
    for (const channels of [['A'], ['A', 'C']]) await video({ seconds: [3.5, 130.25], readRange: exact, channels, sides: channels.length > 1 ? { A: 'left', C: 'right' } : {}, wav: bytes => {
      const head = Buffer.from(bytes, 0, 44), x = new Int16Array(bytes, 44), n = channels.length;
      out.wav.push([head.toString('latin1', 0, 4), head.readUInt16LE(22), head.readUInt32LE(24), head.readUInt32LE(40) === 2 * x.length, x.length / n, x.every((v, i) => Math.abs(v - value(channels[i % n], 28000 + Math.floor(i / n))) <= 1)]);
    } }).run();
    out.names = [];
    for (const channels of [['A'], ['A', 'C']]) { const v = video({ seconds: [0, 1], readRange, channels }); await v.run(); out.names.push(...v.saved); (out.told ||= []).push(...v.told); }
    return out;
  },
};
cases[process.argv[2]]().then(r => { process.stdout.write(JSON.stringify(r)); process.exit(0); }, e => { console.error(e); process.exit(1); });
