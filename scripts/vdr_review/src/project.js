// Standalone project persistence and hand-off archives. No network or runtime dependency.
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function label(key, params = {}) { return { key: 'core.' + key, params }; }
function coreError(key, params = {}) {
  const values = { ...params }, field = values.label;
  let paramKeys;
  if (field && typeof field === 'object') {
    Object.assign(values, field.params, { label: I18N.t(field.key, field.params) });
    paramKeys = { label: field.key };
  }
  const error = new Error(ui(key, values));
  error.i18nKey = 'core.' + key; error.i18nParams = values;
  if (paramKeys) error.i18nParamKeys = paramKeys;
  return error;
}
const HASH = /^[0-9a-f]{64}$/i, CHANNEL = /^[ACMV][1-9][0-9]?$/;
const MAX_PROJECT_BYTES = 64 * 1024 * 1024;
const own = Object.hasOwn;
function fail(key, params) { throw coreError(key, params); }
function recordKeys(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) fail('validation.format', { label });
  const keys = Object.keys(value);
  for (const k of keys) if (k === '__proto__' || k === 'constructor' || k === 'prototype') fail('validation.unsafe', { label });
  return keys;
}
function record(value, label) {
  recordKeys(value, label);
  return value;
}
function string(value, label, max) {
  if (typeof value !== 'string' || value.length > max || value.includes('\u0000')) fail('validation.text', { label });
  return value;
}
function finite(value, label) { if (!Number.isFinite(value)) fail('validation.number', { label }); return value; }
function positiveId(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) fail('validation.id', { label });
  return value;
}
function isoTime(value) {
  string(value, label('label.recordingTime'), 40);
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m) fail('project.fullTime');
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  const v = new Date(Date.UTC(y, mo - 1, d, h, mi, se));
  if (y < 100 || v.getUTCFullYear() !== y || v.getUTCMonth() !== mo - 1 || v.getUTCDate() !== d ||
      h > 23 || mi > 59 || se > 59 || (m[8] !== 'Z' && (+m[8].slice(1, 3) > 23 || +m[8].slice(4) > 59))) fail('project.invalidTime');
  const t = Date.parse(value);
  if (!Number.isFinite(t)) fail('project.invalidTime');
  return new Date(t).toISOString();
}
// Copy only JSON-safe values; avoid invoking getters/toJSON or retaining caller-owned objects.
function jsonCopy(value, depth, { skipState = false, sourceCopies, sourceRefs } = {}) {
  if (depth > 20) fail('project.tooDeep');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') return string(value, label('label.projectField'), 2000000);
  if (typeof value === 'number') return finite(value, label('label.projectField'));
  if (Array.isArray(value)) {
    if (value.length > 200000) fail('project.listTooLong');
    return value.map(v => jsonCopy(v, depth + 1));
  }
  const keys = recordKeys(value, label('label.projectField')), out = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !own(descriptor, 'value')) fail('project.dynamicField');
    if (skipState && key === 'state') continue;
    const item = descriptor.value;
    // Primitive fields dominate cue validation. Keep the depth and value
    // checks, including for unknown extension fields, before copying.
    if (item === undefined) continue;
    // A v5 reference is validated as a JSON field at this point, then
    // resolved after the shared table has been checked. Adding the source
    // last preserves the expanded cue's key order without deleting a key
    // from every copy (which costs more on subsequent reads as well).
    if (sourceRefs && key === 'srt_source_ref') {
      sourceRefs.set(out, jsonCopy(item, depth + 1));
      continue;
    }
    if (depth < 20 && (item === null || typeof item === 'boolean' || Number.isFinite(item) ||
        (typeof item === 'string' && item.length <= 2000000 && !item.includes('\u0000')))) {
      out[key] = item;
    } else if (key === 'srt_source' && sourceCopies && item && typeof item === 'object') {
      // A single SRT import shares its receipt across all cues. Validate and
      // copy once per project, never sharing mutable data with the caller.
      let copy = sourceCopies.get(item);
      if (copy === undefined) sourceCopies.set(item, copy = jsonCopy(item, depth + 1));
      out[key] = copy;
    } else out[key] = jsonCopy(item, depth + 1);
  }
  return out;
}
function validateExtra(value) {
  if (value == null) return value;
  const x = record(value, label('label.extra'));
  for (const k of ['events', 'other', 'time_offset_basis']) if (own(x, k)) string(x[k], label('label.extraField', { field: k }), k === 'events' ? 1000000 : 10000);
  if (own(x, 'fixed') && typeof x.fixed !== 'boolean') fail('project.fixedBoolean');
  if (own(x, 'radar_clock') && !['time', 'recv'].includes(x.radar_clock)) fail('validation.format', { label: label('label.extraField', { field: 'radar_clock' }) });
  if (own(x, 'time_offset_s')) {
    finite(x.time_offset_s, label('label.timeOffset'));
    if (Math.abs(x.time_offset_s) > 3600 || (x.time_offset_s && !String(x.time_offset_basis || '').trim())) fail('project.offsetLimit');
  }
  for (const k of ['own_dims', 'other_dims']) if (own(x, k)) {
    if (!Array.isArray(x[k]) || x[k].length !== 4 || x[k].some(v => v !== null && (!Number.isFinite(v) || v < 0 || v > 10000))) fail('project.dimensions');
  }
  return jsonCopy(x, 0);
}
function validateTimingReview(value, cue) {
  const review = record(value, label('label.timingReview'));
  const fields = ['reason', 'original_start', 'original_end', 'placeholder_seconds', 'origin_t0_utc'];
  if (Object.keys(review).length !== fields.length || fields.some(k => !own(review, k)) ||
      !['legacy_zero_duration', 'srt_zero_duration'].includes(review.reason) || review.placeholder_seconds !== 0.1)
    fail('project.timingFlag');
  const start = finite(review.original_start, label('label.originalStart')), end = finite(review.original_end, label('label.originalEnd'));
  if (start !== end || Math.abs(start) > 3155760000 || isoTime(review.origin_t0_utc) !== review.origin_t0_utc ||
      Math.abs((cue.end - cue.start) - review.placeholder_seconds) > 0.000001)
    fail('project.timingMismatch');
  if (cue.st !== 0) fail('project.timingUnreviewed');
}
/**
 * A case file for the recording that is open, checked. contentId: the id of the recording's files whatever their folder is called;
 * keptAs: the id that an earlier name of the folder gave, when this browser knows the recording under it.
 * @param {any} data @param {any} recordingId @param {{allowLegacy?: boolean, contentId?: string, keptAs?: string}} [options]
 */
function validateImport(data, recordingId, options) {
  record(data, label('label.project'));
  if (!HASH.test(recordingId || '')) fail('project.unverifiedImport');
  const expected = recordingId.toLowerCase(), legacy = data.version === 3, content = options?.contentId || '';
  const same = id => id === expected || !!options?.keptAs && id === options.keptAs;
  if (legacy && !(options && options.allowLegacy === true)) fail('project.legacyConfirmation');
  // Version 5 marks a shared srt_sources table. Releases before 1.8.1 read only version 4 and would
  // keep the table indexes without the table, so they must refuse these files.
  if (data.version !== 4 && data.version !== 5 && !legacy) fail('project.version');
  if (!legacy && (!HASH.test(data.recording_id || '') || !same(data.recording_id.toLowerCase()) && !(content && data.content_id === content)))
    fail(content && !data.content_id ? 'project.sourceMismatchOlder' : 'project.sourceMismatch');
  if (legacy && own(data, 'recording_id') && (!HASH.test(data.recording_id || '') || data.recording_id.toLowerCase() !== expected)) fail('project.legacySourceMismatch');
  const t0 = isoTime(data.t0_utc);
  const source = record(data.state, label('label.channels')), state = {}, ids = new Set();
  const sourceCopies = new WeakMap(), sourceRefs = new Map();
  let maxId = 0, count = 0;
  for (const ch of Object.keys(source)) {
    if (!CHANNEL.test(ch)) fail('project.channel', { channel: ch });
    const cues = source[ch];
    if (!Array.isArray(cues) || cues.length > 200000 || (count += cues.length) > 200000) fail('project.cueList');
    state[ch] = cues.map(c => {
      record(c, label('label.cue'));
      const id = positiveId(c.id, label('label.cueId'));
      if (ids.has(id)) fail('project.duplicateId');
      ids.add(id); maxId = Math.max(maxId, id);
      const start = finite(c.start, label('label.cueStart')), end = finite(c.end, label('label.cueEnd'));
      if (end <= start || Math.abs(start) > 3155760000 || Math.abs(end) > 3155760000) fail('project.cueTime');
      if (!Number.isInteger(c.st) || c.st < 0 || c.st > 3) fail('project.cueStatus');
      string(c.text, label('label.cueText'), 1000000); string(c.spk, label('label.speaker'), 1000);
      if (own(c, 'orig') && c.orig !== undefined) string(c.orig, label('label.originalSubtitle'), 1000000);
      if (own(c, 'origNo') && c.origNo != null && c.origNo !== undefined &&
          !(typeof c.origNo === 'string' && c.origNo.length <= 1000) && !Number.isSafeInteger(c.origNo)) fail('project.originalId');
      if (own(c, 'ovl') && c.ovl !== undefined && typeof c.ovl !== 'boolean') fail('project.overlapFlag');
      if (own(c, 'repOf') && c.repOf !== undefined) positiveId(c.repOf, label('label.repetitionId'));
      if (own(c, 'timing_review')) validateTimingReview(c.timing_review, c);
      return jsonCopy(c, 0, { sourceCopies, sourceRefs });
    });
  }
  if (own(data, 'uid')) positiveId(data.uid, label('label.nextCueId'));
  if (maxId >= Number.MAX_SAFE_INTEGER) fail('project.idLimit');
  if (own(data, 'tz_hours') && (!Number.isFinite(data.tz_hours) || Math.abs(data.tz_hours) > 14)) fail('project.timezone');
  if (own(data, 'spks') && (!Array.isArray(data.spks) || data.spks.length > 1000 ||
      data.spks.some(s => typeof s !== 'string' || s.length > 1000 || s.includes('\u0000')))) fail('project.speakers');
  if (own(data, 'spkColor')) {
    record(data.spkColor, label('label.speakerColor'));
    for (const v of Object.values(data.spkColor)) if (typeof v !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) fail('project.speakerColor');
  }
  if (own(data, 'extra')) validateExtra(data.extra);
  if (own(data, 'import_history')) {
    if (!Array.isArray(data.import_history) || data.import_history.length > 1000) fail('project.history');
    for (const entry of data.import_history) record(entry, label('label.importHistory'));
  }
  const out = jsonCopy(data, 0, { skipState: true });
  // Expanded cues keep the same API as early v4 files. Validate the table once before sharing its immutable entries.
  const sources = out.srt_sources;
  if (sources !== undefined && !Array.isArray(sources)) fail('validation.format', { label: label('label.projectField') });
  for (const item of sources || []) record(item, label('label.projectField'));
  if (sourceRefs.size || ids.size !== count) {
    // Keep the original error order, including holes in caller-provided
    // arrays (map skips those but the reference check must reject them).
    for (const cues of Object.values(state)) for (const cue of cues) {
      const ref = sourceRefs.get(cue);
      if (cue && ref === undefined) continue;
      if (own(cue, 'srt_source') || !Number.isSafeInteger(ref) || ref < 0 || !sources?.[ref])
        fail('validation.format', { label: label('label.projectField') });
      cue.srt_source = sources[ref];
    }
  }
  delete out.srt_sources;
  out.version = 4; out.recording_id = expected; out.t0_utc = t0; out.state = state;
  if (content) out.content_id = content; else if (own(out, 'content_id') && !HASH.test(out.content_id)) delete out.content_id;
  // The sounds exported from it are of this recording too, whatever its folder was called then.
  const exported = out.extra?.transcription_exports;
  if (content && !legacy && Array.isArray(exported)) for (const e of exported) if (e && !e.content_id && e.recording_id === data.recording_id) e.content_id = content;
  out.uid = Math.max(data.uid || 1, maxId + 1);
  if (legacy) out.migration = { from_version: 3, source_binding: 'explicit_user_confirmation', note: '舊版主檔未記錄錄音指紋；來源由使用者人工確認' };
  return out;
}
function createProject(payload) {
  return validateImport(payload, payload && payload.recording_id);
}
// Version 2 stored UTC seconds within an unknown calendar day. Only an
// explicitly supplied, validated date can bind it to a source recording.
function migrateLegacyV2(data, recordingId, utcDate, options) {
  record(data, label('label.legacyProject'));
  if (data.version !== 2) fail('project.v2Only');
  if (typeof utcDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(utcDate)) fail('project.confirmDate');
  const midnight = isoTime(utcDate + 'T00:00:00.000Z');
  const seconds = finite(data.t0_utc_s, label('label.legacySeconds'));
  if (seconds < 0 || seconds >= 86400) fail('project.daySeconds');
  if (!HASH.test(recordingId || '')) fail('project.unverifiedMigration');
  if (own(data, 'recording_id') && (!HASH.test(data.recording_id || '') || data.recording_id.toLowerCase() !== recordingId.toLowerCase()))
    fail('project.legacySourceMismatch');
  const out = jsonCopy(data, 0);
  out.version = 4; out.recording_id = recordingId.toLowerCase();
  out.t0_utc = new Date(Date.parse(midnight) + seconds * 1000).toISOString();
  const zeroIds = [], source = record(out.state, label('label.channels'));
  for (const cues of Object.values(source)) {
    if (!Array.isArray(cues)) fail('project.cueList');
    for (const cue of cues) {
      record(cue, label('label.cue'));
      if (Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.start === cue.end) {
        if (!options || options.allowZeroDuration !== true) fail('project.zeroConfirmation');
        if (!Number.isInteger(cue.st) || cue.st < 0 || cue.st > 3) fail('project.cueStatus');
        cue.timing_review = { reason: 'legacy_zero_duration', original_start: cue.start,
          original_end: cue.end, placeholder_seconds: 0.1, origin_t0_utc: out.t0_utc };
        cue.end = cue.start + 0.1; cue.st = 0; zeroIds.push(cue.id);
      }
    }
  }
  out.migration = { from_version: 2, source_binding: 'explicit_user_confirmation',
    confirmed_utc_date: utcDate, original_t0_utc_s: seconds,
    zero_duration_cues: { count: zeroIds.length, ids: zeroIds },
    note: '舊版主檔未記錄日期與錄音指紋；UTC日期與來源由使用者人工確認' };
  return createProject(out);
}
const cueTick = seconds => Math.round(seconds * 1000000);
// Stable JSON equality includes every cue field except its local identifier.
// repOf is included after remapping, so a different repetition source is not
// silently mistaken for the same investigation note.
function signatureForMerge() {
  // Both inputs share one dictionary. Equal descriptors from different files
  // have the same key even if their field order or local table index differs.
  const byValue = new Map(), byObject = new WeakMap();
  const stable = value => {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
      .map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
    return JSON.stringify(value);
  };
  // Consecutive subtitles usually have the same layout. Emit primitive
  // fields and numeric ranges in sorted key order in a single JSON pass.
  // Preserve recursive, order-independent comparison for extension data.
  let order = [], sorted;
  return cue => {
    const keys = Object.keys(cue);
    if (!sameOrder(order, keys)) { order = keys; sorted = keys.slice().sort(); }
    const fields = {};
    let simple = true;
    for (const k of sorted) {
      const value = cue[k];
      if (k === 'id') continue;
      if (k === 'srt_source' && value && typeof value === 'object') {
        if (!byObject.has(value)) {
          const key = stable(value);
          if (!byValue.has(key)) byValue.set(key, byValue.size);
          byObject.set(value, byValue.get(key));
        }
        // validateImport has expanded all top-level refs before this comparison.
        fields.srt_source_ref = byObject.get(value);
      } else if (k === 'start' || k === 'end') fields[k] = cueTick(value);
      else {
        if (value && typeof value === 'object' &&
            !(Array.isArray(value) && value.length === 2 && Number.isFinite(value[0]) && Number.isFinite(value[1]))) simple = false;
        fields[k] = value;
      }
    }
    return simple ? JSON.stringify(fields) : stable(fields);
  };
}
// Two people work on copies of one case. For a merge to tell an older version of something from what the other one did, the case
// file keeps a short fingerprint of whatever an earlier version of it held and this one does not: lines, speakers, notes, settings.
// KEY was taken out, KEY.id was line id, now with another content or gone, and KEY:n was taken out and put back in turns, n times in
// all: odd is out, even is back. In the order in which it happened. Of two files the one that counted further is the later one.
const MAX_REPLACED = 20000, ENTRY = /^([0-9a-z]+(?:-[0-9a-z]+)+)(?::([1-9]\d{0,14}))?(?:\.([1-9]\d{0,15}))?$/;
const SETTINGS = { time: ['time_offset_s', 'time_offset_basis'], other: ['other'], ais: ['ais_source'], fixed: ['fixed'],
  clock: ['radar_clock'], own: ['own_dims'], ship: ['other_dims'], notes: ['events'] };
const TIMED_NOTE = /^\s*@?(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}[T ])?\d{1,2}[:：]\d{2}/;
function digest(text, length) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0').slice(-length);
}
// Words, time, speaker and marks of a line apart from each other: one of them may be changed here and another one there.
// Marks, in hexadecimal: 2 or 3 could not be made out, 4 spoken over another, 8 reads another line back, 16 what it read back is gone
// and nobody has looked at it since.
const lineKey = (ch, cue, t0) => digest(cue.text || '', 8) + '-' +
  digest(ch + ' ' + Math.round(t0 + cue.start * 1000) + ' ' + Math.round(t0 + cue.end * 1000), 7) + '-' + digest(cue.spk || '', 4) +
  '-' + ((cue.st > 1 ? cue.st : 0) + (cue.ovl ? 4 : 0) + (cue.repOf ? 8 : 0) + (cue.repetition_review ? 16 : 0)).toString(16);
const keyParts = key => { const [words, when, who, marks] = key.split('-'), m = parseInt(marks, 16); return [words, when, who, m & 3, m & 4, m & 8, m & 16]; };
const apartFromMarks = key => key.slice(0, key.lastIndexOf('-'));
const speakerKey = name => 'p-' + digest(name, 10);
const holds = (extra, name) => SETTINGS[name].some(k => own(extra, k));
const settingKey = (name, extra) => 's-' + name + '-' + digest(JSON.stringify(SETTINGS[name].map(k => extra[k] ?? null)), 10);
/** The event notes, each with the lines below it that have no time of their own. */
function noteUnits(extra) {
  const units = [], seen = new Map();
  let timed = false;
  for (const line of (extra.events || '').split(/\r?\n/)) {
    const starts = TIMED_NOTE.test(line);
    if (units.length && !starts && (timed || !line.trim())) units[units.length - 1].lines.push(line);
    else { timed ||= starts; units.push({ lines: [line], timed, key: '' }); }
  }
  for (const unit of units) {
    const text = unit.lines.join('\n').trim(), n = seen.get(text) || 0;
    seen.set(text, n + 1);
    if (text) unit.key = 'n-' + digest(text + (n ? '\n' + n : ''), 10);
  }
  return units;
}
function readEntry(entry) {
  const m = typeof entry === 'string' ? ENTRY.exec(entry) : null;
  return m && { key: m[1], n: +(m[2] || 1), id: +(m[3] || 0) };
}
const act = e => e.key + ':' + e.n;
const writeEntry = e => e.key + (e.n > 1 ? ':' + e.n : '') + (e.id ? '.' + e.id : '');
function readEntries(list) {
  const out = new Map();
  for (const item of Array.isArray(list) ? list : []) { const e = readEntry(item); if (e && !out.has(act(e))) out.set(act(e), e); }
  return [...out.values()];
}
/** The last thing that happened to each content. */
function latest(entries) {
  const out = new Map();
  for (const e of entries) if (e.n > (out.get(e.key)?.n || 0)) out.set(e.key, e);
  return out;
}
/** Everything in a case that a later version of it may replace. @param {any} project @returns {string[]} */
function contents(project) {
  const t0 = Date.parse(project.t0_utc), extra = project.extra, out = [];
  for (const [ch, cues] of Object.entries(project.state)) for (const c of cues) out.push(lineKey(ch, c, t0) + '.' + c.id);
  for (const name of project.spks || []) out.push(speakerKey(name));
  if (extra) {
    for (const unit of noteUnits(extra)) if (unit.key) out.push(unit.key);
    for (const name of Object.keys(SETTINGS)) if (holds(extra, name)) out.push(settingKey(name, extra));
  }
  return out;
}
/** The entries for a case that held `before` when it last left the page and holds `now`. @param {string[]} list @param {string[]} before @param {string[]} now */
function replacedSince(list, before, now) {
  const all = readEntries(list), last = latest(all), here = new Set(), back = new Set(all.map(e => e.id));
  const put = (key, n, id) => { const e = { key, n, id }; all.push(e); last.set(key, e); };
  for (const item of now) { const e = readEntry(item); if (e) here.add(e.key); }
  for (const item of before) {
    const e = readEntry(item), n = e && last.get(e.key)?.n || 0, out = e && !here.has(e.key) && n % 2 === 0;
    if (out) put(e.key, n + 1, e.id);
    if (e && !(out && n)) back.delete(e.id);
  }
  // A line that was out and put back is not as it was: the one it read back may be gone.
  for (const item of now) { const e = readEntry(item); if (e?.id && back.has(e.id) && !last.has(e.key)) put(e.key, 2, 0); }
  for (const key of here) { const n = last.get(key)?.n || 0; if (n % 2) put(key, n + 1, 0); }
  return all.slice(-MAX_REPLACED).map(writeEntry);
}
/**
 * The event notes of both sides: those here, and after them in their place the others from there.
 * @param {any[]} mine @param {any[]} theirs units without what the other side took out
 */
function joinNotes(mine, theirs) {
  const both = new Set(theirs.map(unit => unit.key)), after = new Map([['', []]]), heads = new Map();
  for (const unit of mine) {
    after.set(unit.key, []);
    if (unit.timed && !both.has(unit.key)) heads.set(unit.lines[0].trim(), unit);
  }
  // With nothing in common the others come last. Lines without a time stay above the first event, or they would belong to it.
  const top = mine.filter(unit => !unit.timed).pop()?.key ?? '';
  let place = mine.some(unit => both.has(unit.key)) ? '' : mine[mine.length - 1]?.key ?? '', timed = !!mine.find(unit => unit.key === place)?.timed;
  for (const unit of theirs) {
    if (after.has(unit.key)) { place = unit.key; timed = unit.timed; continue; }
    // The same event, explained here and there: one event with both explanations.
    const same = unit.timed && heads.get(unit.lines[0].trim());
    if (same) { place = same.key; timed = true; same.lines = [...same.lines, ...unit.lines.filter(line => line.trim() && !same.lines.some(x => x.trim() === line.trim()))]; }
    else after.get(unit.timed === timed ? place : top).push(unit);
  }
  return [...after.get(''), ...mine.flatMap(unit => [unit, ...after.get(unit.key)])].flatMap(unit => unit.lines).join('\n');
}
/**
 * What is on screen and what a file holds, together. Work of either side stays; what one of them changed or took out later counts.
 * @param {any} current @param {any} incoming
 * @param {{since?: string[], plain?: string[], same?: boolean}} [known] since: the contents of the page's own case file when it was
 *   last opened or saved, for merging that same file; plain: the settings of a case nobody has worked on;
 *   same: the file is the case file from here on, so that this is no import to be recorded
 */
function mergeProjects(current, incoming, { since, plain = [], same = !!since } = {}) {
  if (!current || current.version !== 4 || !incoming || (incoming.version !== 4 && incoming.version !== 5))
    fail('project.mergeVersion');
  const base = createProject(current), other = validateImport(incoming, base.recording_id, { contentId: base.content_id });
  const t0 = Date.parse(base.t0_utc), theirT0 = Date.parse(other.t0_utc), timeShiftSeconds = (theirT0 - t0) / 1000;
  const idMap = {}, duplicates = [], conflicts = [], added = [], changes = [], clashes = [];
  const starts = new Map(), nodes = new Map(), dependants = new Map(), ready = [], here = new Map();
  const cueSignature = signatureForMerge();
  // What a file holds is not taken out of it, whatever its list says.
  const counted = (entries, held) => {
    const out = latest(entries);
    for (const item of held) { const { key } = readEntry(item), n = out.get(key)?.n || 0; if (n % 2) out.set(key, { key, n: n + 1, id: 0 }); }
    return out;
  };
  const held = contents(base), theirHeld = contents(other), past = readEntries(base.replaced), theirPast = readEntries(other.replaced);
  const known = counted(past, held), theirs = counted(theirPast, theirHeld);
  // Taken out or changed on one side, and later than anything the other side did to it.
  const later = (a, b, key) => { const n = a.get(key)?.n || 0; return n % 2 === 1 && n > (b.get(key)?.n || 0); };
  const replacedHere = key => later(known, theirs, key), replacedThere = key => later(theirs, known, key);
  // A line taken out on one side stays out when all that happened to it on the other is that the line it read back went.
  const step = new Map([[known, past], [theirs, theirPast]].map(([side, all]) => [side, new Map(all.map(e => [e.id, e]))]));
  const unlinked = (key, id, by, at, lines) => {
    const marks = parseInt(key.slice(key.lastIndexOf('-') + 1), 16), linked = apartFromMarks(key) + '-' + (marks & ~16 | 8).toString(16),
      gone = by.get(linked), went = step.get(at).get(id);
    return linked !== key && !by.has(key) && !at.has(key) && !!gone && gone.n % 2 === 1 && !lines.has(gone.id) && went?.key === linked && went.n <= gone.n;
  };
  // ahead: something on screen that the other file does not hold as it is.
  let nextId = base.uid, existingCount = 0, marked = 0, updated = 0, removed = 0, ahead = false, relinked = false;
  for (const [ch, cues] of Object.entries(base.state)) for (const cue of cues) {
    existingCount++;
    here.set(cue.id, { ch, cue, key: lineKey(ch, cue, t0), taken: false, gone: false, there: null });
  }
  for (const [ch, cues] of Object.entries(other.state)) for (const cue of cues) {
    const start = cue.start + timeShiftSeconds, end = cue.end + timeShiftSeconds;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || Math.abs(start) > 3155760000 || Math.abs(end) > 3155760000)
      fail('project.mergedTime');
    nodes.set(cue.id, { ch, cue: { ...cue, start, end }, key: lineKey(ch, cue, theirT0), done: false });
  }
  for (const node of nodes.values()) {
    const source = node.cue.repOf;
    if (source == null) ready.push(node);
    else {
      if (!nodes.has(source)) fail('project.missingRepetition');
      if (!dependants.has(source)) dependants.set(source, []);
      dependants.get(source).push(node);
    }
  }
  const links = [];
  function settle(node, mine) {
    node.done = true;
    if (mine) { mine.taken = true; mine.there = node.cue; idMap[node.cue.id] = mine.cue.id; duplicates.push({ channel: node.ch, incomingId: node.cue.id, currentId: mine.cue.id }); }
  }
  function changed(mine, text, onlyMarks) {
    if (onlyMarks) marked++; else updated++;
    if (text !== mine.cue.text) changes.push({ channel: mine.ch, start: mine.cue.start, current: text, incoming: mine.cue.text });
  }
  // Listened to on either side is listened to, unless its times are still to be set.
  const heard = (cue, st) => { if (cue.timing_review) cue.st = 0; else if (!cue.st) cue.st = Math.min(1, st); };
  const byKey = lines => { const found = new Map(); for (const x of lines) if (!found.has(x.key)) found.set(x.key, x); return found; };
  const present = byKey(here.values()), inFile = byKey(nodes.values());
  if (theirs.size) {
    // Changed or taken out there and left alone here.
    for (const mine of here.values()) {
      const there = replacedThere(mine.key), next = there ? nodes.get(theirs.get(mine.key).id) : null;
      if (!there && !unlinked(mine.key, mine.cue.id, theirs, known, nodes)) continue;
      if (next && replacedHere(next.key)) continue;   // each replaced what the other one holds: the line on screen stays
      if (next && !next.done && next.ch === mine.ch && !present.has(next.key)) {
        const { id, repOf, text, st } = mine.cue;
        for (const k of Object.keys(mine.cue)) if (k !== 'id' && !own(next.cue, k)) delete mine.cue[k];
        Object.assign(mine.cue, next.cue, { id });
        heard(mine.cue, st);
        if (next.cue.repOf) links.push([mine.cue, next.cue.repOf, repOf]);
        settle(next, mine); changed(mine, text, apartFromMarks(mine.key) === apartFromMarks(next.key));
      } else {
        mine.gone = true; removed++;
        changes.push({ channel: mine.ch, start: mine.cue.start, current: mine.cue.text, incoming: null });
      }
    }
  }
  if (known.size) {
    // The other file still holds what was changed or taken out here.
    for (const node of nodes.values()) if (!node.done && (replacedHere(node.key) || unlinked(node.key, node.cue.id, known, theirs, here))) {
      const mine = here.get(known.get(node.key)?.id);
      settle(node, mine && !mine.gone ? mine : null);
      if (mine && inFile.has(mine.key)) mine.taken = false;   // the file has it as it is here, too: that one is still to come
    }
    // Both changed the same line, the latest version of it that both have had: together, when it was not the same part of it.
    const apart = new Set();
    for (const { key, n } of past.slice().reverse()) {
      const e = known.get(key), f = theirs.get(key);
      if (!f || n !== (Math.min(e.n, f.n) - 1 | 1)) continue;   // replaced for the n-th time, the last time that both know of
      const mine = e.n % 2 ? here.get(e.id) : present.get(key), node = f.n % 2 ? nodes.get(f.id) : inFile.get(key);
      if (!mine || !node || mine.gone || mine.taken || node.done || mine.ch !== node.ch || mine.key === node.key || apart.has(mine.key + node.key)) continue;
      if (present.has(node.key) || inFile.has(mine.key)) continue;   // the other version is a line of its own already
      const [was, a, b] = [key, mine.key, node.key].map(keyParts), { cue } = mine, next = node.cue, text = cue.text;
      // 0 mine, 1 theirs, 2 each their own way
      const side = i => a[i] === b[i] || b[i] === was[i] ? 0 : a[i] === was[i] ? 1 : 2;
      const words = side(0) === 2 ? !text.trim() ? 1 : !next.text.trim() ? 0 : 2 : side(0);
      const who = side(2) === 2 ? !cue.spk ? 1 : !next.spk ? 0 : 2 : side(2), when = side(1);
      if (words === 2 || who === 2 || when === 2 && !(cue.start < next.end && next.start < cue.end)) { apart.add(mine.key + node.key); continue; }
      if (when === 2) clashes.push({ channel: mine.ch, text: words ? next.text : text, current: [cue.start, cue.end], incoming: [next.start, next.end] });
      if (words) cue.text = next.text;
      if (who) cue.spk = next.spk;
      if (when === 1) for (const k of ['start', 'end', 'timing_review', 'timing_origin']) if (own(next, k)) cue[k] = next[k]; else delete cue[k];
      const unclear = side(3) === 0 || side(3) === 2 && a[3] > b[3] ? a[3] : b[3], st = Math.max(cue.st, next.st);
      cue.st = unclear;
      heard(cue, st);
      if (side(4)) cue.ovl = !!next.ovl;
      if (side(5) || side(6)) for (const k of ['repetition_review', 'repetition_origin']) if (own(next, k)) cue[k] = next[k]; else delete cue[k];
      if (side(5)) { if (next.repOf) links.push([cue, next.repOf]); else delete cue.repOf; }
      settle(node, mine);
      if (words || who || when === 1) changed(mine, text); else if (side(3) || side(4) || side(5) || side(6)) marked++;
    }
  }
  // The validated base is independent of current. Only channel arrays change during the merge.
  for (const [ch, cues] of Object.entries(base.state)) base.state[ch] = cues.filter(c => !here.get(c.id).gone);
  const state = Object.fromEntries(Object.entries(base.state).map(([ch, cues]) => [ch, cues.slice()]));
  const project = { ...base, state };
  for (const ch of Object.keys(other.state)) if (!own(project.state, ch)) project.state[ch] = [];
  // The same line in both files: it has the same number, and says and reads back the same, or it is the same in all that counts.
  // Looked at before anything else, because the line it reads back may have been corrected in one of them. A line that was only
  // confirmed or marked since is the same too.
  function twin(channel, cue, key) {
    const mine = here.get(cue.id), exact = present.get(key);
    if (mine && !mine.gone && (!exact || exact === mine) && mine.ch === channel && mine.cue.text === cue.text && cueTick(mine.cue.start) === cueTick(cue.start) &&
      cueSignature({ ...cue, st: mine.cue.st }) === cueSignature(mine.cue)) return mine.cue;
    if (exact && !exact.taken && !exact.gone && words(channel, exact.cue) === words(channel, cue) && rest(exact.cue) === rest(cue)) return exact.cue;
  }
  // A duplicate requires the same channel and rounded start. Store the
  // first cue directly. Only build complete keys for possible matches.
  function match(channel, cue) {
    let byStart = starts.get(channel);
    if (!byStart) starts.set(channel, byStart = new Map());
    const tick = cueTick(cue.start), first = byStart.get(tick);
    if (!first) { byStart.set(tick, cue); return; }
    let group = first;
    if (!(first instanceof Map)) {
      group = new Map([[cueSignature(first), first]]);
      byStart.set(tick, group);
    }
    const signature = cueSignature(cue), other = group.get(signature);
    if (!other) group.set(signature, cue);
    return other;
  }
  for (const [ch, cues] of Object.entries(base.state)) for (const cue of cues) match(ch, cue);
  // The same words at the same time, once in each file: one line, though only one of them names the speaker, marks it as spoken over
  // another or links it, and though the same subtitles were read in twice.
  let alike;
  const subtitles = new WeakMap();
  const readIn = source => {
    if (!subtitles.has(source)) subtitles.set(source, source.srt_sha256 ? { srt_sha256: source.srt_sha256 } : { ...source, imported_at_utc: null });
    return subtitles.get(source);
  };
  const words = (ch, c) => ch + ' ' + cueTick(c.start) + ' ' + cueTick(c.end) + ' ' + c.text;
  const object = v => v && typeof v === 'object';
  const rest = c => cueSignature({ ...c, start: 0, end: 0, text: '', spk: '', st: 0, ovl: false, repOf: undefined,
    repetition_review: undefined, repetition_origin: undefined, timing_origin: undefined,
    // Counted from the start of the period it was read in at.
    timing_review: object(c.timing_review) ? { reason: c.timing_review.reason } : c.timing_review,
    srt_parts: Array.isArray(c.srt_parts) ? c.srt_parts.map(p => object(p) && object(p.srt_source) ? { ...p, srt_source: readIn(p.srt_source) } : p) : c.srt_parts,
    srt_source: object(c.srt_source) ? readIn(c.srt_source) : undefined });
  function likely(channel, cue) {
    if (!alike) {
      alike = new Map();
      const count = (side, ch, c) => {
        const key = words(ch, c), found = alike.get(key) || [null, 0, 0];
        if (side) found[2]++; else { found[0] = c; found[1]++; }
        alike.set(key, found);
      };
      for (const [ch, cues] of Object.entries(base.state)) for (const c of cues) count(0, ch, c);
      for (const node of nodes.values()) count(1, node.ch, node.cue);
    }
    const [mine, inHere, inOther] = alike.get(words(channel, cue)) || [];
    if (inHere !== 1 || inOther !== 1 || here.get(mine.id).taken || mine.spk && cue.spk && mine.spk !== cue.spk || rest(mine) !== rest(cue)) return;
    return mine;
  }
  // A readback goes with the line that the one it read back was joined into.
  const joined = ({ ch, cue }) => project.state[ch]?.find(c => cueTick(c.start) <= cueTick(cue.start) && cueTick(c.end) >= cueTick(cue.end) &&
    cue.text.trim() && c.text.includes(cue.text.trim()))?.id;
  const place = id => idMap[id] || joined(nodes.get(id));
  // Resolve targets before their repetitions, without a recursive stack whose
  // depth would depend on an untrusted JSON file. Self/cyclic chains reject.
  for (let index = 0; index < ready.length; index++) {
    const node = ready[index], { ch, cue } = node;
    for (const child of dependants.get(cue.id) || []) ready.push(child);
    if (node.done) continue;
    const shifted = { ...cue }, same = twin(ch, cue, node.key);
    if (cue.repOf) { const source = place(cue.repOf); if (source) shifted.repOf = source; else delete shifted.repOf; }
    let previous = same || match(ch, shifted);
    if (!previous && (previous = likely(ch, cue))) {
      const more = [!previous.spk && cue.spk && (previous.spk = cue.spk), !previous.ovl && cue.ovl && (previous.ovl = true),
        previous.repOf == null && shifted.repOf && shifted.repOf !== previous.id && (relinked = true, previous.repOf = shifted.repOf)].some(Boolean);
      if (more) updated++;
    }
    if (previous) {
      // What either has listened to is listened to, and what either could not make out stays marked. Nobody is known to have taken it off.
      const st = Math.max(previous.st, cue.st);
      // Its readback was looked at there, and that file does not say so in its list: saved by a version up to 1.50.
      const seen = previous.repetition_review && !previous.repetition_origin && cue.repetition_origin && !cue.repetition_review;
      if (seen) { previous.repetition_origin = cue.repetition_origin; delete previous.repetition_review; }
      if (st !== previous.st || seen) { previous.st = st; marked++; }
      if (st !== cue.st) ahead = true;
      const mine = here.get(previous.id);
      if (mine && mine.cue === previous) { mine.taken = true; mine.there = cue; }
      idMap[cue.id] = previous.id;
      duplicates.push({ channel: ch, incomingId: cue.id, currentId: idMap[cue.id] });
    } else {
      // The line it read back was taken out here.
      if (cue.repOf && !shifted.repOf) shifted.repetition_review = { previous_id: cue.repOf, reason: 'deleted' };
      if (nextId >= Number.MAX_SAFE_INTEGER) fail('project.idLimit');
      if (existingCount + added.length >= 200000) fail('project.tooManyCues');
      shifted.id = nextId++; idMap[cue.id] = shifted.id;
      project.state[ch].push(shifted);
      added.push({ channel: ch, cue: shifted, sourceIncomingId: cue.id });
    }
  }
  if (ready.length !== nodes.size) fail('project.repetitionCycle');
  for (const [cue, source, before] of links) {
    const target = place(source) || before;
    if (target && target !== cue.id) cue.repOf = target; else delete cue.repOf;
  }
  if (removed) for (const { cue, gone, there } of here.values()) {
    const order = here.get(cue.repOf);
    if (gone || !order?.gone) continue;
    const target = there?.repOf && place(there.repOf) || joined(order);
    if (target && target !== cue.id) cue.repOf = target;
  }
  if (links.length || relinked || removed) checkRepetitions(project.state, true);
  const alone = [...here.values()].filter(mine => !mine.gone && !mine.taken), only = alone.length;
  // The page's own file held these when it was last opened or saved here, and does not say that it was taken out.
  const before = new Set((since || plain).map(item => readEntry(item)?.key)), dropped = since ? alone.filter(mine => before.has(mine.key)).length : 0;
  // A max-end interval tree avoids scanning a six-hour current transcript for
  // every incoming cue. Report cross-file overlaps only, not incoming's own
  // deliberate overlapping speech. Excessive conflicts reject atomically.
  function intervalTree(cues) {
    const sorted = cues.slice().sort((a, b) => a.start - b.start || a.id - b.id);
    function build(a, b) {
      if (a >= b) return null;
      const m = (a + b) >>> 1, left = build(a, m), right = build(m + 1, b), cue = sorted[m];
      return { cue, left, right, maxEnd: Math.max(cue.end, left?.maxEnd ?? -Infinity, right?.maxEnd ?? -Infinity) };
    }
    return build(0, sorted.length);
  }
  const trees = new Map();
  for (const entry of added) {
    const ch = entry.channel, cue = entry.cue;
    if (!trees.has(ch)) trees.set(ch, intervalTree(base.state[ch] || []));
    const stack = [trees.get(ch)];
    while (stack.length) {
      const node = stack.pop(); if (!node || node.maxEnd <= cue.start) continue;
      const existing = node.cue;
      // Use the same precision as duplicate detection at a shared boundary.
      if (cueTick(existing.start) < cueTick(cue.end) && cueTick(existing.end) > cueTick(cue.start)) {
        if (conflicts.length >= 10000) fail('project.tooManyConflicts');
        conflicts.push({ channel: ch, currentId: existing.id, incomingId: cue.id,
          sourceIncomingId: entry.sourceIncomingId, start: Math.max(existing.start, cue.start),
          end: Math.min(existing.end, cue.end) });
      }
      if (node.left) stack.push(node.left);
      if (node.right && existing.start < cue.end) stack.push(node.right);
    }
  }
  project.uid = nextId;
  for (const cues of Object.values(project.state)) cues.sort((a, b) => a.start - b.start || a.end - b.end || a.id - b.id);
  // Speakers: those of both, without what either took out.
  if (own(base, 'spks') || own(other, 'spks')) project.spks = [...new Set([...(base.spks || []).filter(name => !replacedThere(speakerKey(name))),
    ...(other.spks || []).filter(name => !replacedHere(speakerKey(name)))])];
  if (own(base, 'spkColor') || own(other, 'spkColor')) {
    project.spkColor = { ...(base.spkColor || {}) };
    for (const [speaker, color] of Object.entries(other.spkColor || {})) if (!own(project.spkColor, speaker)) project.spkColor[speaker] = color;
  }
  // Lists that only grow: exports made, files merged.
  const together = (mine = [], more = [], most) => {
    const seen = new Set(mine.map(x => JSON.stringify(x))), list = [...mine, ...more.filter(x => !seen.has(JSON.stringify(x)))];
    return list.length === mine.length ? mine : list.slice(-most);
  };
  let notes = 0;
  const settings = [];
  if (base.extra && other.extra) {
    const extra = project.extra = { ...base.extra };
    if (same && Array.isArray(other.extra.transcription_exports)) extra.transcription_exports = together(extra.transcription_exports, other.extra.transcription_exports, 100);
    for (const name of Object.keys(SETTINGS)) {
      if (!holds(other.extra, name)) continue;
      const mine = settingKey(name, base.extra), their = settingKey(name, other.extra);
      if (mine === their) continue;
      // Up to version 1.50 a file does not say what it replaced: what was not touched here since the case file was last opened or
      // saved was changed there, perhaps back to what it had been before.
      const old = replacedHere(their), there = replacedThere(mine);
      const idle = !theirs.has(mine) && before.has(mine) && (!!since || ![...known.keys()].some(key => key.startsWith('s-' + name + '-')));
      const take = !old && (there || idle), clash = !take && (!old || there || !!since && idle);
      if (name === 'notes') {
        if (take) extra.events = other.extra.events;
        else if (clash) {
          const [here, there] = [base, other].map(side => noteUnits(side.extra).filter(unit => unit.key));
          // An event whose explanation each side replaced by what the other one holds: as it is on screen.
          const kept = new Set(there.filter(unit => unit.timed && replacedHere(unit.key)).map(unit => unit.lines[0].trim()));
          const text = joinNotes(here.filter(unit => !replacedThere(unit.key) || unit.timed && kept.has(unit.lines[0].trim())),
            there.filter(unit => !replacedHere(unit.key)));
          // Word for word as on one side, blank lines and order too, when it holds the same notes.
          const same = events => noteUnits({ events }).map(unit => unit.key).sort().join() === noteUnits({ events: text }).map(unit => unit.key).sort().join();
          extra.events = same(base.extra.events) ? base.extra.events || '' : same(other.extra.events) ? other.extra.events : text;
        }
      } else if (take || clash) {
        const values = side => Object.fromEntries(SETTINGS[name].map(k => [k, side[k]]));
        settings.push({ name, current: values(base.extra), incoming: values(other.extra), kept: clash });
        if (take) for (const k of SETTINGS[name]) if (own(other.extra, k)) extra[k] = other.extra[k];
      }
    }
    if (extra.events !== base.extra.events) {
      const lines = text => (text || '').split(/\r?\n/).filter(line => line.trim()), was = lines(base.extra.events), now = lines(extra.events);
      const missing = (a, b) => { const have = new Set(b); return a.filter(line => !have.has(line)).length; };
      notes = Math.max(1, missing(now, was), missing(was, now));
    }
  }
  // Exports made and files merged here that the file does not know of.
  const unknown = (mine = [], there = []) => { const seen = new Set(there.map(x => JSON.stringify(x))); return mine.some(x => !seen.has(JSON.stringify(x))); };
  const more = same && (unknown(base.extra?.transcription_exports, other.extra?.transcription_exports) || unknown(base.import_history, other.import_history));
  if (same) { const history = together(project.import_history, other.import_history, 1000); if (history.length) project.import_history = history; }
  else if (added.length || updated || removed) {
    const entry = { t0_utc: other.t0_utc, timeShiftSeconds, added: added.length,
      duplicates: duplicates.length, conflicts: conflicts.length, ...(updated ? { updated } : {}), ...(removed ? { removed } : {}) };
    if (own(other, 'migration')) entry.migration = jsonCopy(other.migration, 0);
    project.import_history = [...(project.import_history || []), entry].slice(-1000);
  }
  // What happened on either side. Then whatever either of them held and the outcome does not is out, and what it holds is in.
  const mapped = id => id && idMap[id] ? '.' + idMap[id] : '';
  const acts = new Map(past.map(e => [act(e), e]));
  for (const e of theirPast) {
    const mine = acts.get(act(e)), id = idMap[e.id] || 0;
    if (!mine) acts.set(act(e), { ...e, id });
    else if (id && (here.get(mine.id)?.gone ?? true)) mine.id = id;
  }
  const now = contents(project), replaced = replacedSince([...acts.values()].map(writeEntry), [...held, ...theirHeld.map(item => { const e = readEntry(item); return e.key + mapped(e.id); })], now);
  if (replaced.length) project.replaced = replaced; else delete project.replaced;
  // Something on screen that the file does not hold as it is.
  const theirKeys = new Set(theirHeld.map(item => readEntry(item).key)), onScreen = new Set(now.map(item => readEntry(item).key));
  ahead ||= only > 0 || theirKeys.size !== onScreen.size || [...onScreen].some(key => !theirKeys.has(key));
  conflicts.sort((a, b) => a.channel.localeCompare(b.channel) || a.start - b.start || a.currentId - b.currentId || a.incomingId - b.incomingId);
  const stats = /** @type {any} */ ({ added: added.length, duplicates: duplicates.length, conflicts: conflicts.length });
  const taken = settings.filter(x => !x.kept).length;
  for (const [name, count] of Object.entries({ marked, updated, removed, notes, settings: taken, kept: settings.length - taken + clashes.length })) if (count) stats[name] = count;
  return { project: createProject(project), stats, conflicts, duplicates, idMap, timeShiftSeconds,
    changes, settings, clashes, only, dropped, ahead, more };
}
const STREAM_THRESHOLD = 16 * 1024 * 1024;
// Yield a whole task (not just a microtask) for input and cancellation.
// Repeated zero-delay timers can otherwise add a timer tick per record.
function yieldTask() {
  if (root.scheduler?.yield) return root.scheduler.yield();
  if (typeof MessageChannel === 'undefined') return new Promise(resolve => setTimeout(resolve, 0));
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); port2.close(); resolve(); };
    port2.postMessage(null);
  });
}
// A group of concurrent index readers can otherwise keep restarting from
// resolved cache promises without ever allowing a paint. Share one pending
// yield between the readers and sample the clock only every few hundred rows.
function createYieldPoint() {
  let remaining = 512, due = performance.now() + 8, waiting;
  return () => {
    if (waiting) return waiting;
    if (--remaining > 0) return;
    remaining = 512;
    if (performance.now() < due) return;
    waiting = yieldTask().then(() => { waiting = null; due = performance.now() + 8; });
    return waiting;
  };
}
async function readBlobChunks(blob, onBlock, check) {
  const reader = blob.stream().getReader();
  let pending = 0, total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      onBlock(value);
      pending += value.byteLength;
      if (pending >= 1024 * 1024) {
        pending = 0;
        if (check) await check();
        else await yieldTask();
      }
    }
  } catch (error) {
    try { await reader.cancel(); } catch (_) { /* preserve the original error */ }
    throw error;
  } finally { reader.releaseLock(); }
  if (total !== blob.size) fail('project.fileData');
}
// The primary comparison for both index keys is UTF-16 string order
// on column zero. A common prefix length (in code units) partitions this
// order exactly, even for nested paths, shorter names and unpaired
// surrogates. Ties stay in the same group for the original stable sort.
async function sortIndexRows(rows, compare) {
  if (rows.length < 16384 || typeof rows[0][0] !== 'string') return rows.sort(compare);
  const first = rows[0][0], cut = Math.max(first.lastIndexOf('/'), first.lastIndexOf('\\')) + 1;
  // Native sort already handles long ordered runs well. Sampling chooses
  // the algorithm only. Both paths always sort every row.
  let ordered = true;
  for (let i = 64; i < rows.length; i += 64) {
    if (rows[i][0] < rows[i-64][0]) { ordered = false; break; }
  }
  if (!cut || ordered) return rows.sort(compare);
  let due = performance.now() + 8;
  const groups = new Map();
  let last, group;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (typeof row[0] !== 'string') return rows.sort(compare);
    const key = row[0].slice(0, cut);
    if (key !== last) {
      group = groups.get(key);
      if (!group) groups.set(key, group = []);
      last = key;
    }
    group.push(row);
    // Flat directories and nearly unique prefixes do not benefit.
    if (group.length > 8192 || groups.size > 8192) return rows.sort(compare);
    if (!(i & 2047) && performance.now() >= due) { await yieldTask(); due = performance.now() + 8; }
  }
  let pos = 0;
  for (const key of [...groups.keys()].sort()) {
    const block = groups.get(key);
    if (block.length > 1) block.sort(compare);
    for (const row of block) rows[pos++] = row;
    if (performance.now() >= due) { await yieldTask(); due = performance.now() + 8; }
  }
  return rows;
}

// The folder key and recording identity end with a large array of
// primitive rows. Encode complete rows at a time, keeping the exact JSON
// separators, number rendering, escaping and UTF-8 of the one-shot form.
async function encodeIndex(header, key, rows) {
  const encoder = new TextEncoder();
  const prefix = JSON.stringify({ ...header, [key]: [] }).slice(0, -2);
  const parts = [encoder.encode(prefix)];
  let due = performance.now() + 8;
  for (let i = 0; i < rows.length; i += 2048) {
    const group = JSON.stringify(rows.slice(i, i + 2048));
    parts.push(encoder.encode((i ? ',' : '') + group.slice(1, -1)));
    if (performance.now() >= due) {
      await yieldTask();
      due = performance.now() + 8;
    }
  }
  parts.push(encoder.encode(']}'));
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let pos = 0;
  for (const part of parts) { bytes.set(part, pos); pos += part.length; }
  return bytes;
}
const HEX_BYTES = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, '0'));
async function sha256(data) {
  if (!root.crypto || !root.crypto.subtle || typeof root.crypto.subtle.digest !== 'function') fail('project.shaUnavailable');
  // Large WAVs are hashed incrementally: never materialise a 4-hour Blob as one ArrayBuffer.
  if (typeof Blob !== 'undefined' && data instanceof Blob && data.size > STREAM_THRESHOLD) {
    const hash = new Sha256();
    await readBlobChunks(data, block => hash.update(block));
    return hash.hex();
  }
  const bytes = await bytesOf(data);
  const result = new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes));
  if (result.length !== 32) fail('project.shaFailed');
  if (typeof result.toHex === 'function') return result.toHex();
  const value = new Array(result.length);
  for (let i = 0; i < result.length; i++) value[i] = HEX_BYTES[result[i]];
  return value.join('');
}
function safeDownloadName(value) {
  const plain = ui('project.defaultName'), name = typeof value === 'string' && value ? value : plain;
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || plain;
}
// Each readback has at most one parent. Walk chains iteratively to handle long projects.
// The editor can recover older files without discarding the text or the ID of a missing parent.
function checkRepetitions(state, repair = false) {
  if (!Object.values(state).some(cues => cues.some(cue => cue.repOf))) return 0;
  const byId = new Map(), done = new Set();
  let count = 0;
  for (const cues of Object.values(state)) for (const cue of cues) byId.set(cue.id, cue);
  for (const first of byId.values()) {
    if (!first.repOf || done.has(first.id)) continue;
    let cue = first;
    const path = new Set();
    while (cue.repOf && !done.has(cue.id)) {
      path.add(cue.id);
      const parent = byId.get(cue.repOf);
      if (!parent || path.has(parent.id)) {
        if (!repair) fail(parent ? 'project.repetitionCycle' : 'project.missingRepetition');
        cue.repetition_review = { previous_id: cue.repOf, reason: parent ? 'cycle' : 'missing' };
        delete cue.repOf;
        count++;
        break;
      }
      cue = parent;
    }
    for (const id of path) done.add(id);
  }
  return count;
}
// Reuse only chunks taken from the last fully validated project, never
// from the live editor. Every serialization validates the new project,
// checks links and constructs the source table before using this cache.
// Match ordered keys and values. Nested metadata other than a pair of
// sample times deliberately takes the ordinary JSON.stringify path.
const cueKeys = new Set(['id','start','end','text','orig','origNo','st','spk','ovl','repOf',
  'srt_range','srt_source','srt_source_ref']);
function sameOrder(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function sameRows(arr, at, saved) {
  const names = Object.keys(saved[0]);
  if (names.some(k => !cueKeys.has(k))) return false;
  for (let i = 0; i < saved.length; i++) {
    const a = arr[at + i], b = saved[i];
    if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.toJSON === 'function' ||
        a.id !== b.id || a.start !== b.start || a.end !== b.end || a.text !== b.text ||
        a.spk !== b.spk || a.st !== b.st || a.orig !== b.orig || a.origNo !== b.origNo ||
        a.ovl !== b.ovl || a.repOf !== b.repOf || a.srt_source !== b.srt_source ||
        a.srt_source_ref !== b.srt_source_ref || !sameOrder(Object.keys(b), names) || !sameOrder(Object.keys(a), names)) return false;
    const x = a.srt_range, y = b.srt_range;
    if (x !== y && (!Array.isArray(x) || !Array.isArray(y) ||
      x.length !== 2 || y.length !== 2 || x[0] !== y[0] || x[1] !== y[1] || typeof x.toJSON === 'function')) return false;
  }
  return true;
}
function createRecoveryWriter() {
  let cache;
  const clear = () => { cache = null; };
  function stateText(state, commit) {
    if (!commit && !cache) return JSON.stringify(state);
    const next = commit && new Map(), step = 256;
    let result = '{';
    for (const [ch, arr] of Object.entries(state)) {
      if (result.length > 1) result += ',';
      result += JSON.stringify(ch) + ':[';
      const previous = cache?.get(ch), keep = [];
      for (let i = 0; i < arr.length; i += step) {
        const prior = previous?.[i / step], n = Math.min(step, arr.length - i);
        if (i) result += ',';
        if (prior?.rows.length === n && sameRows(arr, i, prior.rows)) {
          result += prior.text;
          if (commit) keep.push(prior);
        } else {
          const rows = arr.slice(i, i + n), text = JSON.stringify(rows).slice(1, -1);
          result += text;
          if (commit) keep.push({ rows, text });
        }
      }
      if (commit) next.set(ch, keep);
      result += ']';
    }
    if (commit) cache = result.length <= 8 * 1024 * 1024 ? next : null;
    return result + '}';
  }
  function write(data) {
    const size = Object.values(data.state).reduce((n, arr) => n + arr.length, 0);
    if (size < 1024 || size > 32768) { clear(); return JSON.stringify(data); }
    // Already a validated, private JSON copy. Preserve the original position
    // of state, including when uid or the shared source table follows it.
    const fields = [];
    for (const k of Object.keys(data)) {
      const value = k === 'state' ? stateText(data.state, true) : JSON.stringify(data[k]);
      if (value !== undefined) fields.push(JSON.stringify(k) + ':' + value);
    }
    return '{' + fields.join(',') + '}';
  }
  return { clear, stateText: state => stateText(state, false), serialize: data => serialize(data, write) };
}
function serializeProject(payload) { return serialize(payload, JSON.stringify); }
function serialize(payload, stringify) {
  const data = createProject(payload);
  checkRepetitions(data.state);
  // Keep single-use descriptors inline. A repeated receipt can otherwise occupy most of a long case.
  const table = [], seen = new Map(), byIdentity = new WeakMap();
  for (const cues of Object.values(data.state)) for (const cue of cues) {
    const source = cue.srt_source;
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    let entry = byIdentity.get(source);
    if (!entry) {
      const key = JSON.stringify(source);
      entry = seen.get(key);
      if (!entry) {
        entry = { first: cue };
        seen.set(key, entry);
        byIdentity.set(source, entry);
        continue;
      }
      byIdentity.set(source, entry);
    }
    if (entry.index === undefined) {
      entry.index = table.push(source) - 1;
      entry.first.srt_source_ref = entry.index;
      entry.first.srt_source = undefined;
    }
    cue.srt_source_ref = entry.index;
    // This is the private copy about to be stringified. Undefined object
    // fields are omitted, preserving key order without deleting properties.
    cue.srt_source = undefined;
  }
  if (table.length) { data.srt_sources = table; data.version = 5; }
  const text = stringify(data);
  // A UTF-16 code unit contributes at most three UTF-8 bytes. Measure
  // exact bytes only if the upper bound could cross the file size limit.
  if (text.length * 3 > MAX_PROJECT_BYTES && new Blob([text]).size > MAX_PROJECT_BYTES) {
    const error = coreError('project.listTooLong');
    error.i18nKey = 'editor.projectTooLarge';
    throw error;
  }
  return text;
}
/** What tells the contents of one case file from another; empty where the browser cannot work it out. @param {string} text */
async function fileMark(text) {
  try { return await sha256(text.replace(/^\uFEFF/, '')); } catch { return ''; }
}
/** What the file holds when it was never on screen here: somebody else saved into it. @param {any} handle @param {Set<string>} [seen] */
async function changedElsewhere(handle, seen) {
  if (!seen?.size || typeof handle.getFile !== 'function') return null;
  let text;
  // Moved or deleted: written anew, as before. A file that is there and cannot be read is not written over.
  try { text = await (await handle.getFile()).text(); } catch (e) { if (e?.name === 'NotFoundError') return null; throw e; }
  if (!text.trim()) return null;
  const mark = await fileMark(text);
  return mark && !seen.has(mark) ? { text, mark } : null;
}
async function saveProject(options) {
  const text = serializeProject(options.data), name = safeDownloadName(options.name);
  // No awaits before the picker: browser activation belongs to the user's click.
  let handle = options.handle || null;
  if (!handle && typeof root.showSaveFilePicker === 'function') {
    try {
      handle = await root.showSaveFilePicker({ suggestedName: name, types: [{ description: ui('project.fileType'), accept: { 'application/json': ['.json'] } }] });
    } catch (e) { if (e && e.name === 'AbortError') return { saved: false, cancelled: true }; throw e; }
  }
  // A case can be replaced while the user chooses a file or a slow disk
  // stages the write. Only close() commits the staged contents to the file.
  const superseded = () => options.isCurrent && !options.isCurrent();
  const interrupted = { saved: false, superseded: true, interrupted: true };
  if (superseded()) return interrupted;
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  if (handle) {
    if (typeof handle.createWritable !== 'function') fail('project.notWritable');
    let writer;
    // A file from an earlier visit: the browser asks once more before it lets the page write into it.
    if (options.handle && typeof handle.requestPermission === 'function' && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted')
      return { saved: false, refused: true, handle };
    try {
      writer = await handle.createWritable();
      // Only for the file saved into before: one just picked was confirmed in the browser's own window.
      const found = options.handle ? await changedElsewhere(handle, options.seen) : null;
      if (found) {
        if (typeof writer.abort === 'function') await writer.abort();
        return superseded() ? interrupted : { saved: false, changed: true, handle, ...found };
      }
      if (!superseded()) await writer.write(blob);
      if (superseded()) {
        if (typeof writer.abort === 'function') await writer.abort();
        return interrupted;
      }
      // Known before it is written: a disk may report an error after all of it arrived.
      const mark = await fileMark(text);
      options.writing?.(mark);
      await writer.close();
      return { saved: true, handle, mode: 'file', mark };
    } catch (e) {
      if (writer && typeof writer.abort === 'function') { try { await writer.abort(); } catch (_) { /* retain the original write error */ } }
      throw e;
    }
  }
  if (!root.document || !root.URL || typeof root.URL.createObjectURL !== 'function') fail('project.saveUnavailable');
  const a = root.document.createElement('a'), url = root.URL.createObjectURL(blob);
  a.href = url; a.download = name;
  try { a.click(); } finally { root.setTimeout(() => root.URL.revokeObjectURL(url), 10000); }
  return { saved: false, downloaded: true, mode: 'download', handle: null, mark: await fileMark(text),
    message: ui('project.downloadSent') };
}
async function bytesOf(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const bytes = new Uint8Array(await data.arrayBuffer());
    if (bytes.byteLength !== data.size) fail('project.fileData');
    return bytes;
  }
  fail('project.fileData');
}
// Self-contained so that one copy of the very same implementation can run
// in a private Blob worker as well as on the page.
function makeChecksums() {
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let i = 0; i < 8; i++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
// Lazy, fixed-size scratch space for streaming checksums. A synchronous
// update copies the chaining words in and out, so interleaved streams are
// independent. Small inputs and partial blocks keep the scalar path.
let bulk;
function checksumKernel() {
  if (bulk !== undefined) return bulk;
  try {
    const encoded = /* wasm:base64 */ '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';
    const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
      : typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64')
      : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const { memory, sha256, crc32 } = new WebAssembly.Instance(new WebAssembly.Module(code)).exports;
    const arena = memory.buffer, table = new Uint32Array(arena, 512, 16 * 256);
    new Uint32Array(arena, 32, 64).set(SHA_K);
    table.set(CRC_TABLE);
    for (let k = 256; k < table.length; k++) {
      const c = table[k - 256];
      table[k] = CRC_TABLE[c & 255] ^ (c >>> 8);
    }
    bulk = { sha256, crc32, state: new Uint32Array(arena, 0, 8), input: new Uint8Array(arena, 16896) };
  } catch (_) { bulk = null; }
  return bulk;
}
function extendCrc32(c, bytes) {
  let i = 0;
  const kernel = bytes.length >= 512 && bytes instanceof Uint8Array && checksumKernel();
  if (kernel) {
    const { input, crc32 } = kernel, end = bytes.length - bytes.length % 16;
    while (i < end) {
      const next = Math.min(end, i + input.length);
      input.set(bytes.subarray(i, next));
      c = crc32(input.byteOffset, input.byteOffset + next - i, c);
      i = next;
    }
  }
  for (; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return c;
}
function crc32(bytes) { return (extendCrc32(0xffffffff, bytes) ^ 0xffffffff) >>> 0; }
const SHA_K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
const ror = (x,n) => (x >>> n) | (x << (32-n));
class Sha256 {
  constructor() { this.h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]); this.buf = new Uint8Array(64); this.w = new Uint32Array(64); this.used = 0; this.length = 0; }
  block(bytes,o) {
    const w=this.w, h=this.h;
    for(let i=0;i<16;i++){const p=o+i*4;w[i]=(bytes[p]<<24)|(bytes[p+1]<<16)|(bytes[p+2]<<8)|bytes[p+3];}
    for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=(w[i-16]+(ror(a,7)^ror(a,18)^(a>>>3))+w[i-7]+(ror(b,17)^ror(b,19)^(b>>>10)))>>>0;}
    let a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],k=h[7];
    for(let i=0;i<64;i++){const t1=(k+(ror(e,6)^ror(e,11)^ror(e,25))+((e&f)^(~e&g))+SHA_K[i]+w[i])>>>0,t2=((ror(a,2)^ror(a,13)^ror(a,22))+((a&b)^(a&c)^(b&c)))>>>0;k=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
    h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=k;
  }
  update(bytes) {
    this.length+=bytes.length;let o=0;
    if(this.used){const n=Math.min(64-this.used,bytes.length);this.buf.set(bytes.subarray(0,n),this.used);this.used+=n;o=n;if(this.used===64){this.block(this.buf,0);this.used=0;}}
    const kernel = bytes.length - o >= 512 && bytes instanceof Uint8Array && checksumKernel();
    if (kernel) {
      const { input, sha256, state } = kernel, end = bytes.length - (bytes.length - o) % 64;
      state.set(this.h);
      while (o < end) {
        const next = Math.min(end, o + input.length);
        input.set(bytes.subarray(o, next));
        sha256(input.byteOffset, input.byteOffset + next - o);
        o = next;
      }
      this.h.set(state);
    } else for(;o+64<=bytes.length;o+=64)this.block(bytes,o);
    if(o<bytes.length){this.buf.set(bytes.subarray(o),0);this.used=bytes.length-o;}
    return this;
  }
  hex() {
    const length=this.length, tail=new Uint8Array(this.used<56?64:128);tail.set(this.buf.subarray(0,this.used));tail[this.used]=128;
    const d=new DataView(tail.buffer);d.setUint32(tail.length-8,Math.floor(length/0x20000000),false);d.setUint32(tail.length-4,(length*8)>>>0,false);
    for(let i=0;i<tail.length;i+=64)this.block(tail,i);
    return Array.from(this.h,x=>x.toString(16).padStart(8,'0')).join('');
  }
}
return { Sha256, crc32, extendCrc32 };
}
const { Sha256, crc32, extendCrc32 } = makeChecksums();
function createChecksums() {
  const sha = new Sha256();
  let crc = 0xffffffff;
  return {
    update(bytes) { sha.update(bytes); crc = extendCrc32(crc, bytes); },
    finish() { return { hash: sha.hex(), crc: (crc ^ 0xffffffff) >>> 0, size: sha.length }; },
    snapshot() {
      const { h, buf, used, length } = sha;
      return { state: { h, buf, used, length }, crc };
    },
    accept(result, size) {
      const s = result?.state;
      if (!s || s.length !== sha.length + size || s.used !== s.length % 64 ||
          !(s.h instanceof Uint32Array) || s.h.length !== 8 ||
          !(s.buf instanceof Uint8Array) || s.buf.length !== 64 ||
          !Number.isInteger(result.crc) || result.crc !== (result.crc | 0)) return false;
      sha.h = s.h; sha.buf = s.buf; sha.used = s.used; sha.length = s.length;
      crc = result.crc;
      return true;
    }
  };
}

function checksumWorker() {
  const { Sha256, extendCrc32 } = makeChecksums();
  self.onmessage = async ({ data }) => {
    try {
      const bytes = new Uint8Array(await data.part.arrayBuffer());
      if (bytes.length !== data.part.size) throw Error();
      const sha = Object.assign(new Sha256(), data.state);
      sha.update(bytes);
      const { h, buf, used, length } = sha;
      self.postMessage({ state: { h, buf, used, length }, crc: extendCrc32(data.crc, bytes) });
    } catch (_) { self.postMessage(null); }
  };
}
function startChecksumWorker() {
  if (typeof Worker === 'undefined') return null;
  let url;
  try {
    url = URL.createObjectURL(new Blob([makeChecksums.toString(), '\n(', checksumWorker.toString(), ')();'], { type: 'text/javascript' }));
    return new Worker(url);
  } catch (_) { return null; }
  finally { if (url) URL.revokeObjectURL(url); }
}
// Only immutable Blobs built here can reuse a checksum. Never accept a digest
// from entry metadata, a filename, a caller-supplied File or a project import.
const wavChecksums = new WeakMap();
function createWavBuilder({ background = false } = {}) {
  const checksums = createChecksums(), parts = [];
  let finished = false, pending = null, failure = null, worker, abandon;
  function stopWorker() {
    if (worker) worker.terminate();
    worker = null;
  }
  function close() {
    finished = true;
    abandon?.();
    abandon = null;
    stopWorker();
    parts.length = 0;
  }
  // Only one chunk can be in flight. Send an immutable Blob and keep the
  // previous complete hash state here until the worker acknowledges it.
  // Even a failed worker midway through a WAV only costs one chunk to retry.
  async function submit(part) {
    const result = await new Promise(resolve => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = worker.onmessageerror = e => {
        e?.preventDefault?.();
        stopWorker();
        resolve(null);
      };
      try { worker.postMessage({ ...checksums.snapshot(), part }); }
      catch (_) { resolve(null); }
    });
    if (finished) return;
    // A duplicate, damaged or incomplete reply does not advance either hash.
    if (!checksums.accept(result, part.size)) {
      stopWorker();
      const bytes = await bytesOf(part);
      if (!finished) checksums.update(bytes);
    }
  }
  return {
    append(view) {
      if (failure) throw failure;
      if (finished || pending || !ArrayBuffer.isView(view)) fail('project.fileData');
      const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      // Snapshot the exact range before the decoder can reuse its PCM buffer.
      const part = new Blob([bytes]);
      parts.push(part);
      if (!background || bytes.length < 65536) return checksums.update(bytes);
      if (worker === undefined) worker = startChecksumWorker();
      if (!worker) return checksums.update(bytes);
      // Cancel can arrive while a failed worker's Blob is being read back.
      const cancelled = new Promise(resolve => { abandon = resolve; });
      pending = Promise.race([submit(part), cancelled])
        .catch(error => { failure = error; })
        .finally(() => { abandon = pending = null; });
      return pending;
    },
    close,
    finish() {
      if (failure) throw failure;
      if (finished || pending) fail('project.fileData');
      const blob = new Blob(parts, { type: 'audio/wav' });
      close();
      const { hash, crc, size } = checksums.finish();
      if (size !== blob.size) fail('project.fileData');
      wavChecksums.set(blob, { crc, hash });
      return { blob, hash };
    }
  };
}
async function blobCrc32(blob) {
  if (wavChecksums.has(blob)) return wavChecksums.get(blob).crc;
  let crc = 0xffffffff;
  await readBlobChunks(blob, block => { crc = extendCrc32(crc, block); });
  return (crc ^ 0xffffffff) >>> 0;
}
function archiveName(name) {
  string(name, label('label.archiveName'), 10000);
  if (!name || name.includes('\\') || /^[A-Za-z]:/.test(name) || name.startsWith('/') || /[\u0000-\u001f\u007f\ud800-\udfff]/u.test(name)) fail('project.archivePath');
  const segments = name.split('/');
  if (segments.some(s => !s || s === '.' || s === '..' || /[<>:"|?*]/.test(s) || /[. ]$/.test(s) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(s))) fail('project.archivePath');
  const bytes = new TextEncoder().encode(name);
  if (bytes.length > 65535) fail('project.archiveName');
  return bytes;
}
const SUMS_NAME = 'SHA256SUMS.txt';
// A file and a directory cannot share a path when the ZIP is extracted.
function archiveMembers(entries, reserveSums = false) {
  if (!Array.isArray(entries) || entries.length + Number(reserveSums) > 65535) fail('project.archiveList');
  const files = new Set(), folders = new Set();
  if (reserveSums) files.add(SUMS_NAME.toLowerCase());
  return Array.from(entries, entry => {
    record(entry, label('label.archiveEntry'));
    const { name, data } = entry, encoded = archiveName(name), key = name.normalize('NFC').toLowerCase();
    if (files.has(key) || folders.has(key)) fail('project.archiveDuplicate', { name });
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
      const folder = key.slice(0, i);
      if (files.has(folder)) fail('project.archiveDuplicate', { name });
      folders.add(folder);
    }
    files.add(key);
    return { entry, name, encoded, data };
  });
}
// Large strings remain available to the caller as text. Pack the very same
// UTF-8 snapshot that was hashed, without another conversion or CRC pass.
const packedMembers = new WeakMap();
async function withChecksums(entries, check) {
  // Snapshot names and writable buffers before yielding to the browser.
  const result = archiveMembers(entries, true).map(({ name, data }) => {
    if (data instanceof Uint8Array) data = new Uint8Array(data);
    else if (data instanceof ArrayBuffer) data = data.slice(0);
    else if (typeof data !== 'string' && !(data instanceof Blob)) fail('project.fileData');
    if (data instanceof Blob && data.size >= 0xffffffff) fail('project.archiveCapacityHint');
    return Object.freeze({ name, data });
  });
  const lines = [];
  for (const entry of result) {
    if (check) await check();
    const { name, data } = entry;
    let hash = wavChecksums.get(data)?.hash;
    const largeText = typeof data === 'string' && data.length >= 4 * 1024 * 1024;
    if (!hash && (largeText || (data instanceof Blob && data.size > STREAM_THRESHOLD))) {
      const blob = largeText ? new Blob([data]) : data, digest = new Sha256();
      let crc = 0xffffffff;
      await readBlobChunks(blob, block => {
        digest.update(block);
        crc = extendCrc32(crc, block);
      }, check);
      hash = digest.hex();
      packedMembers.set(entry, { blob, crc: (crc ^ 0xffffffff) >>> 0 });
    } else if (!hash) hash = await sha256(data);
    lines.push(hash + '  ' + name + '\n');
  }
  result.push({ name: SUMS_NAME, data: lines.join('') });
  return result;
}
async function zipEntries(entries) {
  const locals = [], central = []; let offset = 0, centralSize = 0;
  for (const { entry, encoded: name, data } of archiveMembers(entries)) {
    const cached = packedMembers.get(entry);
    const isBlob = typeof Blob !== 'undefined' && data instanceof Blob;
    const bytes = cached?.blob ?? (isBlob ? data : await bytesOf(data));
    const size = isBlob || cached ? bytes.size : bytes.byteLength;
    if (size >= 0xffffffff || offset + 30 + name.length + size >= 0xffffffff) fail('project.archiveCapacityHint');
    const crc = cached?.crc ?? (isBlob ? await blobCrc32(bytes) : crc32(bytes));
    const local = new Uint8Array(30 + name.length), l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true);
    l.setUint16(12, 33, true); // deterministic 1980-01-01, 00:00; provenance carries real times.
    l.setUint32(14, crc, true); l.setUint32(18, size, true); l.setUint32(22, size, true); l.setUint16(26, name.length, true); local.set(name, 30);
    const header = new Uint8Array(46 + name.length), c = new DataView(header.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(14, 33, true); c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true); header.set(name, 46);
    locals.push(local, bytes); central.push(header); centralSize += header.length; offset += local.length + size;
  }
  if (offset + centralSize + 22 >= 0xffffffff) fail('project.archiveCapacity');
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, central.length, true); v.setUint16(10, central.length, true);
  v.setUint32(12, centralSize, true); v.setUint32(16, offset, true);
  return new Blob([...locals, ...central, end], { type: 'application/zip' });
}
const api = { validateImport, createProject, migrateLegacyV2, mergeProjects, contents, replacedSince, saveProject, fileMark, serializeProject, createRecoveryWriter, checkRepetitions,
  MAX_PROJECT_BYTES, sha256, withChecksums, zipEntries, crc32, extendCrc32, Sha256, createChecksums, createWavBuilder, yieldTask, createYieldPoint, sortIndexRows, encodeIndex };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VDRProject = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
