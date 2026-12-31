// @ts-check
// 「AIS 目標」：播放位置當下收到的 AIS 船舶，列出距離、方位、CPA、TCPA 與船舶資料；或整段裡每艘船離本船最近的一刻。點一列設為對方船。
// "AIS targets": the vessels heard over AIS at the playhead with range, bearing, CPA, TCPA and what they said about
// themselves, or for the whole period when each was closest. Choosing a row makes it the other vessel. The calculation at the top is pure and loads in Node for tests.
(function (/** @type {any} */ root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports, V = node ? require('./view_vessels.js') : root.VDRVesselsView;
  const { UNDER_WAY } = node ? require('./view_util.js') : root.VDRViewUtil;
  /** @typedef {{ A: number, B: number, C: number, D: number }} Size metres from the antenna to bow, stern, port and starboard side */
  /** @typedef {{ lat: number, lon: number, sog: number | null, cog: number | null }} Mover */
  const LIMITS = { cpa: 0.5, tcpa: 12 }, LIMIT_KEY = 'vdrreview:cpaLimits';
  const rad = Math.PI / 180, turn = (/** @type {number} */ d) => ((d % 360) + 360) % 360;
  /** Knots east and north, or null when it is not known. @param {Mover} m @returns {[number, number] | null} */
  function velocity(m) {
    if (m.sog == null) return null;
    if (m.cog == null) return m.sog < UNDER_WAY ? [0, 0] : null;   // hardly moving: as good as stopped, whatever the course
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
  /** Within both limits and still ahead (or no longer changing). @param {{ cpa: number | null, tcpa: number | null }} r @param {{ cpa: number, tcpa: number }} limits */
  const close = (r, limits) => r.cpa != null && r.cpa <= limits.cpa && (r.tcpa == null || r.tcpa >= 0 && r.tcpa <= limits.tcpa);
  /** Sort value of a column: unknown last, and for TCPA those already past after those to come. @param {any} row @param {string} key */
  function rank(row, key) {
    const v = row[key];
    if (key === 'tcpa' && v != null && v < 0) return 1e6 - v;
    // Without the hulls, the distance between the antennas is what is known.
    if (key === 'hull') return v ?? (row.range == null ? Infinity : row.range * V.MILE);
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
  /** On which side of the ship something is: eight parts of the horizon around her bow, and how far round from it. Ahead and astern reach to both hands, so these say which. @param {number | null} bearing true @param {number | null} heading @returns {{ part: string, angle: number } | null} */
  function sideOf(bearing, heading) {
    if (bearing == null || heading == null) return null;
    const round = ((bearing - heading) % 360 + 360) % 360, part = Math.round(round / 45) % 8, angle = Math.round(round > 180 ? 360 - round : round);
    const hand = part % 4 || angle % 180 === 0 ? '' : round > 180 ? 'P' : 'S';
    return { part: ['ahead', 'bowS', 'beamS', 'quarterS', 'astern', 'quarterP', 'beamP', 'bowP'][part] + hand, angle };
  }
  /** The destination last received by then. @param {[number, string][] | undefined} list @param {number} ms */
  function destinationAt(list, ms) {
    let text = '';
    for (const [t, value] of list || []) { if (t > ms) break; text = value; }
    return text;
  }

  /** A busy port has hundreds of rows. Every second all are put in order but only those in sight are written; the rest follow this much later, or as soon as the table is scrolled. */
  const REST_MS = 5000;
  /** So long the page stands still at a time while the whole period is worked out: a day among many ships takes seconds. */
  const SLICE_MS = 50;
  /** The columns now, and for the whole period. */
  const COLUMNS = { now: ['name', 'hull', 'side', 'mmsi', 'range', 'bearing', 'cpa', 'tcpa', 'sog', 'cog', 'type', 'callsign', 'destination', 'imo', 'age'],
    period: ['name', 'hull', 'at', 'side', 'mmsi', 'range', 'bearing', 'sog', 'cog', 'type', 'callsign'] };
  /** The columns of words; the numbers stand at the right, under their headings. */
  const WORDS = new Set(['type', 'callsign', 'destination']);
  /** Without a recording, until one of the ships is the own one. */
  const SHIPS = ['name', 'mmsi', 'sog', 'cog', 'age', 'type', 'callsign', 'imo'];
  /**
   * The "AIS targets" tab; tick(t) follows the playhead once a second while the tab is open, and to the moment where it stops.
   * @param {VDRViewContext & { au: any, ais: any, ownValue: (key: string, ms: number) => number | null, own: number[][], ownReports: any[], ownAge: number, ownHdgAt: (sec: number) => number | null, ownByCog?: (sec: number) => boolean, dims: (who: 'o' | 't') => Size | null, names: Record<string, string>, aisSources: any, osel: any, chooseOther: (mmsi: string) => void, fleet?: VDRFleet }} deps
   *   ownValue: speed ('sog') or course ('cog') of the own ship; ownByCog: whether her heading is taken from her course; fleet: only without a recording, then chooseOther makes a ship the own one while there is none
   */
  function create(deps) {
    const { $, tr, esc, fmtClock, fmtDT, S, tz, queryMs, tNow, reviewStart, reviewEnd, seekReport, au, ais, ownValue, ownAge, ownHdgAt, ownByCog = () => false, dims, names, aisSources, osel, chooseOther, fleet } = deps;
    let { own, ownReports } = deps;
    const { standing, wholeSecond } = root.VDRViewUtil;
    const panel = $('targetDetails'), box = $('targetList'), limits = { ...LIMITS };
    let mode = /** @type {'now' | 'period'} */ ('now'), from = /** @type {any[]} */ ([]), all = /** @type {string[]} */ ([]), last = '', built = false;
    let settled = '', rest = 0;   // what the whole table was last drawn for; the timer that brings the rows out of sight up to date
    const sort = { now: { key: 'hull', down: false }, period: { key: 'hull', down: false }, ships: { key: 'name', down: false } };
    /** No ship is the own one yet: all of the period are listed by name, those not heard now too. */
    const noOwn = () => !!fleet && !own.length;
    const order = () => sort[noOwn() ? 'ships' : mode], columns = () => noOwn() ? SHIPS : fleet ? COLUMNS[mode].filter(k => k !== 'destination' && (k !== 'hull' || dims('o'))) : COLUMNS[mode];
    // The whole period is worked out once, when it is first looked at; until all vessels are `done` the table has those found so far.
    let passes = { key: '', tracks: /** @type {any} */ (null), rows: /** @type {any[]} */ ([]), done: 0, all: 0 };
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
    let sound = /** @type {any[] | null} */ (null);
    /** The own positions without wrong ones: one of them would make a collision. */
    function ownSound() {
      if (!sound) { const kept = new Set(V.plausible(own)); sound = ownReports.filter((_, i) => kept.has(own[i])); }
      return sound;
    }
    const sizeOf = (/** @type {string} */ mmsi) => ais.statics[mmsi] ? V.hullSize(ais.statics[mmsi]) : null;
    /** Metres between the hulls at a time, read between two whole seconds as the curves are, and whether a course stands for a heading in it. @param {number} ms @returns {(mmsi: string, track: any[][], row: any[]) => { hull: number | null, byCog: boolean }} */
    function hullsNow(ms) {
      const mine = dims('o'), second = Math.floor(ms / 1000), part = ms / 1000 - second;
      const sides = !mine ? [] : (part > 1e-5 ? [second, second + 1] : [second]).map(s => ({ at: s * 1000, place: V.placeAt(V.plausible(own), s * 1000), heading: ownHdgAt(s), byCog: ownByCog(s) }));
      return (mmsi, track, row) => {
        const size = sizeOf(mmsi), ways = V.ways(track), way = ways.length > 1 ? ways.find((/** @type {any[][]} */ w) => w.includes(row)) : ways[0];
        const gaps = size && way ? sides.map(s => V.hullsAt(s.place, s.heading, mine, way, size, s.at)) : [];
        const [a, b] = [gaps[0], gaps[gaps.length - 1]];
        return a && b ? { hull: a[0] + part * (b[0] - a[0]), byCog: a[1] || b[1] || sides.some(s => s.byCog) } : { hull: null, byCog: false };
      };
    }
    /** @param {number} t @param {string} [source] the AIS record to use; the one chosen on the page @returns {any[]} */
    function rows(t, source = $('aisSource').value) {
      const ms = queryMs(t), near = standing(ownSound(), ms, ownAge);
      const mine = { sog: ownValue('sog', ms), cog: ownValue('cog', ms) };
      const heading = ownHdgAt(ms / 1000);
      // Without a recording the ships are taken where the map has them.
      const here = near && (fleet ? { .../** @type {VDRShipPlace} */ (fleet.shipAt(own, ms)), ...mine } : ahead({ lat: near.lat, lon: near.lon, ...mine }, ms - near.t)), hull = here && hullsNow(ms), out = [], every = noOwn();
      for (const mmsi of all) {
        if (fleet && !fleet.wanted(mmsi)) continue;
        const track = V.aisTrack(aisSources, mmsi, source);
        // A wrong position would pass for a close approach.
        const at = track && (fleet ? fleet.shipAt(track, ms) : V.targetAt(V.onWays(track), ms));
        if (!at && !every) continue;
        const [, lat, lon, sog = null, cog = null] = at?.row || [], more = ais.details?.[mmsi] || {}, type = shipType(more.type);
        const place = here && at ? { ...hull(mmsi, track, at.row), ...approach(here, fleet ? { lat: at.lat, lon: at.lon, sog, cog } : ahead({ lat, lon, sog, cog }, at.age)) } : { hull: null, byCog: false, range: null, bearing: null, cpa: null, tcpa: null };
        out.push({ mmsi, name: names[mmsi] || '', sog, cog, ...place, side: sideOf(place.bearing, heading), type: type ? tr('targets.ship.' + type) : '', callsign: ais.statics[mmsi]?.callsign || '',
          destination: destinationAt(more.destinations, ms), imo: more.imo ? String(more.imo) : '', age: at ? at.age / 1000 : null, faded: !at || at.faded });
      }
      return out;
    }
    /** What the whole period depends on. */
    const period = () => [reviewStart(), reviewEnd(), $('aisSource').value, JSON.stringify(dims('o'))].join('|');
    /** Every vessel at the moment it was closest in the review period. @returns {any[]} */
    function periodRows() {
      const key = period(), source = $('aisSource').value, size = dims('o');
      if (passes.key !== key || passes.tracks !== S.csv?.tracks) {
        const nearest = V.closest(V.plausible(own), ms => ownValue('sog', ms), reviewStart(), reviewEnd(), size && { size, heading: ms => ownHdgAt(ms / 1000), byCog: ms => ownByCog(ms / 1000) });
        // What was heard in this period: a correction of the clock puts other tracks in the place of these, and the work goes on even when nobody looks at the table.
        const heard = { ...aisSources }, todo = all, now = passes = { key, tracks: S.csv?.tracks, rows: /** @type {any[]} */ ([]), done: 0, all: todo.length };
        const go = () => {
          for (const due = performance.now() + SLICE_MS; now.done < now.all && performance.now() < due; now.done++) {
            const mmsi = todo[now.done], track = V.aisTrack(heard, mmsi, source), pass = track && V.nearestPass(nearest, track, sizeOf(mmsi));
            if (pass) now.rows.push({ mmsi, ...pass });
          }
          // Another period or size meanwhile begins anew.
          if (now.done < now.all) setTimeout(() => { if (passes !== now) return; go(); if (built && panel.open && mode === 'period') draw(tNow()); });
        };
        go();
      }
      return passes.rows.filter(({ mmsi }) => !fleet || fleet.wanted(mmsi)).map(({ mmsi, t, range, bearing, row, hull, byCog, gap, edge, broken }) => {
        const type = shipType(ais.details?.[mmsi]?.type);
        return { mmsi, name: names[mmsi] || '', range, hull, byCog, at: t, gap, edge, broken, bearing, side: sideOf(bearing, ownHdgAt(t / 1000)), sog: row[3], cog: row[4], type: type ? tr('targets.ship.' + type) : '', callsign: ais.statics[mmsi]?.callsign || '' };
      });
    }
    const cell = /** @type {Record<string, (r: any) => string>} */ ({ hull: r => r.byCog ? tr('targets.byCog', { distance: num(r.hull, 0) }) : num(r.hull, 0), at: r => fmtClock(wholeSecond(r.at / 1000)).slice(0, 8) + (r.gap ? ' · ' + tr('targets.apart', { seconds: Math.round(r.gap / 1000) }) : r.edge ? ' · ' + tr(r.edge > 0 ? 'targets.closing' : 'targets.opening') : ''),
      name: r => (r.name || tr('unknownVessel')) + (r.broken ? ' · ' + tr('notContinuous') : ''), mmsi: r => r.mmsi, range: r => miles(r.range), side: r => r.side ? tr('targets.side.' + r.side.part, { angle: r.side.angle }) : '—', bearing: r => deg(r.bearing), cpa: r => miles(r.cpa), tcpa: r => clock(r.tcpa),
      sog: r => num(r.sog), cog: r => deg(r.cog), type: r => r.type || '—', callsign: r => r.callsign || '—', destination: r => r.destination || '—', imo: r => r.imo || '—', age: r => r.age == null ? '—' : Math.round(r.age) + ' s' });
    /** What the closest moment of a vessel rests on: positions that end or begin there, tracks that are not continuous, and the report left out that would have been nearer. @param {any} r */
    const reason = r => (r.edge ? '\n' + tr(r.edge > 0 ? 'targets.closingHint' : 'targets.openingHint') : '') + (!r.broken ? '' : '\n' + tr('targets.tracks', { count: r.broken.count }) + (r.broken.left ? '\n' + tr('targets.leftOut', { range: miles(r.broken.left.range), time: fmtClock(wholeSecond(r.broken.left.t / 1000)).slice(0, 8) }) : ''));
    function build() {
      built = true; lines.clear(); last = ''; settled = ''; shownWidths = ''; textWidths.clear();
      if (pen) pen.font = '700 13px ' + getComputedStyle(box).fontFamily;
      wide = columns().map(k => widthOf(tr('targets.col.' + k)) + 14);   // and the arrow of the sorted column
      const input = (/** @type {'cpa' | 'tcpa'} */ k, /** @type {number} */ step) => '<input type="number" id="limit_' + k + '" min="' + step + '" max="99" step="' + step + '" value="' + limits[k] + '" aria-label="' + esc(tr('targets.limit.' + k)) + '">';
      const choice = (/** @type {'now' | 'period'} */ m) => '<button type="button" data-mode="' + m + '" aria-pressed="' + (m === mode) + '">' + esc(tr('targets.' + m)) + '</button>';
      box.innerHTML = '<div class="targets-bar">' + (noOwn() ? '' : '<span class="seg">' + choice('now') + choice('period') + '</span>') + (mode === 'period' || noOwn() ? '' : '<span class="sw close"></span><label>CPA ≤ ' + input('cpa', 0.1) + ' NM</label><label>TCPA ≤ ' + input('tcpa', 1) + ' ' + esc(tr('targets.minutes')) + '</label>') + '<span class="note" id="targetNote" role="status"></span></div>'
        + '<div class="targets-scroll"><table class="targets' + (fleet ? ' ships' : '') + '" role="table"><thead role="rowgroup"><tr role="row">' + columns().map(k => '<th scope="col" role="columnheader" data-k="' + k + '"' + (WORDS.has(k) ? ' class="words"' : '') + '><button type="button">' + esc(tr('targets.col.' + k)) + '</button></th>').join('') + '</tr></thead><tbody role="rowgroup"></tbody></table></div>';
      for (const b of box.querySelectorAll('[data-mode]')) b.onclick = () => {
        mode = b.dataset.mode; build(); draw(tNow());
        box.querySelector('[data-mode="' + mode + '"]').focus({ preventScroll: true });
      };
      if (mode === 'now' && !noOwn()) for (const k of /** @type {('cpa' | 'tcpa')[]} */ (['cpa', 'tcpa'])) $('limit_' + k).onchange = (/** @type {any} */ e) => {
        const v = +e.target.value;
        if (v > 0 && v <= 99) limits[k] = v; else e.target.value = limits[k];
        try { localStorage.setItem(LIMIT_KEY, JSON.stringify(limits)); } catch { /* kept for this page only */ }
        draw(tNow());
      };
      for (const th of box.querySelectorAll('th')) th.firstChild.onclick = () => {
        const key = th.dataset.k, by = order(); Object.assign(by, { key, down: by.key === key && !by.down }); draw(tNow());
      };
    }
    /** The rows in sight, with a few on either side: first and last. @param {any} body @returns {[number, number]} */
    function inSight(body) {
      const pane = body.closest('.tool-scroll').getBoundingClientRect(), table = body.getBoundingClientRect(), height = table.height / body.rows.length;
      return [Math.max(0, Math.floor((pane.top - table.top) / height) - 3), Math.ceil((pane.bottom - table.top) / height) + 3];
    }
    /** Everything, or only the rows in sight. */
    function draw(/** @type {number} */ t, whole = true) {
      const by = order(), shown = columns(), list = sorted(mode === 'now' ? rows(t) : periodRows(), by.key, by.down), body = box.querySelector('tbody'), page = box.ownerDocument, focus = page.activeElement, seen = new Set(list.map(r => r.mmsi));
      if (fleet) {
        // Those not heard now stand last. Among all the ships of a harbour the one chosen stands first.
        if (noOwn()) list.sort((a, b) => Number(a.age === null) - Number(b.age === null));
        const top = list.findIndex(r => r.mmsi === osel.value);
        if (top > 0) list.unshift(...list.splice(top, 1));
      }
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
          line.innerHTML = shown.map(k => '<td role="cell"' + (WORDS.has(k) ? ' class="words"' : '') + '>' + (k === 'name' ? '<button type="button" class="linkbtn"></button>' : '') + '</td>').join('');
          line.onclick = () => { chooseOther(r.mmsi); if (mode === 'period') seekReport(+line.dataset.at); draw(tNow()); };
          lines.set(r.mmsi, line);
        }
        if (place === line || place?.nextSibling === line) place = line.nextSibling;   // the row passed over is put in its place when its turn comes
        else body.insertBefore(line, place);
        if (!write) return;
        if (mode === 'period') { line.dataset.at = r.at; line.title = fmtDT(r.at) + reason(r); }
        shown.forEach((k, c) => { const at = /** @type {any} */ (line).cells[c], text = cell[k](r), node = k === 'name' ? at.firstChild : at; if (node.textContent !== text) { node.textContent = text; wide[c] = Math.max(wide[c], widthOf(text)); } });
        const chosen = osel.value === r.mmsi, button = /** @type {any} */ (line).cells[0].firstChild;
        line.className = [mode === 'now' && close(r, limits) && 'close', r.faded && 'stale', chosen && 'chosen'].filter(Boolean).join(' ');
        button.setAttribute('aria-pressed', String(chosen)); button.title = tr(noOwn() ? 'targets.chooseOwn' : mode === 'now' ? 'targets.choose' : 'targets.go') + reason(r);
      });
      const widths = wide.map(w => w + 16 + 'px').join(' ');
      if (widths !== shownWidths) { shownWidths = widths; box.querySelector('table').style.setProperty('--cols', widths); }
      // Moving a row in the table takes the focus away from its button.
      if (focus && focus !== page.activeElement && body.contains(focus)) /** @type {HTMLElement} */ (focus).focus({ preventScroll: true });
      const note = mode === 'period' && passes.done < passes.all ? tr('targets.progress', { done: passes.done, count: passes.all }) : !list.length && !fleet ? tr(mode === 'now' ? 'targets.none' : 'targets.nonePeriod') : noOwn() && list.length ? tr('targets.pickOwn') : list[0]?.range === null ? tr('targets.noOwn') : tr('targets.count', { count: list.length });
      if ($('targetNote').textContent !== note) $('targetNote').textContent = note;
    }
    function tick(/** @type {number} */ t) {
      if (from[0] !== aisSources.vdr || from[1] !== aisSources.gatehouse) {
        from = [aisSources.vdr, aisSources.gatehouse]; last = '';
        all = [...new Set([...Object.keys(aisSources.vdr), ...Object.keys(aisSources.gatehouse)])];
        panel.hidden = !all.length && !fleet;
      }
      if (panel.hidden || !panel.open) return;
      if (!built) build();
      const about = [mode, osel.value, $('aisSource').value].join('|'), key = [mode === 'now' ? au.paused ? t : Math.floor(t) : tz(), period(), about].join('|');
      if (key !== last) { last = key; draw(t, mode === 'period' || about !== settled); settled = about; }
    }
    box.closest?.('.tool-scroll')?.addEventListener('scroll', () => { if (rest) draw(tNow()); }, { passive: true });
    panel.ontoggle = () => { last = ''; tick(tNow()); };
    // After a language change.
    const refreshLanguage = (/** @type {number} */ t) => { built = false; tick(t); };
    /** Another ship is the own one, or none. Only without a recording. @param {any[][]} track @param {{ t: number, lat: number, lon: number }[]} reports the same */
    function ownChanged(track, reports) {
      own = track; ownReports = reports; sound = null; built = false; passes = { key: '', tracks: null, rows: [], done: 0, all: 0 };
      if (!own.length) mode = 'now';
      box.closest?.('.tool-scroll')?.scrollTo?.(0, 0);   // a new list, from its first row and with the names in sight
    }
    /** Other ships are wanted in the table. */
    const again = () => { last = ''; tick(tNow()); };
    return { rows, tick, refreshLanguage, ownChanged, again };
  }

  const api = { create, velocity, ahead, approach, close, sorted, shipType, destinationAt, LIMITS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRTargets = api;
})(typeof self !== 'undefined' ? self : this);
