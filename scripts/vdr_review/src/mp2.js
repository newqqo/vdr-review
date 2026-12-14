// MPEG audio Layer II decoder (ISO/IEC 11172-3 with the ISO/IEC 13818-3 lower sampling rates), limited to what has
// been observed in VDR exports: MPEG-2 LSF (16, 22.05 or 24 kHz), mono, with or without CRC. Anything else stops.
// Each frame: 32-bit header, bit allocation (ISO/IEC 13818-3 Table B.1: subbands 0-3 4 bits, 4-10 3 bits, 11-29 2 bits),
// scale factor selection, 6-bit scale factors, then 12 granules of 3 samples per subband (3, 5 and 9 levels are coded
// three samples to one code word). Samples are requantized to (2c - (n - 1)) / n times the scale factor and turned into
// 1152 output samples per frame by the standard polyphase synthesis filterbank.
// The synthesis window below is ISO/IEC 11172-3 Table B.3 in units of 2^-16 (every entry there is a multiple of 2^-16).
// It was measured locally from FFmpeg's float decoder with single-impulse frames and rounded to those units; the
// entries 64i+16 are never used (the matrixing output V[16] is always 0) and are left 0.
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
const WINDOW = [
  0, -1, -1, -1, -1, -1, -1, -2, -2, -2, -2, -3, -3, -4, -4, -5,
  0, -6, -7, -7, -8, -9, -10, -11, -13, -14, -16, -17, -19, -21, -24, -26,
  -29, -31, -35, -38, -41, -45, -49, -53, -58, -63, -68, -73, -79, -85, -91, -97,
  -104, -111, -117, -125, -132, -139, -147, -154, -161, -169, -176, -183, -190, -196, -202, -208,
  213, 218, 222, 225, 227, 228, 228, 227, 224, 221, 215, 208, 200, 189, 177, 163,
  0, 127, 106, 83, 57, 29, -2, -36, -72, -111, -153, -197, -244, -294, -347, -401,
  -459, -519, -581, -645, -711, -779, -848, -919, -991, -1064, -1137, -1210, -1283, -1356, -1428, -1498,
  -1567, -1634, -1698, -1759, -1817, -1870, -1919, -1962, -2001, -2032, -2057, -2075, -2085, -2087, -2080, -2063,
  2037, 2000, 1952, 1893, 1822, 1739, 1644, 1535, 1414, 1280, 1131, 970, 794, 605, 402, 185,
  0, -288, -545, -814, -1095, -1388, -1692, -2006, -2330, -2663, -3004, -3351, -3705, -4063, -4425, -4788,
  -5153, -5517, -5879, -6237, -6589, -6935, -7271, -7597, -7910, -8209, -8491, -8755, -8998, -9219, -9416, -9585,
  -9727, -9838, -9916, -9959, -9966, -9935, -9863, -9750, -9592, -9389, -9139, -8840, -8492, -8092, -7640, -7134,
  6574, 5959, 5288, 4561, 3776, 2935, 2037, 1082, 70, -998, -2122, -3300, -4533, -5818, -7154, -8540,
  0, -11455, -12980, -14548, -16155, -17799, -19478, -21189, -22929, -24694, -26482, -28289, -30112, -31947, -33791, -35640,
  -37489, -39336, -41176, -43006, -44821, -46617, -48390, -50137, -51853, -53534, -55178, -56778, -58333, -59838, -61289, -62684,
  -64019, -65290, -66494, -67629, -68692, -69679, -70590, -71420, -72169, -72835, -73415, -73908, -74313, -74630, -74856, -74992,
  75038, 74992, 74856, 74630, 74313, 73908, 73415, 72835, 72169, 71420, 70590, 69679, 68692, 67629, 66494, 65290,
  0, 62684, 61289, 59838, 58333, 56778, 55178, 53534, 51853, 50137, 48390, 46617, 44821, 43006, 41176, 39336,
  37489, 35640, 33791, 31947, 30112, 28289, 26482, 24694, 22929, 21189, 19478, 17799, 16155, 14548, 12980, 11455,
  9975, 8540, 7154, 5818, 4533, 3300, 2122, 998, -70, -1082, -2037, -2935, -3776, -4561, -5288, -5959,
  6574, 7134, 7640, 8092, 8492, 8840, 9139, 9389, 9592, 9750, 9863, 9935, 9966, 9959, 9916, 9838,
  0, 9585, 9416, 9219, 8998, 8755, 8491, 8209, 7910, 7597, 7271, 6935, 6589, 6237, 5879, 5517,
  5153, 4788, 4425, 4063, 3705, 3351, 3004, 2663, 2330, 2006, 1692, 1388, 1095, 814, 545, 288,
  45, -185, -402, -605, -794, -970, -1131, -1280, -1414, -1535, -1644, -1739, -1822, -1893, -1952, -2000,
  2037, 2063, 2080, 2087, 2085, 2075, 2057, 2032, 2001, 1962, 1919, 1870, 1817, 1759, 1698, 1634,
  0, 1498, 1428, 1356, 1283, 1210, 1137, 1064, 991, 919, 848, 779, 711, 645, 581, 519,
  459, 401, 347, 294, 244, 197, 153, 111, 72, 36, 2, -29, -57, -83, -106, -127,
  -146, -163, -177, -189, -200, -208, -215, -221, -224, -227, -228, -228, -227, -225, -222, -218,
  213, 208, 202, 196, 190, 183, 176, 169, 161, 154, 147, 139, 132, 125, 117, 111,
  0, 97, 91, 85, 79, 73, 68, 63, 58, 53, 49, 45, 41, 38, 35, 31,
  29, 26, 24, 21, 19, 17, 16, 14, 13, 11, 10, 9, 8, 7, 7, 6,
  5, 5, 4, 4, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1
];
const D = Float64Array.from(WINDOW, (k) => k / 65536);
const N = new Float64Array(64 * 32);
for (let i = 0; i < 64; i++) for (let k = 0; k < 32; k++) N[i * 32 + k] = Math.cos((16 + i) * (2 * k + 1) * Math.PI / 64);
const SCALE = Float64Array.from({ length: 64 }, (_, i) => 2 ** (1 - i / 3));
const LSF_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const LSF_RATES = [22050, 24000, 16000];
const SBLIMIT = 30;
const NBAL = Array.from({ length: SBLIMIT }, (_, sb) => sb < 4 ? 4 : sb < 11 ? 3 : 2);
const LEVELS = { 4: [3, 5, 7, 9, 15, 31, 63, 127, 255, 511, 1023, 2047, 4095, 8191, 16383], 3: [3, 5, 9, 15, 31, 63, 127], 2: [3, 5, 9] };
const GROUPED = { 3: 5, 5: 7, 9: 10 };
const bitsOf = (n) => GROUPED[n] || Math.round(Math.log2(n + 1));
const SAMPLES_PER_FRAME = 1152;

// Frame header at offset o, or null when there is no MPEG-2 LSF Layer II frame there.
function header(bytes, o) {
  if (o + 4 > bytes.length || bytes[o] !== 0xff || (bytes[o + 1] & 0xfe) !== 0xf4) return null;   // sync, MPEG-2, Layer II
  const b2 = bytes[o + 2], b3 = bytes[o + 3], br = LSF_BITRATES[b2 >> 4], rate = LSF_RATES[(b2 >> 2) & 3];
  if (!br || !rate) return null;
  const size = Math.floor(144000 * br / rate) + ((b2 >> 1) & 1);
  return { size, rate, bitrate: br * 1000, mono: (b3 >> 6) === 3, crc: !(bytes[o + 1] & 1) };
}
// Every frame of a file, which must be one run of frames of the same rate and channel mode from the first byte.
// A few bytes after the last frame (4 in every observed file) are counted, not read.
function scan(bytes, path) {
  const first = header(bytes, 0);
  if (!first) throw coreError('mp2.format', { path });
  if (!first.mono) throw coreError('mp2.channels', { path });
  const offsets = [];
  let o = 0;
  for (let h = first; h; h = header(bytes, o)) {
    if (h.rate !== first.rate || !h.mono) throw coreError('mp2.format', { path });
    if (o + h.size > bytes.length) break;
    offsets.push(o); o += h.size;
  }
  const trailing = bytes.length - o;
  if (!offsets.length || trailing >= 32) throw coreError('mp2.format', { path });
  return { rate: first.rate, bitrate: first.bitrate, frames: offsets.length, samples: offsets.length * SAMPLES_PER_FRAME, offsets, trailing };
}
function makeState() { return { v: new Float64Array(1024), pos: 0 }; }
// One frame into out (Float32Array or Int16Array view) at out offset, continuing the filterbank state.
function decodeFrame(bytes, o, state, out, at, toInt) {
  const h = header(bytes, o);
  let bit = (o + 4 + (h.crc ? 2 : 0)) * 8;
  const read = (n) => { let v = 0; for (let i = 0; i < n; i++, bit++) v = (v << 1) | ((bytes[bit >> 3] >> (7 - (bit & 7))) & 1); return v; };
  const levels = new Int32Array(SBLIMIT), scf = new Uint8Array(SBLIMIT * 3), scfsi = new Uint8Array(SBLIMIT);
  for (let sb = 0; sb < SBLIMIT; sb++) { const b = read(NBAL[sb]); levels[sb] = b ? LEVELS[NBAL[sb]][b - 1] : 0; }
  for (let sb = 0; sb < SBLIMIT; sb++) if (levels[sb]) scfsi[sb] = read(2);
  for (let sb = 0; sb < SBLIMIT; sb++) {
    if (!levels[sb]) continue;
    const s = scfsi[sb], a = read(6);
    if (s === 0) { scf[sb * 3] = a; scf[sb * 3 + 1] = read(6); scf[sb * 3 + 2] = read(6); }
    else if (s === 1) { scf[sb * 3] = scf[sb * 3 + 1] = a; scf[sb * 3 + 2] = read(6); }
    else if (s === 2) { scf[sb * 3] = scf[sb * 3 + 1] = scf[sb * 3 + 2] = a; }
    else { scf[sb * 3] = a; scf[sb * 3 + 1] = scf[sb * 3 + 2] = read(6); }
  }
  const S = new Float64Array(3 * 32), v = state.v;
  for (let gr = 0; gr < 12; gr++) {
    S.fill(0);
    for (let sb = 0; sb < SBLIMIT; sb++) {
      const n = levels[sb];
      if (!n) continue;
      const f = SCALE[scf[sb * 3 + (gr >> 2)]], g = GROUPED[n];
      let c0, c1, c2;
      if (g) { let c = read(g); c0 = c % n; c = (c - c0) / n; c1 = c % n; c2 = (c - c1) / n; }
      else { const b = bitsOf(n); c0 = read(b); c1 = read(b); c2 = read(b); }
      S[sb] = (2 * c0 - (n - 1)) / n * f; S[32 + sb] = (2 * c1 - (n - 1)) / n * f; S[64 + sb] = (2 * c2 - (n - 1)) / n * f;
    }
    for (let k = 0; k < 3; k++) {
      // Shift V by 64 (ring buffer), matrix the 32 subband samples into the newest 64, then window 16 taps per output.
      state.pos = (state.pos + 1024 - 64) & 1023;
      const p = state.pos;
      for (let i = 0; i < 64; i++) {
        let x = 0; const row = i * 32;
        for (let sb = 0; sb < SBLIMIT; sb++) x += N[row + sb] * S[k * 32 + sb];
        v[(p + i) & 1023] = x;
      }
      for (let j = 0; j < 32; j++) {
        let y = 0;
        for (let i = 0; i < 8; i++) {
          y += v[(p + i * 128 + j) & 1023] * D[i * 64 + j] + v[(p + i * 128 + 96 + j) & 1023] * D[i * 64 + 32 + j];
        }
        if (toInt) { const c = Math.max(-1, Math.min(1, y)); out[at++] = Math.round(c * (c < 0 ? 32768 : 32767)); }
        else out[at++] = y;
      }
    }
  }
  return at;
}
// A whole file into 16-bit PCM. prime: the bytes of the previous file's last frame (or null), decoded first and
// discarded so the filterbank carries on across the join as the recorder's own stream did.
function decode(bytes, path, prime = null) {
  const info = scan(bytes, path), state = makeState(), pcm = new Int16Array(info.samples);
  if (prime && header(prime, 0)?.mono && header(prime, 0).rate === info.rate) decodeFrame(prime, 0, state, new Float64Array(SAMPLES_PER_FRAME), 0, false);
  let at = 0;
  for (const o of info.offsets) at = decodeFrame(bytes, o, state, pcm, at, true);
  return { pcm, rate: info.rate, frames: info.frames, trailing: info.trailing, primed: !!prime };
}
function decodeFloat(bytes, path) {
  const info = scan(bytes, path), state = makeState(), out = new Float64Array(info.samples);
  let at = 0;
  for (const o of info.offsets) at = decodeFrame(bytes, o, state, out, at, false);
  return out;
}

const api = { header, scan, decode, decodeFloat, SAMPLES_PER_FRAME };
root.VDRMp2 = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
