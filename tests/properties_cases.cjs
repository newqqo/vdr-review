// SPDX-License-Identifier: MIT
'use strict';
// Fixed Node entry point for test_vdr_properties.py: rules that hold for any data, tried on invented cases, texts, sentences and
// sounds. The seeds are fixed, so that every run tries the same data. A case gives how often each rule was tried and the first
// broken example of each. More seeds by hand: node tests/properties_cases.cjs <case> <first seed> <rounds>
const path = require('node:path'), fs = require('node:fs'), crypto = require('node:crypto');
const src = name => path.resolve(__dirname, '../scripts/vdr_review/src', name);

/** Random numbers from a seed (mulberry32), and what is made of them. */
function random(seed) {
  let a = seed >>> 0;
  const next = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, int, pick: list => list[int(0, list.length - 1)], chance: p => next() < p, many: (lo, hi, make) => Array.from({ length: int(lo, hi) }, (_, i) => make(i)) };
}
/** Tries `one` with each seed. It calls rule(name, whether it held, the example); an error counts as the rule `runs`. */
async function rounds(count, one) {
  const tried = {}, broken = [], first = +(process.argv[3] || 1), last = first + +(process.argv[4] || count);
  for (let seed = first; seed < last; seed++) {
    const rule = (name, held, example) => {
      tried[name] = (tried[name] || 0) + 1;
      if (!held && !broken.some(x => x.rule === name)) broken.push({ rule: name, seed, example: JSON.stringify(typeof example === 'function' ? example() : example)?.slice(0, 6000) });
    };
    try { await one(random(seed), rule); rule('runs', true); } catch (e) { rule('runs', false, String(e.stack).split('\n').slice(0, 4)); }
  }
  return { tried, broken };
}
const copy = x => JSON.parse(JSON.stringify(x)), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), ms = s => Math.round(s * 1000), p2 = n => String(n).padStart(2, '0');
const T0 = Date.UTC(2030, 0, 1, 8), HASH = 'a'.repeat(64);

// ---------- texts ----------
/** What has made trouble in some file or other: quotes and separators, line ends, starts of a formula, marks that cannot be seen, halves of a character, words that mean something to a program. */
const AWKWARD = ['"', '""', ',', ';', '\t', '\n', '\r\n', '\n\n', ' \n \n', "'", '=1+1', '+886', '-5', '@A1', '=HYPERLINK("x","y")', '005', '1-2', '10:30', '\\', '\\n', '\\u0041', '/', '</script>', '<!--', '&amp;', '%d', '{line}', '${x}', '$&',
  '\v', '\f', '\u0001', '\u001b[0m', '\u007f', '\u0085', '\u00a0', '\u2028', '\u2029', '\u200b', '\u200f', '\u3000', '\ufeff', '\u{1f6a2}', 'e\u0301', '\u00e9', 'null', '__proto__', 'constructor', '270 --> 280', '7', '〔', '左舵十度', '。', 'ﾊｰﾄﾞ', 'hard a port'];
const awkward = (r, lo = 0, hi = 5) => r.many(lo, hi, () => r.pick(AWKWARD)).join(r.pick(['', ' ']));

// ---------- cases ----------
const P = require(src('project.js'));
const line = (r, id, no, start, text) => ({ id, start, end: +(start + r.pick([.5, 1.25, 3])).toFixed(3), text, spk: r.pick(['', 'Master', 'Pilot']), st: r.int(0, 3), orig: '', origNo: no, ovl: r.chance(.15) });
const whole = (state, more = {}) => ({ version: 4, recording_id: HASH, t0_utc: new Date(T0).toISOString(), tz_hours: 8, state, uid: Math.max(0, ...Object.values(state).flat().map(c => c.id)) + 1, spks: ['Master', 'Pilot'], spkColor: { Pilot: '#123456' },
  extra: { events: '08:00 left the berth', other: '', fixed: false, time_offset_s: 0, time_offset_basis: '' }, ...more });
const byName = (a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
/** What counts of the lines, whatever their numbers: `origNo` tells a line from the others and stays with it. Being listened to is not taken back by a merge, a mark is. */
function lines(p) {
  const names = new Map(Object.values(p.state).flat().map(c => [c.id, c.origNo]));
  return Object.entries(p.state).flatMap(([ch, list]) => list.map(c => [String(c.origNo), ch, ms(c.start), ms(c.end), c.text, c.spk, c.st > 1 ? c.st : 0, !!c.ovl, names.get(c.repOf) ?? null])).sort(byName);
}
/** The same with the notes and a setting, each as one more line. */
const work = p => [...lines(p), ...p.extra.events.split('\n').filter(x => x.trim()).map(x => [x]), ['Setting', p.extra.other]].sort(byName);

/** Somebody with the case on screen, who saves files and takes in those of others as editor.js does. */
class Desk {
  constructor(p) { this.take(p); }
  take(p) { this.p = copy(p); this.list = p.replaced || []; this.left = P.contents(this.p); this.gone = []; }
  file() { for (const l of Object.values(this.p.state)) l.sort((a, b) => a.start - b.start || a.end - b.end || a.id - b.id); const { replaced, ...p } = this.p, list = P.replacedSince(this.list, this.left, P.contents(p)); return copy(list.length ? { ...p, replaced: list } : p); }
  save() { const d = this.file(); this.list = d.replaced || []; this.left = P.contents(d); return d; }
  all() { return Object.entries(this.p.state).flatMap(([ch, list]) => list.map(c => ({ ch, c }))); }
}
/**
 * One change by one person to something that the other has not changed since; gives what was changed. `was` keeps the earlier words of every line, `read` the lines that others read back:
 * those are not taken out here. A readback is not given to another line either: the list of changes in a case file says that a line reads one back, not which.
 */
function change(r, desk, free, numbers, was, read) {
  const p = desk.p, able = desk.all().filter(x => free(x.c.origNo)), what = able.length ? r.pick(['words', 'words', 'back', 'speaker', 'time', 'mark', 'over', 'channel', 'remove', 'undo', 'add', 'readback', 'note', 'setting']) : 'add';
  if (what === 'setting') { if (!free('Setting')) return null; p.extra.other = 'set ' + numbers.next++; return 'Setting'; }
  if (what === 'note') {   // one more, or one of them taken out
    const notes = p.extra.events.split('\n'), i = r.int(0, notes.length), no = '08:' + p2(numbers.next % 60) + ' note ' + numbers.next++;
    if (notes[i] && r.chance(.4)) { if (!free(notes[i])) return null; const [gone] = notes.splice(i, 1); p.extra.events = notes.join('\n'); return gone; }
    notes.splice(i, 0, no); p.extra.events = notes.join('\n'); return no;
  }
  if (what === 'add') { const no = 'L' + numbers.next++, ch = r.pick(Object.keys(p.state)), c = line(r, p.uid++, no, r.int(0, 90), 'said ' + no); p.state[ch].push(c); return no; }
  if (what === 'undo') {   // a line taken out is put back as it was
    const x = desk.gone.filter(x => free(x.c.origNo)).pop(); if (!x) return null;
    desk.gone.splice(desk.gone.indexOf(x), 1); p.state[x.ch].push(x.c); return x.c.origNo;
  }
  const { ch, c } = r.pick(able), said = desk.all().map(x => x.c).filter(x => x.id < c.id && !desk.lost(x.origNo)), take = () => { p.state[ch].splice(p.state[ch].indexOf(c), 1); };
  if (what === 'words') { (was[c.origNo] ||= [c.text]).push(c.text = c.text + r.pick([' now', ' ten', '?'])); c.st = 1; }
  else if (what === 'back') { if (!was[c.origNo]) return null; c.text = r.pick(was[c.origNo]); }
  else if (what === 'speaker') c.spk = r.pick(['', 'Master', 'Pilot', 'Mate']);
  else if (what === 'time') { c.start = +(c.start + r.pick([-.25, .5, 40])).toFixed(3); c.end = +(c.start + r.pick([.5, 2])).toFixed(3); }
  else if (what === 'mark') c.st = r.int(1, 3);
  else if (what === 'over') c.ovl = !c.ovl;
  else if (what === 'channel') { take(); p.state[r.pick(Object.keys(p.state))].push(c); }
  else if (what === 'readback') { if (!said.length || c.repOf) return null; const order = r.pick(said); c.repOf = order.id; read.add(order.origNo); }
  else { if (read.has(c.origNo)) return null; take(); desk.gone.push({ ch, c }); }
  return c.origNo;
}
/** The case as it is when both have everything: each line, note and setting taken over from whoever changed it last. */
function follow(truth, desk, no) { const x = work(desk.p).find(x => x[0] === no); if (x) truth.set(no, x); else truth.delete(no); }

// ---------- files read back ----------
/** CSV as RFC 4180 has it, with nothing forgiven: a quote opens a cell only at its start and closes it only before a comma, a line end or the end. */
function readCsv(text) {
  const cell = /"((?:[^"]|"")*)"|([^",\r\n]*)/y, rows = [[]];
  for (let at = text.charCodeAt(0) === 0xfeff ? 1 : 0; ;) {
    cell.lastIndex = at; const m = cell.exec(text); at = cell.lastIndex;
    rows.at(-1).push(m[1] === undefined ? m[2] : m[1].replaceAll('""', '"'));
    if (at === text.length) return rows;
    if (text[at] === ',') { at++; continue; }
    if (!text.startsWith('\r\n', at)) throw Error('more after the end of a cell: ' + JSON.stringify(text.slice(Math.max(0, at - 20), at + 20)));
    at += 2; if (at === text.length) return rows;
    rows.push([]);
  }
}
/** What a spreadsheet would work out instead of showing it. A plain number may stay one. */
const formula = cell => /^\s*[=+\-@]/.test(cell) && !/^-?\d+(?:\.\d+)?$/.test(cell);
/** Every row as wide as the head, no cell a formula, and `count` rows where that is known. */
function sheet(rule, text, count, example) {
  const rows = readCsv(text), odd = rows.find(row => row.length !== rows[0].length) || rows.flat().find(formula);
  rule('cells', odd === undefined && (count === null || rows.length === count + 1), () => ({ odd, rows: rows.length, count, ...example }));
  return rows.slice(1);
}
/** The words as a cell holds them: with an apostrophe before what a spreadsheet would change. */
const kept = (cell, words) => cell === words || cell === "'" + words;

// ---------- sentences ----------
const V = require(src('vdr.js'));
const seal = s => { let x = 0; for (let i = 1; i < s.length; i++) x ^= s.charCodeAt(i); return s + '*' + (x & 255).toString(16).toUpperCase().padStart(2, '0'); };
/** One of each kind that some part of the tool reads. */
const SENTENCES = ['$GPGGA,080000.00,2230.0000,N,12000.0000,E,1,08,1.0,10,M,,,,', '$GNGNS,080000.00,2230.0000,N,12000.0000,E,AN,08,1.0,1,1,,', '$GPRMC,080000.00,A,2230.0000,N,12000.0000,E,10.0,90.0,010130,,,A', '$GPVTG,90.0,T,,M,10.0,N,,K,A',
  '$HEHDT,90.0,T', '$HETHS,90.0,A', '$VDVBW,-1.5,0.1,A,1.5,0.1,A', '$VWVHW,90.0,T,,M,10.0,N,,K', '$VDVLW,100.0,N,10.0,N', '$GPZDA,080000.00,01,01,2030,00,00', '$GPGLL,2230.0000,N,12000.0000,E,080000,A,A', '$GPDTM,W84,,0.0,N,0.0,E,,W84',
  '$AGRSA,-5.0,A,5.0,A', '$AGROR,-5.0,A,5.0,A,B', '$AGHTD,A,5.0,L,M,T,,,,,90.0,,90.0,T,A,A,A,90.0', '$ERETL,080000,O,04,30,B,1', '$IITRC,1,50,P,20,P,,B', '$IITRD,1,50,P,20,P,', '$ERRPM,S,1,90.0,50,A', '$IIPRC,50,A,50,P,50,P,B,1', '$TIROT,-10.0,A',
  '$WIMWV,30.0,R,10.0,N,A', '$WIMWD,30.0,T,,M,10.0,N,5.1,M', '$SDDPT,20.0,0.5', '$SDDBT,,f,20.0,M,,F', '$ERALR,080000,001,A,V,MADE UP', '$VRALF,1,1,0,080000,B,A,V,,3008,1,1,0,MADE UP', '$VRALF,2,2,0,,,,,,,,,,MADE UP', '$FEALA,080000,FR,01,001,100,N,V,MADE UP',
  '$VRALC,01,01,00,1,,3008,1,1', '$FEFIR,E,080000,FD,001,000,A,V,MADE UP', '$WAWAT,E,080000,WL,001,000,H,A,MADE UP', '$FDDOR,E,080000,DR,001,000,O,O,MADE UP', '$VREVE,080000,CAM1,MADE UP', '$AITXT,01,01,001,MADE UP', '$ERXDR,T,90,R,SHAFT', '$ERXDR,S,1,,BR STOP',
  '$RYRCS, 600, 450, 100,1,0800,0000*00', '$LDXA-05.0', '$PJRCL,VR,1,JFE-380,A,1.02,2.01,,', '$PDANA,2,1,3,2000,2000,7', '$PRMS,1,2,1,1,0,0,0,0'];
/** An AIS message of random bits: the kind that is asked for, or none that is known. */
function ais(r) {
  const kind = r.pick([1, 4, 5, 9, 12, 14, 18, 19, 21, 24, 27]), n = r.pick([7, 28, 28, 53, 71, r.int(1, 90)]), six = v => String.fromCharCode(v < 40 ? v + 48 : v + 56);
  const text = six(kind) + r.many(n, n, () => six(r.chance(.3) ? 0 : r.int(0, 63))).join(''), parts = text.length > 60 ? 2 : 1, talker = r.pick(['AIVDM', 'AIVDM', 'AIVDO']), seq = parts > 1 ? r.int(0, 9) : '', fill = r.pick([0, 0, 2]);
  return Array.from({ length: parts }, (_, i) => '!' + [talker, parts, i + 1, seq, 'A', text.slice(i * 40, i + 1 < parts ? (i + 1) * 40 : undefined), i + 1 < parts ? 0 : fill].join());
}
/** A sentence that lost, gained or changed something on its way, and sometimes was sealed after that: a device that sends nonsense. */
function mangle(r, s) {
  const FIELDS = ['', '-', '+', '.', '1e9', '-0', 'NaN', '999999', '99', 'A', 'V', '0x1F', ' 5', '5 ', '\u00e9', '=1+1', '"', "'", '$', '!', '*', '\u0001'];
  for (let k = r.int(1, 3); k--;) {
    const at = r.int(1, s.length), fields = s.split(','), i = r.int(0, fields.length - 1);
    s = r.pick([() => s.slice(0, at), () => s.slice(0, at) + s.slice(at + 1), () => s.slice(0, at) + String.fromCharCode(r.int(1, 255)) + s.slice(at + 1), () => fields.with(i, r.pick(FIELDS)).join(), () => fields.toSpliced(i, 1).join(), () => fields.toSpliced(i, 0, r.pick(FIELDS)).join()])();
  }
  return s;
}
/** Every time in what a pass gives, by the name `t`. */
function* times(x) {
  if (!x || typeof x !== 'object') return;
  if (x instanceof Map || x instanceof Set) { for (const v of x.values()) yield* times(v); return; }
  if (ArrayBuffer.isView(x)) return;
  for (const [k, v] of Object.entries(x)) if (k === 't') { if (typeof v === 'number') yield v; else yield* v; } else yield* times(v);
}
/** All that the page makes of the sentences of a period: nothing throws, and nothing happened before the first of them or after the last. */
function passes(rule, records) {
  const at = records.map(x => x.t).filter(Number.isFinite), from = Math.min(...at), to = Math.max(...at), example = () => records.slice(0, 12).map(x => [x.t - T0, x.port, x.s]);
  const nav = V.navSeries(records), seen = V.decodeAis(records), conning = V.conningSeries(records), { alerts, alertQuiet, holes, ...rest } = conning;
  const found = [...times(nav), ...times(seen), ...times(rest), ...times(V.sourceIndex(records)), ...V.streamSummary(records).flatMap(x => [x.first, x.last]),
    ...Object.values(seen.positions).flat().map(x => x[0]), ...Object.values(seen.stations).flatMap(x => Object.values(x)).flatMap(x => x.track).map(x => x[0])];
  rule('times', found.every(t => t >= from && t <= to), () => [found.find(t => !(t >= from && t <= to)) - T0, example()]);
  // An alarm that is no longer sent counts for ten minutes more.
  rule('alarms', alerts.every(x => x.t >= from && x.t <= to + 600000 && x.n >= 0 && x.stale >= 0) && V.alarmTable(conning.rawEvents, conning, from, to).every(a => a.spans.every(x => x.from >= from && x.to <= to && x.to >= x.from) && a.count >= 0 && a.total >= 0), example);
  const places = [...nav.fixes, ...seen.ownFixes, ...Object.values(seen.positions).flat().map(x => ({ lat: x[1], lon: x[2] }))];
  rule('places', places.every(x => Math.abs(x.lat) <= 90 && Math.abs(x.lon) <= 180), example);
  return found.length;
}
const ascii = s => [...s].map(c => c.charCodeAt(0) & 255), be32 = n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255];

/** The Events tab on a small stand-in for the page: gives the two files of its button for the sentences and the lines of a minute. */
function eventsPage() {
  global.window ||= globalThis; global.localStorage = { getItem: () => null, setItem() {} };
  const I = global.VDRI18n = require(src('i18n_app.js')), load = (file, name) => new Function(fs.readFileSync(src(file), 'utf8') + '\nreturn ' + name + ';')();
  require(src('i18n_ui.js')); Object.assign(global, { DSP: require(src('dsp.js')), VDR: V, VDRProject: P, VDRViewUtil: require(src('view_util.js')), VDRHeard: require(src('heard.js')), VDRSpeakers: require(src('speakers.js')), VDRReport: require(src('report.js')), VDRInputs: require(src('inputs.js')), VDRFuruno: require(src('furuno.js')) });
  global.VDRAlarmsView = load('view_alarms.js', 'VDRAlarmsView');
  const Events = load('view_events.js', 'VDREventsView'), Digital = load('view_digital.js', 'VDRDigitalView'), tr = (key, params) => I.t('appui.' + key, params), at = (t, zone) => new Date(t + zone * 1000).toISOString().slice(0, 19).replace('T', ' '), plain = () => '';
  return async (records, state) => {
    const nodes = {}, to = T0 + 60000, S = { conning: V.conningSeries(records), aisTexts: [], fixChanges: [], inputs: null, extras: null, cls: { audio: {}, furuno: { digital_configs: [], analog_configs: [] } }, streams: { config: null }, screens: null };
    const node = id => nodes[id] ||= { value: '', open: true, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, querySelector: () => null, querySelectorAll: () => [], closest: () => null, addEventListener() {}, setAttribute() {} };
    const page = { $: node, tr, esc: String, html: (id, draw) => { draw(); }, text() {}, errorText: String, fmtDT: t => at(t, 0), fmtDTAt: at, fmtClock: String, sourceLabel: String, screenLabel: String, confText: plain, chInputs: () => [], infoNote: plain, S, W0: T0, W1: to, NAME: 'made', tz: () => 0, ofs: () => 0,
      ofsBasis: plain, reviewStart: () => T0, reviewEnd: () => to, tNow: () => T0 / 1000, queryMs: t => t * 1000, seekReport() {}, editor: () => ({ state: () => state }), au: { paused: true }, coded: (group, code) => code || '', pumpText: String, timeLink: plain, clockMs: String, noteMarkers: () => [], shipAt: () => [] };
    let file; global.VDRViewUtil.download = (name, blob) => { file = blob; };
    const digital = Digital.create(page); S.refreshDigitalWindow?.(T0, to);
    const view = Events.create({ ...page, digital }), press = async by => { node('eventBy').onclick({ target: { closest: () => ({ dataset: { by } }) } }); await node('seqCsv').onclick(); return file.text(); };
    view.renderSeq();
    return { time: await press('time'), alarm: await press('alarm') };
  };
}
const cases = {
  // ---------- two copies of one case ----------
  /** Two people work on for some rounds, each on lines that the other has not changed, and take in each other's file now and then: whoever has just done so has the work of both. */
  merge: () => rounds(100, (r, rule) => {
    const numbers = { next: 1 }, state = Object.fromEntries(['A1', 'A2', 'M1'].slice(0, r.int(1, 3)).map(ch => [ch, []])), was = {}; let id = 1;
    for (const list of Object.values(state)) list.push(...r.many(0, 6, i => { const no = 'L' + numbers.next++; return line(r, id++, no, i * 8 + r.int(0, 5), 'said ' + no); }));
    const start = whole(state), desks = [new Desk(start), new Desk(start)], truth = new Map(work(start).map(x => [x[0], x])), read = new Set(), open = [new Set(), new Set()], steps = [];
    for (const desk of desks) desk.lost = no => !truth.has(no);   // taken out by the other one, who has not handed that over yet
    for (let round = r.int(1, 4); round--;) {
      for (const i of [0, 1]) for (let k = r.int(0, 4); k--;) {
        const no = change(r, desks[i], x => !open[1 - i].has(x), numbers, was, read);
        if (no) { open[i].add(no); follow(truth, desks[i], no); steps.push([i, no, ...(truth.get(no) || ['out']).slice(1)]); }
        if (r.chance(.2)) desks[i].save();
      }
      const expected = [...truth.values()].sort(byName), example = found => () => ({ start: work(start), steps, expected: expected.filter(x => !found.some(y => same(x, y))), found: found.filter(x => !expected.some(y => same(x, y))) });
      const files = desks.map(d => d.save()), own = P.mergeProjects(files[0], files[0]);
      rule('itself', same(own.project, P.createProject(files[0])) && !Object.entries(own.stats).some(([k, n]) => k !== 'duplicates' && n), () => ({ file: files[0], stats: own.stats }));
      const both = [0, 1].map(i => P.mergeProjects(files[i], files[1 - i]));
      for (const i of [0, 1]) {
        const got = work(both[i].project), twice = P.mergeProjects(both[i].project, files[1 - i]);
        rule('both', same(got, expected), example(got));
        rule('twice', same(work(twice.project), got) && !['added', 'updated', 'removed', 'notes', 'settings', 'kept'].some(k => twice.stats[k]), () => ({ ...example(work(twice.project))(), stats: twice.stats }));
      }
      // Both go on from what they have now, or only one of them has taken in the file of the other.
      for (const i of r.pick([[0, 1], [0, 1], [0], [1]])) { desks[i].take(both[i].project); open[1 - i].clear(); }
    }
  }),
  /** Two transcripts of the same recording that know nothing of each other, begun at different times: every line of either is in the outcome, whichever takes in the other. */
  apart: () => rounds(150, (r, rule) => {
    const words = ['steady', 'midships', 'port ten', 'aye', ''], make = shift => { let id = 1; return whole(Object.fromEntries(['A1', 'A2'].map(ch => [ch, r.many(0, 7, () => { const c = line(r, id++, null, r.int(0, 12) - shift, r.pick(words)); return r.chance(.2) ? { ...c, repOf: undefined, note: { made: [1, 'up'] } } : c; })])), { t0_utc: new Date(T0 + shift * 1000).toISOString() }); };
    const a = make(0), b = make(r.pick([0, 0, 2, -3])), at = (p, c, ch, who) => [ch, Date.parse(p.t0_utc) + ms(c.start), Date.parse(p.t0_utc) + ms(c.end), c.text, who].join('|');
    // A line without a speaker may get that of the same words at the same time in the other file.
    const all = p => Object.entries(p.state).flatMap(([ch, list]) => list.map(c => at(p, c, ch, c.spk))), any = p => Object.entries(p.state).flatMap(([ch, list]) => list.map(c => at(p, c, ch, '')));
    for (const [x, y] of [[a, b], [b, a]]) {
      const got = P.mergeProjects(x, y).project, have = new Set([...all(got), ...any(got)]), lost = [...all(x), ...all(y)].filter(k => !have.has(k));
      rule('kept', !lost.length && all(got).length <= all(x).length + all(y).length, () => ({ lost, x: all(x), y: all(y) }));
      rule('written', same(lines(P.validateImport(JSON.parse(P.serializeProject(got)), HASH)), lines(got)), () => got);
    }
  }),
  // ---------- the case file ----------
  /** Written and read, a case is the same, whatever its texts hold; and the copy kept while typing is the same text. */
  file: () => rounds(80, (r, rule) => {
    const receipts = r.many(1, 3, i => ({ name: awkward(r) + '.srt', srt_sha256: String(i).repeat(64), channel: 'A1' })), many = r.chance(.03) ? 1100 : 8, short = many === 8; let id = 1;   // a long one has lines all alike: only those are not written anew each time
    const state = Object.fromEntries(['A1', 'M2'].map(ch => [ch, r.many(short ? 0 : many, many, i => ({ ...line(r, id++, r.pick([null, 7, awkward(r)]), i * 3 - 5 + r.int(0, 999) / 1000, awkward(r)), spk: awkward(r, 0, 2), orig: awkward(r),
      ...(short && r.chance(.4) ? { srt_source: r.pick(receipts), srt_range: [i, i + 1] } : {}), ...(short && r.chance(.2) ? { made_up: { [awkward(r) + 'x']: [awkward(r), null, 1.5, true] } } : {}) }))]));
    const list = Object.values(state).flat(); for (const c of list) if (short && c.id > 1 && r.chance(.1)) c.repOf = r.int(1, c.id - 1);
    const p = whole(state, { spks: r.many(0, 4, () => awkward(r)), spkColor: { [awkward(r) + 'x']: '#abc' }, extra: { events: awkward(r, 0, 12), other: awkward(r), fixed: r.chance(.5), time_offset_s: 1.5, time_offset_basis: 'x' + awkward(r) }, saved_by: awkward(r) });
    const text = P.serializeProject(p), back = P.validateImport(JSON.parse(text), HASH), plain = P.createProject(p);
    rule('same', require('node:util').isDeepStrictEqual(back, plain) && Object.keys(state).every(ch => same(back.state[ch].map(c => [c.id, c.start, c.end, c.text, c.spk, c.orig, c.origNo, c.repOf, c.srt_source, c.made_up]), state[ch].map(c => [c.id, c.start, c.end, c.text, c.spk, c.orig, c.origNo, c.repOf, c.srt_source, c.made_up])))
      && same([back.spks, back.extra, back.saved_by], [p.spks, p.extra, p.saved_by]), () => p);
    rule('again', P.serializeProject(back) === text, () => p);
    const writer = P.createRecoveryWriter();
    for (let k = short ? 1 : 9; k--;) {
      rule(short ? 'copy' : 'longCopy', writer.serialize(p) === P.serializeProject(p), () => p.uid);
      if (list.length) { const c = r.pick(list); r.pick([() => { c.text = awkward(r); }, () => { c.spk = 'Mate' + k; }, () => { c.st = r.int(0, 3); }, () => { c.orig = awkward(r); }, () => { c.end += 1; }, () => { delete c.repOf; }])(); if (r.chance(.2)) state.A1.splice(r.int(0, state.A1.length), 0, line(r, p.uid++, null, 5, awkward(r))); }
    }
  }),
  // ---------- texts for others ----------
  /** The subtitles and the review CSV hold every line of the period with its words and its times. */
  texts: () => rounds(150, async (r, rule) => {
    const { create } = require(src('export_text.js')), { readSrtFile } = require(src('srt.js')), many = r.chance(.03), length = 60, shift = r.pick([0, 2.5, -30]);
    let id = 1, at = -2; const list = r.many(many ? 600 : 0, many ? 600 : 9, () => { at += r.int(0, 7000) / 1000 / (many ? 60 : 1); return { ...line(r, id++, null, +at.toFixed(3), awkward(r)), st: r.int(0, 1), spk: r.pick(['', '', 'Mate', awkward(r, 0, 2).replace(/[\r\n]/g, ' ')]), orig: awkward(r) }; });
    const files = create({ lines: () => ({ A1: list }), channels: ['A1'], name: () => 'made', duration: () => length, offset: () => shift, elapsed: s => s.toFixed(3), date: (s, more = 0) => new Date(T0 + ms(s + more)).toISOString(), gaps: () => [], pending: () => null, ship: () => null });
    // Without empty lines, as one would end the subtitle, and without the space around. A speaker is typed into a field of one line.
    const full = text => text.split(/\r\n|\n/).filter(x => x.trim()).join('\n'), said = c => ((c.spk ? c.spk + '：' : '') + full(c.text)).trim(), within = list.filter(c => c.end > 0 && c.start < length && said(c)).sort((a, b) => Math.max(0, a.start) - Math.max(0, b.start) || Math.min(length, a.end) - Math.min(length, b.end));
    const got = within.length ? (await readSrtFile(new Blob(['\ufeff' + files.srt('A1')]))).got.map(x => [ms(x.s), ms(x.e), x.text]) : [], expected = within.map(c => [Math.max(0, ms(c.start)), Math.min(length * 1000, ms(c.end)), said(c)]);
    rule('subtitles', same(got, expected), () => ({ got: got.filter((x, i) => !same(x, expected[i]))[0], expected: expected.filter((x, i) => !same(x, got[i]))[0], counts: [got.length, expected.length] }));
    const rows = sheet(rule, await files.csv(true)(async () => {}), list.length, { list: list.slice(0, 9) });
    rule('rows', rows.every((x, i) => { const c = list[i]; return x[0] === 'A1' && +x[1] === i + 1 && +x[2].replace("'", '') === c.start && +x[3].replace("'", '') === c.end && Date.parse(x[4]) === T0 + ms(c.start) && (shift ? Date.parse(x[5]) === T0 + ms(c.start + shift) : x[5] === '')
      && kept(x[6], c.spk) && kept(x[7], c.text) && kept(x[11], c.orig); }), () => rows.slice(0, 3));
  }),
  /** The other tables: the values, the sentences as received, and what is pasted into a document. */
  tables: () => rounds(120, async (r, rule) => {
    const VALUES = require(src('view_values.js')), REPORT = require(src('report.js')), Raw = new Function(fs.readFileSync(src('view_raw.js'), 'utf8') + '\nreturn VDRRawView;')();
    const local = t => new Date(t).toISOString().replace('T', ' ').slice(0, 19), heads = r.many(2, 4, () => awkward(r)), words = r.many(5, 5, () => r.pick([awkward(r), r.int(-90, 90) / 8, null, NaN]));
    const { parts } = await VALUES.table(heads.map((head, k) => ({ head, at: t => words[(t / 1000 + k) % 5] })), { from: T0, to: T0 + 9000, step: 1, local, heads: ['a', 'b', 'c'] });
    const cells = sheet(rule, parts.join(''), 10, { heads, words });
    rule('values', cells.every((row, i) => row.slice(3).every((x, k) => { const v = words[(T0 / 1000 + i + k) % 5]; return v == null || Number.isNaN(v) ? x === '' : typeof v === 'number' ? +x === v : kept(x, v); })), () => ({ cells: cells.slice(0, 3), words }));
    const groups = r.many(1, 3, () => { const list = r.many(0, 9, i => [T0 + i * 1000, awkward(r)]); return { source: awkward(r), count: list.length, at: k => list[k][0], text: k => list[k][1], list }; }), count = groups.reduce((n, g) => n + g.count, 0);
    const raw = await new Blob((await Raw.csv(groups, { from: T0, to: T0 + 1e6, heads: ['a', 'b', 'c', 'd'], local, cell: VALUES.cell })).parts).text(), sent = sheet(rule, '\ufeff' + raw, count, { list: groups.map(g => g.list) });
    rule('sentences', groups.every(g => g.list.every(([t, s]) => sent.some(x => Date.parse(x[1]) === t && kept(x[2], g.source.toWellFormed()) && kept(x[3], s.toWellFormed())))), () => sent);
    // Tabs between the cells here. A cell is in quotes only where it must be.
    const body = r.many(1, 5, () => heads.map(() => awkward(r))), pasted = REPORT.grid(heads, body), inside = pasted.text.replace(/"(?:[^"]|"")*"/g, x => x.replace(/[\t\r\n]/g, ' ')).split('\r\n');
    rule('pasted', inside.length === body.length + 2 && inside.slice(0, -1).every(x => x.split('\t').length === heads.length && !x.split('\t').some(y => formula(y.replace(/^"/, '')))), () => ({ heads, body }));
    rule('markup', (pasted.html.match(/<t[hd] /g) || []).length === heads.length * (body.length + 1) && !/<(?!\/?(?:meta|table|thead|tbody|tr|th|td|br)\b)/.test(pasted.html), () => ({ heads, body }));
  }),
  /** The events by time and by alarm, with whatever words the devices and the transcript put into them. */
  events: () => rounds(40, async (r, rule) => {
    const view = eventsPage(), words = () => awkward(r).replace(/[\r\n]/g, ' '), records = r.many(1, 12, i => ({ t: T0 + i * 1000, port: r.pick([1, 'c1']), s: seal(r.pick([`$ZZALR,,00${i % 4},${r.pick('AAV')},V,`, '$ZZTXT,01,01,001,', '$ZZEVE,080000,CAM1,']) + words()) }));
    const list = r.many(0, 6, i => line(r, i + 1, null, i * 2, awkward(r))), files = await view(records, { A1: list });
    const rows = sheet(rule, files.time, null, { list, records }); sheet(rule, files.alarm, null, { records });
    rule('events', list.every(c => !c.text.trim() || rows.some(row => row.some(x => x.includes(c.text.trim().split(/\s/)[0])))), () => ({ list, rows }));
  }),
  // ---------- sentences ----------
  /** Sentences that came damaged, and devices that send nonsense: the passes over a period go on, and give no time outside it. */
  sentences: () => rounds(120, (r, rule) => {
    const records = []; let t = T0;
    for (let k = r.int(1, 90); k--;) {
      t += r.pick([0, 5, 1000, 1000, 61000, 700000]);
      for (const s of r.chance(.25) ? ais(r) : [r.pick(SENTENCES)]) records.push({ t, port: r.pick([1, 2, 33, 'c1', 'a10', null]), s: r.chance(.5) ? seal(s) : r.chance(.7) ? seal(mangle(r, s)) : mangle(r, seal(s)) });
    }
    rule('found', passes(rule, records) >= 0);
  }),
  /** Log files with damaged bytes, the clock of the records and what stands right before its mark left alone: read as far as they can be, or refused with a reason that the page can show. */
  logs: () => rounds(150, (r, rule) => {
    const text = () => seal(r.chance(.2) ? ais(r)[0] : r.pick(SENTENCES)), n = r.int(1, 25), at = i => T0 + Math.floor(i * 59000 / n), stamp = t => { const d = new Date(t); return d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds()); };
    const clock = new Set(), out = [], put = (bytes, isClock) => { if (isClock) bytes.forEach((_, i) => clock.add(out.length + i)); out.push(...bytes); };
    const kind = r.pick(['offset', 'stamped', 'hldb', 'dm100', 'itu']), end = [0, 0, 13, 10];
    if (kind === 'stamped') { put([...ascii('VoyageDtRec '), ...ascii(stamp(T0) + '00'), 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 10]); }
    for (let i = 0; i < n; i++) {
      const s = ascii(text()), d = new Date(at(i)), port = r.pick([1, 2, 33, 36]);
      if (kind === 'offset') { clock.add(out.length - 1); put([0xff, 0xff]); put([d.getUTCSeconds(), Math.floor(d.getUTCMilliseconds() / 5)], true); put([0, port, ...s, 13, 10]); }
      else if (kind === 'stamped') { put([0xff, 0xff, 1, 0, ...be32(s.length + 2)]); put(ascii(stamp(+d) + '00'), true); put([0, port, 0, 0, 0, 0, 0, 0, ...s, 13, 10, ...end]); }
      else if (kind === 'hldb') { put(ascii(p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()) + '.00'), true); put([...ascii(';S' + port + ';'), ...s, 13, 10]); }
      else if (kind === 'dm100') { put(ascii('Time : ')); put(ascii(d.toISOString().slice(0, 23).replace('T', ' ')), true); put([13, 10, ...ascii('CH' + port + ':'), ...s, 13, 10]); }
      else { put(ascii('"')); put(ascii(d.toISOString().slice(0, 19).replace(/[T:]/g, '-')), true); put([32, ...s, ...ascii('"'), 13, 10]); }
    }
    if (kind === 'stamped') { put(end); out.splice(32, 4, ...be32(out.length - 48)); }
    const read = bytes => V.parseLog(Uint8Array.from(bytes), T0, { format: kind, path: kind === 'itu' ? 'made/m01.txt' : 'made/L.log' });
    rule(kind, read(out).length === n, () => [kind, n, read(out).length]);
    for (let k = r.int(1, 6); k--;) { const i = r.int(0, out.length - 1); if (!clock.has(i)) out[i] = r.pick([0xff, 0, 13, 10, 36, 33, 48, r.int(0, 255)]); }
    let got = [];
    try { got = read(out); } catch (e) { rule('reason', /^core\./.test(e.i18nKey || ''), () => [kind, String(e.stack).split('\n').slice(0, 3)]); }
    rule('minute', got.every(x => x.t >= T0 && x.t < T0 + 60000), () => [kind, got.filter(x => !(x.t >= T0 && x.t < T0 + 60000)).map(x => [x.t - T0, x.port, x.s])]);
    if (got.length) passes(rule, got);
  }),
  // ---------- sounds ----------
  /** What is kept for transcription in a part of the sound is what the plan for the whole keeps there, except close to the ends of the part. */
  parts: () => rounds(300, (r, rule) => {
    const S = require(src('stretch.js')), rate = r.pick([8000, 14000, 22050]), seconds = r.int(12, 60), samples = Math.round((seconds - r.next()) * rate), env = new Uint8Array(seconds * 20), known = new Uint8Array(seconds * 20).fill(1), gaps = [];
    for (let k = 0; k < env.length;) { const n = r.pick([1, 1, 2, 14, 15, 16, 39, 40, 41, 80]); env.fill(r.pick([0, 0, 0, S.QUIET / 2, S.QUIET / 2 + 1, S.QUIET, 90]), k, k + n); known.fill(r.chance(.03) ? 0 : 1, k, k + n); k += n; }
    for (let at = r.next() * 9; at < seconds; at += r.next() * 20) { const from = at; at += r.pick([.01, .3, 2.5]); gaps.push([from, Math.min(seconds, at)]); }
    const plan = (from, to) => S.transcription({ env, known, rate, gaps, from, samples: to }), near = 2 * S.REST * rate, from = r.chance(.2) ? 0 : r.int(0, samples), to = r.chance(.2) ? samples : r.int(from, samples);
    const a = from && from + near, b = to < samples ? to - near : to, within = list => list.map(x => x.map(y => Math.max(a, Math.min(b, y)))).filter(x => x[1] > x[0]);
    if (b > a) rule('same', same(within(plan(from, to)), within(plan(0, samples))), () => [rate, samples, from, to, gaps, within(plan(from, to)), within(plan(0, samples))]);
  }),
  // ---------- files with lengths in them ----------
  /** The lengths in the headers of a WAV and of the package around it are those of the bytes that follow. */
  packages: () => rounds(60, async (r, rule) => {
    const DSP = require(src('dsp.js')), channels = r.int(1, 2), rate = r.pick([8000, 16000]), pcm = Buffer.alloc(r.int(0, 9000) * 2 * channels, 0).map(() => r.int(0, 255)), wav = P.createWavBuilder();
    wav.append(DSP.wavHeader(pcm.length / 2, rate, channels));
    for (let at = 0; at < pcm.length;) { const next = Math.min(pcm.length, at + r.int(1, 5000)); wav.append(pcm.subarray(at, next)); at = next; }
    const { blob, hash } = wav.finish(), sound = Buffer.from(await blob.arrayBuffer());
    rule('sound', sound.toString('latin1', 0, 4) + sound.toString('latin1', 8, 12) === 'RIFFWAVE' && sound.readUInt32LE(4) + 8 === sound.length && sound.toString('latin1', 36, 40) === 'data' && sound.readUInt32LE(40) + 44 === sound.length && sound.readUInt32LE(24) === rate
      && sound.readUInt32LE(28) === rate * sound.readUInt16LE(32) && sound.readUInt16LE(32) === 2 * channels && sound.subarray(44).equals(pcm) && hash === crypto.createHash('sha256').update(sound).digest('hex'), () => [pcm.length, rate, channels, sound.length]);
    const NAMES = ['made_up', '逐字稿', 'e\u0301', '\u{1f6a2}', 'a b', 'x.y', '(1)', '__proto__'], entries = r.many(0, 7, i => ({ name: (r.chance(.3) ? r.pick(NAMES) + '/' : '') + r.pick(NAMES) + i, data: r.pick([() => awkward(r, 0, 40).toWellFormed(), () => blob, () => new Uint8Array(pcm.subarray(0, 700)), () => ''])() }));
    const zip = Buffer.from(await (await P.zipEntries(await P.withChecksums(entries))).arrayBuffer()), end = zip.length - 22, bytesOf = async data => Buffer.from(await new Blob([data]).arrayBuffer()), sums = [];
    let at = zip.readUInt32LE(end + 16), next = 0, held = zip.readUInt32LE(end) === 0x06054b50 && zip.readUInt16LE(end + 8) === entries.length + 1 && zip.readUInt16LE(end + 10) === entries.length + 1 && at + zip.readUInt32LE(end + 12) === end;
    for (let i = 0; i <= entries.length && held; i++) {
      const n = zip.readUInt16LE(at + 28), name = zip.toString('utf8', at + 46, at + 46 + n), size = zip.readUInt32LE(at + 24), from = zip.readUInt32LE(at + 42), body = zip.subarray(from + 30 + n, from + 30 + n + size), entry = entries[i];
      held = zip.readUInt32LE(at) === 0x02014b50 && zip.readUInt32LE(from) === 0x04034b50 && from === next && zip.subarray(at + 16, at + 30).equals(zip.subarray(from + 14, from + 28)) && zip.readUInt32LE(at + 20) === size && zip.toString('utf8', from + 30, from + 30 + n) === name
        && P.crc32(new Uint8Array(body)) === zip.readUInt32LE(at + 16) && (entry ? name === entry.name && body.equals(await bytesOf(entry.data)) : name === 'SHA256SUMS.txt' && body.toString('utf8') === sums.join(''));
      sums.push(crypto.createHash('sha256').update(body).digest('hex') + '  ' + name + '\n'); at += 46 + n; next = from + 30 + n + size;
    }
    rule('package', held && at === end && next === zip.readUInt32LE(end + 16), () => entries.map(x => [x.name, x.data.length ?? x.data.size]));
  }),
  /** Every box of a video ends where its own length says, the boxes inside fill it, and the tables count every sample. */
  videos: () => rounds(60, async (r, rule) => {
    const { write, collect } = require(src('mp4.js')), collected = list => { const c = collect(); for (const s of list) c.add(s.data, s.time, s.duration, s.key); return { samples: c.samples, data: c.data() }; }, samples = (n, step, key) => { let time = r.int(0, 3) * 1000; return Array.from({ length: n }, (_, i) => { const s = { data: new Uint8Array(r.int(0, 60)), time, duration: step, key: key(i) }; time += step; return s; }); };
    const video = { width: 2 * r.int(1, 2000), height: 2 * r.int(1, 2000), config: new Uint8Array(r.int(4, 90)), samples: samples(r.int(1, 40), r.pick([100000, 250000, 33333]), i => i % 9 === 0) };
    if (r.chance(.3)) for (let i = 2; i < video.samples.length; i += 3) { const a = video.samples[i - 1], b = video.samples[i]; [a.time, b.time] = [b.time, a.time]; }
    const audio = r.pick([null, { codec: 'aac', rate: 48000, channels: 1, config: new Uint8Array(2), samples: samples(r.int(0, 90), 21333, () => true) }, { codec: 'opus', rate: 48000, channels: 2, samples: samples(r.int(0, 90), 20000, () => true) }]);
    const parts = write({ video: { ...video, ...collected(video.samples) }, audio: audio && { ...audio, ...collected(audio.samples) } }), file = Buffer.from(await new Blob(parts).arrayBuffer()), HEADS = { moov: 0, trak: 0, mdia: 0, minf: 0, dinf: 0, stbl: 0, dref: 8, stsd: 8, avc1: 78, mp4a: 28, Opus: 28 }, tables = [], top = [];
    const walk = (from, to, inside) => { for (let at = from; at < to;) {
      const size = at + 8 <= to ? file.readUInt32BE(at) : 0, type = file.toString('latin1', at + 4, at + 8), body = at + 8; if (size < 8 || at + size > to) throw Error(type + ' in ' + inside + ' has the length ' + size + ' with ' + (to - at) + ' left');
      if (inside === 'the file') top.push([type, size]);
      const rows = { stts: 8, ctts: 8, stss: 4, stsc: 12, stco: 4 }[type]; if (rows && size !== 16 + rows * file.readUInt32BE(body + 4)) throw Error(type + ' has another number of rows');
      if (type === 'stsz') { const n = file.readUInt32BE(body + 8); if (size !== 20 + 4 * n) throw Error('stsz has another number of rows'); tables.push(Array.from({ length: n }, (_, i) => file.readUInt32BE(body + 12 + 4 * i))); }
      if (type in HEADS) walk(body + HEADS[type], at + size, type); at += size;
    } };
    walk(0, file.length, 'the file');
    const sound = audio?.samples.length ? audio.samples : null, bytes = list => list.reduce((n, s) => n + s.data.length, 0);
    rule('boxes', same(top.map(x => x[0]), ['ftyp', 'moov', 'mdat']) && top[2][1] === 8 + bytes(video.samples) + bytes(sound || []) && same(tables, [video.samples, ...(sound ? [sound] : [])].map(list => list.map(s => s.data.length))), () => [top, tables]);
  }),
};
cases[process.argv[2]]().then(r => process.stdout.write(JSON.stringify(r)));
