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
// MIT modifications. The kernel uses one fixed page shared by synchronous calls.
function kernel() {
  // Rebuild with node scripts/vdr_review/wasm/build.js. No fetch, dynamic JS, or shared memory.
  const encoded = /* wasm:base64 */ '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';
  const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
    : typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64')
    : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  return new WebAssembly.Instance(new WebAssembly.Module(code)).exports;
}
const wasm = kernel(), arena = wasm.memory.buffer;
const D = new Float64Array(arena, 16384, 512), N = new Float64Array(arena, 0, 64 * 32);
for (let j = 0; j < 512; j++) D[j] = WINDOW[j] / 65536;
for (let i = 0; i < 64; i++) for (let k = 0; k < 32; k++) N[64 * k + i] = Math.cos((16 + i) * (2 * k + 1) * Math.PI / 64);
const history = new Float64Array(arena, 20480 + 36 * 512, 15 * 64);
const S = new Float64Array(arena, 46592, 36 * 30), addresses = new Uint32Array(arena, 55232, 30);
const blockI = new Int16Array(arena, 55360, 1152), blockF = new Float64Array(arena, 55360, 1152);
const SCALE = Float64Array.from({ length: 64 }, (_, i) => 2 ** (1 - i / 3));
const LSF_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const LSF_RATES = [22050, 24000, 16000];
const SBLIMIT = 30;
const NBAL = Array.from({ length: SBLIMIT }, (_, sb) => sb < 4 ? 4 : sb < 11 ? 3 : 2);
const LEVELS = { 4: [3, 5, 7, 9, 15, 31, 63, 127, 255, 511, 1023, 2047, 4095, 8191, 16383], 3: [3, 5, 9, 15, 31, 63, 127], 2: [3, 5, 9] };
const GROUPED = { 3: 5, 5: 7, 9: 10 };
// Expand the three grouped codebooks once. Keep every bit pattern,
// including unused codes for which the last digit exceeds n - 1.
const tables = {};
for (const n of LEVELS[4]) {
  const group = GROUPED[n], width = group || (32 - Math.clz32(n));
  const entries = 1 << width;
  let data = null;
  if (group) {
    data = new Float64Array(3 * entries);
    for (let j = 0; j < entries; j++) {
      const a = j % n, rem = (j - a) / n, b = rem % n, c = (rem - b) / n;
      data[3*j] = (2*a - (n-1)) / n;
      data[3*j+1] = (2*b - (n-1)) / n;
      data[3*j+2] = (2*c - (n-1)) / n;
    }
  } else if (width <= 8) {
    data = Float64Array.from({length:entries}, (_,j) => (2*j - (n-1)) / n);
  }
  tables[n] = {n, width, group, data};
}
const allocation = NBAL.map(size => LEVELS[size].map(n => tables[n]));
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
// Retain just allocated bands in increasing order. Skipping unallocated
// bands removes only +/-0 terms from sums that start at +0.
const bands = new Array(30), scfsi = new Uint8Array(30);
const scales = new Float64Array(90);
// At most 75 allocation bits, 60 selection bits, 30*18 scale bits, then
// 12 * (4*42 + 7*21 + 19*10) sample bits. Even an overallocated frame
// needs only 6735 bits. Leave room for a 32-bit read at the last byte.
const frameBytes = new Uint8Array(848), words = new DataView(frameBytes.buffer);
function decodeFrame(bytes, o, out, at, toInt) {
  const start = o + (bytes[o+1] & 1 ? 4 : 6);
  // The original bit reader continues past a nominal frame boundary,
  // and treats missing bytes at the end of the file as zero.
  if (bytes instanceof Uint8Array && start + frameBytes.length < 0x10000000) {
    const part = bytes.subarray(start, start + frameBytes.length);
    frameBytes.set(part);
    if (part.length < frameBytes.length) frameBytes.fill(0, part.length);
  } else {
    // Preserve the signed bit-index shift, including for very large inputs.
    for (let j = 0; j < frameBytes.length; j++) frameBytes[j] = bytes[((start + j) * 8) >> 3];
  }
  let bit = 0;
  function read(n) {
    const p = bit;
    bit += n;
    return (words.getUint32(p >> 3) << (p & 7)) >>> (32 - n);
  }
  let count = 0;
  for (let sb = 0; sb < SBLIMIT; sb++) {
    const size = NBAL[sb], b = read(size);
    if (!b) continue;
    addresses[count] = sb * 512;
    bands[count++] = allocation[sb][b - 1];
  }
  for (let j = 0; j < count; j++) scfsi[j] = read(2);
  for (let j = 0; j < count; j++) {
    const s = scfsi[j], a = SCALE[read(6)];
    const b = s === 0 || s === 3 ? SCALE[read(6)] : a;
    scales[j * 3] = a;
    scales[j * 3 + 1] = b;
    scales[j * 3 + 2] = s < 2 ? SCALE[read(6)] : b;
  }
  for (let gr = 0; gr < 12; gr++) {
    let p = gr * 90;
    for (let j = 0; j < count; j++) {
      const band = bands[j], b = band.width, table = band.data, f = scales[j * 3 + (gr >> 2)];
      if (band.group) {
        const k = 3 * read(b);
        S[p++] = table[k] * f;
        S[p++] = table[k+1] * f;
        S[p++] = table[k+2] * f;
      } else if (table) {
        S[p++] = table[read(b)] * f;
        S[p++] = table[read(b)] * f;
        S[p++] = table[read(b)] * f;
      } else {
        const n = band.n;
        S[p++] = (2 * read(b) - (n - 1)) / n * f;
        S[p++] = (2 * read(b) - (n - 1)) / n * f;
        S[p++] = (2 * read(b) - (n - 1)) / n * f;
      }
    }
  }
  wasm.matrix(addresses.byteOffset + count * 4);
  wasm.window(+toInt);
  if (out) out.set(toInt ? blockI : blockF, at);
  return at + SAMPLES_PER_FRAME;
}
// A whole file into 16-bit PCM. prime: the bytes of the previous file's last frame (or null), decoded first and
// discarded so the filterbank carries on across the join as the recorder's own stream did.
function decode(bytes, path, prime = null) {
  const info = scan(bytes, path), pcm = new Int16Array(info.samples);
  history.fill(0);
  if (prime && header(prime, 0)?.mono && header(prime, 0).rate === info.rate) decodeFrame(prime, 0, null, 0, false);
  let at = 0;
  for (const o of info.offsets) at = decodeFrame(bytes, o, pcm, at, true);
  return { pcm, rate: info.rate, frames: info.frames, trailing: info.trailing, primed: !!prime };
}
function decodeFloat(bytes, path) {
  const info = scan(bytes, path), out = new Float64Array(info.samples);
  history.fill(0);
  let at = 0;
  for (const o of info.offsets) at = decodeFrame(bytes, o, out, at, false);
  return out;
}

const api = { header, scan, decode, decodeFloat, SAMPLES_PER_FRAME };
root.VDRMp2 = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
