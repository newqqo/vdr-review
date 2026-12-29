// @ts-check
// 量距：在地圖上量兩點的距離與真方位；在放大的雷達／ECDIS 畫面上，先量一段已知距離定出比例，再量其他位置。
// Measuring: distance and true bearing between two points on the map; on an enlarged radar or ECDIS screen the length of
// a known distance, such as a range ring, sets the scale for the next lines. The calculations at the top are pure and
// load in Node for tests.
(function (/** @type {any} */ root) {
  'use strict';
  const NM = 1852, rad = Math.PI / 180, turn = (/** @type {number} */ d) => ((d % 360) + 360) % 360;
  /**
   * Metres and true bearing from a to b on the WGS84 ellipsoid, with the radii of curvature at the middle latitude:
   * within a few centimetres per nautical mile over the ranges a radar shows.
   * @param {number[]} a [lat, lon] @param {number[]} b
   */
  function between(a, b) {
    const e2 = 0.00669437999014, s = Math.sin((a[0] + b[0]) / 2 * rad), w = 1 - e2 * s * s;
    const north = (b[0] - a[0]) * rad * 6378137 * (1 - e2) / w ** 1.5;
    const east = (((b[1] - a[1] + 540) % 360 + 360) % 360 - 180) * rad * 6378137 / Math.sqrt(w) * Math.cos((a[0] + b[0]) / 2 * rad);
    return { metres: Math.hypot(north, east), bearing: turn(Math.atan2(east, north) / rad) };
  }
  /** Pixels, and the angle clockwise from the top of the picture. @param {number[]} a [x, y] @param {number[]} b */
  function onPicture(a, b) { return { pixels: Math.hypot(b[0] - a[0], b[1] - a[1]), angle: turn(Math.atan2(b[0] - a[0], a[1] - b[1]) / rad) }; }
  const degrees = (/** @type {number} */ d) => (d.toFixed(1) === '360.0' ? '0.0' : d.toFixed(1)).padStart(5, '0') + '°';
  const miles = (/** @type {number} */ m) => (m / NM).toFixed(m < 10 * NM ? 2 : 1);
  const metric = (/** @type {number} */ m) => m < 10000 ? Math.round(m).toLocaleString('en-US') + ' m' : (m / 1000).toFixed(1) + ' km';
  const lengthText = (/** @type {number} */ m) => miles(m) + ' NM · ' + metric(m);
  /** A typed length in nautical miles, or null. @param {string} text */
  function typedMiles(text) { const n = Number(String(text).trim().replace(',', '.')); return String(text).trim() && Number.isFinite(n) && n > 0 && n < 1000 ? n : null; }

  /**
   * Two clicks make a line; the next click starts a new one. `change` is told whenever a point is set or moves.
   * @param {(line: { from: number[], to: number[], done: boolean } | null) => void} change
   */
  function twoClicks(change) {
    let line = /** @type {{ from: number[], to: number[], done: boolean } | null} */ (null);
    return {
      line: () => line,
      click(/** @type {number[]} */ p) { line = line && !line.done ? { from: line.from, to: p, done: true } : { from: p, to: p, done: false }; change(line); },
      move(/** @type {number[]} */ p) { if (line && !line.done) { line = { ...line, to: p }; change(line); } },
      clear() { line = null; change(null); },
    };
  }

  /** The ruler under the zoom buttons of the map. @param {{ map: any, tr: (key: string) => string, name: () => HTMLElement | null }} deps name: the label of the other ship */
  function onMap({ map, tr, name }) {
    const box = map.getContainer(), button = document.createElement('button');
    /** @type {any} */ let edge, /** @type {any} */ core, /** @type {any} */ label, on = false;   // made when the ruler is first used
    /**
     * The words stand beside the end of the line, on the side it points to. Where the map has no room for them or the name of the ship measured to
     * stands there, they go above it, below it or to the other side.
     * @param {number[]} from @param {number[]} to
     */
    function place(from, to) {
      label.setLatLng(to).addTo(map);
      const el = label.getElement(), w = el.offsetWidth / 2, h = el.offsetHeight / 2, p = map.latLngToContainerPoint(to), size = map.getSize();
      const right = to[1] >= from[1] ? 1 : -1, up = to[0] >= from[0] ? -1 : 1, frame = box.getBoundingClientRect(), taken = name()?.getBoundingClientRect();
      const within = (/** @type {number} */ n, /** @type {number} */ half, /** @type {number} */ all) => Math.max(half, Math.min(all - half, n));
      const spots = [[right, 0], [0, up], [0, -up], [-right, 0]].map(([a, b]) => [a ? p.x + a * (18 + w) : within(p.x, w, size.x), b ? p.y + b * (16 + h) : within(p.y, h, size.y)]);
      const inside = spots.filter(([x, y]) => x >= w && x <= size.x - w && y >= h && y <= size.y - h);
      const free = inside.find(([x, y]) => !taken || x + w <= taken.left - frame.left || x - w >= taken.right - frame.left || y + h <= taken.top - frame.top || y - h >= taken.bottom - frame.top);
      const [x, y] = free || inside[0] || spots[0];
      label.options.offset = L.point(x - p.x, y - p.y);
      label.setLatLng(to);
    }
    const line = twoClicks(l => {
      const ends = l ? [l.from, l.to] : [];
      edge.setLatLngs(ends); core.setLatLngs(ends);
      if (!l) return;
      const { metres, bearing } = between(l.from, l.to);
      label.setContent(lengthText(metres) + '<br>' + degrees(bearing)); place(l.from, l.to);
    });
    const at = (/** @type {any} */ e) => [e.latlng.lat, e.latlng.lng];
    const events = { moveend: () => { const l = line.line(); if (l) place(l.from, l.to); }, click: (/** @type {any} */ e) => line.click(at(e)),
      mousemove: (/** @type {any} */ e) => {
        if (line.line()) line.move(at(e));
        else { label.setContent(tr('measure.start')); place(at(e), at(e)); }
      } };
    function set(/** @type {boolean} */ next) {
      if (on === next) return;
      edge ??= L.polyline([], { color: '#fff', weight: 5, opacity: 0.8, interactive: false });
      core ??= L.polyline([], { color: '#a3126b', weight: 2, interactive: false });
      label ??= L.tooltip({ permanent: true, direction: 'center', className: 'measure-label' });
      on = next; button.setAttribute('aria-pressed', String(on)); box.classList.toggle('measuring', on);
      map[on ? 'on' : 'off'](events);
      map.doubleClickZoom[on ? 'disable' : 'enable']();
      for (const layer of [edge, core]) if (on) layer.addTo(map); else layer.remove();
      if (!on) { line.clear(); label.remove(); }
    }
    button.type = 'button'; button.id = 'mapMeasure'; button.className = 'map-measure'; button.setAttribute('aria-pressed', 'false');
    button.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m3 16 13-13 5 5L8 21zM7 12l2 2m1-5 3 3m0-6 2 2"/></svg>';
    button.onclick = () => set(!on);
    const Ruler = L.Control.extend({ options: { position: 'topleft' },
      onAdd() { const bar = document.createElement('div'); bar.className = 'leaflet-bar'; bar.append(button); L.DomEvent.disableClickPropagation(bar); return bar; } });
    new Ruler().addTo(map);
    const labels = () => { button.title = tr('measure.mapHint'); button.setAttribute('aria-label', tr('measure.name')); };
    labels();
    return { labels, set, /** The words beside a line, for a saved picture of the map. */ label: () => line.line() ? label.getElement() : null };
  }

  /**
   * The ruler of the enlarged screen. The one field shows the length of the line; typing a length into it sets the scale.
   * @param {{ $: (id: string) => any, tr: (key: string, params?: any) => string, shown: () => { key: string, time: string } | null }} deps
   */
  function onScreen({ $, tr, shown }) {
    const big = $('radarBig'), stage = $('radarStage'), button = $('radarMeasure'), field = $('radarLength');
    /** @type {Map<string, { metres: number, time: string }>} metres per pixel of each screen source and picture size */
    const scales = new Map();
    let on = false;
    const key = () => shown()?.key + '|' + big.naturalWidth + 'x' + big.naturalHeight;
    /** Where the picture itself is, without the bands object-fit leaves. */
    function frame() {
      const r = big.getBoundingClientRect(), s = Math.min(r.width / big.naturalWidth, r.height / big.naturalHeight), base = stage.getBoundingClientRect();
      return { s, x: r.left + (r.width - big.naturalWidth * s) / 2, y: r.top + (r.height - big.naturalHeight * s) / 2, left: base.left, top: base.top };
    }
    const line = twoClicks(draw);
    function draw() {
      const l = line.line(), svg = $('radarRuler');
      svg.toggleAttribute('hidden', !on || !l || !big.naturalWidth);
      if (!on || !big.naturalWidth) return;
      const typing = field.ownerDocument.activeElement === field, scale = scales.get(key()), m = l && onPicture(l.from, l.to);
      if (l) {
        const f = frame(), at = (/** @type {number[]} */ p) => [f.x + p[0] * f.s - f.left, f.y + p[1] * f.s - f.top], a = at(l.from), b = at(l.to);
        for (const path of svg.querySelectorAll('path')) path.setAttribute('d', 'M' + a.join(' ') + 'L' + b.join(' '));
      }
      if (!typing) field.value = m && scale ? miles(m.pixels * scale.metres) : '';
      field.disabled = !l?.done;
      $('radarReading').textContent = !m ? tr(scale ? 'measure.start' : 'measure.startKnown') : (scale ? metric(m.pixels * scale.metres) + ' · ' : '') + degrees(m.angle);
      $('radarScaleFrom').textContent = scale ? tr('measure.scaleFrom', { time: scale.time }) : l?.done ? tr('measure.noScale') : '';
    }
    function set(/** @type {boolean} */ next) {
      on = next; button.setAttribute('aria-pressed', String(on)); stage.classList.toggle('measuring', on); $('radarRule').hidden = !on;
      line.clear();
    }
    const point = (/** @type {any} */ e) => { const f = frame(); return [(e.clientX - f.x) / f.s, (e.clientY - f.y) / f.s]; };
    button.onclick = () => set(!on);
    field.onchange = () => {
      const l = line.line(), length = typedMiles(field.value), now = shown();
      const pixels = l?.done ? onPicture(l.from, l.to).pixels : 0;   // a double click leaves a line without a length
      if (pixels && length && now) scales.set(key(), { metres: length * NM / pixels, time: now.time });
      field.blur(); draw();
    };
    field.onkeydown = (/** @type {any} */ e) => { if (e.key === 'Enter') { e.preventDefault(); field.blur(); } };
    big.addEventListener('load', () => { if (on) draw(); });
    return {
      on: () => on, draw, set,
      click(/** @type {any} */ e) {
        if (!big.naturalWidth || big.hidden) return;
        line.click(point(e));
        if (line.line()?.done && !scales.has(key())) field.focus();
      },
      move(/** @type {any} */ e) { if (on) line.move(point(e)); },
      /** Another screen source: its own line and scale. */
      changed() { if (on) line.clear(); },
    };
  }

  const api = { between, onPicture, degrees, lengthText, typedMiles, twoClicks, onMap, onScreen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRMeasure = api;
})(typeof self !== 'undefined' ? self : this);
