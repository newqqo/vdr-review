'use strict';
// Fixed Node entry point for test_vdr_mp4.py: the MP4 file laid out by mp4.js, read back box by box.
// Invented samples: every byte of a sample is its own number, so a wrong offset shows.
const { write, collect } = require(require('node:path').resolve(__dirname, '../scripts/vdr_review/src/mp4.js'));
const FRAME = 250000, AVCC = Uint8Array.of(1, 100, 0, 40, 255, 225, 0, 0);
/** Taken in one after another, as the encoder gives them out. */
const track = list => { const t = collect(); for (const s of list) t.add(s.data, s.time, s.duration, s.key); return { samples: t.samples, data: t.data() }; };
/** Pictures a quarter of a second apart; `order` is the order they come out of the encoder. */
const pictures = order => ({ width: 1920, height: 1080, config: AVCC,
  ...track(order.map((n, i) => ({ data: new Uint8Array(10 + n).fill(n), time: n * FRAME, duration: FRAME, key: i % 8 === 0 }))) });
/** Sound in packets of 1024 samples at 48 kHz, with times rounded to a microsecond as an encoder gives them. */
const packets = (count, more) => ({ rate: 48000, channels: 2, ...more,
  ...track(Array.from({ length: count }, (_, i) => ({ data: new Uint8Array(5 + i % 3).fill(100 + i % 100), time: Math.round(i * 1024e6 / 48000), duration: Math.round(1024e6 / 48000), key: true }))) });
const HOLD = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl']);
const whole = async parts => Buffer.from(await new Blob(parts).arrayBuffer());
async function read(parts) {
  const file = await whole(parts), top = [], tracks = [];
  const walk = (from, to, track) => {
    for (let at = from; at < to;) {
      const size = file.readUInt32BE(at), type = file.toString('latin1', at + 4, at + 8), body = at + 8;
      if (size < 8 || at + size > to) throw Error('box ' + type + ' does not fit');
      if (from === 0) top.push([type, size]);
      const mine = type === 'trak' ? {} : track;
      if (type === 'trak') tracks.push(mine);
      if (HOLD.has(type)) walk(body, at + size, mine); else if (mine) mine[type] = [body, at + size];
      at += size;
    }
  };
  walk(0, file.length, null);
  const rows = ([at], width) => Array.from({ length: file.readUInt32BE(at + 4) }, (_, i) => Array.from({ length: width }, (_, k) => file.readInt32BE(at + 8 + 4 * (i * width + k))));
  return { size: file.length, top, tracks: tracks.map(t => {
    const sizes = Array.from({ length: file.readUInt32BE(t.stsz[0] + 8) }, (_, i) => file.readUInt32BE(t.stsz[0] + 12 + 4 * i)), groups = rows(t.stsc, 3), starts = rows(t.stco, 1).flat();
    // Follow the tables the way a player does.
    let k = 0, clean = true; const first = [];
    starts.forEach((start, c) => {
      const count = groups.filter(g => g[0] <= c + 1).pop()[1];
      for (let i = 0, at = start; i < count; i++) { const d = file.subarray(at, at + sizes[k]); clean = clean && d.length === sizes[k] && d.every(b => b === d[0]); first.push(d[0]); at += sizes[k++]; }
    });
    const entry = t.stsd[0] + 8;
    return { kind: file.toString('latin1', t.hdlr[0] + 8, t.hdlr[0] + 12), codec: file.toString('latin1', entry + 4, entry + 8), scale: file.readUInt32BE(t.mdhd[0] + 12), length: file.readUInt32BE(t.mdhd[0] + 16),
      chunks: starts.length, used: k, count: sizes.length, clean, first, stts: rows(t.stts, 2), ctts: t.ctts ? rows(t.ctts, 2) : null, keys: t.stss ? rows(t.stss, 1).flat() : null,
      entry: file.subarray(entry, t.stsd[1]).toString('hex') };
  }) };
}
const inOrder = n => Array.from({ length: n }, (_, i) => i);
const cases = {
  async both() {
    const r = await read(write({ video: pictures(inOrder(20)), audio: packets(235, { codec: 'aac', config: Uint8Array.of(0x11, 0x90) }) }));
    const [v, a] = r.tracks;
    return { size: r.size, top: r.top, video: v, audio: { ...a, first: a.first.slice(0, 3), total: a.stts.reduce((n, [c, d]) => n + c * d, 0), steps: a.stts.map(x => x[1]) } };
  },
  // The encoder may send a later picture first, when others are drawn from it.
  async reordered() { const { first, stts, ctts, keys, clean } = (await read(write({ video: pictures([0, 3, 1, 2, 6, 4, 5]) }))).tracks[0]; return { first, stts, ctts, keys, clean }; },
  /** Sums of whole files: a minute and a bit, pictures that change their places across a second, and sound alone at the end. */
  async sums() {
    const sum = async parts => require('node:crypto').createHash('sha256').update(await whole(parts)).digest('hex'), mixed = inOrder(250).map(n => n + [0, 2, -1, -1, 0][n % 5]);
    return [await sum(write({ video: pictures(inOrder(250)), audio: packets(3000, { codec: 'aac', config: Uint8Array.of(0x11, 0x90) }) })), await sum(write({ video: pictures(mixed), audio: packets(3200, { codec: 'opus' }) })), await sum(write({ video: pictures([0]), audio: null }))];
  },
  /** What is taken in lies in one Blob a second, and nothing of it is copied for the file: [Blobs made while taking in, parts of the file cut out of them]. */
  async blobs() {
    const Real = globalThis.Blob, made = [];
    globalThis.Blob = class extends Real { constructor(parts, o) { super(parts, o); made.push(parts.every(p => p instanceof Uint8Array) ? 'bytes' : 'blobs'); } };
    try {
      const video = pictures(inOrder(41)), taken = [...made], parts = write({ video, audio: null });
      return { taken: taken.filter(x => x === 'bytes').length, whole: taken.filter(x => x === 'blobs').length, kinds: parts.map(p => p instanceof Uint8Array ? 'head' : 'blob'), more: made.length - taken.length };
    } finally { globalThis.Blob = Real; }
  },
  async opus() {
    const head = Buffer.concat([Buffer.from('OpusHead'), Buffer.from([1, 2, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0])]);
    const entry = async more => (await read(write({ video: pictures([0]), audio: packets(3, { codec: 'opus', ...more }) }))).tracks[1];
    return { codec: (await entry({})).codec, given: (await entry({ config: new Uint8Array(head) })).entry.slice(-22), none: (await entry({})).entry.slice(-22) };
  },
  /** Rows of the ship's state in the picture: [where each begins, their end], and the size they are drawn in. */
  rows() {
    const text = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../scripts/vdr_review/src/export_video.js'), 'utf8');
    const stateRows = Function(text.slice(text.indexOf('function stateRows('), text.indexOf('/** The smallest radius')) + 'return stateRows;')();
    return { roomy: stateRows([false, true], 1, 720), tight: stateRows(Array.from({ length: 12 }, (_, i) => i === 3 || i === 7), 1, 720), short: stateRows(Array(12).fill(false), 1, 720), mixed: stateRows([false, true, false, false], 1, 260), columns: stateRows([false, false, true, false], 3, 300) };
  },
  /** What stands behind the words where there is only text: in subtitles, and in the video. */
  marks() {
    const { marks } = require('../scripts/vdr_review/src/report.js'), lines = [{ st: 1 }, { st: 1, repOf: 1 }, { st: 1, repetition_review: { by: 'hand' } }, { st: 2, repOf: 1, timing_review: { reason: 'srt_join' } }];
    return [false, true].map(video => lines.map(c => marks({ text: 'port easy', ...c }, video)));
  },
  /** Lines and the piece from 10 to 20 s: whether they are heard in it, and whether some of them lies outside. */
  piece() {
    const { inPiece } = require('../scripts/vdr_review/src/review_state.js'), at = list => list.map(([start, end]) => { const { heard, cut } = inPiece({ start, end }, 10, 20); return [heard, cut]; });
    return { lines: at([[8, 10.05], [9, 10.5], [12, 13], [19.9, 22], [19.5, 22], [9.9, 10.1], [21, 22], [15, 15]]), room: at([[9.85, 12], [18, 20.15], [9.7, 12]]) };
  },
  /** Whether a video has a plot of the ships: [from, to] in seconds, with the own position at 0, 11 and 60 s; that of 11 s was lost at 14 s. */
  plot() {
    const text = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../scripts/vdr_review/src/export_video.js'), 'utf8'), a = text.indexOf('plotted = ') + 10;
    const plotted = Function('ownReports', 'ownAge', 'start', 'end', 'return ' + text.slice(a, text.indexOf(';', a)));
    return [[2, 6], [12, 15], [15, 20], [30, 40], [55, 60], [71, 75], [73, 80]].map(([from, to]) => plotted([{ t: 0 }, { t: 11000, lost: 14000 }, { t: 60000 }], 12500, from * 1000, to * 1000));
  },
  /** The pictures a video takes at 1, 2 and 3 s, while after the first the page sorts its own list by the other clock. */
  async frames() {
    const text = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../scripts/vdr_review/src/export_video.js'), 'utf8'), part = (from, to) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));
    const frames = [1, 2, 3].map(n => ({ n, time: n * 1000, recv: (4 - n) * 1000 })), asked = [], { lastAtOrBefore } = require('../scripts/vdr_review/src/view_util.js');
    const painter = Function('radar', 'lastAtOrBefore', 'VDRI18n', 'createImageBitmap', 'const editor = () => null, ownReports = [], ownAge = 0, queryMs = t => t * 1000;' + part('const WIDTH', '/** What was chosen when')
      + part('function painter(', '  async function run()') + 'return painter;')({ units: [{ img: { parentElement: {} }, frames }], clock: { value: 'time' }, blob: f => asked.push(f.n) }, lastAtOrBefore, { withMessageLocale() {} }, async () => ({ close() {} }));
    const { at } = painter({}, [], 0, 3, 0, {});
    await at(1); frames.sort((a, b) => a.recv - b.recv); await at(2); await at(3);
    return asked;
  },
  async silent() { return (await read(write({ video: pictures([0, 1]), audio: null }))).tracks.length; },
};
Promise.resolve(cases[process.argv[2]]()).then(r => { process.stdout.write(JSON.stringify(r)); }, e => { console.error(e); process.exit(1); });
