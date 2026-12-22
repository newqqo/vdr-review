// @ts-check
// 「AIS 目標」：播放位置當下收到的 AIS 船舶，列出距離、方位、CPA、TCPA 與船舶資料；點一列設為對方船。
// "AIS targets": the vessels heard over AIS at the playhead with range, bearing, CPA, TCPA and what they said about
// themselves. Choosing a row makes it the other vessel. The calculation at the top is pure and loads in Node for tests.
(function (/** @type {any} */ root) {
  'use strict';
  /** @typedef {{ lat: number, lon: number, sog: number | null, cog: number | null }} Mover */
  // Below this speed a vessel is taken as stopped even when it reports no course.
  const STOPPED = 0.2;
  const LIMITS = { cpa: 0.5, tcpa: 12 }, LIMIT_KEY = 'vdrreview:cpaLimits';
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
  /** Within both limits and still ahead (or no longer changing). @param {{ cpa: number | null, tcpa: number | null }} r @param {{ cpa: number, tcpa: number }} limits */
  const close = (r, limits) => r.cpa != null && r.cpa <= limits.cpa && (r.tcpa == null || r.tcpa >= 0 && r.tcpa <= limits.tcpa);
  /** Sort value of a column: unknown last, and for TCPA those already past after those to come. @param {any} row @param {string} key */
  function rank(row, key) {
    const v = row[key];
    if (key === 'tcpa' && v != null && v < 0) return 1e6 - v;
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

  const COLUMNS = ['name', 'mmsi', 'range', 'bearing', 'cpa', 'tcpa', 'sog', 'cog', 'type', 'callsign', 'destination', 'imo', 'age'];
  /**
   * The "AIS targets" tab; tick(t) follows the playhead once a second while the tab is open.
   * @param {VDRViewContext & { ais: any, nav: any, ownReports: any[], names: Record<string, string>, aisSources: any, osel: any, chooseOther: (mmsi: string) => void }} deps
   */
  function create(deps) {
    const { $, tr, esc, queryMs, tNow, ais, nav, ownReports, names, aisSources, osel, chooseOther } = deps;
    const V = root.VDRVesselsView, { lastT } = root.VDRViewUtil;
    const panel = $('targetDetails'), box = $('targetList'), limits = { ...LIMITS };
    let sort = { key: 'range', down: false }, from = /** @type {any[]} */ ([]), all = /** @type {string[]} */ ([]), last = '', built = false;
    const lines = /** @type {Map<string, HTMLTableRowElement>} */ (new Map());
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
      const ms = queryMs(t), point = ownReports[lastT(ownReports, ms)], near = point && ms - point.t <= 10000 ? point : null;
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
    const cell = /** @type {Record<string, (r: any) => string>} */ ({ name: r => r.name || tr('unknownVessel'), mmsi: r => r.mmsi, range: r => miles(r.range), bearing: r => deg(r.bearing), cpa: r => miles(r.cpa), tcpa: r => clock(r.tcpa),
      sog: r => num(r.sog), cog: r => deg(r.cog), type: r => r.type || '—', callsign: r => r.callsign || '—', destination: r => r.destination || '—', imo: r => r.imo || '—', age: r => Math.round(r.age) + ' s' });
    function build() {
      built = true; lines.clear(); last = '';
      const input = (/** @type {'cpa' | 'tcpa'} */ k, /** @type {number} */ step) => '<input type="number" id="limit_' + k + '" min="' + step + '" max="99" step="' + step + '" value="' + limits[k] + '" aria-label="' + esc(tr('targets.limit.' + k)) + '">';
      box.innerHTML = '<div class="targets-bar"><span class="sw close"></span><label>CPA ≤ ' + input('cpa', 0.1) + ' NM</label><label>TCPA ≤ ' + input('tcpa', 1) + ' ' + esc(tr('targets.minutes')) + '</label><span class="note" id="targetNote" role="status"></span></div>'
        + '<div class="targets-scroll"><table class="targets"><thead><tr>' + COLUMNS.map(k => '<th scope="col" data-k="' + k + '"><button type="button">' + esc(tr('targets.col.' + k)) + '</button></th>').join('') + '</tr></thead><tbody></tbody></table></div>';
      for (const k of /** @type {('cpa' | 'tcpa')[]} */ (['cpa', 'tcpa'])) $('limit_' + k).onchange = (/** @type {any} */ e) => {
        const v = +e.target.value;
        if (v > 0 && v <= 99) limits[k] = v; else e.target.value = limits[k];
        try { localStorage.setItem(LIMIT_KEY, JSON.stringify(limits)); } catch { /* kept for this page only */ }
        draw(tNow());
      };
      for (const th of box.querySelectorAll('th')) th.firstChild.onclick = () => {
        const key = th.dataset.k; sort = { key, down: sort.key === key && !sort.down }; draw(tNow());
      };
    }
    function draw(/** @type {number} */ t) {
      const list = sorted(rows(t), sort.key, sort.down), body = box.querySelector('tbody'), page = box.ownerDocument, focus = page.activeElement, seen = new Set();
      for (const th of box.querySelectorAll('th')) { if (th.dataset.k === sort.key) th.setAttribute('aria-sort', sort.down ? 'descending' : 'ascending'); else th.removeAttribute('aria-sort'); }
      list.forEach((r, i) => {
        seen.add(r.mmsi);
        let line = lines.get(r.mmsi);
        if (!line) {
          line = document.createElement('tr'); line.dataset.mmsi = r.mmsi;
          line.innerHTML = COLUMNS.map(k => k === 'name' ? '<td><button type="button" class="linkbtn"></button></td>' : '<td></td>').join('');
          line.onclick = () => { chooseOther(r.mmsi); draw(tNow()); };
          lines.set(r.mmsi, line);
        }
        COLUMNS.forEach((k, c) => { const at = /** @type {any} */ (line).cells[c], text = cell[k](r), node = k === 'name' ? at.firstChild : at; if (node.textContent !== text) node.textContent = text; });
        const chosen = osel.value === r.mmsi, button = /** @type {any} */ (line).cells[0].firstChild;
        line.className = [close(r, limits) && 'close', r.faded && 'stale', chosen && 'chosen'].filter(Boolean).join(' ');
        button.setAttribute('aria-pressed', String(chosen)); button.title = tr('targets.choose');
        if (body.children[i] !== line) body.insertBefore(line, body.children[i] || null);
      });
      for (const [mmsi, line] of lines) if (!seen.has(mmsi)) { line.remove(); lines.delete(mmsi); }
      // Moving a row in the table takes the focus away from its button.
      if (focus && focus !== page.activeElement && body.contains(focus)) /** @type {HTMLElement} */ (focus).focus({ preventScroll: true });
      const note = !list.length ? tr('targets.none') : list[0].range == null ? tr('targets.noOwn') : tr('targets.count', { count: list.length });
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
      const key = Math.floor(t) + '|' + osel.value + '|' + $('aisSource').value;
      if (key !== last) { last = key; draw(t); }
    }
    panel.ontoggle = () => { last = ''; tick(tNow()); };
    // After a language change.
    const refreshLanguage = (/** @type {number} */ t) => { built = false; tick(t); };
    return { rows, tick, refreshLanguage };
  }

  const api = { create, velocity, ahead, approach, close, sorted, shipType, destinationAt, LIMITS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRTargets = api;
})(typeof self !== 'undefined' ? self : this);
