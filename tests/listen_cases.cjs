'use strict';
// Fixed Node entry point for test_vdr_listen.py: several channels in one sound, the ear of each, the enhancement
// (listen.js), and the player that uses them (player.js). All sound is generated.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
global.DSP = require(SRC + '/dsp.js');
const L = global.VDRListen = require(SRC + '/listen.js'), PLAYER = require(SRC + '/player.js');

const tone = (rate, seconds, hz, level, from = 0) => Int16Array.from({ length: Math.round(rate * seconds) }, (_, i) => Math.round(32767 * level * Math.sin(2 * Math.PI * hz * (from + i / rate))));
/** Four syllables a second, like speech and unlike a steady tone. */
const syllables = (rate, seconds, level) => tone(rate, seconds, 1000, level).map((v, i) => v * Math.max(0, Math.sin(2 * Math.PI * 4 * i / rate)));
/** The same hiss every time. */
const noise = (n, level) => { let seed = 1; return Int16Array.from({ length: n }, () => { seed = seed * 48271 % 2147483647; return Math.round((seed / 1073741824 - 1) * 32767 * level); }); };
const rms = (x, a, b, step = 1, at = 0) => { let sum = 0, n = 0; for (let i = a * step + at; i < b * step; i += step) { sum += x[i] * x[i]; n++; } return Math.sqrt(sum / n) / 32768; };
const db = v => 20 * Math.log10(v);
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

class FakeAudio extends EventTarget {
  constructor() { super(); Object.assign(this, { currentTime: 0, playbackRate: 1, volume: 1, muted: false, readyState: 0, src: '' }); }
  load() { if (this.src) queueMicrotask(() => { this.readyState = 4; this.dispatchEvent(new Event('loadedmetadata')); }); }
  async play() {} pause() {} removeAttribute() { this.src = ''; }
}
// A store of constant channels: A 8 kHz, B 16 kHz, C 8 kHz; it notes every range it is asked for.
function fakeStore(duration = 150) {
  const levels = { A: 1000, B: 2000, C: 4000 }, rates = { A: 8000, B: 16000, C: 8000 }, asked = [];
  return { asked, duration, channels: Object.fromEntries(Object.keys(rates).map(ch => [ch, { rate: rates[ch] }])),
    async readRange(ch, start, end) { const rate = rates[ch], a = Math.round(start * rate), b = Math.round(end * rate); asked.push([ch, start, end]); return { pcm: new Int16Array(b - a).fill(levels[ch]), rate, start: a / rate, end: b / rate }; } };
}
const played = [];
global.Blob = class { constructor(parts) { this.parts = parts; } };
global.URL.createObjectURL = blob => { const h = new DataView(blob.parts[0].buffer), pcm = blob.parts[1]; played.push({ channels: h.getUint16(22, true), rate: h.getUint32(24, true), bytesPerSecond: h.getUint32(28, true), frame: h.getUint16(32, true), dataBytes: h.getUint32(40, true), actualBytes: pcm.byteLength, first: Array.from(pcm.slice(0, 2)) }); return 'blob:' + played.length; };
global.URL.revokeObjectURL = () => {};

const cases = {
  mixing() {
    const a = new Int16Array(800).fill(1000), b = new Int16Array(1600).fill(2000), loud = new Int16Array(800).fill(30000);
    const mono = L.mix([{ pcm: a, rate: 8000 }, { pcm: b, rate: 16000 }], { seconds: 0.1 });
    const stereo = L.mix([{ pcm: a, rate: 8000, side: 'left' }, { pcm: b, rate: 16000, side: 'right' }], { seconds: 0.1 });
    const three = L.mix([{ pcm: a, rate: 8000 }, { pcm: a, rate: 8000, side: 'left' }], { seconds: 0.1 });
    const peak = L.mix([{ pcm: loud, rate: 8000 }, { pcm: loud, rate: 8000 }], { seconds: 0.1 });
    const lead = L.mix([{ pcm: Int16Array.from({ length: 800 }, (_, i) => i), rate: 8000, lead: 0.05 }], { seconds: 0.05 });
    const same = x => near(Math.max(...x), Math.min(...x), 1) ? Math.round(x[10] / 10) * 10 : null;
    return { mono: [mono.rate, mono.channels, mono.pcm.length, same(mono.pcm)], stereo: [stereo.channels, stereo.pcm.length, same(stereo.pcm.filter((_, i) => i % 2 === 0)), same(stereo.pcm.filter((_, i) => i % 2))],
      three: [same(three.pcm.filter((_, i) => i % 2 === 0)), same(three.pcm.filter((_, i) => i % 2))], peak: peak.pcm[10] > 30000 && peak.pcm[10] <= 32767, lead: [lead.pcm.length, lead.pcm[0]] };
  },
  // Syllables of a 1 kHz tone, 26 dB down after loud ones; low rumble; silence.
  enhancement() {
    const rate = 8000, sound = new Int16Array(rate * 12); sound.set(syllables(rate, 6, 0.5)); sound.set(syllables(rate, 6, 0.025), rate * 6);
    const { pcm } = L.mix([{ pcm: sound, rate }], { seconds: 12, enhanced: true });
    const rumble = L.mix([{ pcm: tone(rate, 2, 60, 0.2), rate }], { seconds: 2, enhanced: true }).pcm;
    return { before: db(rms(sound, rate * 2, rate * 5) / rms(sound, rate * 10, rate * 12)), after: db(rms(pcm, rate * 2, rate * 5) / rms(pcm, rate * 10, rate * 12)),
      quietLift: db(rms(pcm, rate * 10, rate * 12) / rms(sound, rate * 10, rate * 12)), clipped: pcm.some(v => Math.abs(v) >= 32767),
      rumble: db(rms(rumble, rate, rate * 2) / 0.2), silence: Math.max(...L.mix([{ pcm: new Int16Array(rate), rate }], { seconds: 1, enhanced: true }).pcm) };
  },
  // Syllables with pauses of two seconds over a steady hiss and an engine tone: how far the pauses lie below the speech.
  // Then the hiss alone, and a tone that lasts (an alarm): lowered, but still there.
  noise() {
    const out = {};
    for (const rate of [8000, 16000, 48000]) {
      const n = rate * 16, sound = new Int16Array(n), voice = syllables(rate, 16, 0.2), engine = tone(rate, 16, 440, 0.02), hiss = noise(n, 0.04);
      const speaks = i => i / rate % 4 < 2;
      for (let i = 0; i < n; i++) sound[i] = (speaks(i) ? voice[i] : 0) + engine[i] + hiss[i];
      const steady = L.mix([{ pcm: noise(n, 0.04), rate }], { seconds: 16, enhanced: true }).pcm, { pcm } = L.mix([{ pcm: sound, rate }], { seconds: 16, enhanced: true });
      const depth = x => db(rms(x, rate * 8, rate * 10) / rms(x, rate * 10.5, rate * 12));
      out[rate] = { before: depth(sound), after: depth(pcm), hiss: db(rms(steady, rate * 8, rate * 16) / rms(noise(n, 0.04), rate * 8, rate * 16)) };
    }
    const alarm = tone(8000, 12, 1000, 0.1), kept = L.mix([{ pcm: alarm, rate: 8000 }], { seconds: 12, enhanced: true }).pcm;
    return { rates: out, alarm: db(rms(kept, 8000 * 8, 8000 * 11) / rms(alarm, 8000 * 8, 8000 * 11)) };
  },
  // The sound of 10-20 s is the same whether it was read from 0 s or from a little earlier only.
  joins() {
    const rate = 8000, sound = new Int16Array(rate * 20), from = L.warmStart(10, rate);
    for (let i = 0; i < 20; i++) sound.set(tone(rate, 1, 500 + 37 * i, 0.02 + 0.4 * ((i * 7) % 10) / 10), rate * i);
    const hiss = noise(sound.length, 0.01); for (let i = 0; i < sound.length; i++) sound[i] += hiss[i];
    const whole = L.mix([{ pcm: sound, rate }], { seconds: 20, enhanced: true }).pcm.subarray(rate * 10, rate * 15), end = Math.round(rate * (15 + L.TAIL_SECONDS));
    const part = L.mix([{ pcm: sound.subarray(Math.round(from * rate), end), rate, lead: 10 - from }], { seconds: 5, enhanced: true }).pcm;
    let worst = 0; for (let i = 0; i < part.length; i++) worst = Math.max(worst, Math.abs(part[i] - whole[i]));
    return { lengths: [part.length, whole.length], worst: worst / 32768, from };
  },
  async player() {
    const store = fakeStore(), element = new FakeAudio(), p = PLAYER.create({ element, store, channel: 'A' }), out = {}, reasons = [];
    await p.ready; out.plain = played.at(-1);
    p.addEventListener('seeked', e => reasons.push(e.reason));
    const mixes = []; p.addEventListener('mixchange', () => mixes.push(p.mix.extra.join('')));
    await p.prepare(70); await p.setMix({ extra: ['B', 'A', 'B'], sides: { A: 'left', B: 'right' } });
    out.two = { ...played.at(-1), at: p.currentTime, extra: p.mix.extra, asked: store.asked.slice(-2) };
    // The current channel moves to one already heard: both stay.
    await p.setChannel('B'); out.swapped = { channel: p.channel, extra: p.mix.extra, first: played.at(-1).first };
    await p.setChannel('C'); out.other = { channel: p.channel, extra: p.mix.extra };
    const count = played.length; await p.setMix({ enhanced: false }); out.unchanged = played.length === count;
    await p.setMix({ extra: [], sides: {}, enhanced: true }); out.enhanced = { channels: played.at(-1).channels, asked: store.asked.at(-1), at: p.currentTime };
    await p.prepare(149.9999, true); out.tail = p.currentTime;
    out.unknown = await p.setMix({ extra: ['X'] }).then(() => null, e => e.i18nKey); out.kept = p.mix; out.mixes = mixes; out.reasons = [...new Set(reasons)];
    p.destroy(); return out;
  },
};
Promise.resolve(cases[process.argv[2]]()).then(r => process.stdout.write(JSON.stringify(r)));
