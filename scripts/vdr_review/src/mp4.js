// @ts-check
// MP4 檔（ISO/IEC 14496-12）寫入：一條 H.264 畫面、一條 AAC 或 Opus 聲音，內容由瀏覽器的 WebCodecs 編好。只排檔案結構，不解碼。可在 Node 測試。
// Writes an MP4 file (ISO/IEC 14496-12) with one H.264 picture track and one AAC or Opus sound track encoded by the browser's WebCodecs.
// It only lays out the file: the index comes first, so a player can start at once, then picture and sound second by second.
(function (/** @type {any} */ root) {
'use strict';
/**
 * @typedef {{ size: number, time: number, duration: number, key?: boolean }} Sample time and duration in microseconds, in the order they were encoded
 * @typedef {{ width: number, height: number, config: Uint8Array, samples: Sample[], data: Blob }} Video `config`: the AVC decoder configuration record; `data`: the samples one after another
 * @typedef {{ codec: 'aac' | 'opus', rate: number, channels: number, config?: Uint8Array, samples: Sample[], data: Blob }} Audio `config`: AudioSpecificConfig or OpusHead
 */
const ascii = (/** @type {string} */ s) => [...s].map(c => c.charCodeAt(0));
const u16 = (/** @type {number} */ v) => [v >> 8 & 255, v & 255], u32 = (/** @type {number} */ v) => [v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const many = (/** @type {number} */ n, /** @type {number} */ v = 0) => new Array(n).fill(v);

/** @param {string} type @param {...(ArrayLike<number>)} parts */
function box(type, ...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 8));
  out.set(u32(out.length)); out.set(ascii(type), 4);
  let at = 8;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const full = (/** @type {string} */ type, /** @type {number} */ version, /** @type {number} */ flags, /** @type {ArrayLike<number>[]} */ ...parts) => box(type, [version, ...u32(flags).slice(1)], ...parts);
/** A table: the number of rows, then each row as 32-bit numbers. @param {number[][]} rows */
function table(rows) {
  const width = rows[0]?.length || 0, out = new Uint8Array(4 + 4 * width * rows.length), view = new DataView(out.buffer);
  view.setUint32(0, rows.length);
  rows.forEach((row, i) => row.forEach((v, k) => view.setInt32(4 + 4 * (i * width + k), v | 0)));
  return out;
}
/** Runs of equal numbers as [count, value]. @param {number[]} list */
function runs(list) {
  const out = /** @type {[number, number][]} */ ([]);
  for (const v of list) { const last = out[out.length - 1]; if (last && last[1] === v) last[0]++; else out.push([1, v]); }
  return out;
}
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

/** An MPEG-4 descriptor. @param {number} tag @param {ArrayLike<number>} body */
const descriptor = (tag, body) => [tag, 0x80, 0x80, 0x80 | body.length >> 7, body.length & 127, ...Array.from(body)];
/** @param {Audio} a */
function soundEntry(a) {
  const entry = [...many(6), ...u16(1), ...many(8), ...u16(a.channels), ...u16(16), ...many(4), ...u32(a.rate * 65536)];
  if (a.codec === 'aac') {
    if (!a.config) throw Error('no AudioSpecificConfig');
    const bits = a.samples.reduce((n, s) => n + s.size, 0) * 8e6 / Math.max(1, a.samples.reduce((n, s) => n + s.duration, 0)) | 0;
    const decoder = [0x40, 0x15, ...many(3), ...u32(bits), ...u32(bits), ...descriptor(5, a.config)];
    return box('mp4a', entry, full('esds', 0, 0, descriptor(3, [...u16(2), 0, ...descriptor(4, decoder), ...descriptor(6, [2])])));
  }
  // OpusHead is little-endian, dOps big-endian; without one, libopus skips 312 samples at 48 kHz.
  const h = a.config && a.config.length >= 19 ? a.config : null;
  return box('Opus', entry, box('dOps', h ? [0, h[9], h[11], h[10], h[15], h[14], h[13], h[12], h[17], h[16], 0] : [0, a.channels, ...u16(312), ...u32(a.rate), 0, 0, 0]));
}
/** @param {Video} v */
const pictureEntry = v => box('avc1', many(6), u16(1), many(16), u16(v.width), u16(v.height), u32(0x480000), u32(0x480000), many(4), u16(1), many(32), u16(24), [255, 255], box('avcC', v.config));

/**
 * Takes what an encoder gives out: sizes and times into a list, the bytes into one Blob for each second. The browser keeps Blobs outside the
 * memory of the page, and the file is put together from them without a second copy.
 */
function collect() {
  const samples = /** @type {Sample[]} */ ([]), seconds = /** @type {Blob[]} */ ([]);
  let loose = /** @type {any[]} */ ([]), now = 0;
  const pack = () => { if (loose.length) seconds.push(new Blob(loose)); loose = []; };
  return {
    samples,
    /** @param {Uint8Array} bytes @param {number} time @param {number} duration @param {boolean} [key] */
    add(bytes, time, duration, key) {
      const second = Math.floor(time / 1e6);
      if (second !== now) { pack(); now = second; }
      loose.push(bytes); samples.push({ size: bytes.length, time, duration, key });
    },
    /** All bytes so far, one sample after another. */
    data() { pack(); return new Blob(seconds); },
  };
}

/**
 * The parts of the file in order; put them in a Blob.
 * @param {{ video: Video, audio?: Audio | null }} tracks @returns {(Uint8Array | Blob)[]}
 */
function write({ video, audio }) {
  const list = /** @type {{ kind: string, scale: number, samples: Sample[], data: Blob, entry: Uint8Array, width: number, height: number }[]} */ ([
    { kind: 'vide', scale: 90000, samples: video.samples, data: video.data, entry: pictureEntry(video), width: video.width, height: video.height }]);
  if (audio?.samples.length) list.push({ kind: 'soun', scale: audio.rate, samples: audio.samples, data: audio.data, entry: soundEntry(audio), width: 0, height: 0 });
  const tracks = list.map(track => {
    const units = (/** @type {number} */ us) => Math.round(us * track.scale / 1e6), shown = track.samples.map(s => units(s.time)), order = [...shown].sort((a, b) => a - b);
    const last = track.samples.reduce((m, s) => Math.max(m, units(s.time + s.duration)), 0);
    return { ...track, start: order, length: last - (order[0] || 0), duration: order.map((t, i) => (order[i + 1] ?? last) - t), shift: shown.map((t, i) => t - order[i]),
      chunks: /** @type {{ count: number, at: number }[]} */ ([]) };
  });
  // One second of picture, then one second of sound, and so on.
  const next = tracks.map(() => 0), taken = tracks.map(() => 0), data = /** @type {Blob[]} */ ([]);
  let size = 0;
  for (let second = 1; tracks.some((t, i) => next[i] < t.samples.length); second++) tracks.forEach((t, i) => {
    const chunk = { count: 0, at: size }, from = taken[i];
    while (next[i] < t.samples.length && t.start[next[i]] < second * t.scale) { taken[i] += t.samples[next[i]++].size; chunk.count++; }
    if (chunk.count) { t.chunks.push(chunk); data.push(t.data.slice(from, taken[i])); size += taken[i] - from; }
  });
  const type = box('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41'));
  const seconds = Math.max(...tracks.map(t => t.length / t.scale)), thousandths = (/** @type {number} */ s) => u32(Math.round(s * 1000));
  const index = (/** @type {number} */ base) => box('moov',
    full('mvhd', 0, 0, many(8), u32(1000), thousandths(seconds), u32(0x10000), [1, 0], many(10), MATRIX, many(24), u32(tracks.length + 1)),
    ...tracks.map((t, i) => box('trak',
      full('tkhd', 0, 3, many(8), u32(i + 1), many(4), thousandths(t.length / t.scale), many(12), t.kind === 'soun' ? [1, 0] : [0, 0], many(2), MATRIX, u32(t.width * 65536), u32(t.height * 65536)),
      box('mdia', full('mdhd', 0, 0, many(8), u32(t.scale), u32(t.length), u16(0x55c4), many(2)), full('hdlr', 0, 0, many(4), ascii(t.kind), many(13)),
        box('minf', t.kind === 'soun' ? full('smhd', 0, 0, many(4)) : full('vmhd', 0, 1, many(8)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          box('stbl', full('stsd', 0, 0, u32(1), t.entry), full('stts', 0, 0, table(runs(t.duration))),
            ...(t.shift.some(Boolean) ? [full('ctts', 1, 0, table(runs(t.shift)))] : []),
            ...(t.kind === 'vide' ? [full('stss', 0, 0, table(t.samples.flatMap((s, k) => s.key ? [[k + 1]] : [])))] : []),
            full('stsc', 0, 0, table(t.chunks.flatMap((c, k) => k && t.chunks[k - 1].count === c.count ? [] : [[k + 1, c.count, 1]]))),
            full('stsz', 0, 0, u32(0), table(t.samples.map(s => [s.size]))), full('stco', 0, 0, table(t.chunks.map(c => [base + c.at])))))))));
  const base = type.length + index(0).length + 8;
  if (base + size > 0xffffffff) throw Error('over 4 GB');
  return [type, index(base), new Uint8Array([...u32(size + 8), ...ascii('mdat')]), ...data];
}
const api = { collect, write };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRMp4 = api;
})(typeof self !== 'undefined' ? self : this);
