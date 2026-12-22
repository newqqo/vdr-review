// @ts-check
// 播放用的混音與加強音：把同時聽的幾個聲道合成一段（可分左右耳），需要時先濾波並拉近音量落差。
// What is played, never what is exported: several channels in one sound (each in both ears or one), and the
// optional enhancement. Exports read the recording themselves and are not touched by anything here.
(function (/** @type {any} */ root) {
'use strict';
const DSP = typeof module !== 'undefined' && module.exports ? require('./dsp.js') : root.DSP;
const SIDES = ['both', 'left', 'right'];
// The filter and the gain settle within this many seconds, so a piece that starts mid-recording is read this much
// earlier. Two pieces then join without a step.
const WARM_SECONDS = 4;
// Gain: blocks of 10 ms, up at once and down over about a second; quiet speech is brought near loud speech.
const BLOCK_S = 0.01, RELEASE_S = 1, TARGET = 0.22, RATIO = 0.7, MAX_GAIN = 20, SILENCE = 1e-5;
/** The voice band with its loudness evened out, as Float32 in -1..1 (peaks may pass 1 and are limited later). */
function enhance(pcm, rate) {
  const x = DSP.voiceBand(pcm, rate), hop = Math.max(1, Math.round(rate * BLOCK_S)), n = Math.ceil(x.length / hop);
  const level = new Float64Array(n + 1), fall = Math.exp(-BLOCK_S / RELEASE_S);
  let held = 0;
  for (let b = 0; b < n; b++) {
    let sum = 0;
    const from = b * hop, to = Math.min(x.length, from + hop);
    for (let i = from; i < to; i++) sum += x[i] * x[i];
    held = Math.max(Math.sqrt(sum / (to - from)), held * fall);
    level[b] = held;
  }
  level[n] = held;
  const gain = l => l <= SILENCE ? 1 : Math.min(MAX_GAIN, Math.max(0.5, (TARGET / l) ** RATIO));
  // A block is louder than the one before it: its gain is already reached when it starts.
  let g = gain(Math.max(level[0], level[Math.min(1, n)]));
  for (let b = 0; b < n; b++) {
    const next = gain(Math.max(level[b], level[b + 1], level[Math.min(n, b + 2)])), from = b * hop, to = Math.min(x.length, from + hop), step = (next - g) / hop;
    for (let i = from; i < to; i++) x[i] *= g + step * (i - from);
    g = next;
  }
  return x;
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
const api = { SIDES, WARM_SECONDS, enhance, mix };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRListen = api;
})(typeof self !== 'undefined' ? self : this);
