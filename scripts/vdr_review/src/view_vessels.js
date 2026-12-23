// @ts-check
// 對方船與船體模擬：AIS 來源規則、候選對方船清單、兩船尺寸，逐秒算兩船船體的最近距離。
// Other vessel and hull model. The AIS selection rules at the top are pure and load in Node for tests;
// create() wires them to the page (target list, dimensions, settings summary) for one loaded window.
(function (/** @type {any} */ root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports, DSP = node ? require('./dsp.js') : root.DSP, { UNDER_WAY } = node ? require('./view_util.js') : root.VDRViewUtil, AISCSV = node ? require('./gatehouse.js') : root.AISCSV;
/** @typedef {{ A: number, B: number, C: number, D: number }} Size metres from the antenna to bow, stern, port and starboard side */
/** @typedef {{ t: number, range: number, bearing: number, row: any[], hull: number | null }} Pass `row`: the vessel's last report by then; `hull` in metres */
// VDR and GateHouse tracks are never merged: their clocks and receivers differ. VDR shares
// the recording's clock, so it wins by default; GateHouse fills vessels the VDR did not receive.
const AIS_MODES = ['vdr-first', 'vdr', 'gatehouse'];
function aisTrack(sources, mmsi, mode) {
  const vdr = sources.vdr[mmsi] || null, gatehouse = sources.gatehouse[mmsi] || null;
  return mode === 'vdr' ? vdr : mode === 'gatehouse' ? gatehouse : vdr || gatehouse;
}
/**
 * The size of a hull around its antenna, or null when it is not known. AIS sends A = C = 0 with a length and a width
 * for a ship that gave no position of the antenna (ITU-R M.1371): then the hull cannot be placed.
 * @param {{ A: number, B: number, C: number, D: number }} s
 */
const hullSize = ({ A, B, C, D }) => [A, B, C, D].every(x => x >= 0) && A + B > 0 && C + D > 0 && A + C > 0 ? { A, B, C, D } : null;
/** The way a ship points: her heading, or her course over the ground while she is under way. @param {any[]} row */
const pointing = row => row[5] ?? (row[3] == null || row[3] >= UNDER_WAY ? row[4] ?? null : null);
// Between two reports up to a minute apart a vessel is taken to move in a straight line; one that hardly moved (30 m, or less than
// half a knot as when she swings) and reported no speed may be silent longer, as vessels at anchor report every 3 minutes. Over 0.05 NM at more than 100 kn is a wrong position.
const JOIN = 60000, STILL_JOIN = 400000, STILL = 30 / 1852, JUMP = 0.05, FASTEST = 100;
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
/** Whether the way between two reports is known: 'line', 'gap', or 'jump' when one of them must be wrong. @param {number[]} a @param {number[]} b @param {number} miles between them */
function link(a, b, miles) {
  const ms = b[0] - a[0];
  if (miles > JUMP && miles > FASTEST * ms / 3600000) return 'jump';
  return ms <= JOIN || ms <= STILL_JOIN && miles <= Math.max(STILL, UNDER_WAY * ms / 3600000) && !(a[3] >= UNDER_WAY || b[3] >= UNDER_WAY) ? 'line' : 'gap';
}
/** Whether a vessel's place is known all the way between two reports. @param {any[]} a @param {any[]} b */
const joins = (a, b) => link(a, b, apart(a, b)) === 'line';
/** Where a vessel was at a moment between two reports that join, and the report nearer to it. @param {any[][]} track @param {number} ms @returns {[number, number, any[]] | null} */
function placeAt(track, ms) {
  let lo = 0, hi = track.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (track[m][0] <= ms) lo = m + 1; else hi = m; }
  const a = track[lo - 1], b = track[lo];
  if (a?.[0] === ms) return [a[1], a[2], a];
  return a && b && joins(a, b) ? DSP.interp([a, b], ms, STILL_JOIN) : null;
}
const hours = (/** @type {any[]} */ a, /** @type {any[]} */ b) => (b[0] - a[0]) / 3600000;
/** Whether the speeds two reports give are enough to go from one to the other. @param {any[]} a @param {any[]} b */
const agree = (a, b) => a[3] != null && b[3] != null && apart(a, b) <= STILL + 1.5 * Math.max(a[3], b[3]) * hours(a, b);
/** Whether the reports on both sides rule one out: they agree, and to be there in between takes 25 kn more than three times the speed reported. @param {any[]} a @param {any[]} r @param {any[]} b */
function stray(a, r, b) {
  const far = (/** @type {any[]} */ p, /** @type {any[]} */ q) => { const miles = apart(p, q); return miles > JUMP && miles > (3 * Math.max(a[3], r[3], b[3]) + 25) * hours(p, q); };
  return r[3] != null && far(a, r) && far(r, b) && agree(a, b);
}
const cleaned = new WeakMap(), parted = new WeakMap(), joined = new WeakMap();
/** The reports that can be one vessel's way, for distances: a single wrong position would make a collision. The map shows all that was received. @param {any[][]} track @returns {any[][]} */
function plausible(track) {
  let kept = cleaned.get(track);
  if (!kept) {
    const chain = AISCSV.dropOutliers(track);
    kept = [];
    // Within 60 kn a vessel that reports every 3 minutes could be anywhere within 5 km.
    for (let i = 0; i < chain.length; i++) if (!i || i === chain.length - 1 || !stray(kept[kept.length - 1], chain[i], chain[i + 1])) kept.push(chain[i]);
    cleaned.set(track, kept);
  }
  return kept;
}
/**
 * The ways in the reports of one MMSI. There is a second one when the reports left out of the first make a way of their own, at the speeds
 * they give, while the first goes on elsewhere: two ships that send the same number.
 * @param {any[][]} track @returns {any[][][]}
 */
function ways(track) {
  let found = parted.get(track);
  if (!found) {
    const main = plausible(track), used = new Set(main), rest = track.length - main.length < 5 ? [] : plausible(track.filter(r => !used.has(r)));
    const at = new Map(rest.length < 5 ? [] : track.map((r, i) => [r, i])), share = (/** @type {(a: any[], b: any[]) => unknown} */ test) => rest.filter((r, i) => i && test(rest[i - 1], r)).length / (rest.length - 1);
    const away = (/** @type {any[]} */ _, /** @type {any[]} */ r) => { const p = placeAt(main, r[0]); return p && apart([0, p[0], p[1]], r) > JUMP; };
    parted.set(track, found = rest.length >= 5 && share(agree) > .8 && share((a, b) => at.get(b) - at.get(a) > 1) > .3 && share(away) > .5 ? [main, rest] : [main]);
  }
  return found;
}
/** The reports on those ways, in order of time. @param {any[][]} track @returns {any[][]} */
function onWays(track) {
  let found = joined.get(track);
  if (!found) joined.set(track, found = ways(track).length < 2 ? plausible(track) : ways(track).flat().sort((a, b) => a[0] - b[0]));
  return found;
}
/** When a vessel was closest, and the way it was on: of two ships with one MMSI the nearer. @param {(track: any[][], size?: Size | null) => Pass | null} find @param {any[][]} track @param {Size | null} [size] */
function nearestPass(find, track, size = null) {
  const passes = ways(track).flatMap(way => { const pass = find(way, size); return pass ? [{ ...pass, way }] : []; });
  return passes.length > 1 && passes[1].range < passes[0].range ? passes[1] : passes[0] || null;
}
/** The middle one of some headings, taken from their mean direction: 359° and 1° lie on either side of north. @param {(number | null)[]} all @returns {number | null} */
function middleHeading(all) {
  const some = /** @type {number[]} */ (all.filter(h => h != null)), sum = (/** @type {(r: number) => number} */ part) => some.reduce((a, h) => a + part(h * rad), 0);
  const mean = Math.atan2(sum(Math.sin), sum(Math.cos)) / rad;
  return some.sort((a, b) => DSP.wrapLon(a - mean) - DSP.wrapLon(b - mean))[some.length >> 1] ?? null;
}
/** The place on the way from a to b. @param {number[]} a @param {number[]} b @param {number} ms @returns {number[]} */
function between(a, b, ms) {
  const w = b[0] === a[0] ? 0 : (ms - a[0]) / (b[0] - a[0]);
  return [ms, a[1] + w * (b[1] - a[1]), wrap(a[2] + w * wrap(b[2] - a[2]))];
}
/**
 * For the own ship's track: when another vessel was closest between two times, both moved to the same moment. Moments with both of them
 * stopped do not count, or the ship on the next berth would always come first. Null when the two were never known together.
 * With the size of both ships and their headings it is the moment when the hulls were closest: on a large ship the antenna can be 250 m from the bow.
 * Where they could have been closer at a moment without the headings, that is not known, and it is the moment when the antennas were closest.
 * A position alone, of either ship, counts at its own time.
 * @param {number[][]} own [ms, lat, lon] in time order @param {(ms: number) => number | null} speed of the own ship, kn @param {number} from @param {number} to
 * @param {{ size: Size, heading: (ms: number) => number | null } | null} [hull] of the own ship
 * @param {number} [limit] miles; a vessel that stayed farther away than this need not be placed exactly, which saves time in a long list
 * @returns {(track: any[][], size?: Size | null) => Pass | null}
 */
function closest(own, speed, from, to, hull = null, limit = Infinity) {
  const legs = (/** @type {any[][]} */ t) => t.map((p, i) => i ? apart(t[i - 1], p) : 0), joined = (/** @type {any[][]} */ t, /** @type {number[]} */ leg) => t.map((p, i) => i ? link(t[i - 1], p, leg[i]) : 'gap');
  const ownLegs = legs(own), links = joined(own, ownLegs), moving = own.map(p => { const v = speed(p[0]); return v == null || v >= UNDER_WAY; });
  const alone = links.map((link, j) => link === 'gap' && (links[j + 1] ?? 'gap') === 'gap'), some = alone.includes(true);
  // Miles the own ship has made up to each of its positions.
  let made = 0;
  const way = ownLegs.map(leg => made += leg);
  const after = (/** @type {number} */ ms) => { let lo = 0, hi = own.length; while (lo < hi) { const m = (lo + hi) >> 1; if (own[m][0] <= ms) lo = m + 1; else hi = m; } return lo; };
  const under = (/** @type {any[]} */ r) => r[3] == null || r[3] >= UNDER_WAY, corner = (/** @type {Size} */ s) => Math.hypot(Math.max(s.A, s.B), Math.max(s.C, s.D));
  /** The own positions that stand alone from one time to another. @param {number} start @param {number} end */
  const single = (start, end) => { const found = []; if (some) for (let j = after(start - 1); j < own.length && own[j][0] <= end; j++) if (alone[j] && own[j][0] >= start) found.push(j); return found; };
  /** @typedef {{ least: number, i: number, on: boolean, start: number, end: number, first: number }} Leg of the other vessel; `least`: miles it cannot have come closer than */
  /** When the hulls were closest, or null without a heading. @param {any[][]} track @param {Leg[]} near nearest first @param {Size} size @param {Size} mine @returns {Pass | null} */
  function hulls(track, near, size, mine) {
    const reach = corner(mine) + corner(size);
    let best = /** @type {Pass | null} */ (null), blind = Infinity;
    for (const { least, i, on, start, end } of near) {
      if (best && least * MILE - reach > /** @type {number} */ (best.hull)) break;
      const r = track[i], next = track[i + 1], theirs = under(r) || on && under(next);
      const at = (/** @type {number} */ ms, /** @type {number[]} */ a) => {
        const b = on ? between(r, next, ms) : r, range = apart(a, b);
        if (range * MILE - reach >= (best ? /** @type {number} */ (best.hull) : Infinity)) return;
        const said = on && next[0] - ms < ms - r[0] ? next : r, heading = hull?.heading(ms) ?? null, other = pointing(said);
        if (heading == null || other == null) { blind = Math.min(blind, range); return; }
        const [x, y] = offset(a, b), gap = DSP.polyDist(DSP.hullXY(0, 0, heading, mine), DSP.hullXY(x * MILE, y * MILE, other, size));
        if (!best || gap < /** @type {number} */ (best.hull) || gap === best.hull && ms < best.t) best = { t: Math.round(ms), range, bearing: turn(Math.atan2(x, y) / rad), row: r, hull: gap };
      };
      for (let ms = start; ; ms = Math.min(end, ms + 1000)) {
        const j = Math.min(after(ms), own.length - 1);
        if (links[j] === 'line' && own[j - 1][0] <= ms && ms <= own[j][0] && (theirs || moving[j - 1] || moving[j])) at(ms, between(own[j - 1], own[j], ms));
        if (ms >= end) break;
      }
      for (const j of single(start, end)) if (theirs || moving[j]) at(own[j][0], own[j]);
    }
    return best && blind * MILE - reach >= /** @type {number} */ (/** @type {Pass} */ (best).hull) ? best : null;
  }
  return (track, size = null) => {
    let best = /** @type {Pass | null} */ (null);
    /** @param {number[]} a own @param {number[]} b other @param {any[]} row */
    const look = (a, b, row) => {
      const range = apart(a, b);
      if (best && (range > best.range || range === best.range && a[0] >= best.t)) return;
      const [x, y] = offset(a, b);
      best = { t: Math.round(a[0]), range, bearing: turn(Math.atan2(x, y) / rad), row, hull: null };
    };
    const leg = legs(track), known = joined(track, leg);
    // Each leg with the least it can have come to, had both ships sailed straight at each other all that way. The 1% is for the flat-earth distances.
    const near = /** @type {Leg[]} */ ([]);
    if (own.length) track.forEach((r, i) => {
      const next = track[i + 1], on = next && known[i + 1] === 'line', start = Math.max(from, r[0]), end = on ? Math.min(to, next[0]) : start;
      // A report alone counts at its own time, unless it is out of line with one beside it.
      if (r[0] > to || end < start || !on && (known[i] !== 'gap' || next && known[i + 1] === 'jump' || r[0] < from)) return;
      const first = Math.min(after(start), own.length - 1), last = Math.min(after(end), own.length - 1);
      const least = apart(own[first], r) * .99 - (on ? leg[i + 1] : 0) - way[last] + way[Math.max(0, first - 1)];
      if (least <= limit) near.push({ i, on, start, end, first, least });
    });
    for (const { least, i, on, start, end, first } of near.sort((a, b) => a.least - b.least)) {
      if (best && least > best.range) break;
      const r = track[i], next = track[i + 1], theirs = under(r) || on && under(next);
      for (const j of single(start, end)) if (theirs || moving[j]) look(own[j], on ? between(r, next, own[j][0]) : r, r);
      for (let j = first; j < own.length; j++) {
        if (links[j] === 'line' && (theirs || moving[j - 1] || moving[j])) {
          const u = Math.max(start, own[j - 1][0]), v = Math.min(end, own[j][0]);
          if (u <= v) {
            const at = (/** @type {number} */ ms) => /** @type {[number[], number[]]} */ ([between(own[j - 1], own[j], ms), on ? between(r, next, ms) : r]);
            const [a, b] = at(u), [c, d] = at(v), p = offset(a, b), q = offset(c, d), dx = q[0] - p[0], dy = q[1] - p[1], whole = dx * dx + dy * dy;
            const w = whole ? Math.max(0, Math.min(1, -(p[0] * dx + p[1] * dy) / whole)) : 0;
            const [e, f] = w > 0 && w < 1 ? at(u + w * (v - u)) : w ? [c, d] : [a, b];
            look(e, f, r);
          }
        }
        if (own[j][0] >= end) break;
      }
    }
    const nearest = /** @type {Pass | null} */ (best);
    return hull && size && nearest && nearest.range <= HULLS && hulls(track, near, size, hull.size) || nearest;
  };
}
// AIS targets on the map show the last report received by then, never a guess between reports. A report older
// than TARGET_FADE_MS is drawn faded, and one older than TARGET_HIDE_MS is not drawn.
const TARGET_FADE_MS = 180000, TARGET_HIDE_MS = 600000;
// Aids to navigation report every three minutes at most, and like base stations they do not travel: they stay longer.
const STATION_FADE_MS = 600000, STATION_HIDE_MS = 1800000;
/** @param {any[][]} track @param {number} ms @returns {{ row: any[], age: number, faded: boolean } | null} */
function targetAt(track, ms, fade = TARGET_FADE_MS, hide = TARGET_HIDE_MS) {
  let lo = 0, hi = track.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (track[m][0] <= ms) { k = m; lo = m + 1; } else hi = m - 1; }
  if (k < 0) return null;
  const row = track[k], age = ms - row[0];
  return age > hide ? null : { row, age, faded: age > fade };
}
// A source has the vessel when it reports inside the review window, or just before and just after a short
// window. The report before it is kept as long as the map shows it, so a ship at anchor, which reports every
// 3 minutes, is there from the start; the one after it when it tells where the vessel was until the end.
function windowTrack(arr, start, end) {
  const bound = (t, after) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (after ? arr[m][0] <= t : arr[m][0] < t) lo = m + 1; else hi = m; } return lo; };
  const first = bound(start, false), last = bound(end, true);
  const none = last === first;
  if (none && !(first > 0 && last < arr.length && arr[last][0] - arr[first - 1][0] <= STILL_JOIN)) return null;
  const before = first > 0 && start - arr[first - 1][0] <= TARGET_HIDE_MS, after = last < arr.length && (none || joins(arr[last - 1], arr[last]));
  return arr.slice(before ? first - 1 : first, after ? last + 1 : last);
}
/**
 * The vessel views of one loaded window. Own-ship positions come from app.js;
 * afterModel() redraws what shows the hull samples (map, plot) after recalc().
 * @param {VDRViewContext & { ais: any, ownM: string | null, ownSt: any, own: number[][],
 *   ownHdgAt: (sec: number) => number | null, MLAT: number, afterModel: () => void }} deps
 */
function create(deps) {
  const { $, tr, esc, rawText, fmtClock, S, T0, DUR, ais, ownM, ownSt, own, ownHdgAt, MLAT, reviewStart, reviewEnd, ofs, afterModel } = deps;
  // 候選對方船：VDR 收到的 AIS 與 CSV 航跡分開保存，依「AIS 來源」選用（見 aisTrack）
  const aisSources = { vdr: Object.create(null), gatehouse: Object.create(null) }, names = Object.create(null);
  for (const [m, st] of Object.entries(ais.statics)) if (st.name) names[m] = st.name;
  const importNames = () => { for (const [m, name] of Object.entries(S.csv?.names || {})) if (!names[m]) names[m] = name; };
  importNames();
  const sourceTag = (m) => tr(aisSources.vdr[m] && aisSources.gatehouse[m] ? 'aisBoth' : aisSources.vdr[m] ? 'aisVdr' : 'aisGatehouse');
  const usedSource = () => !otherTrack ? null : otherTrack === aisSources.vdr[osel.value] ? 'vdr' : 'gatehouse';
  const osel = $('other'), cands = [];
  function refreshCandidates(selected = osel.value) {
    const start = reviewStart(), end = reviewEnd();
    for (const [source, tracks] of [['vdr', ais.positions], ['gatehouse', S.csv?.tracks || {}]]) {
      const visible = aisSources[source] = Object.create(null);
      for (const [m, arr] of Object.entries(tracks)) {
        if (m === ownM || !arr.length) continue;
        const points = windowTrack(arr, start, end);
        if (points) visible[m] = points;
      }
    }
    cands.length = 0;
    // As "closest in the period" of the AIS targets, but a ship on the next berth counts too.
    const nearest = closest(plausible(own), () => null, start, end, null, LISTED / MILE);
    for (const m of new Set([...Object.keys(aisSources.vdr), ...Object.keys(aisSources.gatehouse)])) {
      const track = aisTrack(aisSources, m, $('aisSource').value);
      if (!track) continue;
      const best = (nearestPass(nearest, track)?.range ?? Infinity) * MILE;
      if (best < LISTED) cands.push([m, best, 'candidate']);
    }
    cands.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    cands.length = Math.min(cands.length, 25);
    // A vessel chosen on the map (or saved earlier) stays selectable when it is outside the nearest 25 or over 3 km away.
    const chosen = selected && !cands.some(([m]) => m === selected) ? aisTrack(aisSources, selected, $('aisSource').value) : null;
    if (chosen) {
      // Unknown, where the two were never known together, is not the same as farther away.
      const pass = nearestPass(closest(plausible(own), () => null, start, end), chosen), d = pass && pass.range * MILE;
      cands.push([selected, d, d === null ? 'candidateUnknown' : d < LISTED ? 'candidate' : 'candidateFar']);
    }
    // So does one without positions here: its AIS file may be added later, or its reports lie outside this period.
    else if (selected && !cands.some(([m]) => m === selected)) cands.push([selected, null, 'candidateNone']);
    osel.innerHTML = '<option value=""></option>' + cands.map(([m]) => '<option value="' + esc(m) + '"></option>').join('');
    osel.value = cands.some(([m]) => m === selected) ? selected : '';
    candidateLabels();
  }
  function candidateLabels() {
    osel.options[0].textContent = tr('otherNone');
    cands.forEach(([m, d, key], i) => {
      const about = { name: names[m] || tr('unknownVessel'), mmsi: m, distance: Math.round(d) };
      osel.options[i + 1].textContent = tr(key, about) + (key === 'candidateNone' ? '' : ' · ' + sourceTag(m));
    });
  }
  refreshCandidates();
  const setDims = (p, st) => { for (const k of ['A', 'B', 'C', 'D']) $(p + k).value = st && st[k] ? st[k] : ''; };
  setDims('o', ownSt);

  // ---- 船體模擬（逐秒）----
  let H = [], otherFixed = null, otherTrack = null, otherWay = null, otherSt = null;   // otherWay: the reports the distances use
  let modelStart, modelEnd, closestHull = null;
  function otherChanged(keepSettings = false) {
    const m = osel.value;
    otherTrack = m ? aisTrack(aisSources, m, $('aisSource').value) : null;
    otherWay = otherTrack && (ways(otherTrack).length > 1 && nearestPass(closest(plausible(own), () => null, reviewStart(), reviewEnd()), otherTrack)?.way || plausible(otherTrack));
    otherSt = m ? ais.statics[m] : null;
    if (!keepSettings) setDims('t', otherSt);
    if (otherTrack && otherTrack.length) {
      const med = (a) => { const s = a.filter((v) => v != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
      const track = otherWay, origin = track[0][2], lat = med(track.map((r) => r[1]));
      const lon = DSP.wrapLon(origin + med(track.map(r => DSP.wrapLon(r[2] - origin))));
      const sd = Math.sqrt(track.reduce((a, r) => a + ((r[1] - lat) * MLAT) ** 2 + (DSP.wrapLon(r[2] - lon) * DSP.lonScale(lat)) ** 2, 0) / track.length);
      const sog = med(track.map((r) => r[3]));
      otherFixed = { lat, lon, hdg: middleHeading(track.map((r) => r[5])) ?? middleHeading(track.map(pointing)), sd, n: track.length };
      if (!keepSettings) $('fixed').checked = sd < 20 && (sog == null || sog < 0.5);
    } else { otherFixed = null; $('fixed').checked = false; }
  }
  function dims(p) { const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((k) => +$(p + k).value); return hullSize({ A, B, C, D }); }
  function otherAt(tMs, fixed) {
    if (!otherWay) return null;
    if (fixed) return otherFixed && otherFixed.hdg != null ? [otherFixed.lat, otherFixed.lon, otherFixed.hdg] : null;
    const p = placeAt(otherWay, tMs);
    if (!p) return null;
    const h = pointing(p[2]);
    return h == null ? null : [p[0], p[1], h];
  }
  function recalc() {
    const od = dims('o'), td = dims('t'), fixed = $('fixed').checked;
    // Selecting a target or editing dimensions does not change our own
    // position or heading at a given second. Reuse the existing samples
    // (including missing seconds) only for the same integer time window.
    const start = Math.floor(T0 + ofs()), end = Math.floor(T0 + ofs() + DUR);
    const previous = modelStart === start && modelEnd === end ? H : null;
    const rows = [];
    let mn = null;
    function add(s, lat, lon, h) {
      const o = otherAt(s * 1000, fixed);
      let d = null;
      if (o && od && td) {
        const P = DSP.hullXY(0, 0, h, od);
        const Q = DSP.hullXY(DSP.wrapLon(o[1] - lon) * DSP.lonScale(lat), (o[0] - lat) * MLAT, o[2], td);
        d = DSP.polyDist(P, Q);
      }
      const row = [s, lat, lon, h, d, o];
      // With a clock correction of a part of a second the first one lies before the period: it is drawn, and does not count.
      if (d != null && s >= T0 + ofs() && (!mn || d < mn[4])) mn = row;
      rows.push(row);
    }
    if (previous) {
      for (const r of previous) add(r[0], r[1], r[2], r[3]);
    } else {
      for (let s = start; s <= end; s++) {
        const p = placeAt(plausible(own), s * 1000), h = ownHdgAt(s);
        if (p && h != null) add(s, p[0], p[1], h);
      }
    }
    modelStart = start; modelEnd = end; H = rows; closestHull = mn;
    renderSetSummary(od, td, mn);
    afterModel();
  }
  function renderSetSummary(od = dims('o'), td = dims('t'), mn = closestHull) {
    const other = osel.value ? tr('otherSelected', { name: names[osel.value] || osel.value }) + (!otherTrack ? tr('otherNoSourceData')
      : ' · ' + tr(usedSource() === 'vdr' ? 'aisVdr' : 'aisGatehouse') + ($('fixed').checked && otherFixed ? tr('fixedPosition', { distance: otherFixed.sd.toFixed(1) }) : tr('interpolated'))) : tr('noOther');
    $('dist').title = other; // the position the distance is taken to
    rawText('setsum', other +
      (osel.value && !od ? ' · ' + tr('missingOwnDimensions') : '') + (osel.value && !td ? ' · ' + tr('missingOtherDimensions') : '') +
      (td && $('fixed').checked && otherFixed && otherFixed.hdg == null ? ' · ' + tr('missingOtherHeading') : '') +
      (mn ? ' · ' + tr('modelClosest', { distance: mn[4] < 0.05 ? tr('modelOverlap') : mn[4].toFixed(0) + ' m', time: fmtClock(mn[0]).slice(0, 8) }) : ''));
  }
  function hAt(t) {
    if (!H.length || t < H[0][0] || t > H[H.length - 1][0]) return null;
    let lo = 0, hi = H.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (H[m][0] <= t) lo = m; else hi = m; }
    const a = H[lo], b = H[hi]; if (b[0] - a[0] > 5) return null;
    const w = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    let dh = b[3] - a[3]; if (dh > 180) dh -= 360; if (dh < -180) dh += 360;
    return [t, a[1] + w * (b[1] - a[1]), DSP.wrapLon(a[2] + w * DSP.wrapLon(b[2] - a[2])), a[3] + w * dh, a[4] != null && b[4] != null ? a[4] + w * (b[4] - a[4]) : null, w < 0.5 ? a[5] : b[5]];
  }
  return { osel, names, importNames, aisSources, usedSource, refreshCandidates, candidateLabels, setDims, otherChanged, dims, recalc, renderSetSummary, hAt,
    /** Make an AIS target the other vessel's choice in the list; true when it can be selected. */
    choose: (m) => { refreshCandidates(m); return osel.value === m; },
    /** Hull samples [second, lat, lon, heading, distance, other] of the current window. */
    samples: () => H,
    /** Positions of the selected vessel from the source in use, or null. */
    otherTrack: () => otherTrack };
}

const api = { create, AIS_MODES, aisTrack, hullSize, pointing, closest, plausible, ways, onWays, nearestPass, placeAt, middleHeading, MILE, TARGET_FADE_MS, TARGET_HIDE_MS, STATION_FADE_MS, STATION_HIDE_MS, targetAt, windowTrack };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRVesselsView = api;
})(typeof self !== 'undefined' ? self : this);
