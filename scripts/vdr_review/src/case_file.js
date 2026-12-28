// @ts-check
// 案件檔的內容：讀進來的檔是否有效、舊版怎麼轉換、覆誦連到哪一句，以及寫出去的文字。只處理資料，不碰磁碟與畫面。
// What a case file holds: whether a file read in is valid, how older versions are taken over, which line a readback belongs to,
// and the text that is written. Data only: no disk, no page. Joining two of them is in merge.js, saving in project.js.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && module.exports;
const I18N = inNode ? require('./i18n_core.js') : root.VDRI18n;
function label(key, params = {}) { return { key: 'core.' + key, params }; }
/** @param {string} key @param {any} [params] label: a text itself, by its key (see label()) */
function coreError(key, params = {}) {
  const field = params.label;
  return field && typeof field === 'object'
    ? I18N.error('core.' + key, { ...params, ...field.params, label: I18N.t(field.key, field.params) }, { label: field.key })
    : I18N.error('core.' + key, params);
}
const HASH = /^[0-9a-f]{64}$/i, CHANNEL = /^[ACMV][1-9][0-9]?$/;
const MAX_PROJECT_BYTES = 64 * 1024 * 1024, LAST_ID = 2 ** 52;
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
/** @param {any} value @param {number} depth @param {{ skipState?: boolean, sourceCopies?: WeakMap<object, any>, sourceRefs?: Map<object, any> }} [options] @returns {any} */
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
  const joined = review.reason === 'srt_join';
  const fields = ['reason', 'original_start', 'original_end', 'origin_t0_utc'];
  if (!joined) fields.push('placeholder_seconds');
  if (Object.keys(review).length !== fields.length || fields.some(k => !own(review, k)) ||
      (!joined && (!['legacy_zero_duration', 'srt_zero_duration'].includes(review.reason) || review.placeholder_seconds !== 0.1)))
    fail('project.timingFlag');
  const start = finite(review.original_start, label('label.originalStart')), end = finite(review.original_end, label('label.originalEnd'));
  // A subtitle across a join keeps its full mapped range until the operator checks it.
  const duration = joined ? end - start : review.placeholder_seconds;
  if ((joined ? end <= start : end !== start) || Math.max(Math.abs(start), Math.abs(end)) > 3155760000 ||
      isoTime(review.origin_t0_utc) !== review.origin_t0_utc || Math.abs((cue.end - cue.start) - duration) > 0.000001)
    fail('project.timingMismatch');
  if (cue.st !== 0) fail('project.timingUnreviewed');
}
// The first content id did not say which channel played each file. It cannot by itself
// establish that a renamed folder holds the right source. Older cases still open by
// their original recording id. A current channel mapping takes precedence even when
// the file paths are unchanged (a different configuration of a split recording).
function contentBinding(contentId) {
  return contentId ? { content_id: contentId, content_id_version: 2 } : {};
}
function matchesRecording(data, recordingId, options) {
  if (!HASH.test(recordingId || '') || !HASH.test(data.recording_id || '')) return false;
  if (data.content_id_version != null) {
    if (data.content_id_version !== 2 || !HASH.test(data.content_id || '')) return false;
    if (options?.contentId) return data.content_id === options.contentId;
  }
  const id = data.recording_id.toLowerCase();
  return id === recordingId.toLowerCase() || id === options?.keptAs;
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
  if (legacy && !(options && options.allowLegacy === true)) fail('project.legacyConfirmation');
  // Version 5 marks a shared srt_sources table. Releases before 1.8.1 read only version 4 and would
  // keep the table indexes without the table, so they must refuse these files.
  if (data.version !== 4 && data.version !== 5 && !legacy) fail('project.version');
  if (!legacy && !matchesRecording(data, expected, options))
    fail(content && data.content_id_version == null ? 'project.sourceMismatchOlder' : 'project.sourceMismatch');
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
      for (const k of ['srt_speaker', 'srt_speaker_group']) if (own(c, k) && c[k] !== undefined) string(c[k], label('label.speaker'), 1000);
      if (own(c, 'repOf') && c.repOf !== undefined) positiveId(c.repOf, label('label.repetitionId'));
      if (own(c, 'timing_review')) validateTimingReview(c.timing_review, c);
      return jsonCopy(c, 0, { sourceCopies, sourceRefs });
    });
  }
  if (own(data, 'uid')) positiveId(data.uid, label('label.nextCueId'));
  // Numbers are left for the lines still to come: one more than the last safe integer could not be saved.
  if (maxId >= LAST_ID) fail('project.idLimit');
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
  if (content) Object.assign(out, contentBinding(content)); else if (own(out, 'content_id') && !HASH.test(out.content_id)) delete out.content_id;
  // The sounds exported from it are of this recording too, whatever its folder was called then.
  const exported = out.extra?.transcription_exports;
  if (content && !legacy && Array.isArray(exported)) for (const e of exported)
    if (e && e.recording_id === data.recording_id && (!e.content_id || e.content_id === data.content_id))
      Object.assign(e, contentBinding(content));
  out.uid = Math.max(data.uid < LAST_ID ? data.uid : 1, maxId + 1);
  if (legacy) out.migration = { from_version: 3, source_binding: 'explicit_user_confirmation', note: '舊版主檔未記錄錄音指紋；來源由使用者人工確認' };
  return out;
}
/** The case on screen as a case file, checked in the same way. @param {any} payload */
function createProject(payload) {
  return validateImport(payload, payload && payload.recording_id);
}
// Version 2 stored UTC seconds within an unknown calendar day. Only an
// explicitly supplied, validated date can bind it to a source recording.
/** @param {any} data @param {any} recordingId @param {any} utcDate @param {{ allowZeroDuration?: boolean }} [options] */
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
// Each readback has at most one parent. Walk chains iteratively to handle long projects.
// The editor can recover older files without discarding the text or the ID of a missing parent.
/** How many links were taken off (repair), or an error for the first bad one. @param {Record<string, any[]>} state */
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
  'srt_range','srt_source','srt_source_ref','srt_speaker','srt_speaker_group']);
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
        a.srt_source_ref !== b.srt_source_ref || a.srt_speaker !== b.srt_speaker || a.srt_speaker_group !== b.srt_speaker_group || !sameOrder(Object.keys(b), names) || !sameOrder(Object.keys(a), names)) return false;
    const x = a.srt_range, y = b.srt_range;
    if (x !== y && (!Array.isArray(x) || !Array.isArray(y) ||
      x.length !== 2 || y.length !== 2 || x[0] !== y[0] || x[1] !== y[1] || typeof (/** @type {any} */ (x)).toJSON === 'function')) return false;
  }
  return true;
}
/** Writes the same text as serializeProject, for a case that is written again and again. */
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
/** The text of the case file. @param {any} payload @returns {string} */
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
const api = { matchesRecording, contentBinding, validateImport, createProject, migrateLegacyV2, checkRepetitions, serializeProject, createRecoveryWriter, MAX_PROJECT_BYTES,
  // The checks and errors that merge.js, package.js and project.js share.
  fail, label, record, string, jsonCopy, sameOrder };
if (inNode) module.exports = api; else root.VDRCaseFile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
