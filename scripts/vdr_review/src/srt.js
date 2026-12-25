// @ts-check
// 匯入字幕：讀 SRT 檔、對到錄音的時間，以及加入前確認聲道、起點與音檔的面板。句子由 editor.js 加進逐字稿。可在 Node 載入。
// Subtitles read in: the SRT file, its place in the recording, and the panel where channel, date and audio file are seen together
// before anything is added. The lines enter the transcript through editor.js. Loads in Node.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && !!module.exports;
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
/** Its text: UTF-16 by its mark (Windows calls it Unicode), everything else as the AIS files are read. @param {ArrayBuffer} data @returns {string} */
function textOf(data) {
  const bytes = new Uint8Array(data), mark = bytes[0] << 8 | bytes[1], wide = mark === 0xFFFE ? 'utf-16le' : mark === 0xFEFF ? 'utf-16be' : '';
  return wide ? new TextDecoder(wide).decode(bytes) : (inNode ? require('./gatehouse.js') : root.AISCSV).decodeText(bytes);
}
/** The hash is that of the bytes as they are, with their mark and line ends: a text written out again would be another file. @param {any} file */
async function readSrtFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function' || file.size > 20000000) throw editorError('srtInvalid');
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 20000000) throw editorError('srtInvalid');
  const srt_sha256 = await (inNode ? require('./project.js') : root.VDRProject).sha256(bytes);
  return { got: parseSrt(textOf(bytes)), srt_sha256, srt_bytes: bytes.byteLength };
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
/**
 * The record written beside an exported sound file: which part of which channel it holds, in the recorder's own time.
 * @param {any} data @param {string} recordingId @param {string[]} channels @param {any} same other names of this recording: `keptAs`, and `contentId` of its files
 */
function validateTranscriptionReceipt(data, recordingId, channels, same = null) {
  const object = (/** @type {any} */ v) => v && typeof v === 'object' && !Array.isArray(v), hash = /^[a-f0-9]{64}$/i;
  if (!object(data) || data.kind !== 'vdr-transcription-export' || data.version !== 1) throw editorError('receiptUnsupported');
  if (!hash.test(recordingId || '') || !hash.test(data.recording_id || '') || ![recordingId.toLowerCase(), same?.keptAs].includes(data.recording_id.toLowerCase())
    && !(same?.contentId && data.content_id === same.contentId)) throw editorError('receiptForeign');
  if (typeof data.channel !== 'string' || !/^[ACMV][1-9][0-9]?$/.test(data.channel) || !Array.isArray(channels) || !channels.includes(data.channel)) throw editorError('receiptChannelMissing');
  const start = receiptUtc(data.source_start_utc, 'sourceStart'), end = receiptUtc(data.source_end_utc, 'sourceEnd');
  if (end <= start) throw editorError('receiptRangeInvalid');
  if (!Number.isFinite(data.display_tz_hours) || Math.abs(data.display_tz_hours) > 14) throw editorError('receiptZoneInvalid');
  const correction = data.time_correction;
  if (!object(correction) || !Number.isFinite(correction.offset_s) || Math.abs(correction.offset_s) > 3600 || typeof correction.basis !== 'string'
    || correction.basis.length > 10000 || correction.basis.includes('\u0000') || correction.offset_s && !correction.basis.trim()) throw editorError('receiptCorrectionInvalid');
  if (data.corrected_start_utc != null && Math.abs(receiptUtc(data.corrected_start_utc, 'correctedStart') - start - correction.offset_s) > 0.001) throw editorError('receiptCorrectionMismatch');
  if (typeof data.audio_file !== 'string' || !data.audio_file.trim() || data.audio_file.length > 1000 || data.audio_file.includes('\u0000') || !hash.test(data.audio_sha256 || '')) throw editorError('receiptAudioMissing');
  return { kind: data.kind, version: 1, recording_id: recordingId.toLowerCase(), channel: data.channel,
    source_start_utc: isoAt(start), source_end_utc: isoAt(end),
    display_tz_hours: data.display_tz_hours, corrected_start_utc: isoAt(start + correction.offset_s),
    time_correction: { offset_s: correction.offset_s, basis: correction.basis }, audio_file: data.audio_file, audio_sha256: data.audio_sha256.toLowerCase() };
}
/**
 * How far the times of the file are from the start of the review period: by the record of the sound file, or by the date and time typed for 00:00.
 * @param {{ s: number, e: number }[]} got @param {any} options
 */
function srtAlignment(got, options) {
  const o = options || {};
  if (!Array.isArray(got) || !got.length || got.some(c => !Number.isFinite(c.s) || !Number.isFinite(c.e) || c.s < 0 || c.e < c.s)) throw editorError('subtitleRangeInvalid');
  const offset = o.offsetSeconds == null ? 0 : o.offsetSeconds;
  if (!Number.isFinite(o.t0) || !Number.isFinite(offset) || Math.abs(offset) > 3600 || !Number.isFinite(o.displayTzHours) || Math.abs(o.displayTzHours) > 14
    || !Array.isArray(o.channels) || !o.channels.includes(o.channel)) throw editorError('recordingSettingsInvalid');
  let zero, receipt = null;
  if (o.receipt) {
    // Its time is the recorder's own: the correction of the clock is never added to it.
    receipt = validateTranscriptionReceipt(o.receipt, o.recordingId, o.channels, o.same);
    if (receipt.channel !== o.channel) throw editorError('receiptChannelMismatch');
    zero = Date.parse(receipt.source_start_utc) / 1000;
    const length = (Date.parse(receipt.source_end_utc) - Date.parse(receipt.source_start_utc)) / 1000;
    if (got.some(c => c.e > length + ROUNDED)) throw editorError('srtExceedsAudio');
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
  if (got.some(c => Math.abs(c.s + shift) > 3155760000 || Math.abs(c.e + shift) > 3155760000)) throw editorError('alignmentOutOfRange');
  return { shift, zero_utc: isoAt(zero), receipt, start: got.reduce((n, c) => Math.min(n, c.s), Infinity) + shift, end: got.reduce((n, c) => Math.max(n, c.e), -Infinity) + shift };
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
 * @param {{ id: string, same: any, channels: string[], start: number, zone: number, duration: number | undefined, receipts: () => any }} deps.rec
 *   the recording: start of the period in seconds UTC, zone in seconds, and the records of the sound files exported here
 * @param {{ offset: () => number, basis: () => string, date: (time: number, offset: number) => string }} deps.clock the correction of its clock and what it rests on
 * @param {{ channel: () => string, of: (ch: string) => any[], add: (ch: string, lines: any[]) => void }} deps.lines the transcript; `add` changes all or, with an error, nothing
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
  const preview = make('p', 'srtImportPreview'), problem = make('p', 'srtImportError');
  problem.setAttribute?.('role', 'alert');
  const buttons = make('div'), apply = make('button', 'srtImportApply', () => tr('srtApply', { channel: channel.value }), buttons), cancel = make('button', 'srtImportCancel', () => I18N.t('common.cancel'), buttons);
  buttons.className = 'bar'; apply.type = cancel.type = 'button'; apply.className = 'pbtn';
  $('imSrtBtn').insertAdjacentElement('afterend', panel);

  /** The file being looked at. @type {{ file: string, got: Subtitle[], srt_sha256: string, srt_bytes: number } | null} */
  let pending = null;
  // Records that fit the channel, the newest first, and those chosen as a file. An answer overtaken by another file is left alone.
  let choices = /** @type {any[]} */ ([]), attached = /** @type {any[]} */ ([]), reading = 0, readingReceipt = 0;
  const choiceText = (/** @type {any} */ r) => tr('receiptOption', { file: r.audio_file, time: isoAt(Date.parse(r.source_start_utc) / 1000 + clock.offset() + rec.zone).replace('T', ' ').slice(0, 23) });
  const chosen = () => { const m = /^receipt:(\d+)$/.exec(origin.value); return m ? choices[+m[1]] || null : null; };
  const same = (/** @type {any} */ a, /** @type {any} */ b) => a.channel === b.channel && a.audio_sha256 === b.audio_sha256 && a.source_start_utc === b.source_start_utc;
  const stem = (/** @type {string} */ name) => String(name).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').toLowerCase();
  /** The records of sounds of this recording, the newest first. */
  function records() {
    const made = rec.receipts(), all = /** @type {any[]} */ ([]);
    for (const value of [...Array.isArray(made) ? made : [], ...attached]) {
      try {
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
  function alignment() {
    if (!pending) throw editorError('srtSelectFirst');
    if (origin.value !== 'manual' && !chosen()) throw editorError('receiptReselect');
    return srtAlignment(pending.got, { receipt: chosen(), recordingId: rec.id, same: rec.same, channels: rec.channels, channel: channel.value,
      t0: rec.start, displayTzHours: rec.zone / 3600, offsetSeconds: clock.offset(), localStart: typed.value });
  }
  function refuse(/** @type {() => string} */ say) { write(problem, say); apply.disabled = true; }
  function show() {
    write(problem, () => ''); write(apply, () => tr('srtApply', { channel: channel.value }));
    start.label.hidden = receipt.label.hidden = typed.disabled = origin.value !== 'manual';
    try {
      const a = alignment(), got = /** @type {NonNullable<typeof pending>} */ (pending).got, ch = channel.value, count = got.length, had = lines.of(ch), present = had.length, overlaps = countSrtOverlaps(got, had, a.shift);
      const outside = got.filter(c => c.s + a.shift < 0 || c.e + a.shift > (rec.duration || Infinity)).length, zero = got.filter(c => c.e === c.s).length;
      // As the subtitles of this tool end: 〔聽不清楚〕, [Unclear].
      const mark = got.map(c => /(?:〔[^〔〕]+〕|\[[^\[\]]+\])\s*$/.exec(c.text)?.[0].trim()).find(Boolean);
      const [from, to] = [a.start, a.end].map(t => clock.date(t, clock.offset()).slice(0, 19));
      write(preview, () => tr('srtPreviewRange', { count, start: from, end: from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : to })
        + (present ? tr('srtExisting', { channel: ch, count: present }) : '') + (overlaps ? tr('srtOverlaps', { overlaps }) : '') + (outside ? tr('srtOutside', { count: outside }) : '')
        + (zero ? tr('srtPreviewZero', { count: zero }) : '') + (mark ? tr('srtMarks', { mark }) : ''));
      apply.disabled = false;
    } catch (e) { write(preview, () => ''); refuse(() => I18N.errorText(e)); }
  }
  /** Lists the sounds of the channel to choose from. @param {any} preferred a record just chosen as a file */
  function refresh(preferred = null) {
    choices = records().filter(r => r.channel === channel.value); origin.innerHTML = '';
    for (const [value, words] of [...choices.map((r, i) => ['receipt:' + i, choiceText(r)]), ['manual', tr('manualOrigin')]]) { const o = make('option', '', null, origin); o.textContent = words; o.value = value; }
    const wanted = preferred || namesake(choices);
    let index = wanted ? choices.findIndex(r => same(r, wanted)) : -1;
    // Another name: the latest that is long enough for them, or the latest. A name of a sound that is not here belongs to none of these.
    if (index < 0 && choices.length && pending && told()?.channel !== channel.value) {
      const end = pending.got.reduce((n, c) => Math.max(n, c.e), 0);
      index = Math.max(0, choices.findIndex(r => (Date.parse(r.source_end_utc) - Date.parse(r.source_start_utc)) / 1000 >= end - ROUNDED));
    }
    origin.value = index >= 0 ? 'receipt:' + index : 'manual'; show();
  }

  channel.onchange = () => refresh(); origin.onchange = typed.oninput = typed.onchange = show;
  cancel.onclick = () => { reading++; pending = null; panel.hidden = true; };
  $('imSrt').onchange = async (/** @type {any} */ e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const read = ++reading; pending = null; panel.hidden = true;
    try {
      const source = await readSrtFile(f);
      if (read !== reading) return;
      const file = String(f.name || tr('srtFilename')).slice(0, 1000);
      pending = { file, ...source }; write(title, () => tr('srtTitle', { file })); channel.value = namesake(records())?.channel ?? told()?.channel ?? lines.channel();
      // The time in a name is the one displayed at the export: with a correction of the clock nobody knows whether it was made before or after.
      typed.value = !clock.offset() && told()?.start || isoAt(rec.start + rec.zone + clock.offset()).slice(0, 23); panel.hidden = false;
      refresh(); panel.scrollIntoView({ block: 'nearest' });
    } catch (error) { if (read === reading) alert(tr('srtNotImported', { message: I18N.errorText(error) })); }
  };
  receiptFile.onchange = async (/** @type {any} */ e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !pending) return;
    const read = reading, readReceipt = ++readingReceipt; apply.disabled = true;
    try {
      if (f.size > 1000000) throw editorError('receiptTooLarge');
      const text = (await f.text()).replace(/^\uFEFF/, '');
      let data; try { data = JSON.parse(text); } catch (_) { throw editorError('receiptUnsupported'); }
      const r = validateTranscriptionReceipt(data, rec.id, rec.channels, rec.same);
      if (read !== reading || readReceipt !== readingReceipt || !pending) return;
      // The record says of which channel its sound is.
      attached.push(r); channel.value = r.channel; refresh(r);
    } catch (error) { if (read === reading && readReceipt === readingReceipt) refuse(() => tr('receiptNotUsed', { message: I18N.errorText(error) })); }
  };
  apply.onclick = () => {
    try {
      const a = alignment(), { file, got, srt_sha256, srt_bytes } = /** @type {NonNullable<typeof pending>} */ (pending), ch = channel.value, overlaps = countSrtOverlaps(got, lines.of(ch), a.shift);
      // The same subtitles read in twice, most of the time.
      if (overlaps && !confirm(tr('srtAppendConfirm', { channel: ch, overlaps, count: got.length }))) return;
      const source = /** @type {any} */ ({ file, srt_sha256, srt_bytes, imported_at_utc: new Date().toISOString(), method: a.receipt ? 'export_receipt' : 'manual_local_time', zero_source_utc: a.zero_utc,
        display_tz_hours: rec.zone / 3600, import_time_correction: { offset_s: clock.offset(), basis: clock.basis() } });
      if (a.receipt) { source.audio_file = a.receipt.audio_file; source.audio_sha256 = a.receipt.audio_sha256; }
      lines.add(ch, got.map(c => {
        const from = c.s + a.shift, line = { start: from, end: c.e + a.shift, spk: '', text: c.text, orig: c.text, origNo: c.no, st: 0, ovl: false, srt_source: source, srt_range: [c.s, c.e] };
        // Same rule as legacy zero-length entries: a 0.1 s placeholder that must be adjusted before review.
        return c.e !== c.s ? line : { ...line, end: from + 0.1, timing_review: { reason: 'srt_zero_duration', original_start: from, original_end: from, placeholder_seconds: 0.1, origin_t0_utc: isoAt(rec.start) } };
      }));
      pending = null; panel.hidden = true; panel.closest?.('details')?.removeAttribute('open');
    } catch (error) { refuse(() => tr('srtPending', { message: I18N.errorText(error) })); }
  };
  return {
    /** The clock was corrected by so many seconds more: a start written by hand stays the same moment of the recording. @param {number} seconds */
    clockMoved(seconds) {
      if (!pending) return;
      const before = origin.value, at = Date.parse(typed.value + 'Z');
      if (Number.isFinite(at)) typed.value = isoAt(at / 1000 + seconds).slice(0, 23);
      refresh(); origin.value = before; show();
    },
    refreshLanguage() {
      for (const option of origin.children) {
        const m = /^receipt:(\d+)$/.exec(option.value);
        if (option.value === 'manual') option.textContent = tr('manualOrigin'); else if (m && choices[+m[1]]) option.textContent = choiceText(choices[+m[1]]);
      }
    },
  };
}
const api = { create, namedSound, parseSrt, readSrtFile, validateTranscriptionReceipt, srtAlignment, countSrtOverlaps };
if (inNode) module.exports = api; else root.VDRSrt = api;
})(typeof self !== 'undefined' ? self : this);
