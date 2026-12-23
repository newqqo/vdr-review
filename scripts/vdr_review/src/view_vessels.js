// @ts-check
// 對方船與船體模擬：AIS 來源規則、候選對方船清單、兩船尺寸，逐秒算兩船船體的最近距離。
// Other vessel and hull model. The AIS selection rules at the top are pure and load in Node for tests;
// create() wires them to the page (target list, dimensions, settings summary) for one loaded window.
(function (/** @type {any} */ root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports, DSP = node ? require('./dsp.js') : root.DSP, { UNDER_WAY } = node ? require('./view_util.js') : root.VDRViewUtil;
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
// The other vessel's position is interpolated only between reports at most this far apart.
const OTHER_MAX_GAP_MS = 60000;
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
// window. The nearest report on each side is kept when it can bracket a time inside the window, so the hull
// distance does not stop short of the window edges.
function windowTrack(arr, start, end) {
  const bound = (t, after) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (after ? arr[m][0] <= t : arr[m][0] < t) lo = m + 1; else hi = m; } return lo; };
  const first = bound(start, false), last = bound(end, true);
  if (last === first && !(first > 0 && last < arr.length && arr[last][0] - arr[first - 1][0] <= OTHER_MAX_GAP_MS)) return null;
  const before = first > 0 && start - arr[first - 1][0] < OTHER_MAX_GAP_MS, after = last < arr.length && arr[last][0] - end < OTHER_MAX_GAP_MS;
  return arr.slice(before ? first - 1 : first, after ? last + 1 : last);
}
// Compare time-ordered AIS positions with own-ship samples less than 30 s
// apart. Index small contiguous groups once per window. Bound the distance
// to the whole group by its closest possible latitude and longitude.
// Bypass longitude bounds at the dateline.
function candidateDistance(own, latScale, lonScale) {
  const groups = [], stride = 24;
  for (let k = 0; k < own.length; k += stride) {
    const end = Math.min(own.length, k + stride);
    let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
    for (let i = k; i < end; i++) {
      const q = own[i];
      south = Math.min(south, q[1]); north = Math.max(north, q[1]);
      west = Math.min(west, q[2]); east = Math.max(east, q[2]);
    }
    groups.push({ k, end, startTime: own[k][0], endTime: own[end - 1][0], south, north, west, east });
  }
  return track => {
    let best = 3000, first = 0; // Only distances strictly below 3 km enter the list.
    // A squared distance is only a rejection test, never a replacement
    // for Math.hypot. Leave a wide margin for rounding. Use the original
    // comparison for near ties and when squaring could underflow.
    let bound = best * best * 1.001;
    for (const p of track) {
      const after = p[0] - 30000, before = p[0] + 30000;
      while (first < groups.length && groups[first].endTime <= after) first++;
      for (let j = first; j < groups.length && groups[j].startTime < before; j++) {
        const g = groups[j];
        const y = Math.max(0, g.south - p[1], p[1] - g.north) * latScale;
        if (y > best) continue;
        const west = g.west - p[2], east = p[2] - g.east;
        if (west >= -180 && east >= -180) {
          const x = Math.max(0, west, east) * lonScale;
          if (x > best || x * x + y * y > bound) continue;
        }
        for (let i = g.k; i < g.end; i++) {
          const q = own[i];
          if (q[0] <= after || q[0] >= before) continue;
          const dy = (p[1] - q[1]) * latScale, dx = DSP.wrapLon(p[2] - q[2]) * lonScale;
          if (Math.abs(dy) > best || Math.abs(dx) > best || dx * dx + dy * dy > bound) continue;
          best = Math.min(best, Math.hypot(dy, dx));
          bound = best > 1e-100 ? best * best * 1.001 : Infinity;
        }
      }
    }
    return best;
  };
}

/**
 * The vessel views of one loaded window. Own-ship positions and the local metre scale come from app.js;
 * afterModel() redraws what shows the hull samples (map, plot) after recalc().
 * @param {VDRViewContext & { ais: any, ownM: string | null, ownSt: any, own: number[][],
 *   ownHdgAt: (sec: number) => number | null, MLAT: number, MLON: number, afterModel: () => void }} deps
 */
function create(deps) {
  const { $, tr, esc, rawText, fmtClock, S, T0, DUR, ais, ownM, ownSt, own, ownHdgAt, MLAT, MLON, reviewStart, reviewEnd, ofs, afterModel } = deps;
  // 候選對方船：VDR 收到的 AIS 與 CSV 航跡分開保存，依「AIS 來源」選用（見 aisTrack）
  const aisSources = { vdr: Object.create(null), gatehouse: Object.create(null) }, names = Object.create(null);
  for (const [m, st] of Object.entries(ais.statics)) if (st.name) names[m] = st.name;
  const importNames = () => { for (const [m, name] of Object.entries(S.csv?.names || {})) if (!names[m]) names[m] = name; };
  importNames();
  const sourceTag = (m) => tr(aisSources.vdr[m] && aisSources.gatehouse[m] ? 'aisBoth' : aisSources.vdr[m] ? 'aisVdr' : 'aisGatehouse');
  const usedSource = () => !otherTrack ? null : otherTrack === aisSources.vdr[osel.value] ? 'vdr' : 'gatehouse';
  const osel = $('other'), cands = [];
  function refreshCandidates(selected = osel.value) {
    const start = reviewStart(), end = reviewEnd(), within = r => r[0] >= start && r[0] <= end;
    for (const [source, tracks] of [['vdr', ais.positions], ['gatehouse', S.csv?.tracks || {}]]) {
      const visible = aisSources[source] = Object.create(null);
      for (const [m, arr] of Object.entries(tracks)) {
        if (m === ownM || !arr.length) continue;
        const points = windowTrack(arr, start, end);
        if (points) visible[m] = points;
      }
    }
    cands.length = 0;
    const distance = candidateDistance(own.filter(within), MLAT, MLON);
    for (const m of new Set([...Object.keys(aisSources.vdr), ...Object.keys(aisSources.gatehouse)])) {
      const track = aisTrack(aisSources, m, $('aisSource').value);
      if (!track) continue;
      const best = distance(track);
      if (best < 3000) cands.push([m, best]);
    }
    cands.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    cands.length = Math.min(cands.length, 25);
    // A vessel chosen on the map (or saved earlier) stays selectable when it is outside the nearest 25 or over 3 km away.
    const chosen = selected && !cands.some(([m]) => m === selected) ? aisTrack(aisSources, selected, $('aisSource').value) : null;
    if (chosen) cands.push([selected, distance(chosen)]);
    // So does one without positions here: its AIS file may be added later, or its reports lie outside this period.
    else if (selected && !cands.some(([m]) => m === selected)) cands.push([selected, null]);
    osel.innerHTML = '<option value=""></option>' + cands.map(([m]) => '<option value="' + esc(m) + '"></option>').join('');
    osel.value = cands.some(([m]) => m === selected) ? selected : '';
    candidateLabels();
  }
  function candidateLabels() {
    osel.options[0].textContent = tr('otherNone');
    cands.forEach(([m, d], i) => {
      const about = { name: names[m] || tr('unknownVessel'), mmsi: m, distance: Math.round(d) };
      osel.options[i + 1].textContent = d === null ? tr('candidateNone', about) : tr(d < 3000 ? 'candidate' : 'candidateFar', about) + ' · ' + sourceTag(m);
    });
  }
  refreshCandidates();
  const setDims = (p, st) => { for (const k of ['A', 'B', 'C', 'D']) $(p + k).value = st && st[k] ? st[k] : ''; };
  setDims('o', ownSt);

  // ---- 船體模擬（逐秒）----
  let H = [], otherFixed = null, otherTrack = null, otherSt = null;
  let modelStart, modelEnd, closestHull = null;
  function otherChanged(keepSettings = false) {
    const m = osel.value;
    otherTrack = m ? aisTrack(aisSources, m, $('aisSource').value) : null;
    otherSt = m ? ais.statics[m] : null;
    if (!keepSettings) setDims('t', otherSt);
    if (otherTrack && otherTrack.length) {
      const med = (a) => { const s = a.filter((v) => v != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
      const origin = otherTrack[0][2], lat = med(otherTrack.map((r) => r[1]));
      const lon = DSP.wrapLon(origin + med(otherTrack.map(r => DSP.wrapLon(r[2] - origin))));
      const sd = Math.sqrt(otherTrack.reduce((a, r) => a + ((r[1] - lat) * MLAT) ** 2 + (DSP.wrapLon(r[2] - lon) * MLON) ** 2, 0) / otherTrack.length);
      const sog = med(otherTrack.map((r) => r[3]));
      otherFixed = { lat, lon, hdg: med(otherTrack.map((r) => r[5])) ?? med(otherTrack.map(pointing)), sd, n: otherTrack.length };
      if (!keepSettings) $('fixed').checked = sd < 20 && (sog == null || sog < 0.5);
    } else { otherFixed = null; $('fixed').checked = false; }
  }
  function dims(p) { const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((k) => +$(p + k).value); return hullSize({ A, B, C, D }); }
  function otherAt(tMs, fixed) {
    if (!otherTrack) return null;
    if (fixed) return otherFixed && otherFixed.hdg != null ? [otherFixed.lat, otherFixed.lon, otherFixed.hdg] : null;
    const p = DSP.interp(otherTrack, tMs, OTHER_MAX_GAP_MS);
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
        const Q = DSP.hullXY(DSP.wrapLon(o[1] - lon) * MLON, (o[0] - lat) * MLAT, o[2], td);
        d = DSP.polyDist(P, Q);
      }
      const row = [s, lat, lon, h, d, o];
      if (d != null && (!mn || d < mn[4])) mn = row;
      rows.push(row);
    }
    if (previous) {
      for (const r of previous) add(r[0], r[1], r[2], r[3]);
    } else {
      for (let s = start; s <= end; s++) {
        const p = DSP.interp(own, s * 1000, 10000), h = ownHdgAt(s);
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

const api = { create, AIS_MODES, aisTrack, hullSize, pointing, OTHER_MAX_GAP_MS, TARGET_FADE_MS, TARGET_HIDE_MS, STATION_FADE_MS, STATION_HIDE_MS, targetAt, windowTrack, candidateDistance };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRVesselsView = api;
})(typeof self !== 'undefined' ? self : this);
