// @ts-check
// 匯入字幕：讀 SRT 檔、對到錄音的時間，以及加入前確認聲道、起點與音檔的面板；同一份轉錄的 TXT 另外給講者編號。
// 句子由 editor.js 加進逐字稿。可在 Node 載入。
// Subtitles read in: the SRT file, its place in the recording, and the panel where channel, date and audio file are seen together
// before anything is added; the TXT of the same transcription adds the numbers of the speakers. The lines enter the transcript
// through editor.js. Loads in Node.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && !!module.exports;
/** @type {typeof import('./case_file.js')} */
const CASE_FILE = inNode ? require('./case_file.js') : root.VDRCaseFile;
/** @type {typeof import('./review_state.js')} */
const STATE = inNode ? require('./review_state.js') : root.ReviewState;
/** @type {typeof import('./speakers.js')} */
const SPEAKERS = inNode ? require('./speakers.js') : root.VDRSpeakers;
/** @type {typeof VDRI18n} */
const I18N = inNode ? (require('./i18n_editor.js'), require('./i18n.js')) : root.VDRI18n;
const tr = (/** @type {string} */ key, params = {}) => I18N.t('editor.' + key, params);
/** @typedef {{ s: number, e: number, text: string, no: string | null }} Subtitle start and end in seconds of the audio file; `no` its number in the file */
/** A reason the page can write in any language. @param {string} key @param {Record<string, any>} [params] @param {Record<string, string>} [paramKeys] parameters that are texts themselves */
const editorError = (key, params, paramKeys) => I18N.error('editor.' + key, params, paramKeys);
/** Seconds as a date, to the nearest millisecond: a second with a fraction is seldom exact, and a date only cuts off. @param {number} seconds */
const isoAt = seconds => new Date(Math.round(seconds * 1000)).toISOString();

// ---------- the file ----------
/** The whole file is read before anything is changed. Its times count from the start of the audio that was transcribed, not from the review period. @param {any} text @returns {Subtitle[]} */
function parseSrt(text) {
  if (typeof text !== 'string' || text.length > 20000000 || text.includes('\u0000')) throw editorError('srtInvalid');
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!input) throw editorError('srtEmpty');
  const blocks = input.split(/\n(?:[ \t]*\n)+/);
  if (blocks.length > 200000) throw editorError('srtTooMany');
  return blocks.map((block, i) => {
    const number = i + 1, lines = block.trim().split('\n'), k = lines.findIndex(l => l.includes('-->')), first = lines[0].trim();
    if (k < 0 || k > 1 || k === 1 && (!/^\d+$/.test(first) || first.length > 1000)) throw editorError('srtBlockInvalid', { number });
    const m = /^\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*$/.exec(lines[k]);
    if (!m) throw editorError('srtTimeFormat', { number });
    const g = m.slice(1).map(Number), s = g[0] * 3600 + g[1] * 60 + g[2] + Number(m[4].padEnd(3, '0')) / 1000,
      e = g[4] * 3600 + g[5] * 60 + g[6] + Number(m[8].padEnd(3, '0')) / 1000;
    // A zero-length entry (end = start) is common in AI transcripts: it is kept and flagged for timing review on
    // import. A minute or second above 59, an end before the start, or an absurd time still stops the import.
    const reason = [1, 2, 5, 6].some(n => g[n] > 59) ? 'srtReasonSixty' : !Number.isFinite(s) || !Number.isFinite(e) || e > 3155760000 ? 'srtReasonRange' : e < s ? 'srtReasonReversed' : null;
    if (reason) throw editorError('srtTimeInvalid', { number, line: lines[k].trim().slice(0, 80), reason: tr(reason) }, { reason: 'editor.' + reason });
    const body = lines.slice(k + 1).join('\n').trim();
    // An arrow inside a text ("270 --> 280") is text; a line that begins like a time is the next entry, without the empty line before it.
    if (/^[^\S\r\n\u2028\u2029]*\d+:\d{2}:\d{2}.*-->/m.test(body) || body.length > 1000000) throw editorError('srtBodyInvalid', { number });
    return { s, e, text: body, no: k === 1 ? first : null };
  });
}
/** What older programs write in each language. In English none is taken: a sign that cannot be read stays visible as such. @type {Record<string, string>} */
const OLD_ENCODING = { 'zh-TW': 'big5', 'zh-CN': 'gb18030', ja: 'shift_jis' };
/** Its text: by its mark (Windows calls UTF-16 Unicode), else UTF-8, else the older encoding of the language of the page. @param {ArrayBuffer} data @returns {string} */
function textOf(data) {
  const bytes = new Uint8Array(data), marked = { 0xFFFE: 'utf-16le', 0xFEFF: 'utf-16be', 0xEFBB: 'utf-8' }[bytes[0] << 8 | bytes[1]];
  if (marked) return new TextDecoder(marked).decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* damaged, or in an older encoding */ }
  const text = new TextDecoder('utf-8').decode(bytes), old = OLD_ENCODING[I18N.getLocale()];
  // In a damaged file most of the letters can still be read.
  let read = 0, lost = 0;
  for (const c of text) if (c === '\uFFFD') lost++; else if (c > '\u007F') read++;
  return old && lost > read ? new TextDecoder(old).decode(bytes) : text;
}
/**
 * The subtitles of an SRT, or the lines of a TXT with who says them: only the first has arrows. The hash is that of the bytes as they
 * are, with their mark and line ends: a text written out again would be another file. @param {any} file
 */
async function readSrtFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function' || file.size > 20000000) throw editorError('srtInvalid');
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 20000000) throw editorError('srtInvalid');
  const sha256 = await (inNode ? require('./project.js') : root.VDRProject).sha256(bytes), text = textOf(bytes);
  if (!/\.txt$/i.test(file.name || '') || text.includes('-->')) return { got: parseSrt(text), srt_sha256: sha256, srt_bytes: bytes.byteLength };
  return { said: SPEAKERS.parse(text), sha256, bytes: bytes.byteLength };
}

// ---------- its place in the recording ----------
/** So many seconds may the last line end after the sound: a program that writes whole seconds rounds up by as much. */
const ROUNDED = 0.5;
/** Whether these parts make a real date and time. @param {number[]} parts year, month, day, hour, minute, second @param {number} t */
function isDate([y, mo, d, h, mi, se], t) {
  const v = new Date(t);
  return y >= 100 && Number.isFinite(t) && v.getUTCFullYear() === y && v.getUTCMonth() === mo - 1 && v.getUTCDate() === d && h <= 23 && mi <= 59 && se <= 59;
}
/** @param {any} value @param {string} labelKey what the time is, for the message */
function receiptUtc(value, labelKey) {
  const label = tr(labelKey), paramKeys = { label: 'editor.' + labelKey };
  if (typeof value !== 'string') throw editorError('utcRequired', { label }, paramKeys);
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!m) throw editorError('utcZRequired', { label }, paramKeys);
  const t = Date.parse(value);
  if (!isDate(m.slice(1, 7).map(Number), t)) throw editorError('utcInvalid', { label }, paramKeys);
  return t / 1000;
}
/** @typedef {{ sample_rate: number, output_samples: number, intervals: [number, number][] }} TimeMap */
/** The same sound at different places in the source can have the same WAV hash. Include its whole time map in the name. @param {any} data */
function compactName(data) {
  const { sample_rate, output_samples, intervals } = data.time_map;
  const { Sha256 } = inNode ? require('./project.js') : root.VDRProject;
  const sha = new Sha256();
  sha.update(new TextEncoder().encode(JSON.stringify([data.recording_id, data.channel, data.source_start_utc, data.source_end_utc,
    data.audio_sha256, sample_rate, output_samples, intervals])));
  return 'VDR-ASR_' + data.channel + '_' + sha.hex().slice(0, 16) + '.wav';
}
/** The exported stem can have a prefix, language code or extra extension added by the transcriber. @param {string} file */
const compactStem = file => /VDR-ASR_([ACMV][1-9]\d?)_[a-f0-9]{16,}/i.exec(file);
/** @param {string} file @param {any} receipt */
function matchesCompact(file, receipt) {
  const compact = compactStem(file);
  return !compact || (receipt?.version === 2 && String(receipt.audio_file).toLowerCase() === compact[0].toLowerCase() + '.wav');
}
/** Each interval contributes exactly its own sample count, with no padding between intervals. @param {any} data @returns {TimeMap} */
function validateTimeMap(data) {
  const { sample_rate: rate, output_samples: samples, intervals } = data.time_map || {};
  if (!Number.isSafeInteger(rate) || rate < 8000 || rate > 48000 || !Number.isSafeInteger(samples) || samples <= 0 || samples * 2 + 44 >= 0xffffffff
    || !Array.isArray(intervals) || !intervals.length || intervals.length > 120000) throw editorError('receiptMapInvalid');
  const limit = Math.round((Date.parse(data.source_end_utc) - Date.parse(data.source_start_utc)) / 1000 * rate);
  if (!Number.isSafeInteger(limit)) throw editorError('receiptMapInvalid');
  let last = -1, total = 0;
  for (const pair of intervals) {
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isSafeInteger(pair[0]) || !Number.isSafeInteger(pair[1])
      || pair[0] <= last || pair[1] <= pair[0] || pair[1] > limit) throw editorError('receiptMapInvalid');
    total += pair[1] - pair[0]; last = pair[1];
  }
  if (total !== samples || data.audio_file !== compactName(data)) throw editorError('receiptMapInvalid');
  return { sample_rate: rate, output_samples: samples, intervals };
}
/**
 * The record written beside an exported sound file: which part of which channel it holds, in the recorder's own time.
 * @param {any} data @param {string} recordingId @param {string[]} channels @param {any} same other names of this recording: `keptAs`, and `contentId` of its files
 */
function validateTranscriptionReceipt(data, recordingId, channels, same = null) {
  const object = (/** @type {any} */ v) => v && typeof v === 'object' && !Array.isArray(v), hash = /^[a-f0-9]{64}$/i;
  if (!object(data) || data.kind !== 'vdr-transcription-export' || ![1, 2].includes(data.version)) throw editorError('receiptUnsupported');
  if (typeof data.recording_id !== 'string' || (data.content_id_version != null && typeof data.content_id !== 'string')
    || !CASE_FILE.matchesRecording(data, recordingId, same)) throw editorError('receiptForeign');
  if (typeof data.channel !== 'string' || !/^[ACMV][1-9][0-9]?$/.test(data.channel) || !Array.isArray(channels) || !channels.includes(data.channel)) throw editorError('receiptChannelMissing');
  const start = receiptUtc(data.source_start_utc, 'sourceStart'), end = receiptUtc(data.source_end_utc, 'sourceEnd');
  if (end <= start) throw editorError('receiptRangeInvalid');
  if (!Number.isFinite(data.display_tz_hours) || Math.abs(data.display_tz_hours) > 14) throw editorError('receiptZoneInvalid');
  const correction = data.time_correction;
  if (!object(correction) || !Number.isFinite(correction.offset_s) || Math.abs(correction.offset_s) > 3600 || typeof correction.basis !== 'string'
    || correction.basis.length > 10000 || correction.basis.includes('\u0000') || correction.offset_s && !correction.basis.trim()) throw editorError('receiptCorrectionInvalid');
  if (data.corrected_start_utc != null && Math.abs(receiptUtc(data.corrected_start_utc, 'correctedStart') - start - correction.offset_s) > 0.001) throw editorError('receiptCorrectionMismatch');
  if (typeof data.audio_file !== 'string' || !data.audio_file.trim() || data.audio_file.length > 1000 || data.audio_file.includes('\u0000')
    || typeof data.audio_sha256 !== 'string' || !hash.test(data.audio_sha256)) throw editorError('receiptAudioMissing');
  const receipt = { kind: data.kind, version: data.version, recording_id: recordingId.toLowerCase(), channel: data.channel,
    source_start_utc: isoAt(start), source_end_utc: isoAt(end),
    display_tz_hours: data.display_tz_hours, corrected_start_utc: isoAt(start + correction.offset_s),
    time_correction: { offset_s: correction.offset_s, basis: correction.basis }, audio_file: data.audio_file, audio_sha256: data.audio_sha256.toLowerCase() };
  if (data.version === 1) {
    if ('time_map' in data || compactStem(data.audio_file)) throw editorError('receiptMapInvalid');
    return receipt;
  }
  // Keep exactly the fields used in the name, including the original folder id when the recording has moved.
  return { ...receipt, recording_id: data.recording_id, source_start_utc: data.source_start_utc, source_end_utc: data.source_end_utc,
    audio_sha256: data.audio_sha256, ...(data.content_id_version === 2 ? CASE_FILE.contentBinding(data.content_id) : {}), time_map: validateTimeMap(data) };
}
/** Position of the WAV's first sample, which can be later than the start of the selected range. @param {any} receipt */
function audioStart(receipt) {
  const map = receipt.time_map;
  return Date.parse(receipt.source_start_utc) / 1000 + (map ? map.intervals[0][0] / map.sample_rate : 0);
}
/** The last sample can end between two SRT milliseconds. @param {TimeMap} map */
const endMillis = map => Math.ceil(map.output_samples * 1000 / map.sample_rate);
/** Restore SRT times to seconds from the selected source start. Cues can overlap or arrive out of order.
 * @param {{ s: number, e: number }[]} got @param {TimeMap} map */
function restoreTimes(got, map) {
  const { sample_rate: rate, output_samples: samples, intervals } = map;
  let total = 0;
  const ends = intervals.map(([a, b]) => total += b - a);
  // Compare cuts at SRT precision, but restore the exact sample at a matching millisecond.
  const cuts = ends.slice(0, -1).map(n => Math.round(n * 1000 / rate)), lastMs = endMillis(map);
  function point(/** @type {number} */ seconds, /** @type {boolean} */ start) {
    const ms = Math.round(seconds * 1000);
    if (ms > lastMs) throw editorError('srtExceedsAudio');
    // An end belongs before the first matching cut, a start after the last (even if cuts round to the same ms).
    let lo = 0, hi = cuts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cuts[mid] < ms || (start && cuts[mid] === ms)) lo = mid + 1; else hi = mid;
    }
    const edge = start ? lo - 1 : lo;
    const sample = cuts[edge] === ms ? ends[edge] : Math.min(samples, ms * rate / 1000);
    return { index: lo, time: (intervals[lo][1] - ends[lo] + sample) / rate };
  }
  return got.map(c => {
    const first = point(c.s, true), last = c.s === c.e ? first : point(c.e, false);
    return { s: first.time, e: last.time, join: first.index !== last.index };
  });
}
/**
 * The times in mapped are relative to the selected source range. Add shift for seconds from the start of the review.
 * @param {{ s: number, e: number }[]} got @param {any} options
 */
function srtAlignment(got, options) {
  const o = options || {};
  if (!Array.isArray(got) || !got.length || got.some(c => !Number.isFinite(c.s) || !Number.isFinite(c.e) || c.s < 0 || c.e < c.s)) throw editorError('subtitleRangeInvalid');
  const offset = o.offsetSeconds == null ? 0 : o.offsetSeconds;
  if (!Number.isFinite(o.t0) || !Number.isFinite(offset) || Math.abs(offset) > 3600 || !Number.isFinite(o.displayTzHours) || Math.abs(o.displayTzHours) > 14
    || !Array.isArray(o.channels) || !o.channels.includes(o.channel)) throw editorError('recordingSettingsInvalid');
  if (!matchesCompact(o.file || '', o.receipt)) throw editorError('srtMapRequired');
  let zero, receipt = null, mapped = /** @type {{ s: number, e: number, join?: boolean }[]} */ (got);
  if (o.receipt) {
    // Its time is the recorder's own: the correction of the clock is never added to it.
    receipt = validateTranscriptionReceipt(o.receipt, o.recordingId, o.channels, o.same);
    if (receipt.channel !== o.channel) throw editorError('receiptChannelMismatch');
    zero = Date.parse(receipt.source_start_utc) / 1000;
    const length = (Date.parse(receipt.source_end_utc) - Date.parse(receipt.source_start_utc)) / 1000;
    if ('time_map' in receipt) mapped = restoreTimes(got, receipt.time_map);
    else if (got.some(c => c.e > length + ROUNDED)) throw editorError('srtExceedsAudio');
  } else {
    // datetime-local writes an exact minute as YYYY-MM-DDTHH:mm even when
    // step permits milliseconds. Only seconds may be left out; never the date.
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(String(o.localStart || '').trim());
    if (!m) throw editorError('localStartRequired');
    const parts = m.slice(1, 7).map(x => Number(x || 0)), [y, mo, d, h, mi, se] = parts, t = Date.UTC(y, mo - 1, d, h, mi, se, +(m[7] || '0').padEnd(3, '0'));
    if (!isDate(parts, t)) throw editorError('localStartInvalid');
    zero = t / 1000 - o.displayTzHours * 3600 - offset;
  }
  const shift = zero - o.t0;
  const start = mapped.reduce((n, c) => Math.min(n, c.s), Infinity) + shift, end = mapped.reduce((n, c) => Math.max(n, c.e), -Infinity) + shift;
  if (Math.abs(start) > 3155760000 || Math.abs(end) > 3155760000) throw editorError('alignmentOutOfRange');
  return { shift, zero_utc: isoAt(receipt ? audioStart(receipt) : zero), receipt, mapped, start, end };
}
/**
 * The parts of a pending line that were actually in the transcription WAV, in seconds of the open recording.
 * The case can have moved to another folder or period, and its history can have lost the receipt. Offer only
 * ordinary playback unless the same WAV and SRT range still account for both endpoints.
 * @param {any} cue
 * @param {{receipts: any[], recordingId: string, channels: string[], channel: string, same?: any, t0: number, duration: number}} options
 * @returns {[number, number][]}
 */
function joinedParts(cue, options) {
  if (cue?.timing_review?.reason !== 'srt_join' || cue.srt_source?.method !== 'compact_receipt' || !Array.isArray(options?.receipts)) return [];
  const { srt_source: source, srt_range: range, start, end } = cue;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(options.duration) || end <= start || STATE.leavesRecording(start, end, options.duration)
    || !Array.isArray(range) || range.length !== 2 || range.some(t => !Number.isFinite(t) || Math.abs(Math.round(t * 1000) / 1000 - t) > 1e-9)) return [];
  const receipt = options.receipts.find(r => r?.version === 2 && r.channel === options.channel
    && r.audio_file === source.audio_file && r.audio_sha256 === source.audio_sha256);
  if (!receipt) return [];
  try {
    // Use precisely the same cut rounding, recording identity and uncorrected clock as the original import.
    const a = srtAlignment([{ s: range[0], e: range[1] }], { ...options, receipt, file: source.file, displayTzHours: receipt.display_tz_hours });
    if (!a.mapped[0].join || !a.receipt || !('time_map' in a.receipt) || (source.zero_source_utc != null && source.zero_source_utc !== a.zero_utc)
      || Math.abs(a.start - start) > 0.000001 || Math.abs(a.end - end) > 0.000001) return [];
    const { intervals, sample_rate } = a.receipt.time_map, parts = /** @type {[number, number][]} */ ([]);
    for (const [first, after] of intervals) {
      const from = Math.max(start, a.shift + first / sample_rate), to = Math.min(end, a.shift + after / sample_rate);
      if (from < to) parts.push([from, to]);
      if (to === end) break;
    }
    return parts.length > 1 ? parts : [];
  } catch { return []; }
}
/** How many of the subtitles lie over a line that is there already. @param {{ s: number, e: number }[]} got @param {{ start: number, end: number }[]} existing @param {number} shift */
function countSrtOverlaps(got, existing, shift) {
  const ranges = /** @type {[number, number][]} */ ([]);
  for (const [start, end] of existing.map(c => [c.start, c.end]).sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end); else ranges.push([start, end]);
  }
  return got.filter(c => {
    const start = c.s + shift, end = c.e + shift;
    let lo = 0, hi = ranges.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (ranges[mid][1] <= start) lo = mid + 1; else hi = mid; }
    return lo < ranges.length && ranges[lo][0] < end;
  }).length;
}

// ---------- the panel ----------
/** The channel and the start in a name such as this tool gives to sounds and subtitles, whatever follows it. The time is the one displayed at the export. @param {string} file */
function namedSound(file) {
  const m = /^.*_([ACMV][1-9][0-9]?)_(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d{3})?-\d{14}(?:\d{3})?(?!\d)/.exec(file);
  return m && { channel: m[1], start: `${m[2]}-${m[3]}-${m[4]}T${m[5]}:${m[6]}:${m[7]}.${m[8] || '000'}` };
}
/**
 * It opens under the button that chooses the file: the channel, the sound the subtitles were made of, and what will be added.
 * @param {object} deps
 * @param {(id: string) => any} deps.$
 * @param {(node: any, say: () => string) => any} deps.write writes a text that follows the language
 * @param {{ id: string, same: any, confirmLayout?: (() => boolean) | null, channels: string[], start: number, zone: number, duration: number | undefined, receipts: () => any, remember?: (receipt: any) => void }} deps.rec
 *   the recording: start of the period in seconds UTC, zone in seconds, and the records of the sound files exported here.
 *   remember stores a validated compact JSON after its lines have been added.
 * @param {{ offset: () => number, basis: () => string, date: (time: number, offset: number) => string }} deps.clock the correction of its clock and what it rests on
 * @param {{ channel: () => string, of: (ch: string) => any[], add: (ch: string, lines: any[]) => void, speakers: (ch: string, changes: Map<number, any>) => void }} deps.lines
 *   the transcript; `add` changes all or, with an error, nothing; `speakers` gives lines that are there what a TXT says of them, by their id
 */
function create({ $, write, rec, clock, lines }) {
  const panel = /** @type {any} */ (document.createElement('section'));
  panel.id = 'srtImportPanel'; panel.hidden = true; panel.className = 'panel-sheet';
  /** @param {string} tag @param {string} [id] @param {(() => string) | null} [say] @param {any} [parent] @returns {any} */
  const make = (tag, id, say, parent = panel) => {
    const n = document.createElement(tag);
    if (id) n.id = id;
    if (say) write(n, say);
    parent.appendChild(n); return n;
  };
  /** A row of the panel: its words, and the place of the field. @param {() => string} say @param {string} [id] */
  const row = (say, id) => { const label = make('label', id); make('span', '', say, label); return { label, place: make('span', '', null, label) }; };
  const title = make('h3', 'srtImportTitle');
  const channel = make('select', 'srtImportChannel', null, row(() => I18N.t('ui.channel')).place);
  for (const ch of rec.channels) { const o = make('option', '', null, channel); o.value = o.textContent = ch; }
  const origin = make('select', 'srtImportOrigin', null, row(() => tr('srtOriginLabel')).place);
  // Asked only for a sound that is not among those exported here: its start, or the record that was exported with it.
  const start = row(() => tr('srtManualLabel'), 'srtManualRow'), typed = make('input', 'srtLocalStart', null, start.place);
  typed.type = 'datetime-local'; typed.step = '0.001'; make('span', '', null, start.place).textContent = ' UTC' + (rec.zone >= 0 ? '+' : '') + rec.zone / 3600;
  const receipt = row(() => tr('srtReceiptLabel'), 'srtReceiptRow'), receiptFile = make('input', 'srtReceiptFile', null, receipt.place);
  receiptFile.type = 'file'; receiptFile.accept = '.json,application/json';
  // The numbers of the speakers are in the TXT of the same transcription only: chosen with the SRT, or here.
  const txt = row(() => tr('srtSpeakersLabel')), txtPick = make('button', 'srtSpeakersPick', () => tr('srtSpeakersPick'), txt.place), txtFile = make('input', 'srtSpeakersFile', null, txt.place);
  const txtText = make('span', 'srtSpeakersText', null, txt.place);
  txtPick.type = 'button'; txtPick.onclick = () => txtFile.click(); txtFile.type = 'file'; txtFile.accept = '.txt'; txtFile.hidden = true;
  const limited = make('label', 'srtWithinRow'), within = make('input', 'srtWithin', null, limited);
  within.type = 'checkbox'; limited.hidden = true;
  const limitText = make('span', 'srtWithinText', null, limited);
  const preview = make('p', 'srtImportPreview'), problem = make('p', 'srtImportError');
  problem.setAttribute?.('role', 'alert');
  const buttons = make('div'), apply = make('button', 'srtImportApply', () => tr('srtApply', { channel: channel.value }), buttons), cancel = make('button', 'srtImportCancel', () => I18N.t('common.cancel'), buttons);
  buttons.className = 'bar'; apply.type = cancel.type = 'button'; apply.className = 'pbtn';
  $('imSrtBtn').insertAdjacentElement('afterend', panel);

  /** The file being looked at; `who`: the speaker of each subtitle in the TXT `speakers`. @type {{ file: string, got: Subtitle[], srt_sha256: string, srt_bytes: number, who?: Map<Subtitle, string>, speakers?: any } | null} */
  let pending = null;
  // Records that fit the channel, the newest first, and those chosen as a file. An answer overtaken by another file is left alone.
  let choices = /** @type {any[]} */ ([]), attached = /** @type {any[]} */ ([]), reading = 0, readingReceipt = 0;
  const choiceText = (/** @type {any} */ r) => tr('receiptOption', { file: r.audio_file, time: isoAt(audioStart(r) + clock.offset() + rec.zone).replace('T', ' ').slice(0, 23) });
  const chosen = () => { const m = /^receipt:(\d+)$/.exec(origin.value); return m ? choices[+m[1]] || null : null; };
  const same = (/** @type {any} */ a, /** @type {any} */ b) => a.version === b.version && (a.version === 2 ? a.audio_file === b.audio_file
    : a.channel === b.channel && a.audio_sha256 === b.audio_sha256 && a.source_start_utc === b.source_start_utc);
  const stem = (/** @type {string} */ name) => String(name).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').toLowerCase();
  const compact = () => compactStem(pending?.file || '');
  const hasCompact = () => choices.some(r => r.version === 2);
  const otherAudio = () => tr(compact() ? 'srtChooseMap' : hasCompact() ? 'srtUncutAudio' : 'manualOrigin');
  /** The records of sounds of this recording, the newest first. */
  function records() {
    const made = rec.receipts(), all = /** @type {any[]} */ ([]);
    for (const value of [...Array.isArray(made) ? made : [], ...attached]) {
      try {
        if (!matchesCompact(pending?.file || '', value)) continue;
        const r = validateTranscriptionReceipt(value, rec.id, rec.channels, rec.same);
        if (!all.some(p => same(p, r))) all.push(r);
      } catch (_) { /* Records of another recording or an older kind are never offered. */ }
    }
    return all.reverse();
  }
  /** The sound that the file is named after, perhaps with something added on either side: the longest name in it. @param {any[]} among */
  function namesake(among) {
    const file = stem(pending?.file || ''), inside = (/** @type {string} */ name) => { const i = file.lastIndexOf(name); return !!name && i >= 0 && !/^\d/.test(file.slice(i + name.length)); };
    return among.filter(r => inside(stem(r.audio_file))).sort((a, b) => stem(b.audio_file).length - stem(a.audio_file).length)[0];
  }
  /** What the name of the file says, when it is about a channel of this recording. */
  const told = () => { const t = pending && namedSound(pending.file); return t && rec.channels.includes(t.channel) ? t : null; };
  // Some transcribers timestamp words through the padding after the last sample. Keep
  // whole cues only, and only when asked. Never extrapolate or shorten a final line.
  function selection() {
    const all = pending?.got || [], map = chosen()?.time_map;
    if (!map) return { got: all, omitted: 0 };
    const limit = endMillis(map);
    const got = all.filter(c => Math.round(c.e * 1000) <= limit);
    return { got, omitted: all.length - got.length };
  }
  function alignment({ got, omitted } = selection()) {
    if (!pending) throw editorError('srtSelectFirst');
    if (origin.value === 'choose') throw editorError('srtUnknownAudio');
    if (origin.value !== 'manual' && !chosen()) throw editorError('receiptReselect');
    if (omitted && (!got.length || !within.checked)) throw editorError('srtExceedsAudio');
    const aligned = srtAlignment(got, { file: pending.file, receipt: chosen(), recordingId: rec.id, same: rec.same, channels: rec.channels, channel: channel.value,
      t0: rec.start, displayTzHours: rec.zone / 3600, offsetSeconds: clock.offset(), localStart: typed.value });
    return { ...aligned, got, omitted };
  }
  /** What is kept of a TXT, beside the file of its subtitles. @param {any} t */
  const textSource = t => ({ file: t.file, sha256: t.sha256, bytes: t.bytes, imported_at_utc: new Date().toISOString() });
  const numbered = (/** @type {number} */ number) => tr('speakerNumber', { number });
  /** The lines of a TXT that tells its speakers apart. @param {any} t */
  function saidIn(t) {
    if (!t.said?.some((/** @type {any} */ x) => x.who)) throw editorError('srtSpeakersNone');
    return t.said;
  }
  /** The speakers of a TXT, for the subtitles of the same transcription. @param {any} t */
  function attach(t) {
    if (!pending) return;
    const { got } = pending, found = SPEAKERS.fit(saidIn(t), got);
    if (!found) throw editorError('srtSpeakersOther');
    pending.who = new Map(got.map((c, i) => [c, found[i]?.who || ''])); pending.speakers = textSource(t);
    write(txtText, () => t.file);
  }
  const notTaken = (/** @type {string} */ file, /** @type {any} */ error) => write(txtText, () => tr('markLine', { hint: file, line: I18N.errorText(error) }));
  /** A TXT by itself is for subtitles read in before. A line that has a speaker already keeps that one. @param {any} t */
  function addSpeakers(t) {
    const said = saidIn(t);
    let best = /** @type {{ ch: string, cues: any[], who: string[], n: number } | null} */ (null);
    for (const ch of rec.channels) {
      const files = new Map();
      for (const c of lines.of(ch)) if (c.srt_source && Array.isArray(c.srt_range)) {
        const file = c.srt_source.srt_sha256 || c.srt_source;
        if (!files.has(file)) files.set(file, []);
        files.get(file).push(c);
      }
      for (const cues of files.values()) {
        const who = SPEAKERS.fit(said, cues.map((/** @type {any} */ c) => ({ s: c.srt_range[0], text: String(c.orig || '') })))?.map(x => x?.who || ''), n = who?.filter(Boolean).length || 0;
        if (who && n > (best?.n || 0)) best = { ch, cues, who, n };
      }
    }
    if (!best) throw editorError('srtSpeakersAlone');
    const { ch, cues, who } = best, own = new Set(cues), speakers = textSource(t), sources = new Map(), changes = new Map();
    const named = SPEAKERS.names(who, ch, numbered, new Set(lines.of(ch).filter(c => !own.has(c)).map(c => c.srt_speaker_group)));
    cues.forEach((c, i) => {
      const by = named.get(who[i]), source = c.srt_source;
      if (!by || c.srt_speaker != null) return;
      if (!sources.has(source)) sources.set(source, { ...source, speakers });
      changes.set(c.id, { srt_source: sources.get(source), ...(c.spk ? { srt_speaker: by.srt_speaker } : by) });
    });
    if (!changes.size) throw editorError('srtSpeakersThere');
    lines.speakers(ch, changes); closeMenu();
  }
  function closeMenu() { panel.hidden = true; panel.closest?.('details')?.removeAttribute('open'); }
  function refuse(/** @type {() => string} */ say) { write(problem, say); apply.disabled = true; }
  function show() {
    write(problem, () => ''); write(apply, () => tr('srtApply', { channel: channel.value }));
    receipt.label.hidden = origin.value !== 'manual' && origin.value !== 'choose';
    start.label.hidden = typed.disabled = origin.value !== 'manual' || !!compact();
    const part = selection();
    limited.hidden = !part.omitted || !part.got.length;
    if (!limited.hidden) write(limitText, () => tr('srtWithin', { count: part.got.length, omitted: part.omitted }));
    try {
      const a = alignment(part), got = a.got, ch = channel.value, count = got.length, had = lines.of(ch), present = had.length;
      const overlaps = countSrtOverlaps(a.mapped, had, a.shift), outside = a.mapped.filter(c => STATE.leavesRecording(c.s + a.shift, c.e + a.shift, rec.duration || Infinity)).length;
      const zero = got.filter(c => c.e === c.s).length, joins = a.mapped.filter(c => c.join).length;
      // As the subtitles of this tool end: 〔聽不清楚〕, [Unclear].
      const mark = got.map(c => /(?:〔[^〔〕]+〕|\[[^\[\]]+\])\s*$/.exec(c.text)?.[0].trim()).find(Boolean);
      const who = got.map(c => pending?.who?.get(c)).filter(Boolean);
      const [from, to] = [a.start, a.end].map(t => clock.date(t, clock.offset()).slice(0, 19));
      write(preview, () => tr('srtPreviewRange', { count, start: from, end: from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : to })
        + (who.length ? tr('srtSpeakersFound', { count: who.length, speakers: new Set(who).size }) : '')
        + (present ? tr('srtExisting', { channel: ch, count: present }) : '') + (overlaps ? tr('srtOverlaps', { overlaps }) : '') + (outside ? tr('srtOutside', { count: outside }) : '')
        + (joins ? tr('srtPreviewJoin', { count: joins }) : '') + (zero ? tr('srtPreviewZero', { count: zero }) : '') + (mark ? tr('srtMarks', { mark }) : ''));
      apply.disabled = false;
    } catch (e) { write(preview, () => ''); refuse(() => I18N.errorText(e)); }
  }
  /** Lists the sounds of the channel to choose from. @param {any} preferred a record just chosen as a file */
  function refresh(preferred = null, all = records()) {
    within.checked = false;
    choices = all.filter(r => r.channel === channel.value); origin.innerHTML = '';
    const wanted = preferred || namesake(choices);
    let index = wanted ? choices.findIndex(r => same(r, wanted)) : -1;
    // A renamed SRT could belong to either kind of WAV. Ask which one instead of guessing by length or date.
    const ask = index < 0 && hasCompact();
    const options = choices.map((r, i) => ['receipt:' + i, choiceText(r)]);
    if (ask) { options.unshift(['choose', tr('srtChooseAudio')]); typed.value = ''; }
    options.push(['manual', otherAudio()]);
    for (const [value, words] of options) { const o = make('option', '', null, origin); o.textContent = words; o.value = value; }
    if (index < 0 && !ask && choices.length && pending && told()?.channel !== channel.value) {
      const end = pending.got.reduce((n, c) => Math.max(n, c.e), 0);
      index = Math.max(0, choices.findIndex(r => (Date.parse(r.source_end_utc) - Date.parse(r.source_start_utc)) / 1000 >= end - ROUNDED));
    }
    origin.value = index >= 0 ? 'receipt:' + index : ask ? 'choose' : 'manual'; show();
  }

  const nameOf = (/** @type {any} */ f) => String(f.name || tr('srtFilename')).slice(0, 1000);
  channel.onchange = () => refresh();
  origin.onchange = () => { within.checked = false; show(); };
  within.onchange = typed.oninput = typed.onchange = show;
  cancel.onclick = () => { reading++; pending = null; panel.hidden = true; };
  $('imSrt').onchange = async (/** @type {any} */ e) => {
    const files = [...e.target.files]; e.target.value = '';
    if (!files.length) return;
    const read = ++reading; pending = null; panel.hidden = true;
    let srt = /** @type {typeof pending} */ (null), said = /** @type {any} */ (null);
    try {
      for (const f of files) {
        const source = await readSrtFile(f), file = nameOf(f);
        if (read !== reading) return;
        if ('said' in source ? said : srt) throw editorError('srtOneAtATime');
        if ('said' in source) said = { file, ...source }; else srt = { file, ...source };
      }
      if (!srt) { addSpeakers(said); return; }
      const { file } = pending = srt; write(title, () => tr('srtTitle', { file })); write(txtText, () => '');
      if (said) try { attach(said); } catch (error) { notTaken(said.file, error); }
      const all = records(), named = namesake(all), channelHint = compact()?.[1].toUpperCase();
      channel.value = named?.channel ?? (channelHint && rec.channels.includes(channelHint) ? channelHint : told()?.channel ?? lines.channel());
      // The time in a name is the one displayed at the export: with a correction of the clock nobody knows whether it was made before or after.
      typed.value = !clock.offset() && told()?.start || isoAt(rec.start + rec.zone + clock.offset()).slice(0, 23); panel.hidden = false;
      refresh(named, all); panel.scrollIntoView({ block: 'nearest' });
    } catch (error) { if (read === reading) alert(said && !srt ? I18N.errorText(error) : tr('srtNotImported', { message: I18N.errorText(error) })); }
  };
  txtFile.onchange = async (/** @type {any} */ e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !pending) return;
    const read = reading, file = nameOf(f);
    pending.who = pending.speakers = undefined;
    try {
      const source = await readSrtFile(f);
      if (read !== reading) return;
      attach({ file, ...source });
    } catch (error) { if (read === reading) notTaken(file, error); }
    if (read === reading && pending) show();
  };
  receiptFile.onchange = async (/** @type {any} */ e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !pending) return;
    const read = reading, readReceipt = ++readingReceipt; apply.disabled = true;
    try {
      if (f.size > 8000000) throw editorError('receiptTooLarge', { size: 8 });
      const text = (await f.text()).replace(/^\uFEFF/, '');
      if (read !== reading || readReceipt !== readingReceipt || !pending) return;
      const size = Math.max(f.size || 0, text.length);
      if (size > 8000000) throw editorError('receiptTooLarge', { size: 8 });
      let data; try { data = JSON.parse(text); } catch (_) { throw editorError('receiptUnsupported'); }
      if (data?.version === 1 && size > 1000000) throw editorError('receiptTooLarge', { size: 1 });
      const r = validateTranscriptionReceipt(data, rec.id, rec.channels, rec.same);
      if (!matchesCompact(pending.file, r)) throw editorError('srtMapRequired');
      if (data.content_id_version == null && rec.confirmLayout && !rec.confirmLayout()) { refresh(); return; }
      // The record says of which channel its sound is.
      attached.push(r); channel.value = r.channel; refresh(r);
    } catch (error) { if (read === reading && readReceipt === readingReceipt) refuse(() => compact() ? I18N.errorText(error) : tr('receiptNotUsed', { message: I18N.errorText(error) })); }
  };
  apply.onclick = () => {
    let remember;
    try {
      const a = alignment(), got = a.got, { file, srt_sha256, srt_bytes, who, speakers } = /** @type {NonNullable<typeof pending>} */ (pending), ch = channel.value, overlaps = countSrtOverlaps(a.mapped, lines.of(ch), a.shift);
      // The same subtitles read in twice, most of the time.
      if (overlaps && !confirm(tr('srtAppendConfirm', { channel: ch, overlaps, count: got.length }))) return;
      const method = a.receipt?.version === 2 ? 'compact_receipt' : a.receipt ? 'export_receipt' : 'manual_local_time';
      const source = /** @type {any} */ ({ file, srt_sha256, srt_bytes, imported_at_utc: new Date().toISOString(), method, zero_source_utc: a.zero_utc,
        display_tz_hours: rec.zone / 3600, import_time_correction: { offset_s: clock.offset(), basis: clock.basis() } });
      if (a.omitted) source.omitted_past_end = a.omitted;
      if (a.receipt) { source.audio_file = a.receipt.audio_file; source.audio_sha256 = a.receipt.audio_sha256; }
      if (speakers) source.speakers = speakers;
      const named = SPEAKERS.names(got.map(c => who?.get(c) || ''), ch, numbered, new Set(lines.of(ch).map(c => c.srt_speaker_group)));
      lines.add(ch, got.map((c, i) => {
        const mapped = a.mapped[i], from = mapped.s + a.shift, to = mapped.e + a.shift;
        const line = { start: from, end: to, spk: '', text: c.text, orig: c.text, origNo: c.no, st: 0, ovl: false, srt_source: source, srt_range: [c.s, c.e], ...named.get(who?.get(c) || '') };
        // A join does not say where to split the words. Keep the whole line and ask for a timing check.
        if (mapped.join) return { ...line, timing_review: { reason: 'srt_join', original_start: from, original_end: to, origin_t0_utc: isoAt(rec.start) } };
        // Same rule as legacy zero-length entries: a 0.1 s placeholder that must be adjusted before review.
        return c.e !== c.s ? line : { ...line, end: from + 0.1, timing_review: { reason: 'srt_zero_duration', original_start: from, original_end: from, placeholder_seconds: 0.1, origin_t0_utc: isoAt(rec.start) } };
      }));
      if (a.receipt?.version === 2 && rec.remember) remember = attached.find(r => same(r, a.receipt));
      pending = null; closeMenu();
    } catch (error) { refuse(() => tr('srtPending', { message: I18N.errorText(error) })); return; }
    if (remember) {
      rec.remember(remember);
      attached = attached.filter(r => !same(r, remember));
    }
  };
  // Refresh the labels in place. The export history may have changed while this panel was open.
  function refreshLanguage() {
    for (const option of origin.children) {
      const m = /^receipt:(\d+)$/.exec(option.value);
      if (option.value === 'choose') option.textContent = tr('srtChooseAudio');
      else if (option.value === 'manual') option.textContent = otherAudio(); else if (m && choices[+m[1]]) option.textContent = choiceText(choices[+m[1]]);
    }
  }
  return {
    /** The clock was corrected by so many seconds more: a start written by hand stays the same moment of the recording. @param {number} seconds */
    clockMoved(seconds) {
      if (!pending) return;
      const at = Date.parse(typed.value + 'Z');
      if (Number.isFinite(at)) typed.value = isoAt(at / 1000 + seconds).slice(0, 23);
      refreshLanguage(); show();
    },
    refreshLanguage,
  };
}
const api = { create, namedSound, compactName, parseSrt, readSrtFile, validateTranscriptionReceipt, srtAlignment, joinedParts, countSrtOverlaps };
if (inNode) module.exports = api; else root.VDRSrt = api;
})(typeof self !== 'undefined' ? self : this);
