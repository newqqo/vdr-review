// @ts-check
// 本船航跡、對方船與船體模擬：AIS 來源規則、候選對方船清單、兩船尺寸，逐秒算兩船船體的最近距離。
// Own track, other vessel and hull model. The position rules at the top load in Node for tests;
// create() wires them to the page (target list, dimensions, settings summary) for one loaded window.
(function (/** @type {any} */ root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports, DSP = node ? require('./dsp.js') : root.DSP;
const VDR = node ? require('./vdr.js') : root.VDR, { UNDER_WAY, upTo, lastT } = node ? require('./view_util.js') : root.VDRViewUtil;
/** @typedef {{ A: number, B: number, C: number, D: number }} Size metres from the antenna to bow, stern, port and starboard side */
/** @typedef {{ t: number, range: number, bearing: number, hull: number | null, byCog: boolean }} Moment `byCog`: in the distance of the hulls a course over the ground stands for a heading */
/** @typedef {[number, number, number | null, boolean, boolean, number | null]} Place latitude, longitude, the way the hull lies, whether the report is old, whether that way is her course over the ground, and the way her symbol points */
/** @typedef {Moment & { row: any[], gap: number, edge: number }} Pass `row`: the vessel's last report by then; `hull` in metres; `gap`: ms without a known place just before or after;
 * `edge`: 1 at the last moment both were known, still closing; -1 at the first, already moving apart */
// VDR and GateHouse tracks are never merged: their clocks and receivers differ. VDR shares
// the recording's clock, so it wins by default; GateHouse fills vessels the VDR did not receive.
const AIS_MODES = ['vdr-first', 'vdr', 'gatehouse'];
function aisTrack(sources, mmsi, mode) {
  const vdr = sources.vdr[mmsi] || null, gatehouse = sources.gatehouse[mmsi] || null;
  return mode === 'vdr' ? vdr : mode === 'gatehouse' ? gatehouse : vdr || gatehouse;
}
/**
 * The size of a hull around its antenna, or null when it is not known. AIS sends A = C = 0 with a length and a width
 * for a ship that gave no position of the antenna (ITU-R M.1371): then the hull cannot be placed. One of the four that is missing is not a zero.
 * @param {{ A: any, B: any, C: any, D: any }} s
 */
const hullSize = ({ A, B, C, D }) => [A, B, C, D].every(x => Number.isFinite(x) && x >= 0) && A + B > 0 && C + D > 0 && A + C > 0 ? { A, B, C, D } : null;
const SIDES = ['A', 'B', 'C', 'D'];
/** The sides of a ship as they were kept. Up to 1.77.0 a case file held nothing for a side of 0: where her own report says 0 it is that, as long as anything of her size was kept. @param {any[]} kept @param {any} said @returns {any[]} */
const sides = (kept, said) => kept.map((v, i) => v ?? (said?.[SIDES[i]] === 0 && kept.some(x => x > 0) ? 0 : null));
/** How far a hull reaches from its antenna. @param {Size} s */
const corner = s => Math.hypot(Math.max(s.A, s.B), Math.max(s.C, s.D));
/** The way a ship points: her heading, or her course over the ground while she is under way. @param {any[]} row */
const pointing = row => row[5] ?? (row[3] == null || row[3] >= UNDER_WAY ? row[4] ?? null : null);
/** Knots from which on the hull of a ship that sends no heading is laid along her course over the ground. Slower ones drift, swing and go astern: of the reports that
 * have both, two in five below 3 knots have them more than 30° apart, and one in forty from 5 knots on. */
const ALONG = 5;
/** The way the hull of a ship lies, for what is measured from it: her heading, or her course at such a speed. @param {any[]} row @returns {number | null} */
const along = row => row[5] ?? (row[3] >= ALONG ? row[4] ?? null : null);
// Between two reports up to a minute apart a vessel is taken to move in a straight line; one that hardly moved (30 m, or less than
// half a knot as when she swings) and reported no speed may be silent longer, as vessels at anchor report every 3 minutes.
const JOIN = 60000, STILL_JOIN = 400000, STILL = 30 / 1852;
// The hulls are laid out second by second for a vessel that came within a mile.
const MILE = 1852, HULLS = 1;
// Metres: a vessel that came this close is offered as the other vessel.
const LISTED = 3000;
const rad = Math.PI / 180, turn = (/** @type {number} */ d) => ((d % 360) + 360) % 360;
/** Miles east and north from a to b. @param {number[]} a [ms, lat, lon] @param {number[]} b @returns {[number, number]} */
const offset = (a, b) => [wrap(b[2] - a[2]) * 60 * Math.cos((a[1] + b[1]) / 2 * rad), (b[1] - a[1]) * 60];
/** @param {number} d a difference of two longitudes */
const wrap = d => d > 180 ? d - 360 : d < -180 ? d + 360 : d;
/** Miles from a to b, without the array: this runs for every report of every vessel. @param {number[]} a @param {number[]} b */
function apart(a, b) { const x = wrap(b[2] - a[2]) * Math.cos((a[1] + b[1]) / 2 * rad), y = b[1] - a[1]; return Math.sqrt(x * x + y * y) * 60; }
const hours = (/** @type {any[]} */ a, /** @type {any[]} */ b) => (b[0] - a[0]) / 3600000;
/** Whether a vessel hardly moved from one report to the next. @param {any[]} a @param {any[]} b @param {number} miles between them */
const resting = (a, b, miles) => miles <= Math.max(STILL, UNDER_WAY * hours(a, b)) && !(a[3] >= UNDER_WAY || b[3] >= UNDER_WAY);
/** Whether a vessel's place is known all the way between two reports. `lost`: her own device said after that one that it had no fix. @param {any[]} a @param {any[]} b */
const joins = (a, b, miles = apart(a, b)) => !(/** @type {any} */ (a).lost) && (b[0] - a[0] <= JOIN || b[0] - a[0] <= STILL_JOIN && resting(a, b, miles));
/** Which way a ship points between two reports: she turns the short way round, or, where they are over 90° apart, as the nearer one says. @param {any[]} a @param {any[] | null} b @param {number} ms @param {(row: any[]) => number | null} [of] how one report has it */
function pointingAt(a, b, ms, of = pointing) {
  const w = b && b[0] > a[0] ? (ms - a[0]) / (b[0] - a[0]) : 0, p = of(a), q = b && of(b), by = p == null || q == null ? 180 : wrap(q - p);
  return Math.abs(by) <= 90 ? turn(p + w * by) : w < 0.5 ? p : q;
}
/** Whether the way a hull lies between two reports is a course over the ground. @param {any[]} a @param {any[] | null} b @param {number} ms */
function byCog(a, b, ms) {
  if (a[5] != null && (!b || b[5] != null)) return false;
  const p = along(a), q = b && along(b), near = b && ms - a[0] >= (b[0] - a[0]) / 2 ? b : a;
  return p != null && q != null && Math.abs(wrap(q - p)) <= 90 || near[5] == null && along(near) != null;
}
/** @param {number} lat @param {number} lon @param {any[]} a @param {any[] | null} b @param {number} ms @returns {Place} */
const placed = (lat, lon, a, b, ms) => [lat, lon, pointingAt(a, b, ms, along), false, byCog(a, b, ms), pointingAt(a, b, ms)];
/** Where a vessel was at a moment between two reports that join, and which way she pointed. @param {any[][]} track @param {number} ms @returns {Place | null} */
function placeAt(track, ms) {
  const i = upTo(track, ms), a = track[i - 1], b = track[i];
  if (a?.[0] === ms) return placed(a[1], a[2], a, null, ms);
  if (!a || !b || !joins(a, b)) return null;
  const [, lat, lon] = between(a, b, ms);
  return placed(lat, lon, a, b, ms);
}

/** Count one millisecond per fix and the time between fixes no more than a minute apart.
 * @param {{ t: number, fix?: string }[]} fixes @param {number} from @param {number} to @param {boolean} guesses whether positions count that are no satellite fix */
function fixCoverage(fixes, from, to, guesses) {
  let ms = 0, last = -Infinity;
  for (const { t, fix } of fixes) {
    if (fix && !guesses) continue;
    if (t >= from && t <= to) ms++;
    if (t - last <= 60000) ms += Math.max(0, Math.min(t, to) - Math.max(last, from));
    last = t;
  }
  return ms;
}

/** 本船採用本船 AIS（VDO）的天線位置，若 GPS 涵蓋明顯較久則採 GPS，例如錨泊時每三分鐘才一筆 VDO。
 * Mark loss of fix on the chosen reports. The strip and transcript use those reports as received.
 * Only the map interpolates with ownAt. Times are UTC milliseconds.
 * @param {{ vdo: any[], gps: any[], changes: any[], from: number, to: number }} data */
function ownTrack({ vdo, gps, changes, from, to }) {
  // An estimated or typed-in position counts only where neither source has a satellite fix in the window.
  const guesses = ![vdo, gps].some(fixes => fixes.some(f => !f.fix && f.t >= from && f.t <= to));
  let aisMs = fixCoverage(vdo, from, to, guesses), gpsMs = fixCoverage(gps, from, to, guesses);
  // The reader includes data outside the window. Look ten minutes beyond the window only if neither source covers it.
  if (!aisMs && !gpsMs) {
    aisMs = fixCoverage(vdo, from - 600000, to + 600000, guesses);
    gpsMs = fixCoverage(gps, from - 600000, to + 600000, guesses);
  }
  const ownReports = aisMs < 0.9 * gpsMs ? gps : vdo;
  // AIS at moderate speed: a 10 s interval, up to a second either way (ITU-R M.1371), plus half a second for the recorder.
  // ownAge limits how long a received fix holds. ownGap limits how far apart two fixes can be to interpolate.
  const byAis = ownReports === vdo, ownGap = byAis ? 60000 : 10000, ownAge = byAis ? 12500 : 10000;
  VDR.markLost(ownReports, changes);
  const own = ownReports.map(r => {
    const point = /** @type {number[] & { lost?: number }} */ ([r.t, r.lat, r.lon]);
    if (r.lost) point.lost = r.lost;
    return point;
  });
  /** @param {number} ms */
  function ownAt(ms) {
    const k = lastT(ownReports, ms), here = own[k], next = own[k + 1];
    if (here?.lost <= ms) return null;
    // For an impossible jump, hold the last fix while it is current.
    if (here && next && !reachable(here, next)) return ms - here[0] <= ownAge ? [here[1], here[2], null] : null;
    return DSP.interp(own, ms, ownGap);
  }
  return { ownReports, ownGap, ownAge, own, ownAt };
}

// One number can hold the reports of two ships, and wrong positions. They are sorted into ways that a ship can have made: at 60 kn, or a fifth more
// than both reports say themselves. PLACE, in miles, is one place: position noise, and times a few seconds late.
const PLACE = 0.05, FASTEST = 60, CHECKED = 200, SHIP = 3;
/** Whether a ship can have come from a to b. @param {any[]} a @param {any[]} b @param {number} miles between them */
const able = (a, b, miles) => miles <= Math.max(PLACE, Math.max(FASTEST, 1.2 * Math.min(a[3] || 0, b[3] || 0)) * hours(a, b));
/** The same for two reports in a row. @param {any[]} a @param {any[]} b */
const reachable = (a, b) => able(a, b, apart(a, b));
/** Whether the speeds reported are enough for that; where there are none, see above. @param {any[]} a @param {any[]} b */
const agree = (a, b, miles = apart(a, b)) => a[3] == null && b[3] == null ? able(a, b, miles) : miles <= PLACE + 1.5 * Math.max(a[3] || 0, b[3] || 0) * hours(a, b);
/** Whether the speeds reported fit the reports 1 to 10 minutes apart. Those of a ship that says 0 kn all the way do not; a few wrong positions prove nothing. @param {any[][]} list */
function honest(list) {
  let bad = 0, good = 0;
  for (let j = 0; j < list.length; j += Math.ceil(list.length / 200)) {
    let known = false, fits = false;
    for (let i = j - 1; i >= 0 && !fits && list[j][0] - list[i][0] <= 10 * JOIN; i--) {
      const miles = list[j][0] - list[i][0] < JOIN ? Infinity : apart(list[i], list[j]);
      if (able(list[i], list[j], miles)) { known = true; fits = agree(list[i], list[j], miles); }
    }
    if (fits) good++; else if (known) bad++;
  }
  return bad <= Math.max(good, 4);
}
/**
 * The way with the most reports. A step that takes more than the speed reported costs as much as 1.25 reports: one or two that lie off
 * the way are passed over, as going there and back costs more than they bring, and three are not.
 * Of each report the 200 before it are looked at, and of those still earlier only the best.
 * @param {any[][]} list @param {boolean} speeds whether those reported count @returns {[any[][], any[][]]} the way and the other reports
 */
function longest(list, speeds) {
  const n = list.length, score = new Float64Array(n), from = new Int32Array(n).fill(-1), top = new Int32Array(n), way = [], rest = [];
  const look = (/** @type {number} */ i, /** @type {number} */ j) => {
    if (score[i] + 1 <= score[j]) return;
    const north = Math.abs(list[j][1] - list[i][1]) * 60;   // most of the time enough to say no
    if (north > PLACE && !able(list[i], list[j], north)) return;
    const miles = apart(list[i], list[j]);
    if (!able(list[i], list[j], miles)) return;
    const sum = score[i] + 1 - (speeds && !agree(list[i], list[j], miles) ? 1.25 : 0);
    if (sum > score[j]) { score[j] = sum; from[j] = i; }
  };
  for (let j = 0; j < n; j++) {
    const lo = Math.max(0, j - CHECKED);
    score[j] = 1;
    // top: the best up to there. Nothing earlier can bring more once that one does not.
    for (let i = j - 1; i >= lo && score[top[i]] + 1 > score[j]; i--) look(i, j);
    if (lo) look(top[lo - 1], j);
    top[j] = j && score[top[j - 1]] > score[j] ? top[j - 1] : j;
  }
  for (let i = n - 1, j = n ? top[i] : -1; i >= 0; i--) if (i === j) { way.push(list[i]); j = from[j]; } else rest.push(list[i]);
  return [way.reverse(), rest.reverse()];
}
// A number that no ship can have (ITU-R M.585): 0 and other ones of a transponder nobody has set, or one written for all ships of a file.
// Those of a few ships are told apart as well, however long the track is; once so many reports have been gone through, each of the others stands alone.
const SHIPS = /^(?!(\d)\1{8}$)[2-9]\d{8}$/, SORTED = 100000, nobodys = new WeakSet();
/** @typedef {{ ways: any[][][], main: any[][] | null, left: any[][], count: number }} Sorted `main`: the way with the most reports; `left`: reports left out; `count`: ways in the whole track */
/** @param {any[][]} track @returns {Sorted} */
function split(track) {
  const ways = /** @type {any[][][]} */ ([]), left = /** @type {any[][]} */ ([]), ships = /** @type {[any[][], (a: any[], b: any[]) => boolean][]} */ ([]);
  let rest = track, gone = 0;
  // Most tracks are one way without a step that is too long. North and east together are never less than the distance, and quicker to work out.
  const step = (/** @type {any[]} */ r, /** @type {number} */ i) => {
    const a = track[i - 1], fits = (/** @type {number} */ miles) => able(a, r, miles) && agree(a, r, miles);
    return !i || fits((Math.abs(r[1] - a[1]) + Math.abs(r[2] - a[2])) * 60.2) || fits(apart(a, r));
  };
  if (track.length && track.every(step)) { ways.push(track); rest = []; }
  while (rest.length) {
    if (gone > Math.max(SORTED, 5 * track.length) && nobodys.has(track)) { for (const r of rest) ways.push([r]); rest = []; break; }
    gone += rest.length;
    const speeds = honest(rest), [way, others] = longest(rest, speeds);
    if (way.length < SHIP) break;
    ships.push([way, speeds ? agree : (a, b) => able(a, b, apart(a, b))]);
    rest = others;
  }
  // One or two in a row are wrong when those before and after them agree with each other and not with them. Otherwise they count, as the first and the last do.
  for (const r of rest) {
    const off = ships.some(([way, fits]) => { const i = upTo(way, r[0]), a = way[i - 1], b = way[i]; return a && b && fits(a, b) && !fits(a, r) && !fits(r, b); });
    if (off) left.push(r);
    else if (ways.at(-1)?.length === 1 && able(ways.at(-1)[0], r, apart(ways.at(-1)[0], r))) ways.at(-1).push(r);
    else ways.push([r]);
  }
  ways.push(...ships.map(([way]) => way));
  ways.sort((a, b) => b.length - a.length);
  return { ways, main: ways[0] || null, left, count: ways.length };
}
const windows = new WeakMap(), found = new WeakMap();
/** The reports of one number sorted into ways. Those of a review period are judged with all that is loaded, so its ends have their neighbours too. @param {any[][]} track @returns {Sorted} */
function sort(track) {
  let result = found.get(track);
  if (!result) {
    const window = windows.get(track), whole = window ? sort(window.arr) : split(track);
    if (!window) result = whole;
    else if (whole.count === 1 && !whole.left.length) result = { ...whole, ways: [track], main: track };
    else {
      const ways = whole.ways.map((/** @type {any[][]} */ way) => windowTrack(way, window.start, window.end));
      result = { ...whole, ways: ways.filter(Boolean), main: ways[0] };
    }
    found.set(track, result);
  }
  return result;
}
/** The ways in the reports of one number, the one with the most reports first. @param {any[][]} track */
const ways = track => sort(track).ways;
/** The own ship is one ship: the way with the most reports. @param {any[][]} track @returns {any[][]} */
const plausible = track => sort(track).main || [];
const joined = new WeakMap();
/** The reports on all ways, in order of time. @param {any[][]} track @returns {any[][]} */
function onWays(track) {
  let all = joined.get(track);
  if (!all) joined.set(track, all = ways(track).length === 1 ? ways(track)[0] : ways(track).flat().sort((a, b) => a[0] - b[0]));
  return all;
}
/**
 * When a vessel was closest, and the way she was on. Where the reports allow two readings it is the nearer one, and `broken` says so: the number of
 * ways, and the report left out that would have been nearer.
 * @param {(track: any[][], size?: Size | null, lies?: Middle | null) => Pass | null} find @param {any[][]} track @param {Size | null} [size]
 * @returns {(Pass & { way: any[][] | null, broken: { count: number, left: Pass | null } | null }) | null}
 */
function nearestPass(find, track, size = null) {
  const { ways, main, left, count } = sort(track);
  let best = /** @type {Pass | null} */ (null), on = /** @type {any[][] | null} */ (null), out = /** @type {Pass | null} */ (null);
  // One or two reports beside another way are no ship that lay there all the time.
  for (const way of ways) { const pass = find(way, size, ways.length > 1 && way.length < SHIP ? null : lying(way)); if (pass && (!best || pass.range < best.range)) { best = pass; on = way; } }
  for (const r of left) { const pass = find([r], null, null); if (pass && (!out || pass.range < out.range)) out = pass; }
  if (best && out && out.range >= best.range) out = null;
  const pass = best || out;
  // Where one way ends she can be known on another.
  return pass && { ...pass, edge: ways.length > 1 ? 0 : pass.edge, way: on, broken: out || on !== main ? { count, left: out } : null };
}
/** The middle one of some headings, taken from their mean direction: 359° and 1° lie on either side of north. @param {(number | null)[]} all @returns {number | null} */
function middleHeading(all) {
  const some = /** @type {number[]} */ (all.filter(h => h != null)), sum = (/** @type {(r: number) => number} */ part) => some.reduce((a, h) => a + part(h * rad), 0);
  const mean = Math.atan2(sum(Math.sin), sum(Math.cos)) / rad;
  return some.sort((a, b) => DSP.wrapLon(a - mean) - DSP.wrapLon(b - mean))[some.length >> 1] ?? null;
}
/** The middle one of some numbers. @param {number[]} all */
const median = all => Float64Array.from(all).sort()[all.length >> 1];
/** @typedef {{ lat: number, lon: number, hdg: number | null, points: number | null, sd: number }} Middle `points`: the way her symbol points, which her courses give when she sends no heading; `sd`: how far the reports scatter, in metres */
/** The middle place and heading of a vessel's reports. @param {any[][]} way @returns {Middle} */
function middle(way) {
  const origin = way[0][2], lat = median(way.map(r => r[1])), lon = DSP.wrapLon(origin + median(way.map(r => DSP.wrapLon(r[2] - origin))));
  const sd = Math.sqrt(way.reduce((a, r) => a + ((r[1] - lat) * DSP.MLAT) ** 2 + (DSP.wrapLon(r[2] - lon) * DSP.lonScale(lat)) ** 2, 0) / way.length);
  const hdg = middleHeading(way.map(r => r[5]));
  return { lat, lon, hdg, points: hdg ?? middleHeading(way.map(pointing)), sd };
}
const lay = new WeakMap();
/** Whether a report shows a ship away from where she lay: she moved from there (see STILL), and is not at rest. @param {any[]} r @param {Middle} at */
const away = (r, at) => (r[3] == null || r[3] >= UNDER_WAY) && Math.hypot((r[1] - at.lat) * DSP.MLAT, DSP.wrapLon(r[2] - at.lon) * DSP.lonScale(at.lat)) > STILL * MILE;
/** Where a vessel lay that kept still all the time, else null: her reports scatter by less than 20 m, and the middle one of her speeds, if she sent any, is below half a knot.
 * One report elsewhere is a wrong position; two in a row are a ship that has left, or had not come yet. @param {any[][]} way @returns {Middle | null} */
function lying(way) {
  let place = lay.get(way);
  if (place === undefined) {
    let said = 0, slow = 0;
    for (const r of way) if (r[3] != null) { said++; if (r[3] < UNDER_WAY) slow++; }
    place = way.length && (!said || slow > said >> 1) ? middle(way) : null;
    const at = place;
    if (at && (at.sd >= 20 || way.some((r, i) => i && away(r, at) && away(way[i - 1], at)))) place = null;
    lay.set(way, place);
  }
  return place;
}
/**
 * Where a vessel was at a moment and which way she pointed: one that lay still at the middle of her reports, any other between two of them.
 * The curves, the tables and the list all ask here, so that they name one distance.
 * @param {any[][]} way @param {number} ms @param {Middle | null} [lies] @returns {Place | null}
 */
const whereAt = (way, ms, lies = lying(way)) => lies ? [lies.lat, lies.lon, lies.hdg, false, false, lies.points] : placeAt(way, ms);
/** Metres east and north from a to b. @param {any[]} a [lat, lon] @param {any[]} b @returns {[number, number]} */
const metres = (a, b) => [DSP.wrapLon(b[1] - a[1]) * DSP.lonScale(a[0]), (b[0] - a[0]) * DSP.MLAT];
/** Metres between two hulls, the other one x east and y north; null where a heading is not known. @param {number} x @param {number} y @param {number | null} heading @param {Size} size @param {number | null} theirs @param {Size} other @returns {number | null} */
const hullGap = (x, y, heading, size, theirs, other) => heading == null || theirs == null ? null : DSP.polyDist(DSP.hullXY(0, 0, heading, size), DSP.hullXY(x, y, theirs, other));
/** The same at a moment, for a ship within a mile of the own one, and whether a course stands for the heading of the other. @param {any[] | null} place of the own ship: [lat, lon] @param {number | null} heading @param {Size} size @param {any[][]} way of the other @param {Size} other @param {number} ms @returns {[number, boolean] | null} */
function hullsAt(place, heading, size, way, other, ms) {
  const there = place && whereAt(way, ms);
  if (!place || !there) return null;
  const [x, y] = metres(place, there);
  const gap = Math.hypot(x, y) > HULLS * MILE ? null : hullGap(x, y, heading, size, there[2], other);
  return gap == null ? null : [gap, there[4]];
}
/** The place on the way from a to b. @param {number[]} a @param {number[]} b @param {number} ms @returns {number[]} */
function between(a, b, ms) {
  const w = b[0] === a[0] ? 0 : (ms - a[0]) / (b[0] - a[0]);
  return [ms, a[1] + w * (b[1] - a[1]), wrap(a[2] + w * wrap(b[2] - a[2]))];
}
/**
 * For the own ship's track: when another vessel was closest between two times, both moved to the same moment. Moments with both of them
 * stopped do not count, or the ship on the next berth would always come first. Null when the two were never known together.
 * With the size of both ships and their headings it is the whole second when the hulls were closest, as the curves have it: on a large ship the antenna can be 250 m from the bow.
 * Where they could have been closer at a moment without the headings, that is not known, and it is the moment when the antennas were closest.
 * A position alone, of either ship, counts at its own time. Both tracks are ways that one ship can have made (see sort); `lies` is where the other one lay all the time, if she did (see lying).
 * @param {number[][]} own [ms, lat, lon] in time order @param {(ms: number) => number | null} speed of the own ship, kn @param {number} from @param {number} to
 * @param {{ size: Size, heading: (ms: number) => number | null, byCog?: (ms: number) => boolean } | null} [hull] of the own ship; byCog: whether that heading is her course
 * @param {number} [limit] miles; a vessel that stayed farther away than this need not be placed exactly, which saves time in a long list
 * @returns {(track: any[][], size?: Size | null, lies?: Middle | null) => Pass | null}
 */
function closest(own, speed, from, to, hull = null, limit = Infinity) {
  const legs = (/** @type {any[][]} */ t) => t.map((p, i) => i ? apart(t[i - 1], p) : 0), joined = (/** @type {any[][]} */ t, /** @type {number[]} */ leg) => t.map((p, i) => i > 0 && joins(t[i - 1], p, leg[i]));
  const ownLegs = legs(own), links = joined(own, ownLegs), moving = own.map(p => { const v = speed(p[0]); return v == null || v >= UNDER_WAY; });
  const alone = links.map((link, j) => !link && !links[j + 1]), some = alone.includes(true);
  // Miles the own ship has made up to each of its positions.
  let made = 0;
  const way = ownLegs.map(leg => made += leg);
  const after = (/** @type {number} */ ms) => upTo(own, ms);
  /** For a moment at the end or the start of a time in which the ship's place is not known: how long that is. @param {any[][]} t @param {boolean[]} known @param {number} ms @param {number} near ms from the moment to the report there */
  const silence = (t, known, ms, near) => {
    let long = 0;
    for (let i = upTo(t, ms + near) - 1; i >= 0 && ms - t[i][0] <= near; i--) for (const k of [i, i + 1]) if (k && k < t.length && !known[k]) long = Math.max(long, t[k][0] - t[k - 1][0]);
    return long;
  };
  /** The track of a vessel that lay still, for as long as the own ship is known. Its short legs are passed over one by one where they are far away. @param {Middle} lies */
  const moored = ({ lat, lon, hdg }) => {
    const first = Math.max(from, own[0]?.[0] ?? Infinity), last = Math.min(to, own.at(-1)?.[0] ?? -Infinity), rows = [];
    for (let ms = first; ms < last; ms += 180000) rows.push([ms, lat, lon, 0, null, hdg]);
    if (first <= last) rows.push([last, lat, lon, 0, null, hdg]);
    return rows;
  };
  /**
   * Whether the ships were closer still outside what is known of both in the period: 1 when they were closing at its last moment, -1 when
   * they were moving apart at its first. Judged by up to a minute, as one second of two positions is mostly their error.
   * @param {any[][]} t @param {boolean[]} known @param {Moment} pass
   */
  const edge = (t, known, pass) => {
    const place = (/** @type {any[][]} */ list, /** @type {boolean[]} */ on, /** @type {number} */ ms) => { const i = upTo(list, ms); return i && ms - list[i - 1][0] < 1 ? list[i - 1] : i && i < list.length && on[i] ? between(list[i - 1], list[i], ms) : null; };
    const range = (/** @type {number} */ s) => { const ms = pass.t + s * 1000, a = ms >= from && ms <= to ? place(own, links, ms) : null, b = a && place(t, known, ms); return a && b ? apart(a, b) : null; };
    for (const way of [1, -1]) if (range(way) == null) {
      let s = 0, last = /** @type {number | null} */ (pass.range), next;
      while (s < 60 && (next = range(-way * (s + 1))) != null) { last = next; s++; }
      if (s >= 10 && (/** @type {number} */ (last) - pass.range) / s * 3600 >= UNDER_WAY) return way;
    }
    return 0;
  };
  const under = (/** @type {any[]} */ r) => r[3] == null || r[3] >= UNDER_WAY;
  /** The own positions that stand alone from one time to another. @param {number} start @param {number} end */
  const single = (start, end) => { const found = []; if (some) for (let j = after(start - 1); j < own.length && own[j][0] <= end; j++) if (alone[j] && own[j][0] >= start) found.push(j); return found; };
  /** @typedef {{ least: number, i: number, on: boolean, start: number, end: number, first: number }} Leg of the other vessel; `least`: miles it cannot have come closer than */
  /** @param {number[]} a own @param {number[]} b other @param {number | null} hull @param {boolean} byCog @returns {Moment} */
  const moment = (a, b, range = apart(a, b), hull = null, byCog = false) => { const [x, y] = offset(a, b); return { t: Math.round(a[0]), range, bearing: turn(Math.atan2(x, y) / rad), hull, byCog }; };
  /** When the hulls were closest, or null without a heading. @param {(ms: number) => any[] | null} where the other vessel was @param {any[][]} track @param {Leg[]} near nearest first @param {Size} size @param {Size} mine @returns {Moment | null} */
  function hulls(where, track, near, size, mine) {
    const reach = corner(mine) + corner(size);
    let best = /** @type {Moment | null} */ (null), blind = Infinity;
    const at = (/** @type {number} */ ms) => {
      const a = placeAt(own, ms), b = a && where(ms);
      if (!a || !b) return;
      const [x, y] = metres(a, b), away = Math.hypot(x, y);
      if (away - reach >= (best ? /** @type {number} */ (best.hull) : Infinity)) return;
      const gap = hullGap(x, y, hull?.heading(ms) ?? null, mine, b[2], size);
      if (gap == null) blind = Math.min(blind, away);
      else if (!best || gap < /** @type {number} */ (best.hull) || gap === best.hull && ms < best.t) best = moment([ms, a[0], a[1]], [ms, b[0], b[1]], undefined, gap, b[4] || !!hull?.byCog?.(ms));
    };
    for (const { least, i, on, start, end } of near) {
      if (best && least * MILE - reach > /** @type {number} */ (/** @type {Moment} */ (best).hull)) break;
      const theirs = under(track[i]) || on && under(track[i + 1]);
      for (let ms = on ? Math.ceil(start / 1000) * 1000 : start; ms <= end; ms += 1000) { const j = Math.min(after(ms), own.length - 1); if (theirs || moving[j - 1] || moving[j]) at(ms); }
      for (const j of single(start, end)) if (theirs || moving[j]) at(own[j][0]);
    }
    return best && Math.max(0, blind - reach) >= /** @type {number} */ (/** @type {Moment} */ (best).hull) ? best : null;
  }
  return (reports, size = null, lies = null) => {
    const track = lies ? moored(lies) : reports;
    let best = /** @type {Moment | null} */ (null);
    const look = (/** @type {number[]} */ a, /** @type {number[]} */ b) => { const range = apart(a, b); if (!best || range < best.range || range === best.range && a[0] < best.t) best = moment(a, b, range); };
    const leg = legs(track), known = joined(track, leg);
    // Each leg with the least it can have come to, had both ships sailed straight at each other all that way. The 1% is for the flat-earth distances.
    const near = /** @type {Leg[]} */ ([]);
    if (own.length) track.forEach((r, i) => {
      const next = track[i + 1], on = !!next && known[i + 1], start = Math.max(from, r[0]), end = on ? Math.min(to, next[0]) : start;
      // A report alone counts at its own time.
      if (r[0] > to || end < start || !on && (known[i] || r[0] < from)) return;
      const first = Math.min(after(start), own.length - 1), last = Math.min(after(end), own.length - 1);
      const least = apart(own[first], r) * .99 - (on ? leg[i + 1] : 0) - way[last] + way[Math.max(0, first - 1)];
      if (least <= limit) near.push({ i, on, start, end, first, least });
    });
    for (const { least, i, on, start, end, first } of near.sort((a, b) => a.least - b.least)) {
      if (best && least > best.range) break;
      const r = track[i], next = track[i + 1], theirs = under(r) || on && under(next);
      for (const j of single(start, end)) if (theirs || moving[j]) look(own[j], on ? between(r, next, own[j][0]) : r);
      for (let j = first; j < own.length; j++) {
        // What both made on this step may not be enough to come nearer than they are known to have been: of a day at a berth that is nearly every step. The 2% of it is for the flat-earth distances.
        const made = ownLegs[j] + (on ? leg[i + 1] : 0);
        if (links[j] && (theirs || moving[j - 1] || moving[j]) && !(best && apart(own[j], r) * (1 - .02 * made) - made > best.range)) {
          const u = Math.max(start, own[j - 1][0]), v = Math.min(end, own[j][0]);
          if (u <= v) {
            const at = (/** @type {number} */ ms) => /** @type {[number[], number[]]} */ ([between(own[j - 1], own[j], ms), on ? between(r, next, ms) : r]);
            const [a, b] = at(u), [c, d] = at(v), p = offset(a, b), q = offset(c, d), dx = q[0] - p[0], dy = q[1] - p[1], whole = dx * dx + dy * dy;
            const w = whole ? Math.max(0, Math.min(1, -(p[0] * dx + p[1] * dy) / whole)) : 0;
            const [e, f] = w > 0 && w < 1 ? at(u + w * (v - u)) : w ? [c, d] : [a, b];
            look(e, f);
          }
        }
        if (own[j][0] >= end) break;
      }
    }
    const nearest = /** @type {Moment | null} */ (best), found = hull && size && nearest && nearest.range <= HULLS && hulls(ms => whereAt(reports, ms, lies), track, near, size, hull.size) || nearest;
    if (!found) return null;
    const by = upTo(reports, found.t + .5), beside = found.hull == null ? .5 : 999;
    // One that lay still may not have been heard for a long time either.
    const unheard = lies ? (reports[by]?.[0] ?? to) - (reports[by - 1]?.[0] ?? from) : 0;
    const gap = Math.max(unheard > STILL_JOIN ? unheard : 0, silence(track, known, found.t, beside), silence(own, links, found.t, beside));
    return { ...found, row: reports[Math.max(0, by - 1)], gap, edge: gap ? 0 : edge(track, known, found) };
  };
}
// AIS targets on the map show the last report received by then, never a guess between reports. A report older
// than TARGET_FADE_MS is drawn faded, and one older than TARGET_HIDE_MS is not drawn.
const TARGET_FADE_MS = 180000, TARGET_HIDE_MS = 600000;
// Aids to navigation report every three minutes at most, and like base stations they do not travel: they stay longer.
const STATION_FADE_MS = 600000, STATION_HIDE_MS = 1800000;
/** @param {any[][]} track @param {number} ms @returns {{ row: any[], age: number, faded: boolean } | null} */
function targetAt(track, ms, fade = TARGET_FADE_MS, hide = TARGET_HIDE_MS) {
  const k = upTo(track, ms) - 1;
  if (k < 0) return null;
  const row = track[k], age = ms - row[0];
  return age > hide ? null : { row, age, faded: age > fade };
}
// A source has the vessel when it reports inside the review window, or just before and just after a short
// window. The report before it is kept as long as the map shows it, so a ship at anchor, which reports every
// 3 minutes, is there from the start; the one after it when it tells where the vessel was until the end.
function windowTrack(arr, start, end) {
  const last = upTo(arr, end);
  let first = upTo(arr, start);
  while (first && arr[first - 1][0] === start) first--; // a report at the start itself belongs to the window
  const none = last === first;
  if (none && !(first > 0 && last < arr.length && arr[last][0] - arr[first - 1][0] <= STILL_JOIN)) return null;
  const before = first > 0 && start - arr[first - 1][0] <= TARGET_HIDE_MS, after = last < arr.length && (none || joins(arr[last - 1], arr[last]));
  const track = arr.slice(before ? first - 1 : first, after ? last + 1 : last);
  windows.set(track, { arr, start, end });
  return track;
}
/** The ships heard from `start` to `end`, each with her reports there; `own` is left out. @param {Record<string, any[][]>} tracks @param {string | null} own @param {number} start @param {number} end @returns {Record<string, any[][]>} */
function heardIn(tracks, own, start, end) {
  const visible = Object.create(null);
  for (const [m, arr] of Object.entries(tracks)) {
    if (m === own || !arr.length) continue;
    if (!SHIPS.test(m)) nobodys.add(arr);
    const points = windowTrack(arr, start, end);
    if (points) visible[m] = points;
  }
  return visible;
}
/**
 * The vessel views of one loaded window. Own-ship positions come from app.js;
 * afterModel() redraws what shows the hull samples (map, plot) after recalc().
 * @param {VDRViewContext & { ais: any, ownM: string | null, ownSt: any, own: number[][],
 *   ownHdgAt: (sec: number) => number | null, afterModel: () => void }} deps
 */
function create(deps) {
  const { $, tr, esc, rawText, fmtClock, S, DUR, timeAt, ais, ownM, ownSt, own, ownHdgAt, reviewStart, reviewEnd, afterModel } = deps;
  // 候選對方船：VDR 收到的 AIS 與 CSV 航跡分開保存，依「AIS 來源」選用（見 aisTrack）
  const aisSources = { vdr: Object.create(null), gatehouse: Object.create(null) }, names = Object.create(null);
  for (const [m, st] of Object.entries(ais.statics)) if (st.name) names[m] = st.name;
  // What a file from ashore says of a ship fills in what the recording has not: her name, and her size, call sign and number.
  const importNames = () => {
    for (const [m, name] of Object.entries(S.csv?.names || {})) if (!names[m]) names[m] = name;
    for (const [m, about] of Object.entries(S.csv?.ships || {})) for (const said of [ais.statics, ais.details]) said[m] = { ...about, ...said[m] };
  };
  importNames();
  const sourceTag = (m) => tr(aisSources.vdr[m] && aisSources.gatehouse[m] ? 'aisBoth' : aisSources.vdr[m] ? 'aisVdr' : 'aisGatehouse');
  const usedSource = () => !otherTrack ? null : otherTrack === aisSources.vdr[osel.value] ? 'vdr' : 'gatehouse';
  const osel = $('other'), cands = [];
  // The nearest vessels without the one chosen, and what they were worked out from: a click on a ship adds only her.
  let listed = /** @type {any[][]} */ ([]), basis = /** @type {any[]} */ ([]);
  function refreshCandidates(selected = osel.value) {
    const start = reviewStart(), end = reviewEnd(), now = [start, end, $('aisSource').value, S.csv?.tracks];
    let whole = null;
    /** Its number, the metres and the words of the list, the metres that decide its place in it, and whether the positions allow another reading. */
    const add = (m, track, pass) => {
      // Beyond the limit, or where only a report left out lies within it, the distance is worked out in full.
      if (!pass?.way || pass.range * MILE >= LISTED) pass = nearestPass(whole ||= closest(plausible(own), () => null, start, end), track);
      const d = pass && pass.range * MILE;
      // Unknown, where the two were never known together, is not the same as farther away.
      cands.push([m, d, d === null ? 'candidateUnknown' : d < LISTED ? 'candidate' : 'candidateFar', Math.min(d ?? Infinity, (pass?.broken?.left?.range ?? Infinity) * MILE), !!pass?.broken]);
    };
    cands.length = 0;
    if (!basis.length || now.some((x, i) => x !== basis[i])) {
      for (const [source, tracks] of [['vdr', ais.positions], ['gatehouse', S.csv?.tracks || {}]]) aisSources[source] = heardIn(tracks, ownM, start, end);
      // As "closest in the period" of the AIS targets, but a ship on the next berth counts too.
      const nearest = closest(plausible(own), () => null, start, end, null, LISTED / MILE);
      for (const m of new Set([...Object.keys(aisSources.vdr), ...Object.keys(aisSources.gatehouse)])) {
        const track = aisTrack(aisSources, m, $('aisSource').value);
        if (!track) continue;
        const pass = nearestPass(nearest, track);
        if (pass && Math.min(pass.range, pass.broken?.left?.range ?? Infinity) * MILE < LISTED) add(m, track, pass);
      }
      cands.sort((a, b) => a[3] - b[3] || a[0].localeCompare(b[0]));
      listed = cands.splice(0).slice(0, 25); basis = now;
    }
    cands.push(...listed);
    // A vessel chosen on the map (or saved earlier) stays selectable when it is outside the nearest 25 or over 3 km away.
    const chosen = selected && !cands.some(([m]) => m === selected) ? aisTrack(aisSources, selected, $('aisSource').value) : null;
    if (chosen) add(selected, chosen, null);
    // So does one without positions here: its AIS file may be added later, or its reports lie outside this period.
    else if (selected && !cands.some(([m]) => m === selected)) cands.push([selected, null, 'candidateNone']);
    osel.innerHTML = '<option value=""></option>' + cands.map(([m]) => '<option value="' + esc(m) + '"></option>').join('');
    osel.value = cands.some(([m]) => m === selected) ? selected : '';
    candidateLabels();
  }
  function candidateLabels() {
    osel.options[0].textContent = tr('otherNone');
    cands.forEach(([m, d, key, , broken], i) => {
      const about = { name: names[m] || tr('unknownVessel'), mmsi: m, distance: Math.round(d) };
      osel.options[i + 1].textContent = tr(key, about) + (key === 'candidateNone' ? '' : ' · ' + sourceTag(m)) + (broken ? ' · ' + tr('notContinuous') : '');
    });
  }
  refreshCandidates();
  /** Four zeros say that the size is not known; one among others is a side at the antenna. */
  const setDims = (p, st) => { const known = st && SIDES.some(k => st[k] > 0); for (const k of SIDES) $(p + k).value = known ? st[k] ?? '' : ''; };
  setDims('o', ownSt);

  // ---- 船體模擬（逐秒）----
  let H = [], otherFixed = null, otherTrack = null, otherWay = null, otherSt = null;   // otherWay: the reports the distances use
  let modelStart, modelEnd, closestModel = null, still = false, byHand = false;   // still: the mark "moored" that the reports in use give; byHand: the reviewer set another
  /** @param {boolean} [same] still the same vessel: the sizes typed for her stay, and the mark where it was set by hand; sizes left empty are filled in once they are known */
  function otherChanged(same = false) {
    const m = osel.value;
    otherTrack = m ? aisTrack(aisSources, m, $('aisSource').value) : null;
    // Of several ways the one she was closest on; a report alone says nothing about the other seconds.
    const near = otherTrack && ways(otherTrack).length > 1 ? nearestPass(closest(plausible(own), () => null, reviewStart(), reviewEnd()), otherTrack)?.way : null;
    otherWay = near && near.length > 1 ? near : otherTrack && ways(otherTrack)[0] || null;
    otherSt = m ? ais.statics[m] : null;
    if (!same || SIDES.every(k => !$('t' + k).value)) setDims('t', otherSt);
    else sides(SIDES.map(k => $('t' + k).value || null), otherSt).forEach((v, i) => { if (v === 0) $('t' + SIDES[i]).value = 0; });
    byHand = same && (byHand || $('fixed').checked !== still);
    still = !!otherWay && !!lying(otherWay);
    otherFixed = otherWay && middle(otherWay);
    if (!byHand) $('fixed').checked = still;
  }
  function dims(p) { const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((k) => { const v = $(p + k).value; return v === '' ? null : +v; }); return hullSize({ A, B, C, D }); }
  function recalc() {
    const od = dims('o'), td = dims('t'), fixed = $('fixed').checked;
    // Selecting a target or editing dimensions does not change our own
    // position or heading at a given second. Reuse the existing samples
    // (including missing seconds) only for the same integer time window.
    const start = Math.floor(timeAt(0)), end = Math.floor(timeAt(0) + DUR);
    const previous = modelStart === start && modelEnd === end ? H : null;
    const rows = [], reach = od && td ? corner(od) + corner(td) : 0;
    let hulls = /** @type {any} */ (null), antennas = /** @type {any} */ (null), blind = Infinity;
    // Every second has its row; what is not known in it is null.
    function add(s, lat, lon, h) {
      const o = otherWay && whereAt(otherWay, s * 1000, fixed ? otherFixed : null);
      let d = null;
      if (o && lat != null && od && td) {
        const [x, y] = metres([lat, lon], o), range = Math.hypot(x, y);
        d = hullGap(x, y, h, od, o[2], td);
        // With a clock correction of a part of a second the first one lies before the period: it is drawn, and does not count.
        if (s >= timeAt(0)) {
          if (!antennas || range < antennas.metres) antennas = { t: s, metres: range, hulls: false };
          if (d == null) blind = Math.min(blind, range);
          else if (!hulls || d < hulls.metres) hulls = { t: s, metres: d, hulls: true, byCog: o[4] };
        }
      }
      rows.push([s, lat, lon, h, d, o?.[5] == null ? null : o]);
    }
    if (previous) {
      for (const r of previous) add(r[0], r[1], r[2], r[3]);
    } else {
      for (let s = start; s <= end; s++) {
        const p = placeAt(plausible(own), s * 1000);
        add(s, p && p[0], p && p[1], p && ownHdgAt(s));
      }
    }
    // As in the table of targets: where the hulls could have been closer at a moment without a heading, that is not known.
    modelStart = start; modelEnd = end; H = rows; closestModel = hulls && Math.max(0, blind - reach) >= hulls.metres ? hulls : antennas;
    renderSetSummary(od, td);
    afterModel();
  }
  function renderSetSummary(od = dims('o'), td = dims('t'), closest = closestModel) {
    const hulls = !closest?.hulls ? '' : closest.metres < 0.05 ? tr('modelOverlap') : closest.metres.toFixed(0) + ' m';
    const other = osel.value ? tr('otherSelected', { name: names[osel.value] || osel.value }) + (!otherTrack ? tr('otherNoSourceData')
      : ' · ' + tr(usedSource() === 'vdr' ? 'aisVdr' : 'aisGatehouse') + ($('fixed').checked && otherFixed ? tr('fixedPosition', { distance: otherFixed.sd.toFixed(1) }) : tr('interpolated'))) : tr('noOther');
    $('dist').title = other; // the position the distance is taken to
    rawText('setsum', other +
      (osel.value && !od ? ' · ' + tr('missingOwnDimensions') : '') + (osel.value && !td ? ' · ' + tr('missingOtherDimensions') : '') +
      (td && $('fixed').checked && otherFixed && otherFixed.hdg == null ? ' · ' + tr('missingOtherHeading') : '') +
      (closest ? ' · ' + tr('modelClosest', { distance: !closest.hulls ? tr('modelAntennas', { distance: closest.metres.toFixed(0) }) : closest.byCog ? tr('hullByCog', { distance: hulls }) : hulls, time: fmtClock(Math.floor(closest.t)).slice(0, 8) }) : ''));
  }
  function hAt(t) {
    // A jump to a second lands a little after it, where the next one may not be known.
    const i = H.length ? Math.floor(t) - H[0][0] : -1, w = t - Math.floor(t), a = H[i], b = w > 1e-5 ? H[i + 1] : a;
    if (a?.[3] == null || b?.[3] == null) return null;
    let dh = b[3] - a[3]; if (dh > 180) dh -= 360; if (dh < -180) dh += 360;
    return [t, a[1] + w * (b[1] - a[1]), DSP.wrapLon(a[2] + w * DSP.wrapLon(b[2] - a[2])), a[3] + w * dh, a[4] != null && b[4] != null ? a[4] + w * (b[4] - a[4]) : null, w < 0.5 ? a[5] : b[5], !!(a[5]?.[4] || b[5]?.[4])];
  }
  return { osel, names, importNames, aisSources, usedSource, refreshCandidates, candidateLabels, setDims, otherChanged, dims, recalc, renderSetSummary, hAt,
    /** Make an AIS target the other vessel's choice in the list; true when it can be selected. */
    choose: (m) => { refreshCandidates(m); return osel.value === m; },
    /** Hull samples [second, lat, lon, heading, distance, other (a Place)] of every second of the current window; null stands for what is not known. */
    samples: () => H,
    /** Positions of the selected vessel from the source in use, or null. */
    otherTrack: () => otherTrack };
}

const api = { create, AIS_MODES, aisTrack, ownTrack, hullSize, sides, pointing, along, byCog, closest, plausible, ways, onWays, nearestPass, between, pointingAt, placeAt, whereAt, hullsAt, reachable, middleHeading, heardIn, MILE, TARGET_FADE_MS, TARGET_HIDE_MS, STATION_FADE_MS, STATION_HIDE_MS, targetAt, windowTrack };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRVesselsView = api;
})(typeof self !== 'undefined' ? self : this);
