// @ts-check
// 兩份案件檔怎麼合成一份：哪些句子相同、誰改過或刪過、設定與事件筆記取哪一邊，以及案件檔裡記著的「先前的內容」。只處理資料。
// Two copies of one case joined: which lines are the same, what either side changed or took out, whose settings and notes count,
// and the list of earlier contents that a case file carries for it. Data only; both sides are checked by case_file.js first.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && module.exports;
/** @type {typeof import('./case_file.js')} */
const CASE_FILE = inNode ? require('./case_file.js') : root.VDRCaseFile;
/** @type {typeof import('./speakers.js')} */
const SPEAKERS = inNode ? require('./speakers.js') : root.VDRSpeakers;
const { validateImport, createProject, checkRepetitions, jsonCopy, sameOrder, fail } = CASE_FILE;
const own = Object.hasOwn;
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
/**
 * Whether a case goes on from one that held what is listed: it still has all of it, or says that it replaced it. So a case file that was
 * moved is told from that of somebody else. Speakers and settings alone do not tell. @param {any} project @param {string[]} list
 */
function goesOnFrom(project, list) {
  const keyOf = item => readEntry(item)?.key, there = new Set([...contents(project), ...Array.isArray(project.replaced) ? project.replaced : []].map(keyOf));
  return list.some(item => !/^[ps]-/.test(item)) && list.every(item => there.has(keyOf(item)));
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
  const base = createProject(current), other = validateImport(incoming, base.recording_id, { contentId: base.content_id_version === 2 ? base.content_id : undefined });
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
  const step = new Map(/** @type {[Map<string, any>, any[]][]} */ ([[known, past], [theirs, theirPast]]).map(([side, all]) => [side, new Map(all.map(e => [e.id, e]))]));
  const unlinked = (key, id, by, at, lines) => {
    const marks = parseInt(key.slice(key.lastIndexOf('-') + 1), 16), linked = apartFromMarks(key) + '-' + (marks & ~16 | 8).toString(16),
      gone = by.get(linked), went = step.get(at).get(id);
    return linked !== key && !by.has(key) && !at.has(key) && !!gone && gone.n % 2 === 1 && !lines.has(gone.id) && went?.key === linked && went.n <= gone.n;
  };
  // ahead: something on screen that the other file does not hold as it is.
  let nextId = base.uid, existingCount = 0, marked = 0, updated = 0, removed = 0, ahead = false, relinked = false;
  for (const [ch, cues] of Object.entries(base.state)) for (const cue of cues) {
    existingCount++;
    here.set(cue.id, { ch, cue, key: lineKey(ch, cue, t0), taken: false, gone: false, there: null, next: null });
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
        mine.gone = true; mine.next = next; removed++;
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
      // A name counts before a number of the transcriber, and that before nothing.
      const more = SPEAKERS.rank(next) - SPEAKERS.rank(cue), who = side(2) !== 2 ? side(2) : more ? +(more > 0) : SPEAKERS.rank(cue) < 2 ? 1 : 2, when = side(1);
      if (words === 2 || who === 2 || when === 2 && !(cue.start < next.end && next.start < cue.end)) { apart.add(mine.key + node.key); continue; }
      if (when === 2) clashes.push({ channel: mine.ch, text: words ? next.text : text, current: [cue.start, cue.end], incoming: [next.start, next.end] });
      if (words) cue.text = next.text;
      if (who) SPEAKERS.take(cue, next);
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
  const rest = c => cueSignature({ ...c, start: 0, end: 0, text: '', spk: '', srt_speaker: undefined, srt_speaker_group: undefined, st: 0, ovl: false, repOf: undefined,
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
    if (inHere !== 1 || inOther !== 1 || here.get(mine.id).taken || SPEAKERS.rank(mine) === 2 && SPEAKERS.rank(cue) === 2 && mine.spk !== cue.spk || rest(mine) !== rest(cue)) return;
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
      const more = [SPEAKERS.rank(cue) > SPEAKERS.rank(previous) && (SPEAKERS.take(previous, cue), true), !previous.ovl && cue.ovl && (previous.ovl = true),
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
    // What it read back may have gone to another channel there.
    const target = there?.repOf && place(there.repOf) || order.next && place(order.next.cue.id) || joined(order);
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
  // Files merged here that the file does not know of. Sounds exported here are no work to save: they go into the file with the next change.
  const noted = new Set((other.import_history || []).map(x => JSON.stringify(x)));
  const more = same && (base.import_history || []).some(x => !noted.has(JSON.stringify(x)));
  if (same) { const history = together(project.import_history, other.import_history, 1000); if (history.length) project.import_history = history; }
  else if (added.length || updated || removed) {
    /** @type {any} */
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
const api = { mergeProjects, contents, goesOnFrom, replacedSince };
if (inNode) module.exports = api; else root.VDRMerge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
