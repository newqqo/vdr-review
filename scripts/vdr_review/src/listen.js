// @ts-check
// 播放用的混音與加強音：把同時聽的幾個聲道合成一段（可分左右耳），需要時先壓低穩定的底噪，再拉近音量落差。
// What is played, never what is exported: several channels in one sound (each in both ears or one), and the
// optional enhancement. Exports read the recording themselves and are not touched by anything here.
(function (/** @type {any} */ root) {
'use strict';
const SIDES = ['both', 'left', 'right'];
// The noise estimate and the gain settle within this many seconds, so a piece that starts mid-recording is read this
// much earlier (see warmStart); the last window of a piece also needs the sound right after it. Two pieces then join
// without a step.
const WARM_SECONDS = 4, TAIL_SECONDS = 0.1;
// Windows of about 32 ms, half overlapping. In each frequency the quietest moment of the last 1.6 s is the noise
// (speech never holds a frequency that long, engines and wind do); it is lowered by 12 dB at most, so that what is
// left still sounds like the bridge and nothing disappears.
const WINDOW_S = 0.028, NOISE_S = 1.6, PARTS = 8, SMOOTH = 0.85, BIAS = 1.5, FOLLOW = 0.95, FLOOR = 10 ** (-12 / 20);
// Below 150 Hz is rumble, above 8 kHz hiss.
const LOW_HZ = 150, HIGH_HZ = 8000;
// Gain: up at once and down over about a second; quiet speech is brought near loud speech. What lies less than 6 dB
// above the noise (18 dB above what is left of it) counts as that loud: the pauses are not lifted with the speech.
const RELEASE_S = 1, TARGET = 0.2, RATIO = 0.8, MAX_GAIN = 20, ABOVE = 10 ** (18 / 20), SILENCE = 1e-5;
/** Window step, and how many steps make one part of the noise estimate, at this rate. */
function grid(/** @type {number} */ rate) {
  let hop = 128;
  while (2 * hop < WINDOW_S * rate) hop *= 2;
  return { hop, span: 2 * Math.max(1, Math.round(NOISE_S * rate / hop / PARTS / 2)) };
}
/** Where to start reading for a piece from `start` (seconds): on the same steps whichever piece is asked for. */
function warmStart(/** @type {number} */ start, /** @type {number} */ rate) {
  const { hop, span } = grid(rate), step = hop * span;
  return Math.max(0, Math.floor((start - WARM_SECONDS) * rate / step) * step / rate);
}
/** @type {Map<number, (re: Float64Array, im: Float64Array) => void>} */
const transforms = new Map();
/** The Fourier transform of n points (a power of two), in place. */
function transform(/** @type {number} */ n) {
  const known = transforms.get(n);
  if (known) return known;
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), swap = new Uint32Array(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; swap[i] = j; }
  const run = (/** @type {Float64Array} */ re, /** @type {Float64Array} */ im) => {
    for (let i = 0; i < n; i++) { const j = swap[i]; if (j > i) { const a = re[i], b = im[i]; re[i] = re[j]; im[i] = im[j]; re[j] = a; im[j] = b; } }
    for (let half = 1; half < n; half *= 2) {
      const step = n / 2 / half;
      for (let k = 0; k < half; k++) {
        const c = cos[k * step], s = sin[k * step];
        for (let i = k; i < n; i += 2 * half) {
          const j = i + half, a = re[j] * c + im[j] * s, b = im[j] * c - re[j] * s;
          re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b;
        }
      }
    }
  };
  transforms.set(n, run);
  return run;
}
/** Steady noise lowered and the loudness evened out, as Float32 in -1..1 (peaks may pass 1 and are limited later). */
function enhance(/** @type {Int16Array} */ pcm, /** @type {number} */ rate) {
  const { hop, span } = grid(rate), n = 2 * hop, fourier = transform(n), last = Math.min(n / 2, Math.floor(HIGH_HZ * n / rate)), out = new Float32Array(pcm.length);
  const win = Float64Array.from({ length: n }, (_, i) => Math.sin(Math.PI * (i + 0.5) / n));
  const shape = Float64Array.from({ length: last + 1 }, (_, k) => Math.min(1, k * rate / n / LOW_HZ) ** 4);
  const re = new Float64Array(n), im = new Float64Array(n);
  // Per frequency: smoothed power, its least value in each part of the last 1.6 s, and the voice power just before.
  const power = new Float64Array(last + 1), voice = new Float64Array(last + 1), low = new Float64Array(last + 1).fill(Infinity);
  const parts = Array.from({ length: PARTS }, () => new Float64Array(last + 1).fill(Infinity));
  const frames = 2 * Math.ceil((pcm.length / hop + 1) / 2);
  const level = new Float64Array(frames), rest = new Float64Array(frames);
  // Two windows go through one transform, as its real and its imaginary part.
  for (let f = 0, part = 0; f < frames; f += 2) {
    const at = (f - 1) * hop;
    for (let i = 0; i < n; i++) { re[i] = (pcm[at + i] || 0) / 32768 * win[i]; im[i] = (pcm[at + hop + i] || 0) / 32768 * win[i]; }
    fourier(re, im);
    const now = parts[part];
    let loudA = 0, loudB = 0, noiseA = 0, noiseB = 0;
    for (let k = 0; k <= n / 2; k++) {
      const m = k ? n - k : 0;
      if (k > last) { re[k] = im[k] = re[m] = im[m] = 0; continue; }
      const ar = (re[k] + re[m]) / 2, ai = (im[k] - im[m]) / 2, br = (im[k] + im[m]) / 2, bi = (re[m] - re[k]) / 2;
      const pa = ar * ar + ai * ai, pb = br * br + bi * bi, s = shape[k];
      // The first window is half empty: it says nothing about the noise.
      let p = f ? SMOOTH * power[k] + (1 - SMOOTH) * pa : pb;
      if (p < now[k]) now[k] = p;
      let noise = Math.min(low[k], now[k]) * BIAS + 1e-12, after = pa / noise, ratio = FOLLOW * voice[k] + (1 - FOLLOW) * Math.max(0, after - 1);
      const g = Math.max(FLOOR, ratio / (1 + ratio)), a = g * s;
      voice[k] = g * g * after; loudA += pa * a * a; noiseA += noise * s * s;
      power[k] = p = SMOOTH * p + (1 - SMOOTH) * pb;
      if (p < now[k]) now[k] = p;
      noise = Math.min(low[k], now[k]) * BIAS + 1e-12; after = pb / noise; ratio = FOLLOW * voice[k] + (1 - FOLLOW) * Math.max(0, after - 1);
      const h = Math.max(FLOOR, ratio / (1 + ratio)), b = h * s;
      voice[k] = h * h * after; loudB += pb * b * b; noiseB += noise * s * s;
      re[k] = a * ar - b * bi; im[k] = a * ai + b * br; re[m] = a * ar + b * bi; im[m] = b * br - a * ai;
    }
    level[f] = 2 * Math.sqrt(loudA) / n; level[f + 1] = 2 * Math.sqrt(loudB) / n;
    rest[f] = 2 * FLOOR * Math.sqrt(noiseA) / n; rest[f + 1] = 2 * FLOOR * Math.sqrt(noiseB) / n;
    if ((f + 2) % span === 0) {
      part = (part + 1) % PARTS; parts[part].fill(Infinity); low.fill(Infinity);
      for (const one of parts) for (let k = 0; k <= last; k++) if (one[k] < low[k]) low[k] = one[k];
    }
    fourier(im, re);   // the real and imaginary parts exchanged: the way back
    for (let i = Math.max(0, -at); i < n; i++) { if (at + i < out.length) out[at + i] += re[i] / n * win[i]; }
    for (let i = 0; i < n; i++) { const to = at + hop + i; if (to >= out.length) break; out[to] += im[i] / n * win[i]; }
  }
  const fall = Math.exp(-hop / rate / RELEASE_S), gain = new Float64Array(frames + 2);
  let held = 0;
  for (let f = 0; f < frames; f++) {
    held = Math.max(level[f], held * fall);
    const loud = Math.max(held, rest[f] * ABOVE);
    gain[f] = loud <= SILENCE ? 1 : Math.min(MAX_GAIN, Math.max(0.5, (TARGET / loud) ** RATIO));
  }
  gain[frames] = gain[frames + 1] = gain[frames - 1];
  // Window f is centred on sample f * hop. A window louder than the one before it has its gain already when it starts.
  for (let f = 0, at = 0; at < out.length; f++) {
    const g = Math.min(gain[f], gain[f + 1]), step = (Math.min(gain[f + 1], gain[f + 2]) - g) / hop;
    for (let i = 0; i < hop && at < out.length; i++, at++) out[at] *= g + step * i;
  }
  return out;
}
/** Straight line up to 0.8, then rounded off below full scale: two loud channels together do not crackle. */
const limit = v => { const a = Math.abs(v); return a <= 0.8 ? v : Math.sign(v) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2)); };
/**
 * One sound from the ranges read for the channels heard together. Each part starts `lead` seconds before the piece.
 * @param {{ pcm: Int16Array, rate: number, side?: string, lead?: number }[]} parts
 * @param {{ seconds: number, enhanced?: boolean }} options
 * @returns {{ pcm: Int16Array, rate: number, channels: number }}
 */
function mix(parts, { seconds, enhanced = false }) {
  const rate = Math.max(...parts.map(p => p.rate)), frames = Math.max(1, Math.round(seconds * rate));
  const stereo = parts.some(p => p.side === 'left' || p.side === 'right');
  const left = new Float32Array(frames), right = stereo ? new Float32Array(frames) : left;
  for (const { pcm, rate: own, side = 'both', lead = 0 } of parts) {
    const x = enhanced ? enhance(pcm, own) : pcm, scale = enhanced ? 1 : 1 / 32768, skip = Math.round(lead * own), last = x.length - 1;
    /** @type {[string, Float32Array][]} */
    const ears = stereo ? [['left', left], ['right', right]] : [['both', left]];
    for (const [ear, out] of ears) {
      if (side !== 'both' && side !== ear) continue;
      if (own === rate) for (let i = 0, k = skip; i < frames && k <= last; i++, k++) out[i] += x[k] * scale;
      else for (let i = 0; i < frames; i++) {
        const at = skip + i * own / rate, k = Math.floor(at);
        if (k > last) break;
        out[i] += (x[k] + (at - k) * (x[Math.min(last, k + 1)] - x[k])) * scale;
      }
    }
  }
  const pcm = new Int16Array(frames * (stereo ? 2 : 1));
  for (let i = 0; i < frames; i++) {
    if (stereo) { pcm[2 * i] = Math.round(limit(left[i]) * 32767); pcm[2 * i + 1] = Math.round(limit(right[i]) * 32767); }
    else pcm[i] = Math.round(limit(left[i]) * 32767);
  }
  return { pcm, rate, channels: stereo ? 2 : 1 };
}
const api = { SIDES, TAIL_SECONDS, warmStart, enhance, mix };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRListen = api;
})(typeof self !== 'undefined' ? self : this);
