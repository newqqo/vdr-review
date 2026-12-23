// @ts-check
// 「AIS 目標」：播放位置當下收到的 AIS 船舶，列出距離、方位、CPA、TCPA 與船舶資料；或整段裡每艘船離本船最近的一刻。點一列設為對方船。
// "AIS targets": the vessels heard over AIS at the playhead with range, bearing, CPA, TCPA and what they said about
// themselves, or for the whole period when each was closest. Choosing a row makes it the other vessel. The calculation at the top is pure and loads in Node for tests.
(function (/** @type {any} */ root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports, DSP = node ? require('./dsp.js') : root.DSP, { UNDER_WAY } = node ? require('./view_util.js') : root.VDRViewUtil;
  /** @typedef {{ A: number, B: number, C: number, D: number }} Size metres from the antenna to bow, stern, port and starboard side */
  /** @typedef {{ t: number, range: number, bearing: number, row: any[], hull: number | null }} Pass `row`: the vessel's last report by then; `hull` in metres */
  /** @typedef {{ lat: number, lon: number, sog: number | null, cog: number | null }} Mover */
  // Below this speed a vessel is taken as stopped even when it reports no course.
  const STOPPED = 0.2;
  const LIMITS = { cpa: 0.5, tcpa: 12 }, LIMIT_KEY = 'vdrreview:cpaLimits';
  // Closest in the period. Between two reports up to a minute apart a vessel is taken to move in a straight line; one that hardly moved (30 m) may be
  // silent longer, as vessels at anchor report every 3 minutes. Over 0.05 NM at more than 100 kn is a wrong position.
  const JOIN = 60000, STILL_JOIN = 400000, STILL = 30 / 1852, JUMP = 0.05, FASTEST = 100;
  // The hulls are laid out second by second for a vessel that came within a mile.
  const MILE = 1852, HULLS = 1;
  const rad = Math.PI / 180, turn = (/** @type {number} */ d) => ((d % 360) + 360) % 360;
  /** Knots east and north, or null when it is not known. @param {Mover} m @returns {[number, number] | null} */
  function velocity(m) {
    if (m.sog == null) return null;
    if (m.cog == null) return m.sog < STOPPED ? [0, 0] : null;
    return [m.sog * Math.sin(m.cog * rad), m.sog * Math.cos(m.cog * rad)];
  }
  /** The place reached after `ms` at the reported speed and course; the reported place when either is unknown. @param {Mover} m @param {number} ms @returns {Mover} */
  function ahead(m, ms) {
    const v = velocity(m), hours = ms / 3600000;
    if (!v) return m;
    const lon = m.lon + v[0] * hours / 60 / Math.max(1e-6, Math.cos(m.lat * rad));
    return { ...m, lat: m.lat + v[1] * hours / 60, lon: ((lon + 540) % 360 + 360) % 360 - 180 };
  }
  /**
   * Range (NM) and true bearing now, and the closest point of approach if both keep speed and course.
   * TCPA is in minutes, negative when the closest point is past; without relative motion there is none and CPA is the range.
   * @param {Mover} own @param {Mover} target
   */
  function approach(own, target) {
    const y = (target.lat - own.lat) * 60, x = (((target.lon - own.lon + 540) % 360 + 360) % 360 - 180) * 60 * Math.cos((own.lat + target.lat) / 2 * rad);
    const out = { range: Math.hypot(x, y), bearing: turn(Math.atan2(x, y) / rad), cpa: /** @type {number | null} */ (null), tcpa: /** @type {number | null} */ (null) };
    const a = velocity(own), b = velocity(target);
    if (!a || !b) return out;
    const u = b[0] - a[0], v = b[1] - a[1], speed = u * u + v * v;
    if (speed < 0.01) { out.cpa = out.range; return out; }
    const hours = -(x * u + y * v) / speed;
    out.tcpa = hours * 60; out.cpa = Math.hypot(x + u * hours, y + v * hours);
    return out;
  }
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
    return ms <= JOIN || miles <= STILL && ms <= STILL_JOIN ? 'line' : 'gap';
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
   * @param {number[][]} own [ms, lat, lon] in time order @param {(ms: number) => number | null} speed of the own ship, kn @param {number} from @param {number} to
   * @param {{ size: Size, heading: (ms: number) => number | null } | null} [hull] of the own ship
   * @returns {(track: any[][], size?: Size | null) => Pass | null}
   */
  function closest(own, speed, from, to, hull = null) {
    const legs = (/** @type {any[][]} */ t) => t.map((p, i) => i ? apart(t[i - 1], p) : 0), joined = (/** @type {any[][]} */ t, /** @type {number[]} */ leg) => t.map((p, i) => i ? link(t[i - 1], p, leg[i]) : 'gap');
    const ownLegs = legs(own), links = joined(own, ownLegs), moving = own.map(p => { const v = speed(p[0]); return v == null || v >= UNDER_WAY; });
    // Miles the own ship has made up to each of its positions.
    let made = 0;
    const way = ownLegs.map(leg => made += leg);
    const after = (/** @type {number} */ ms) => { let lo = 0, hi = own.length; while (lo < hi) { const m = (lo + hi) >> 1; if (own[m][0] <= ms) lo = m + 1; else hi = m; } return lo; };
    const under = (/** @type {any[]} */ r) => r[3] == null || r[3] >= UNDER_WAY, corner = (/** @type {Size} */ s) => Math.hypot(Math.max(s.A, s.B), Math.max(s.C, s.D));
    /** @typedef {{ least: number, i: number, on: boolean, start: number, end: number, first: number }} Leg of the other vessel; `least`: miles it cannot have come closer than */
    /** When the hulls were closest, or null without a heading. @param {any[][]} track @param {Leg[]} near nearest first @param {Size} size @param {Size} mine @returns {Pass | null} */
    function hulls(track, near, size, mine) {
      const reach = corner(mine) + corner(size);
      let best = /** @type {Pass | null} */ (null);
      for (const { least, i, on, start, end } of near) {
        if (best && least * MILE - reach > /** @type {number} */ (best.hull)) break;
        const r = track[i], next = track[i + 1];
        for (let ms = start; ; ms = Math.min(end, ms + 1000)) {
          const j = Math.min(after(ms), own.length - 1), known = j && links[j] === 'line' && own[j - 1][0] <= ms && ms <= own[j][0] && (moving[j - 1] || moving[j] || under(r) || on && under(next));
          const a = known ? between(own[j - 1], own[j], ms) : null, b = on ? between(r, next, ms) : r, range = a ? apart(a, b) : Infinity;
          if (a && range * MILE - reach < (best ? /** @type {number} */ (best.hull) : Infinity)) {
            const said = on && next[0] - ms < ms - r[0] ? next : r, heading = hull?.heading(ms) ?? null, other = said[5] ?? (said[3] >= UNDER_WAY ? said[4] : null);
            if (heading != null && other != null) {
              const [x, y] = offset(a, b), gap = DSP.polyDist(DSP.hullXY(0, 0, heading, mine), DSP.hullXY(x * MILE, y * MILE, other, size));
              if (!best || gap < /** @type {number} */ (best.hull) || gap === best.hull && ms < best.t) best = { t: Math.round(ms), range, bearing: turn(Math.atan2(x, y) / rad), row: r, hull: gap };
            }
          }
          if (ms >= end) break;
        }
      }
      return best;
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
        near.push({ i, on, start, end, first, least: apart(own[first], r) * .99 - (on ? leg[i + 1] : 0) - way[last] + way[Math.max(0, first - 1)] });
      });
      for (const { least, i, on, start, end, first } of near.sort((a, b) => a.least - b.least)) {
        if (best && least > best.range) break;
        const r = track[i], next = track[i + 1];
        for (let j = first; j < own.length; j++) {
          if (j && links[j] === 'line' && (moving[j - 1] || moving[j] || under(r) || on && under(next))) {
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
  /** Within both limits and still ahead (or no longer changing). @param {{ cpa: number | null, tcpa: number | null }} r @param {{ cpa: number, tcpa: number }} limits */
  const close = (r, limits) => r.cpa != null && r.cpa <= limits.cpa && (r.tcpa == null || r.tcpa >= 0 && r.tcpa <= limits.tcpa);
  /** Sort value of a column: unknown last, and for TCPA those already past after those to come. @param {any} row @param {string} key */
  function rank(row, key) {
    const v = row[key];
    if (key === 'tcpa' && v != null && v < 0) return 1e6 - v;
    // Without the hulls, the distance between the antennas is what is known.
    if (key === 'hull') return v ?? row.range * MILE;
    return v == null || v === '' ? (typeof v === 'string' ? '\uffff' : Infinity) : v;
  }
  /** @param {any[]} rows @param {string} key @param {boolean} down */
  function sorted(rows, key, down) {
    const way = down ? -1 : 1, unknown = (/** @type {any} */ v) => v === Infinity || v === '\uffff';
    return [...rows].sort((a, b) => {
      const x = rank(a, key), y = rank(b, key);
      if (unknown(x) || unknown(y)) return Number(unknown(x)) - Number(unknown(y)) || a.range - b.range;
      return (typeof x === 'string' ? x.localeCompare(String(y)) : x - y) * way || a.range - b.range || a.mmsi.localeCompare(b.mmsi);
    });
  }
  /** What a ship type code means, as a wording key; null when it says nothing (ITU-R M.1371 table 53). @param {number | null | undefined} code */
  function shipType(code) {
    if (code == null) return null;
    const one = { 30: 'fishing', 31: 'towing', 32: 'towing', 33: 'dredging', 34: 'diving', 35: 'military', 36: 'sailing', 37: 'pleasure', 50: 'pilot', 51: 'rescue', 52: 'tug', 53: 'tender', 54: 'pollution', 55: 'law', 58: 'medical' };
    const ten = { 2: 'wing', 4: 'fast', 6: 'passenger', 7: 'cargo', 8: 'tanker', 9: 'other' };
    return /** @type {any} */ (one)[code] || /** @type {any} */ (ten)[Math.floor(code / 10)] || null;
  }
  /** The destination last received by then. @param {[number, string][] | undefined} list @param {number} ms */
  function destinationAt(list, ms) {
    let text = '';
    for (const [t, value] of list || []) { if (t > ms) break; text = value; }
    return text;
  }

  /** A busy port has hundreds of rows. Every second all are put in order but only those in sight are written; the rest follow this much later, or as soon as the table is scrolled. */
  const REST_MS = 5000;
  /** The columns now, and for the whole period. */
  const COLUMNS = { now: ['name', 'mmsi', 'range', 'bearing', 'cpa', 'tcpa', 'sog', 'cog', 'type', 'callsign', 'destination', 'imo', 'age'],
    period: ['name', 'mmsi', 'hull', 'range', 'at', 'bearing', 'sog', 'cog', 'type', 'callsign'] };
  /**
   * The "AIS targets" tab; tick(t) follows the playhead once a second while the tab is open.
   * @param {VDRViewContext & { ais: any, nav: any, ownReports: any[], ownHdgAt: (sec: number) => number | null, dims: (who: 'o' | 't') => Size | null, names: Record<string, string>, aisSources: any, osel: any, chooseOther: (mmsi: string) => void }} deps
   */
  function create(deps) {
    const { $, tr, esc, fmtClock, fmtDT, S, tz, queryMs, tNow, reviewStart, reviewEnd, seekReport, ais, nav, ownReports, ownHdgAt, dims, names, aisSources, osel, chooseOther } = deps;
    const V = root.VDRVesselsView, { lastT } = root.VDRViewUtil;
    const panel = $('targetDetails'), box = $('targetList'), limits = { ...LIMITS };
    let mode = /** @type {'now' | 'period'} */ ('now'), from = /** @type {any[]} */ ([]), all = /** @type {string[]} */ ([]), last = '', built = false;
    let settled = '', rest = 0;   // what the whole table was last drawn for; the timer that brings the rows out of sight up to date
    const sort = { now: { key: 'range', down: false }, period: { key: 'hull', down: false } };
    // The whole period is worked out once, when it is first looked at.
    let passes = { key: '', tracks: /** @type {any} */ (null), rows: /** @type {any[]} */ ([]) };
    const lines = /** @type {Map<string, HTMLTableRowElement>} */ (new Map());
    // Rows out of sight are not laid out (content-visibility), so the columns get their widths from here: the widest text so far. Digits are equally wide.
    const pen = document.createElement('canvas').getContext?.('2d'), textWidths = /** @type {Map<string, number>} */ (new Map());
    let wide = /** @type {number[]} */ ([]), shownWidths = '';
    const widthOf = (/** @type {string} */ text) => {
      const like = text.replace(/\d/g, '0');
      let w = textWidths.get(like);
      if (w === undefined) textWidths.set(like, w = pen ? Math.ceil(pen.measureText(like).width) : 8 * like.length);
      return w;
    };
    try {
      const kept = JSON.parse(localStorage.getItem(LIMIT_KEY) || 'null');
      for (const k of /** @type {('cpa' | 'tcpa')[]} */ (['cpa', 'tcpa'])) if (kept?.[k] > 0 && kept[k] <= 99) limits[k] = kept[k];
    } catch { /* the defaults */ }
    const num = (/** @type {number | null} */ v, digits = 1) => v == null ? '—' : v.toFixed(digits);
    const miles = (/** @type {number | null} */ v) => v == null ? '—' : v.toFixed(v < 0.1 ? 3 : 2);
    const deg = (/** @type {number | null} */ v) => v == null ? '—' : (Math.round(v * 10) % 3600 / 10).toFixed(1).padStart(5, '0') + '°';
    const clock = (/** @type {number | null} */ min) => {
      if (min == null) return '—';
      const s = Math.round(Math.abs(min) * 60);
      return s > 359999 ? '—' : (min < 0 && s ? '−' : '') + (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    };
    /** @param {number} t @returns {any[]} */
    function rows(t) {
      const ms = queryMs(t), point = ownReports[lastT(ownReports, ms)], near = point && ms - point.t <= 10000 && !(point.lost <= ms) ? point : null;
      const value = (/** @type {string} */ k) => root.VDR.navSampleAt(nav, k, ms)?.value ?? null;
      const own = near && ahead({ lat: near.lat, lon: near.lon, sog: value('sog'), cog: value('cog') }, ms - near.t), out = [];
      for (const mmsi of all) {
        const track = V.aisTrack(aisSources, mmsi, $('aisSource').value), at = track && V.targetAt(track, ms);
        if (!at) continue;
        const [, lat, lon, sog, cog] = at.row, more = ais.details?.[mmsi] || {}, type = shipType(more.type);
        const place = own ? approach(own, ahead({ lat, lon, sog, cog }, at.age)) : { range: null, bearing: null, cpa: null, tcpa: null };
        out.push({ mmsi, name: names[mmsi] || '', sog, cog, ...place, type: type ? tr('targets.ship.' + type) : '', callsign: ais.statics[mmsi]?.callsign || '',
          destination: destinationAt(more.destinations, ms), imo: more.imo ? String(more.imo) : '', age: at.age / 1000, faded: at.faded });
      }
      return out;
    }
    /** What the whole period depends on. */
    const period = () => [reviewStart(), reviewEnd(), $('aisSource').value, JSON.stringify(dims('o'))].join('|');
    /** Every vessel at the moment it was closest in the review period. @returns {any[]} */
    function periodRows() {
      const key = period(), source = $('aisSource').value, size = dims('o');
      if (passes.key !== key || passes.tracks !== S.csv?.tracks) {
        const nearest = closest(ownReports.map(r => [r.t, r.lat, r.lon]), ms => root.VDR.navSampleAt(nav, 'sog', ms)?.value ?? null, reviewStart(), reviewEnd(), size && { size, heading: ms => ownHdgAt(ms / 1000) });
        const sized = (/** @type {any} */ s) => s ? V.hullSize(s) : null;
        passes = { key, tracks: S.csv?.tracks, rows: all.flatMap(mmsi => { const track = V.aisTrack(aisSources, mmsi, source), pass = track && nearest(track, sized(ais.statics[mmsi])); return pass ? [{ mmsi, ...pass }] : []; }) };
      }
      return passes.rows.map(({ mmsi, t, range, bearing, row, hull }) => {
        const type = shipType(ais.details?.[mmsi]?.type);
        return { mmsi, name: names[mmsi] || '', range, hull, at: t, bearing, sog: row[3], cog: row[4], type: type ? tr('targets.ship.' + type) : '', callsign: ais.statics[mmsi]?.callsign || '' };
      });
    }
    const cell = /** @type {Record<string, (r: any) => string>} */ ({ hull: r => num(r.hull, 0), at: r => fmtClock(r.at / 1000).slice(0, 8), name: r => r.name || tr('unknownVessel'), mmsi: r => r.mmsi, range: r => miles(r.range), bearing: r => deg(r.bearing), cpa: r => miles(r.cpa), tcpa: r => clock(r.tcpa),
      sog: r => num(r.sog), cog: r => deg(r.cog), type: r => r.type || '—', callsign: r => r.callsign || '—', destination: r => r.destination || '—', imo: r => r.imo || '—', age: r => Math.round(r.age) + ' s' });
    function build() {
      built = true; lines.clear(); last = ''; settled = ''; shownWidths = ''; textWidths.clear();
      if (pen) pen.font = '700 13px ' + getComputedStyle(box).fontFamily;
      wide = COLUMNS[mode].map(k => widthOf(tr('targets.col.' + k)) + 14);   // and the arrow of the sorted column
      const input = (/** @type {'cpa' | 'tcpa'} */ k, /** @type {number} */ step) => '<input type="number" id="limit_' + k + '" min="' + step + '" max="99" step="' + step + '" value="' + limits[k] + '" aria-label="' + esc(tr('targets.limit.' + k)) + '">';
      const choice = (/** @type {'now' | 'period'} */ m) => '<button type="button" data-mode="' + m + '" aria-pressed="' + (m === mode) + '">' + esc(tr('targets.' + m)) + '</button>';
      box.innerHTML = '<div class="targets-bar"><span class="seg">' + choice('now') + choice('period') + '</span>' + (mode === 'period' ? '' : '<span class="sw close"></span><label>CPA ≤ ' + input('cpa', 0.1) + ' NM</label><label>TCPA ≤ ' + input('tcpa', 1) + ' ' + esc(tr('targets.minutes')) + '</label>') + '<span class="note" id="targetNote" role="status"></span></div>'
        + '<div class="targets-scroll"><table class="targets" role="table"><thead role="rowgroup"><tr role="row">' + COLUMNS[mode].map(k => '<th scope="col" role="columnheader" data-k="' + k + '"><button type="button">' + esc(tr('targets.col.' + k)) + '</button></th>').join('') + '</tr></thead><tbody role="rowgroup"></tbody></table></div>';
      for (const b of box.querySelectorAll('[data-mode]')) b.onclick = () => {
        mode = b.dataset.mode; build(); draw(tNow());
        box.querySelector('[data-mode="' + mode + '"]').focus({ preventScroll: true });
      };
      if (mode === 'now') for (const k of /** @type {('cpa' | 'tcpa')[]} */ (['cpa', 'tcpa'])) $('limit_' + k).onchange = (/** @type {any} */ e) => {
        const v = +e.target.value;
        if (v > 0 && v <= 99) limits[k] = v; else e.target.value = limits[k];
        try { localStorage.setItem(LIMIT_KEY, JSON.stringify(limits)); } catch { /* kept for this page only */ }
        draw(tNow());
      };
      for (const th of box.querySelectorAll('th')) th.firstChild.onclick = () => {
        const key = th.dataset.k; sort[mode] = { key, down: sort[mode].key === key && !sort[mode].down }; draw(tNow());
      };
    }
    /** The rows in sight, with a few on either side: first and last. @param {any} body @returns {[number, number]} */
    function inSight(body) {
      const pane = body.closest('.tool-scroll').getBoundingClientRect(), table = body.getBoundingClientRect(), height = table.height / body.rows.length;
      return [Math.max(0, Math.floor((pane.top - table.top) / height) - 3), Math.ceil((pane.bottom - table.top) / height) + 3];
    }
    /** Everything, or only the rows in sight. */
    function draw(/** @type {number} */ t, whole = true) {
      const by = sort[mode], columns = COLUMNS[mode], list = sorted(mode === 'now' ? rows(t) : periodRows(), by.key, by.down), body = box.querySelector('tbody'), page = box.ownerDocument, focus = page.activeElement, seen = new Set(list.map(r => r.mmsi));
      for (const [mmsi, line] of lines) if (!seen.has(mmsi)) { line.remove(); lines.delete(mmsi); }
      const [first, end] = whole || !lines.size ? [0, Infinity] : inSight(body);
      if (!first && end >= list.length) { clearTimeout(rest); rest = 0; }
      else rest ||= Number(setTimeout(() => { rest = 0; if (built && panel.open) draw(tNow()); }, REST_MS));
      for (const th of box.querySelectorAll('th')) { if (th.dataset.k === by.key) th.setAttribute('aria-sort', by.down ? 'descending' : 'ascending'); else th.removeAttribute('aria-sort'); }
      let place = body.firstChild;
      list.forEach((r, i) => {
        let line = lines.get(r.mmsi);
        const write = !line || i >= first && i < end;
        if (!line) {
          line = document.createElement('tr'); line.dataset.mmsi = r.mmsi; line.setAttribute('role', 'row');
          line.innerHTML = columns.map(k => '<td role="cell">' + (k === 'name' ? '<button type="button" class="linkbtn"></button>' : '') + '</td>').join('');
          line.onclick = () => { chooseOther(r.mmsi); if (mode === 'period') seekReport(+line.dataset.at); draw(tNow()); };
          lines.set(r.mmsi, line);
        }
        if (place === line || place?.nextSibling === line) place = line.nextSibling;   // the row passed over is put in its place when its turn comes
        else body.insertBefore(line, place);
        if (!write) return;
        if (mode === 'period') { line.dataset.at = r.at; line.title = fmtDT(r.at); }
        columns.forEach((k, c) => { const at = /** @type {any} */ (line).cells[c], text = cell[k](r), node = k === 'name' ? at.firstChild : at; if (node.textContent !== text) { node.textContent = text; wide[c] = Math.max(wide[c], widthOf(text)); } });
        const chosen = osel.value === r.mmsi, button = /** @type {any} */ (line).cells[0].firstChild;
        line.className = [mode === 'now' && close(r, limits) && 'close', r.faded && 'stale', chosen && 'chosen'].filter(Boolean).join(' ');
        button.setAttribute('aria-pressed', String(chosen)); button.title = tr(mode === 'now' ? 'targets.choose' : 'targets.go');
      });
      const widths = wide.map(w => w + 16 + 'px').join(' ');
      if (widths !== shownWidths) { shownWidths = widths; box.querySelector('table').style.setProperty('--cols', widths); }
      // Moving a row in the table takes the focus away from its button.
      if (focus && focus !== page.activeElement && body.contains(focus)) /** @type {HTMLElement} */ (focus).focus({ preventScroll: true });
      const note = !list.length ? tr(mode === 'now' ? 'targets.none' : 'targets.nonePeriod') : list[0].range == null ? tr('targets.noOwn') : tr('targets.count', { count: list.length });
      if ($('targetNote').textContent !== note) $('targetNote').textContent = note;
    }
    function tick(/** @type {number} */ t) {
      if (from[0] !== aisSources.vdr || from[1] !== aisSources.gatehouse) {
        from = [aisSources.vdr, aisSources.gatehouse]; last = '';
        all = [...new Set([...Object.keys(aisSources.vdr), ...Object.keys(aisSources.gatehouse)])];
        panel.hidden = !all.length;
      }
      if (panel.hidden || !panel.open) return;
      if (!built) build();
      const about = [mode, osel.value, $('aisSource').value].join('|'), key = (mode === 'now' ? Math.floor(t) : [period(), tz()].join('|')) + '|' + about;
      if (key !== last) { last = key; draw(t, mode === 'period' || about !== settled); settled = about; }
    }
    box.closest?.('.tool-scroll')?.addEventListener('scroll', () => { if (rest) draw(tNow()); }, { passive: true });
    panel.ontoggle = () => { last = ''; tick(tNow()); };
    // After a language change.
    const refreshLanguage = (/** @type {number} */ t) => { built = false; tick(t); };
    return { rows, tick, refreshLanguage };
  }

  const api = { create, velocity, ahead, approach, closest, close, sorted, shipType, destinationAt, LIMITS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRTargets = api;
})(typeof self !== 'undefined' ? self : this);
