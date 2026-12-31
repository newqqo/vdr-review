'use strict';
// Fixed Node entry point for test_vdr_targets.py: range, bearing, CPA and TCPA of AIS targets, their order and what
// they said about themselves (view_targets.js, ais.js decodeAis). Every identity, position and text is invented.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
const T = require(SRC + '/view_targets.js'), V = require(SRC + '/vdr.js'), W = require(SRC + '/view_vessels.js'), D = require(SRC + '/dsp.js');
const round = (o, n = 3) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(n) + 0 : v]));
const mile = 1 / 60;

const bits = (value, width) => (BigInt(value) & ((1n << BigInt(width)) - 1n)).toString(2).padStart(width, '0');
const text = (value, chars) => [...value.padEnd(chars, '@')].map(c => bits(c.charCodeAt(0) % 64, 6)).join('');
function sentences(body, sec, seq = 1) {
  const fill = (6 - body.length % 6) % 6, padded = body + '0'.repeat(fill); let payload = '';
  for (let i = 0; i < padded.length; i += 6) { const v = parseInt(padded.slice(i, i + 6), 2); payload += String.fromCharCode(v + (v < 40 ? 48 : 56)); }
  const parts = payload.match(/.{1,56}/g);
  return parts.map((part, i) => { const line = `AIVDM,${parts.length},${i + 1},${parts.length > 1 ? seq : ''},A,${part},${i === parts.length - 1 ? fill : 0}`;
    return { t: sec * 1000, port: 3, s: '!' + line + '*' + [...line].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0') }; });
}
const voyage = (mmsi, { imo = 0, type = 0, destination = '' }) => bits(5, 6) + '00' + bits(mmsi, 30) + '00' + bits(imo, 30) + text('SYN01', 7) + text('SYNTHETIC ONE', 20) + bits(type, 8)
  + bits(50, 9) + bits(30, 9) + bits(8, 6) + bits(7, 6) + bits(1, 4) + bits(0, 20) + bits(85, 8) + text(destination, 20) + '00';

// Metres north and east of one place, for the cases on distances. An own position has no speed, course and heading.
const spot = (sec, north, east, ...said) => [Math.round(sec * 1000), 24 + north / 111132, 121 + east / D.lonScale(24), ...said];
const each = (step, to, make, from = 0) => { const out = []; for (let s = from; s <= to; s += step) out.push(make(s)); return out; };
const LARGE = { A: 130, B: 20, C: 12, D: 12 }, SMALL = { A: 60, B: 20, C: 8, D: 8 };
/** The vessel part of the page with one vessel received: how many are offered unasked, and what the list and the model say once it is chosen. */
function page(own, other, { to = 600, heading = () => 0, theirs = SMALL, moored = null } = {}) {
  const els = {}; let summary = '';
  const $ = id => els[id] ||= { value: '', checked: false, options: [], set innerHTML(v) { this.options = [...v.matchAll(/<option/g)].map(() => ({})); } };
  const tr = (key, p) => key + (p?.distance == null ? '' : ' ' + p.distance) + (p?.time ? ' at ' + p.time : '');
  $('aisSource').value = 'vdr-first';
  const v = W.create({ $, tr, esc: x => x, rawText: (_, t) => { summary = t; }, fmtClock: s => String(s).padEnd(8), S: {}, T0: 0, DUR: to, ais: { positions: { 9: other }, statics: { 9: theirs } }, ownM: '1', ownSt: LARGE, own,
    ownHdgAt: heading, reviewStart: () => 0, reviewEnd: () => to * 1000, timeAt: place => place, afterModel() {} });
  const offered = $('other').options.length - 1;
  v.choose('9'); v.otherChanged(); if (moored !== null) $('fixed').checked = moored; v.recalc();
  const pass = W.nearestPass(W.closest(W.plausible(own), () => 10, 0, to * 1000, { size: LARGE, heading: ms => heading(ms / 1000) }), W.windowTrack(other, 0, to * 1000) || [], theirs);
  const [label, , mark] = $('other').options[1].textContent.split(' · ');
  return { offered, label, marked: mark === 'notContinuous', model: summary.match(/modelClosest (.*?) *$/)?.[1] ?? null,
    table: pass && [Math.round(pass.t / 1000), Math.round(pass.range * 1852), pass.hull == null ? null : Math.round(pass.hull)], gap: pass && pass.gap / 1000,
    broken: pass?.broken && [pass.broken.count, pass.broken.left && Math.round(pass.broken.left.range * 1852)], samples: v.samples, hAt: v.hAt };
}
/** The tab of the AIS targets with those tracks; its rows in the order in which it writes them, and the button for the whole period. */
function tab(own, tracks, { to = 600, sog = 10, statics = {}, size = null, heading = () => 0, names = {}, source = 'vdr', au = { paused: true }, now = () => 0, later = setTimeout, moves = false, start = () => 0 } = {}) {
  const blank = () => ({ textContent: '', title: '', dataset: {}, style: {}, setAttribute() {} }), lines = [], period = blank(), table = { style: { setProperty() {} }, focus() {} };
  const place = () => ({ top: 0, bottom: 900, height: 900 }), body = { firstChild: null, rows: lines, insertBefore(line) { if (moves && lines.includes(line)) lines.splice(lines.indexOf(line), 1); if (!lines.includes(line)) lines.push(line); }, contains: () => false, closest: () => ({ getBoundingClientRect: place }), getBoundingClientRect: place };
  const make = () => ({ ...blank(), set innerHTML(html) { this.cells = [...html.matchAll(/<td/g)].map(() => ({ ...blank(), firstChild: blank() })); } });
  const box = { ownerDocument: { activeElement: null }, querySelector: s => s === 'tbody' ? body : table, querySelectorAll: s => s === '[data-mode]' ? [period] : [] }, els = { targetList: box, targetDetails: { open: true } }; period.dataset.mode = 'period';
  const root = { VDRVesselsView: W, VDRViewUtil: require(SRC + '/view_util.js'), DSP: D }, aisSources = { vdr: {}, gatehouse: {}, [source]: tracks };
  // `now` and `later`: the clock of the page, which stands still, and what is put off.
  Function('self', 'document', 'localStorage', 'performance', 'setTimeout', require('node:fs').readFileSync(SRC + '/view_targets.js', 'utf8'))(root, { createElement: make }, { getItem: () => null }, { now }, later);
  const targets = root.VDRTargets.create({ $: id => els[id] ||= { value: 'vdr-first' }, tr: (k, p) => k + (p ? ' ' + Object.values(p).join('/') : ''), esc: String, fmtClock: s => String(s).padEnd(8), fmtDT: ms => 'at ' + ms / 1000, S: {}, tz: () => 0, queryMs: t => Math.round(t * 1e6) / 1000, tNow: () => 0,
    reviewStart: start, reviewEnd: () => start() + to * 1000, au, ais: { statics }, ownValue: () => sog, own, ownReports: own.map(([t, lat, lon]) => ({ t, lat, lon })), ownAge: 10000, ownHdgAt: heading, dims: () => size, names, aisSources, osel: { value: '' } });
  return { ...targets, lines, period, html: () => box.innerHTML, note: () => els.targetNote?.textContent, sources: aisSources, fold: open => { els.targetDetails.open = open; els.targetDetails.ontoggle(); } };
}
/** Repeatable numbers between two limits. @param {number} seed */
function chance(seed) {
  const next = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return (a, b) => a + next() * (b - a);
}

const cases = {
  /** Another ship chosen: the list has her as well, and nothing else is worked out again. A correction of the clock and a file of AIS tracks make a new one. */
  chosen() {
    const own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), at = far => each(10, 700, s => spot(s, 0, far, 0, null, 0)), els = {}; let read = 0, start = 0;
    const positions = new Proxy({ 1: at(200), 2: at(900), 3: at(5000), 4: at(9000) }, { ownKeys: all => { read++; return Reflect.ownKeys(all); } }), S = {};
    const open = () => { const nodes = {}, $ = id => nodes[id] ||= { value: '', checked: false, options: [], set innerHTML(v) { this.options = [...v.matchAll(/<option value="(\d*)"/g)].map(m => ({ value: m[1] })); } };
      $('aisSource').value = 'vdr-first';
      const v = W.create({ $, tr: (key, p) => key + ' ' + (p?.mmsi ?? '') + ' ' + (p?.distance ?? ''), esc: x => x, rawText() {}, fmtClock: String, S, T0: 0, DUR: 600, ais: { positions, statics: {} }, ownM: '0', ownSt: LARGE, own,
        ownHdgAt: () => 0, reviewStart: () => start, reviewEnd: () => start + 600000, timeAt: place => place, afterModel() {} });
      return { v, list: () => [$('other').value, ...$('other').options.slice(1).map(o => o.textContent.split(' · ')[0])] }; };
    const one = open(), first = read, click = m => { one.v.choose(m); const kept = one.list(), was = read, other = open(); other.v.refreshCandidates(m); read = was; return { kept, same: kept.join() === other.list().join() }; };
    const clicks = ['3', '1', '4', '3'].map(click), after = read - first;
    start = 60000; one.v.refreshCandidates(); const corrected = read - first; const moved = click('3');
    S.csv = { tracks: { 5: at(400) }, names: {} }; one.v.refreshCandidates(); const file = read - first;
    return { lists: clicks.map(c => c.kept), same: [...clicks, moved, click('5')].every(c => c.same), read: [after, corrected, file], added: one.list() };
  },
  /** A file from ashore says who two ships are. The recording knows the first one, and nothing of the second, who is chosen already when the file is added. */
  about() {
    const nodes = {}, $ = id => nodes[id] ||= { value: '', checked: false, options: [], set innerHTML(v) { this.options = [...v.matchAll(/<option value="(\d*)"/g)].map(m => ({ value: m[1] })); } }, S = {}, own = each(1, 600, s => spot(s, s * 5, 0));
    $('aisSource').value = 'vdr-first'; const at = far => each(10, 600, s => spot(s, 0, far, 0, null, 0)), sizes = () => ['A', 'B', 'C', 'D'].map(k => $('t' + k).value).join();
    const ais = { positions: { 2: at(500), 3: at(900) }, statics: { 2: { name: 'TWO', callsign: 'SYN2', ...LARGE } }, details: { 2: { type: 70 } } };
    const v = W.create({ $, tr: key => key, esc: x => x, rawText() {}, fmtClock: String, S, T0: 0, DUR: 600, ais, ownM: '1', ownSt: LARGE, own, ownHdgAt: () => 0, reviewStart: () => 0, reviewEnd: () => 600000, timeAt: place => place, afterModel() {} });
    v.choose('3'); v.otherChanged(); const before = [sizes(), v.names[3] ?? null], ship = (n, size) => ({ callsign: 'FILE' + n, imo: 9000000 + n, ...size });
    S.csv = { tracks: {}, names: { 2: 'FILE TWO', 3: 'THREE' }, ships: { 2: ship(2, SMALL), 3: ship(3, SMALL) } };
    v.importNames(); v.refreshCandidates(); v.otherChanged(true); const added = sizes(); $('tA').value = '70'; v.otherChanged(true);
    return { before, added, typed: sizes(), names: [v.names[2], v.names[3]], first: [ais.statics[2], ais.details[2]], second: ais.statics[3] };
  },
  /** An hour at a berth beside another one: the own position wanders by a few metres, and hardly any step of it could have brought the ships nearer than they are known to have been. */
  berthed() {
    const u = chance(9); let y = 0, x = 0; const own = each(1, 3600, s => spot(s, y = y * .98 + u(-.4, .4), x = x * .98 + u(-.4, .4))), berth = W.windowTrack(each(180, 3600, s => spot(s, 0, 300, 0, null, 0)), 0, 3600000);
    const find = W.closest(own, () => null, 0, 3600000), cos = Math.cos; let worked = 0;
    Math.cos = v => { worked++; return cos(v); };
    let pass; try { pass = W.nearestPass(find, berth); } finally { Math.cos = cos; }
    const least = Math.min(...own.map(p => Math.hypot(berth[0][1] - p[1], (berth[0][2] - p[2]) * cos(24 * Math.PI / 180)) * 60));
    return { range: Math.round(pass.range * 18520) / 10, least: Math.round(least * 18520) / 10, perSecond: Math.round(worked / 3600) };
  },
  /** The table of the whole period, some vessels at a time: the page goes on in between, and at the end it is the table worked out at once. */
  slices() {
    const own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), tracks = Object.fromEntries(Array.from({ length: 9 }, (_, k) => [k + 1, W.windowTrack(each(10, 600, s => spot(s, 0, 300 + (k * 5 % 9) * 100, 0, null, 0)), 0, 600000)]));
    const show = t => t.lines.filter(l => l.dataset.at).map(l => l.dataset.mmsi + ' ' + [...l.cells].map(c => c.firstChild.textContent + c.textContent).join('|')), whole = tab(own, tracks, { statics: { 1: SMALL, 5: SMALL }, size: LARGE, moves: true });
    whole.tick(0); whole.period.onclick();
    // Each look at the clock takes 20 ms.
    let ms = 0; const queue = [], slow = tab(own, tracks, { statics: { 1: SMALL, 5: SMALL }, size: LARGE, moves: true, now: () => ms += 20, later: f => queue.push(f) });
    slow.tick(0); slow.period.onclick();
    const grows = [show(slow).length], notes = [slow.note()]; let turns = 0;
    while (queue.length && turns < 50) { turns++; queue.shift()(); grows.push(show(slow).length); notes.push(slow.note()); }
    return { grows: grows.filter((n, i) => !i || n !== grows[i - 1]), notes: notes.filter((n, i) => !i || n !== notes[i - 1]), same: show(slow).join('\n') === show(whole).join('\n'), rows: show(whole).map(r => r.split(' ')[0]).join('') };
  },
  /** Folded up while the table of the whole period fills, the clock is corrected and set back: opened again it has the figures of its own period, as a page has that was left alone. */
  foldedMeanwhile() {
    const own = each(1, 1200, s => spot(s, s * 5 - 3000, 0)), tracks = Object.fromEntries(Array.from({ length: 9 }, (_, k) => [k + 1, each(10, 1200, s => spot(s, s * (k + 1) - 2000, 300 + k * 100, 5, 0, 0))]));
    const heard = from => Object.fromEntries(Object.entries(tracks).map(([m, t]) => [m, W.windowTrack(t, from, from + 600000)])), show = t => t.lines.filter(l => l.dataset.at !== undefined).map(l => l.dataset.mmsi + ' ' + l.dataset.at + ' ' + [...l.cells].map(c => c.textContent).join('|')).sort();
    const whole = tab(own, heard(0), { statics: { 1: SMALL }, size: LARGE }), other = tab(own, heard(300000), { statics: { 1: SMALL }, size: LARGE, start: () => 300000 });
    for (const t of [whole, other]) { t.tick(0); t.period.onclick(); }
    let ms = 0, from = 0; const queue = [], page = tab(own, heard(0), { statics: { 1: SMALL }, size: LARGE, start: () => from, now: () => ms += 20, later: f => queue.push(f) }), correct = t => { from = t; page.sources.vdr = heard(t); page.tick(0); };
    page.tick(0); page.period.onclick(); page.fold(false);
    correct(300000); for (let k = 0; k < 2; k++) queue.shift()();
    correct(0); page.fold(true); while (queue.length) queue.shift()();
    return { own: show(whole).join() !== show(other).join(), same: show(page).join() === show(whole).join(), rows: show(page).length };
  },
  /** Own positions that are wrong, one and two in a row, at the place of the other ship: she passed at 1500 m. */
  ownWrong() {
    const own = wrong => each(1, 600, s => spot(s, s * 5 - 1500, wrong.includes(s) ? 1500 : 0)), other = each(10, 600, s => spot(s, 0, 1500, 0, null, 0), 3);
    return { right: page(own([]), other), one: page(own([200]), other), two: page(own([200, 201]), other), few: page(each(10, 600, s => spot(s, s * 5 - 1500, s === 200 || s === 210 ? 1500 : 0)), other) };
  },
  /** What the list says of a vessel that is chosen, and whether it offers her unasked. */
  labels() {
    const own = step => each(step, 600, s => spot(s, s * 5 - 1500, 0)), near = each(10, 600, s => spot(s, 0, 200, 0, null, 0)), say = (mine, other) => { const r = page(mine, other); return [r.offered, r.label]; };
    return { near: say(own(1), near), far: say(own(1), each(10, 600, s => spot(s, 0, 9000, 0, null, 0))), noOwn: say([], near), none: say(own(1), [spot(9000, 0, 200, 0, null, 0)]),
      // Both heard seldom and never at one time: not known, which is not the same as far away.
      apart: say(own(90), each(90, 600, s => spot(s, s * 4 - 1200, 200, 8, 0, 0), 45)) };
  },
  /** Positions of the own ship more than a minute apart count one by one, for the hulls too. */
  ownSeldom() {
    const other = each(10, 600, s => spot(s, 0, 200, 0, null, 0));
    return { seldom: page(each(90, 600, s => spot(s, s * 5 - 1350, 0)), other), once: page([spot(300, 0, 0)], other), lost: page([spot(300, 0, 0), spot(301, 0, 900)], other).table };
  },
  /** One wrong position between two that agree, of a ship heard every 3 minutes and of a small craft heard every 30 seconds; and true movements, of which none may be lost. */
  strays() {
    const kept = track => track.length - W.plausible(track).length, moored = far => each(180, 1080, s => spot(s, s === 540 ? far : 0, 0, 0, null, 0));
    const small = (far, sog = 4) => each(30, 600, s => spot(s, s * 2, s === 300 ? far : 0, sog, 0, null)), u = chance(7); let reports = 0, lost = 0;
    for (let k = 0; k < 240; k++) {
      // Goes for a while, stops, turns round or not and goes on: from a ship to a craft of 45 kn, heard as often as her speed asks, with losses.
      const top = k % 3 ? u(20, 45) : u(6, 20), rise = k % 3 ? u(.5, 2.5) : u(.03, .1), loss = [0, .4, .8][k % 5 % 3], late = k % 2 ? 2 : 0, track = [];
      let v = 0, goal = 0, change = 0, course = u(0, 360), y = 0, x = 0, next = 0;
      for (let s = 0; s < 2400; s++) {
        if (s >= change) { goal = goal && u(0, 1) < .6 ? 0 : u(top / 3, top); change = s + u(20, 400); if (v < 1 && u(0, 1) < .6) course = (course + 180) % 360; }
        v += Math.max(-rise, Math.min(rise, goal - v)); y += v * .5144 * Math.cos(course * Math.PI / 180); x += v * .5144 * Math.sin(course * Math.PI / 180);
        const every = k % 2 ? v < 2 ? 180 : 30 : v < .3 ? 180 : v > 23 ? 2 : v > 14 ? 6 : 10;
        if (s < next + every) continue;
        next = s;
        if (u(0, 1) >= loss) track.push(spot(s + u(0, late), y + u(-8, 8), x + u(-8, 8), Math.round(v * 10) / 10, course, null));
      }
      track.sort((a, b) => a[0] - b[0]); reports += track.length; lost += track.length - W.onWays(track).length;
    }
    return { moored: [0, 4000].map(far => kept(moored(far))), small: [0, 900].map(far => kept(small(far))), noSpeed: kept(small(900, null)), reports: reports > 5000, lost,
      // The wrong one lay beside the own ship.
      passed: page(each(1, 1080, s => spot(s, s * 5 + 1300, 0)), moored(4000), { to: 1080 }).table,
      // How far off one wrong report has to be to be left out: a report every 10 s at 10 kn, one every 30 s at 5 kn, and a ship that says 0 kn at 10 kn.
      off: [[10, 10, 10], [30, 5, 5], [10, 10, 0]].map(([step, v, said]) => { for (let far = 20; ; far += 20) if (kept(each(step, 1200, s => spot(s, s * v * .5144, s === 600 ? far : 0, said, 0, 0)))) return far; }),
      // The last report of the period is a wrong one, and the next one shows it.
      end: page(each(1, 600, s => spot(s, 0, 0)), each(10, 700, s => spot(s, s === 600 ? 5 : 4000, 0, 0, null, 0)), { to: 600 }).table[1] };
  },
  /** Two ships and more that send one MMSI: the nearer counts, however seldom she is heard, and it is said. */
  sameNumber() {
    const own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), near = each(30, 600, s => spot(s, 0, 150, 0, null, 0), 7), far = each(6, 600, s => spot(s, 9000 - s, 0, 2, 180, 180));
    const mix = (...all) => all.flat().sort((a, b) => a[0] - b[0]), say = track => { const { offered, label, marked, model, table, broken } = page(own, track); return { offered, label, marked, model, table, broken }; };
    const silent = track => track.map(r => [r[0], r[1], r[2], null, null, r[5]]), part = (track, a, b) => track.filter(r => r[0] >= a * 1000 && r[0] <= b * 1000), passing = each(10, 600, s => spot(s, (s - 300) * 4, 150, 8, 0, 0));
    const run = far.map(r => r[0] > 200000 && r[0] < 290000 ? spot(r[0] / 1000, 0, 150, 2, 180, 180) : r), u = chance(3), some = far.map((r, i) => i % 9 === 4 ? spot(r[0] / 1000, u(-900, 900), u(-900, 900), 2, 180, 180) : r);
    // Without a speed column; heard only while the other one is silent; heard four times; a third ship; and a speed of 0 kn all the way.
    const others = { noSpeeds: silent(mix(near, far)), alone: mix(part(passing, 250, 350), far.filter(r => r[0] < 245000 || r[0] > 355000)), four: mix(part(near, 217, 307), far),
      three: mix(near, far, each(7, 600, s => spot(s, -8000 - s, 0, 2, 180, 180), 2)), stuck: mix(passing.filter((_, i) => i % 3 === 0).map(r => [r[0], r[1], r[2], 0, 0, 0]), far) };
    return { near: say(near), both: say(mix(near, far)), twice: say(mix(part(near, 277, 307), far)), run: say(run), some: say(some),
      others: Object.fromEntries(Object.entries(others).map(([kind, track]) => { const r = say(track); return [kind, [r.offered, r.marked, r.table[1], r.broken && r.broken[0]]]; })) };
  },
  /** A file from ashore keeps every report: of two ships with one number, of a craft at 62 knots, and a wrong position beside the own ship. */
  ashore() {
    const G = require(SRC + '/gatehouse.js'), own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), seen = track => { const pass = W.nearestPass(W.closest(own, () => 10, 0, 600000), track); return pass && [Math.round(pass.t / 1000), Math.round(pass.range * 1852)]; };
    const file = track => G.merge([G.parseCsvText('timestamp_utc,mmsi,latitude,longitude,sog,cog,heading\n' + track.map(([t, ...r]) => [new Date(t).toISOString(), 200000109, ...r].join(',')).join('\n'))]).tracks[200000109];
    const both = [...each(30, 600, s => spot(s, 0, 150, 0, null, 0), 7), ...each(6, 600, s => spot(s, 9000 - s, 0, 2, 180, 180))].sort((a, b) => a[0] - b[0]);
    const fast = each(10, 600, s => spot(s, s * 32 - 9600, 900, 62, 0, 0)), wrong = each(10, 600, s => spot(s, s === 200 ? -480 : 3000, 0, 0, null, 90));
    // The table at one moment, of the same reports received by the VDR and in a file.
    const now = (source, sec) => { const t = tab(own, { 200000109: file(wrong) }, { sog: null, source }); t.tick(sec); return t.rows(sec).map(r => Math.round(r.range * 1852)); };
    return { both: [file(both).length - both.length, seen(file(both))], fast: [file(fast).length - fast.length, seen(file(fast))], wrong: [file(wrong).length - wrong.length, seen(file(wrong))], now: [now('vdr', 203), now('gatehouse', 203), now('gatehouse', 213)] };
  },
  /** What the table of the whole period says beside the name and the time, and in the tooltips. */
  table() {
    const own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), far = each(6, 600, s => spot(s, 9000 - s, 0, 2, 180, 180)), mix = (...all) => all.flat().sort((a, b) => a[0] - b[0]);
    const tracks = { 1: mix(each(30, 600, s => spot(s, 0, 150, 0, null, 0), 7), far), 2: mix([spot(301, 0, 200, 2, 180, 180)], far), 3: each(180, 600, s => spot(s, s * 2 - 600, 400, 4, 0, 0), 120), 4: each(10, 600, s => spot(s, 0, 500, 0, null, 0)) };
    const { tick, period, lines, html } = tab(own, Object.fromEntries(Object.entries(tracks).map(([m, t]) => [m, W.windowTrack(t, 0, 600000)])), { names: { 1: 'ONE', 2: 'TWO', 3: 'THREE', 4: 'FOUR' } });
    tick(0); period.onclick(); const at = [...html().matchAll(/<th [^>]*data-k="(\w+)"/g)].findIndex(m => m[1] === 'at');
    return Object.fromEntries(lines.map(l => [l.dataset.mmsi, [l.cells[0].firstChild.textContent, l.cells[at].textContent.replace(/ +/g, ' ').trim(), l.title.split('\n').slice(1), l.cells[0].firstChild.title.split('\n').length]]));
  },
  /** A vessel that lies still 6 m off the way of the own ship, while her reports scatter by up to 6 m: the table of the period, the curves and the list name one distance. */
  lying() {
    const u = chance(5), own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), berth = (step, from = 3, scatter = 6, sog = 0.1) => each(step, 600, s => spot(s, u(-scatter, scatter), 26 + u(-scatter, scatter), sog, null, u(-3, 3)), from);
    const reports = berth(10), track = W.windowTrack(reports, 0, 600000), r = page(own, reports), all = r.samples(), least = Math.min(...all.map(x => x[4]));
    const { tick, rows } = tab(own, { 9: track }, { size: LARGE, statics: { 9: SMALL } }), now = t => rows(t)[0]?.hull;
    tick(0);
    const say = other => { const { model, table, gap } = page(own, other); return { model, table, gap }; };
    return { model: r.model, table: r.table, first: all.findIndex(x => x[4] === least), exact: W.nearestPass(W.closest(own, () => 10, 0, 600000, { size: LARGE, heading: () => 0 }), track, SMALL).hull === least,
      // The list, at every second since she was first heard and between two of them.
      list: all.slice(3).every(x => now(x[0]) === x[4]), between: [280.25, 291.5, 333.9].map(t => Math.abs(now(t) - r.hAt(t)[4]) < 1e-9),
      // Not taken for moored, by hand: only the curve follows.
      byHand: (({ model, table }) => [model !== r.model, table.join() === r.table.join()])(page(own, reports, { moored: false })),
      // Heard every five minutes, and once: she lay there all the time, and the row says when nothing was heard for long. Under way at the same place she is only there when heard.
      seldom: say(berth(300, 100, 0)), once: say(berth(900, 60, 0)), moving: say(berth(300, 100, 0, 1)),
      // One report beside a ship under way elsewhere is no vessel that lay there: it counts at its own time.
      stray: say([...each(10, 580, s => spot(s, 3000, s * 5, 10, 90, 90)), spot(600, 0, 26, 0, null, 0)]) };
  },
  /** Three hours at a berth with a report every ten seconds, then away at 3 m/s for a minute and a half; the same way round; one wrong position. Where she is, in metres from the berth. */
  leaving() {
    const quiet = 10800, off = s => Math.max(0, s - quiet) * 3, reports = each(10, quiet + 90, s => spot(s, off(s), 0, off(s) ? 5.8 : 0, 0, 0)), metres = (way, s) => Math.round((W.whereAt(way, s * 1000)[0] - 24) * 111132);
    const back = reports.map(r => [(quiet + 90) * 1000 - r[0], ...r.slice(1)]).reverse(), wrong = each(10, quiet, s => spot(s, s === 6000 ? 500 : 0, 0, s === 6000 ? 5 : 0, 0, 0)), swings = each(10, quiet, s => spot(s, s >= 9000 && s < 9060 ? 35 : 0, 0, 0.1, null, 0));
    return { leaves: [5000, quiet + 90].map(s => metres(reports, s)), comes: [0, 5000].map(s => metres(back, s)), wrong: metres(wrong, 6000), swings: metres(swings, 9020) };
  },
  /** The list at one moment: which hull distances it knows, in what order the vessels stand, and what is written. */
  now() {
    const own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), at = (y, x, sog = 0, hdg = 0, step = 10) => W.windowTrack(each(step, 600, s => spot(s, y, x, sog, null, hdg)), 0, 600000);
    // Abeam at 300 s. The tug's antenna is nearer than that of the large ship, whose side is nearer still.
    const tracks = { 1: at(0, 90), 2: at(0, 110), 3: at(0, 60), 4: at(0, 70, 0, null), 5: at(0, 1700), 6: at(0, 1900), 7: W.windowTrack(each(120, 600, s => spot(s, s * 2 - 600, 100, 4, 0, 0)), 0, 600000) };
    const statics = { 1: { A: 10, B: 15, C: 5, D: 5 }, 2: { A: 150, B: 30, C: 60, D: 5 }, 4: SMALL, 5: SMALL, 6: SMALL, 7: SMALL }, seen = list => list.map(r => [r.mmsi, r.hull == null ? null : Math.round(r.hull), Math.round(r.range * 1852)]);
    const open = tab(own, tracks, { size: LARGE, statics }); open.tick(300);
    const unsized = tab(own, tracks, { statics }), blind = tab(own, tracks, { size: LARGE, statics, heading: () => null }), lost = tab([], tracks, { size: LARGE, statics });
    unsized.tick(300); blind.tick(300); lost.tick(300);
    // While playing once a second, once more at the moment where it stops, and with a corrected size of the own ship.
    const au = { paused: false }, size = { ...LARGE }, playing = tab(own, tracks, { size, statics, au }), texts = [];
    for (const [t, paused, D] of [[240.1, false, 12], [240.9, false, 12], [240.9, true, 12], [240.9, true, 32]]) { au.paused = paused; size.D = D; playing.tick(t); texts.push(+playing.lines.find(l => l.dataset.mmsi === '2').cells[1].textContent); }
    return { rows: seen(open.rows(300)), order: open.lines.map(l => l.dataset.mmsi).join(''), written: open.lines[0].cells.slice(0, 3).map(c => c.firstChild.textContent + c.textContent), heads: [...open.html().matchAll(/data-k="(\w+)"/g)].slice(0, 4).map(m => m[1]),
      unknown: [unsized, blind, lost].map(t => t.rows(300).filter(r => r.hull != null).length), noOwn: lost.lines.map(l => l.dataset.mmsi).sort().join(''), texts };
  },
  /** The heading of the other ship between two reports: the short way round, and over 90° that of the nearer report. */
  heading() {
    const at = (a, b, ms) => { const h = W.placeAt([spot(0, 0, 0, 5, 10, a), spot(60, 100, 0, 5, 10, b)], ms)[2]; return h == null ? null : Math.round(h); };
    return [at(350, 20, 30000), at(80, 170, 20000), at(80, 175, 20000), at(80, 175, 40000), at(null, 100, 1000)];
  },
  /** Nothing is known of the own ship, or of her heading, from 200 to 400 s: neither the curve nor the hulls go on there. */
  missing() {
    const all = each(1, 600, s => spot(s, s * 5 - 1500, 0)), other = each(10, 600, s => spot(s, 0, 300, 0, null, 0)), say = r => ({ rows: r.samples().length, known: r.samples().filter(x => x[4] != null).length, between: r.hAt(300), after: r.hAt(400.5) !== null, jump: r.hAt(200.0000005)?.[4] === r.samples()[200][4], model: r.model });
    return { positions: say(page(all.filter(r => r[0] <= 200000 || r[0] >= 400000), other)), heading: say(page(all, other, { heading: s => s > 200 && s < 400 ? null : 0 })) };
  },
  /** The own heading is missing while the ships pass, and the bow could have swung towards the other then; and it is missing long before. */
  blind() {
    const own = each(1, 600, s => spot(s, s * 2 - 600, 0)), other = each(10, 600, s => spot(s, 0, 300, 0, null, 0)), run = heading => page(own, other, { heading }).table;
    return { known: run(() => 0), swing: run(s => s > 310 && s < 350 ? 90 : 0), missing: run(s => s > 310 && s < 350 ? null : 0), before: run(s => s < 60 ? null : 0) };
  },
  /** Five minutes without a report at one place: she lay there, unless she reported a speed. A course without a speed does not say how her hull lies, in the table as in the model. */
  silent() {
    const place = sog => W.placeAt([spot(0, 0, 0, sog, 0, 0), spot(300, 0, 0, sog, 0, 0)], 150000) !== null, own = each(1, 600, s => spot(s, s * 5 - 1500, 0));
    return { place: [0, 0.4, null, 0.5, 8].map(place), course: page(own, each(10, 600, s => spot(s, 0, 300, null, 90, null))) };
  },
  approach() {
    const own = { lat: 0, lon: 0, sog: 10, cog: 0 };
    return {
      // Head on, 6 miles apart at 10 kn each: met in 18 minutes.
      headOn: round(T.approach(own, { lat: 6 * mile, lon: 0, sog: 10, cog: 180 })),
      // 3 miles on the beam, crossing towards us at the same speed.
      crossing: round(T.approach(own, { lat: 3 * mile, lon: 3 * mile, sog: 10, cog: 270 })),
      passed: round(T.approach(own, { lat: -2 * mile, lon: 0.5 * mile, sog: 0, cog: null })),
      together: round(T.approach(own, { lat: 0, lon: -1 * mile, sog: 10, cog: 0 })),
      silent: round(T.approach(own, { lat: 0, lon: 1 * mile, sog: null, cog: null })),
      noCourse: round(T.approach(own, { lat: 0, lon: 1 * mile, sog: 5, cog: null })),
      // The own ship at anchor, at less than half a knot and at half a knot, without a course; the other one two miles off comes straight at her.
      anchored: [0.4, 0.5].map(sog => round(T.approach({ lat: 0, lon: 0, sog, cog: null }, { lat: 2 * mile, lon: 0, sog: 12, cog: 180 }))),
      dateLine: round(T.approach({ lat: 60, lon: 179.99, sog: 0, cog: null }, { lat: 60, lon: -179.99, sog: 0, cog: null })),
    };
  },
  ahead() {
    return { north: round(T.ahead({ lat: 60, lon: 10, sog: 12, cog: 90 }, 300000), 6), over: round(T.ahead({ lat: 0, lon: 179.999, sog: 60, cog: 90 }, 60000), 6),
      unknown: T.ahead({ lat: 1, lon: 2, sog: null, cog: 90 }, 60000) };
  },
  closest() {
    const lat = 24, east = nm => nm / 60 / Math.cos(lat * Math.PI / 180), north = nm => nm / 60, min = 60000;
    // Own ship: 12 kn north, a position every second for 20 minutes.
    const own = [];
    for (let s = 0; s <= 1200; s++) own.push([s * 1000, lat + north(12 * s / 3600), 121]);
    const run = (track, { speed = () => 12, from = 0, to = 20 * min, mine = own } = {}) => { const r = W.closest(mine, speed, from, to)(track); return r && { ...round({ t: r.t, range: r.range, bearing: r.bearing }), row: r.row[0] }; };
    // Another ship 2 NM ahead and 0.4 NM to the right, 8 kn south: abeam after 6 minutes. Reports every 10 s, 3 s off the full minute.
    const meet = (dt, first = 3) => { const out = []; for (let s = first; s <= 1200; s += dt) out.push([s * 1000, lat + north(2 - 8 * s / 3600), 121 + east(0.4), 8, 180]); return out; };
    const wrong = meet(10); wrong.splice(20, 0, [198 * 1000 + 500, lat + north(0.6), 121, 8, 180]);
    // She comes straight at the own ship, which lies still, and turns away at the report of 60 s.
    const turned = [[0, lat, 121 + east(.4), 12, 270], [60000, lat, 121 + east(.2), 2, 90], [120000, lat, 121 + east(.3), 8, 90]], gap = track => W.closest(own, () => 12, 0, 20 * min)(track)?.gap;
    const berth = [[0, lat, 121 + east(0.05), 0, null], [180000, lat, 121 + east(0.05), 0, null], [360000, lat, 121 + east(0.05), 0, null]], still = own.map(([t]) => [t, lat, 121]);
    return {
      meet: run(meet(10)),
      // Heard only once every two minutes: nothing between is assumed, the closest report counts.
      seldom: run(meet(120)),
      // A window that ends before they meet.
      early: run(meet(10), { to: 4 * min }), late: run(meet(10), { from: 8 * min }),
      wrong: run(W.plausible(wrong)), turned: W.closest(own.map(([t]) => [t, lat, 121]), () => null, 0, 20 * min)(turned).row.slice(3),
      gaps: [gap(meet(10)), gap(meet(120)), gap(meet(120).slice(0, 4))],
      // A ship on the next berth: not while both are stopped, but as soon as the own ship moves.
      berthed: run(berth, { mine: still, speed: () => 0 }), leaving: run(berth, { mine: still, speed: t => t >= 200000 ? 1 : 0 }), unknown: run(berth, { mine: still, speed: () => null }),
      nothing: [run([]), run(meet(10), { mine: [] }), run([[99 * min, lat, 121, 5, 0]])],
      line: run([[0, 0, -179.99, 5, 0], [30000, 0, -179.99, 5, 0]], { mine: [[0, 0, 179.99], [30000, 0, 179.99]] }),
    };
  },
  /** Whether the closest moment is one at which the ships were still closing, or already moving apart. */
  edge() {
    const min = 60000, own = each(1, 1200, s => spot(s, s * 6, 0)), meet = (step, first = 3, last = 1200) => each(step, last, s => spot(s, 4000 - s * 4, 700, 8, 180), first);
    const run = (track, { from = 0, to = 20 * min, mine = own, near = false } = {}) => { const find = W.closest(mine, () => 12, from, to), r = near ? W.nearestPass(find, track) : find(track); return r && [r.edge, Math.round(r.t / 1000)]; };
    return {
      // Abeam after 400 s.
      passed: run(meet(10)), early: run(meet(10), { to: 4 * min }), late: run(meet(10), { from: 8 * min }),
      // Heard until 300 s only; from 500 s only; the own position until 300 s.
      lost: run(meet(10, 3, 303)), found: run(meet(10, 503)), ownLost: run(meet(10), { mine: own.slice(0, 301) }),
      // Hardly closing: 0.4 and 0.6 knots. Too short to say; a report every two minutes says how long nothing is known.
      slow: [0.2, 0.31].map(v => run(each(10, 1200, s => spot(s, s * 6, 3000 - s * v, 12, 0)))), short: run(meet(1, 3, 9)), seldom: run(meet(120, 3, 363)), alone: run([spot(200, 3200, 700, 8, 180)]),
      // Berthed beside a ship that leaves: nothing counts while both lie still, but both were known.
      berth: run(each(10, 600, s => spot(s, 0, 100, 0, null), 0), { mine: each(1, 600, s => spot(s, Math.max(0, s - 300) * 3, 0)) }),
      // Known on two ways: the end of one is not the end of her.
      ways: run([...meet(10, 3, 303), ...each(10, 700, s => spot(s, 60000, 700, 8, 180), 313)], { near: true }), one: run(meet(10, 3, 303), { near: true }),
    };
  },
  hulls() {
    // The own ship, 200 m by 30 m with the antenna 20 m from the stern, makes 12 kn north past a ship at a berth, bow towards it, 0.1 NM to the east.
    const lat = 24, east = nm => nm / 60 / Math.cos(lat * Math.PI / 180), north = nm => nm / 60, own = [], mine = { A: 180, B: 20, C: 15, D: 15 }, size = { A: 100, B: 50, C: 10, D: 10 };
    for (let s = 0; s <= 1200; s++) own.push([s * 1000, lat + north(12 * s / 3600), 121]);
    const berth = (heading, x = 0.1) => [0, 180, 360, 540].map(s => [s * 1000, lat + north(1), 121 + east(x), 0, null, heading]);
    const run = (track, theirs = size, hull = { size: mine, heading: () => 0 }) => { const r = W.closest(own, () => 12, 0, 1200000, hull)(track, theirs); return { t: r.t, hull: r.hull == null ? null : +r.hull.toFixed(1), byCog: r.byCog, metres: Math.round(r.range * 1852) }; };
    return { bow: run(berth(270)), away: run(berth(90)), noHeading: run(berth(null)), noSize: run(berth(270), null), noOwn: run(berth(270), size, null), silent: run(berth(270), size, { size: mine, heading: () => null }),
      far: run(berth(270, 1.2)), through: run(berth(270, 0.05)),
      // Without a heading the course serves from 5 knots on.
      course: [5, 4.9, null].map(sog => run([290000, 310000].map(t => [t, lat + north(1), 121 + east(0.1), sog, 270, null]))),
      order: T.sorted([['1', 30, 0.2], ['2', null, 0.01], ['3', null, 0.5], ['4', 0, 0.3]].map(([mmsi, hull, range]) => ({ mmsi, hull, range })), 'hull', false).map(r => r.mmsi).join('') };
  },
  /** A ship that sends no heading passes: every place that names the distance between the hulls says where it rests on her course over the ground. */
  noHeading() {
    const own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), passing = (sog, hdg = null) => each(10, 600, s => spot(s, (300 - s) * 3, 300, typeof sog === 'function' ? sog(s) : sog, 180, hdg));
    const say = (...how) => {
      const track = passing(...how), p = page(own, track), t = tab(own, { 2: track }, { statics: { 2: SMALL }, size: LARGE }), cell = () => t.lines.at(-1).cells[1], said = () => cell().firstChild.textContent + cell().textContent;
      t.tick(300); const now = said(), [row] = t.rows(300); t.period.onclick();
      const known = p.samples().filter(r => r[4] != null), at = p.hAt(300.5);
      return { model: p.model, now, period: said(), row: [row.hull && Math.round(row.hull), row.byCog], at: [at[4] && Math.round(at[4]), at[6]], known: known.length, byCog: known.filter(r => r[5][4]).length, marker: at[5]?.[5] ?? null };
    };
    return { heading: say(6, 180), course: say(6), slow: say(4), unknown: say(null), slowing: say(s => s <= 300 ? 6 : 3), lying: page(own, each(10, 600, s => spot(s, 0, 300, 0.3, 90, null))).model };
  },
  /** The size of a ship whose antenna is at the very stern: the zero is written and counts. A field that is empty is not a zero. */
  zeroSide() {
    const own = each(1, 600, s => spot(s, s * 5 - 1500, 0)), other = each(10, 600, s => spot(s, 0, 300, 6, 0, 0)), nodes = {}, $ = id => nodes[id] ||= { value: '', checked: false, options: [], set innerHTML(v) { this.options = [...v.matchAll(/<option value="(\d*)"/g)].map(m => ({ value: m[1] })); } };
    let said = ''; const read = who => ['A', 'B', 'C', 'D'].map(k => $(who + k).value).join(), statics = { 2: { A: 60, B: 0, C: 8, D: 8 }, 3: { A: 0, B: 0, C: 0, D: 0 }, 4: { A: 0, B: 80, C: 0, D: 16 }, 5: { A: 60, B: 20, C: 0, D: 16 } };
    $('aisSource').value = 'vdr-first';
    const v = W.create({ $, tr: (key, p) => key + ' ' + (p?.distance ?? ''), esc: x => x, rawText: (_, t) => { said = t; }, fmtClock: String, S: {}, T0: 0, DUR: 600, ais: { positions: { 2: other, 3: other, 4: other, 5: other }, statics }, ownM: '1', ownSt: LARGE, own, ownHdgAt: () => 0, reviewStart: () => 0, reviewEnd: () => 600000, timeAt: place => place, afterModel() {} });
    const model = () => { v.recalc(); return said.match(/modelClosest (\S*)/)?.[1] ?? null; }, choose = m => { v.choose(m); v.otherChanged(); return [read('t'), model()]; }, sizes = ['2', '3', '4'].map(choose);
    choose('2'); $('tB').value = ''; const emptied = model(); $('tB').value = '0'; const typed = model();
    // Sizes that a case of an older version has put back, and the AIS file with the ship's own report comes afterwards.
    const later = kept => { v.choose('5'); kept.forEach((x, i) => { $('t' + 'ABCD'[i]).value = x; }); v.otherChanged(true); return [read('t'), model()]; }, put = [[60, 20, '', 16], [60, '', 0, 16], ['', '', '', '']].map(later);
    $('oD').value = '';
    return { sizes, emptied, typed, put, ownEmptied: model() };
  },
  /** A heading that stops shortly before the closest moment: the hulls are compared only where no nearer moment lacks one. */
  headings() {
    const lat = 24, east = nm => nm / 60 / Math.cos(lat * Math.PI / 180), north = nm => nm / 60, size = { A: 100, B: 50, C: 10, D: 10 }, own = [];
    for (let s = 0; s <= 1200; s++) own.push([s * 1000, lat + north(12 * s / 3600), 121]);
    // At a berth 0.1 NM off the course line, passed after 5 minutes.
    const other = (heading, sog) => Array.from({ length: 21 }, (_, i) => [i * 60000, lat + north(1), 121 + east(0.1), sog, null, heading(i * 60)]);
    const run = (mine, theirs = () => 0, sog = 0) => { const r = W.nearestPass(W.closest(own, () => 12, 0, 1200000, { size, heading: mine }), other(theirs, sog), size); return [Math.round(r.t / 1000), Math.round(r.range * 1852), r.hull == null ? null : Math.round(r.hull)]; };
    return { known: run(() => 0), before: run(ms => ms < 240000 ? 0 : null), after: run(ms => ms > 420000 ? 0 : null), far: run(ms => ms < 240000 || ms > 360000 ? null : 0), theirs: run(() => 0, s => s < 240 ? 0 : null, 1), moored: run(() => 0, s => s < 240 ? 0 : null) };
  },
  /** The list of vessels near the own ship: the distance between two reports of a ship at anchor, and wrong positions. */
  vessels() {
    const lat = 24, place = (sec, y, x, sog = 0, hdg = null) => [sec * 1000, lat + y / 111132, 121 + x / D.lonScale(lat), sog, null, hdg], every = (step, make) => Array.from({ length: 3600 / step + 1 }, (_, i) => make(i * step));
    const own = every(1, s => place(s, s * 5 - 9000, 0)), moored = every(1, s => place(s, 0, 0)), list = (mine, track) => Math.round((W.closest(mine, () => null, 0, 3600000)(W.plausible(W.windowTrack(track, 0, 3600000)))?.range ?? NaN) * 1852);
    // With a limit, as the list uses it: the same for all that came nearer, and never a nearer one for the others.
    const limited = [0, 1000, 2900, 3100, 9000].map(x => { const t = every(10, s => place(s, 0, x, 5)), [a, b] = [Infinity, 3000 / 1852].map(limit => W.closest(own, () => null, 0, 3600000, null, limit)(t)?.range ?? Infinity); return a < 3000 / 1852 ? a === b : b >= a; });
    const anchored = Array.from({ length: 22 }, (_, i) => place(i * 180 - 90, 0, 100)), wrong = every(10, s => place(s, 0, 4000, 0)); wrong.splice(180, 1, place(1800, 0, 0, 0));
    const still = W.windowTrack(anchored, 0, 3600000), known = Array.from({ length: 3601 }, (_, s) => W.placeAt(still, s * 1000)).filter(p => p).length;
    return { limited, passing: list(own, anchored), berth: list(moored, every(180, s => place(s, 40, 0))), wrong: list(own, wrong), dropped: wrong.length - W.plausible(wrong).length, same: W.plausible(wrong) === W.plausible(wrong), known,
      few: [[], [place(0, 0, 0)], [place(0, 0, 0), place(10, 0, 90000)]].map(t => W.plausible(t).length),
      headings: [[359, 1, 0], [340, 20, 340, 20, 350], [90, null, 100, 80], [181, 179, 180], [null], []].map(W.middleHeading) };
  },
  /** On which side of the own ship a vessel lies, by the angle from her bow, with a heading over north; the same place in the table of the whole period; and without a heading. */
  sides() {
    const own = each(1, 600, s => spot(s, 0, 0)), angles = [0, 22, 23, 67, 68, 90, 113, 157, 158, 180, 181, 202, 203, 270, 337, 338, 359];
    const tracks = Object.fromEntries(angles.map((a, i) => { const to = (350 + a) * Math.PI / 180; return [i + 1, W.windowTrack(each(10, 600, s => spot(s, 1000 * Math.cos(to), 1000 * Math.sin(to), 0, null, 0)), 0, 600000)]; }));
    const read = heading => { const t = tab(own, tracks, { heading: () => heading }), place = () => [...t.html().matchAll(/<th [^>]*data-k="(\w+)"/g)].findIndex(m => m[1] === 'side'), said = () => Object.fromEntries(t.lines.map(l => [angles[l.dataset.mmsi - 1], (c => c.firstChild.textContent + c.textContent)(l.cells[place()])])); t.tick(300); const now = said(); t.period.onclick(); return [now, said()]; };
    return { known: read(350), none: read(null) };
  },
  order() {
    const rows = [['1', 3, 0.4, 5, 'B'], ['2', 1, 2, -4, ''], ['3', 2, null, null, 'A'], ['4', 0.5, 0.1, -1, 'C']].map(([mmsi, range, cpa, tcpa, name]) => ({ mmsi, range, cpa, tcpa, name }));
    const order = (key, down = false) => T.sorted(rows, key, down).map(r => r.mmsi).join('');
    return { hull: T.sorted([['1', null, null], ['2', 40, 0.1], ['3', null, 0.02]].map(([mmsi, hull, range]) => ({ mmsi, hull, range })), 'hull', false).map(r => r.mmsi).join(''), range: order('range'), far: order('range', true), cpa: order('cpa'), cpaDown: order('cpa', true), tcpa: order('tcpa'), name: order('name'),
      close: [[0.4, 5], [0.4, 13], [0.6, 5], [0.4, -1], [0.4, null], [null, null]].map(([cpa, tcpa]) => T.close({ cpa, tcpa }, { cpa: 0.5, tcpa: 12 })) };
  },
  /** What the hull model may use: sizes with a known antenna, and a heading or the course of a vessel under way. */
  sizes() {
    const size = (A, B, C, D) => W.hullSize({ A, B, C, D }) !== null, row = (sog, cog, hdg) => W.pointing([0, 0, 0, sog, cog, hdg]);
    // Part B of the static data of a craft that belongs to a ship (98...) names the ship where others send their size.
    const part = mmsi => bits(24, 6) + '00' + bits(mmsi, 30) + '01' + bits(37, 8) + bits(0, 42) + text('SYN04', 7) + bits(200000103, 30) + bits(0, 6);
    const { statics } = V.decodeAis([...sentences(part(982000001), 0), ...sentences(part(200000104), 1)]);
    return { sizes: [size(100, 20, 10, 10), size(0, 120, 10, 10), size(0, 120, 0, 20), size(0, 0, 10, 10), size(NaN, 20, 10, 10), size(-1, 20, 10, 10), size(100, null, 10, 10), size(100, '', 10, 10), size(100, undefined, 10, 10), size(100, 0, 10, 10)],
      along: [[5, 90, 80], [5, 90, null], [4.9, 90, 80], [4.9, 90, null], [null, 90, null], [5, null, null]].map(([sog, cog, hdg]) => W.along([0, 0, 0, sog, cog, hdg])),
      pointing: [row(5, 90, 80), row(5, 90, null), row(0.4, 90, 80), row(0.4, 90, null), row(null, 90, null), row(5, null, null)],
      craft: statics[982000001], other: Object.keys(statics[200000104]).sort(),
      lon: [[179.9, -179.95], [-179.95, 179.9], [10, 20], [-90, 90], [120.5, 120.25]].map(([lon, ref]) => +D.lonNear(lon, ref).toFixed(6)) };
  },
  // Many ships under one number. Under one that no ship can have, those of a few are told apart, the rest is not sorted for long, and every report stays.
  oneNumber() {
    const els = {}, $ = id => els[id] ||= { value: id === 'aisSource' ? 'vdr-first' : '', checked: false, options: [{}], innerHTML: '' }, said = (mmsi, ships, reports) => {
      const track = []; for (let k = 0; k < reports; k++) for (let i = 0; i < ships; i++) track.push([k * 900 + i, 1 + i / 10 + k / 1e5, 2 + i % 9, 8, 0, null]);
      W.create({ $, tr: k => k, esc: x => x, rawText() {}, fmtClock: String, S: {}, T0: 0, DUR: 600, ais: { positions: { [mmsi]: track }, statics: {} }, ownM: '1', ownSt: null, own: [], ownHdgAt: () => null, reviewStart: () => 0, reviewEnd: () => 600000, timeAt: x => x, afterModel() {} });
      const ways = W.ways(track); return [W.onWays(track).length, ways.filter(w => w.length === reports).length, ways.filter(w => w.length === 1).length];
    };
    return { ship: said('200000101', 80, 200), none: ['0', '000000000', '111111111', '1234'].map(mmsi => said(mmsi, 80, 200)), few: said('0', 3, 5000), long: said('0', 2, 51000) };
  },
  statements() {
    const m = 200000101, d = V.decodeAis([...sentences(voyage(m, { imo: 9000001, type: 71, destination: 'PORT ONE' }), 0), ...sentences(voyage(m, { imo: 9000001, type: 71, destination: 'PORT ONE' }), 360),
      ...sentences(voyage(m, { destination: 'PORT TWO' }), 720), ...sentences(voyage(200000102, {}), 730),
      ...sentences(bits(24, 6) + '00' + bits(200000103, 30) + '01' + bits(37, 8) + bits(0, 42) + text('SYN03', 7) + bits(5, 9) + bits(5, 9) + bits(2, 6) + bits(2, 6) + bits(0, 6), 740)]);
    const list = d.details[m].destinations;
    return { details: d.details, statics: d.statics[m], at: [-1, 0, 719999, 720000].map(ms => T.destinationAt(list, ms)), types: [30, 32, 52, 71, 89, 99, 0, 38, null].map(T.shipType) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
