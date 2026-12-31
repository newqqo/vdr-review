// @ts-check
// 地圖（Leaflet）：底圖與圖磚狀態、CSV 本船歷史航跡、經緯線、比例尺、海圖圖層、AIS 目標、本船與對方船的船形、速度向量、船影、跟隨與存圖。
// The map of one loaded window. Hull samples and the selected vessel come from view_vessels.js;
// the nautical-chart layers themselves are read by charts.js.
const VDRMapView = (() => {
'use strict';
/**
 * The canvas of the map. The shapes at its bottom that are marked `still`, a chart and the earlier days of a track, are drawn once
 * for a view and kept as a picture: above them the ships move several times a second. The methods are those of the map library (1.9.4).
 */
function stillCanvas() {
  const { _updatePaths, _requestRedraw, _draw } = L.Canvas.prototype;
  return new (L.Canvas.extend({
    /** Another view: everything has another place. */
    _updatePaths() { this._still = null; _updatePaths.call(this); },
    /** A shape came, went, or changed its look, its place or its turn. */
    _requestRedraw(layer) { if (layer.options.still) this._still = null; _requestRedraw.call(this, layer); },
    _draw() {
      const ctx = this._ctx, box = this._container, within = this._redrawBounds;
      if (!this._drawFirst?.layer.options.still || !box.width || !box.height) { _draw.call(this); return; }   // a browser refuses to copy a picture without any size
      this._drawing = true;
      if (!this._still) {
        const picture = this._picture ??= document.createElement('canvas'), scale = L.Browser.retina ? 2 : 1;
        picture.width = box.width; picture.height = box.height;   // this also clears it
        this._ctx = picture.getContext('2d');
        this._ctx.scale(scale, scale); this._ctx.translate(-this._bounds.min.x, -this._bounds.min.y);
        for (let at = this._drawFirst; at?.layer.options.still; at = at.next) { at.layer._updatePath(); this._still = at; }
        this._ctx = ctx;
      }
      ctx.save();
      if (within) { const { x, y } = within.getSize(); ctx.beginPath(); ctx.rect(within.min.x, within.min.y, x, y); ctx.clip(); }
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(this._picture, 0, 0); ctx.restore();
      for (let at = this._still.next; at; at = at.next) if (!within || at.layer._pxBounds?.intersects(within)) at.layer._updatePath();
      this._drawing = false;
      ctx.restore();
    },
  }))();
}
/**
 * Builds the map and returns drawMap(t) and the language refresh.
 * @param {VDRViewContext & { ownM: string | null, own: number[][], ownAt: (ms: number) => any[] | null, ownMid: number[],
 *   ownHdgAt: (sec: number) => number | null, ownMotion: (sec: number) => { sog: number | null, cog: number | null }, BASEMAPS: string[], rememberBasemap: (key: string) => void, chartName: (layer: any) => string, chartFrames: (layer: any) => boolean,
 *   osel: any, names: Record<string, string>, aisSources: any, stations: any, otherTrack: () => any, dims: (p: string) => any,
 *   samples: () => any[], hAt: (t: number) => any, chooseOther: (mmsi: string) => void, fleet?: VDRFleet }} deps
 *   fleet: only without a recording, see ships.js
 */
function create(deps) {
  const { $, tr, esc, fmtDT, seekReport, tz, S, W0, ownM, ownAt, ownMid, reviewStart, reviewEnd, queryMs, tNow, ownHdgAt, ownMotion,
    BASEMAPS, rememberBasemap, chartName, chartFrames, osel, names, aisSources, stations, otherTrack, dims, samples, hAt, chooseOther, NAME, fleet } = deps;
  let { own } = deps;
  let credit = '<a href="https://maps.nlsc.gov.tw/pro/use_clause.jsp" target="_blank" rel="noopener">' + esc(tr('map.credit')) + '</a>';
  const photo = L.tileLayer('https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: credit });
  const emap = L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 17, attribution: credit });
  let tOk = 0, tErr = 0;
  for (const lyr of [photo, emap]) { lyr.on('tileload', () => { tOk++; tileSt(); }); lyr.on('tileerror', () => { tErr++; tileSt(); }); }
  function tileSt() {
    const box = $('tilest');
    box.hidden = !tErr;
    box.textContent = tErr ? tr(tOk ? 'map.partial' : 'map.failed') : '';
    box.title = tr('map.tileCounts', { ok: tOk, failed: tErr });
  }
  const blank = L.layerGroup(), BASES = { [tr('map.photo')]: photo, [tr('map.emap')]: emap, [tr('map.blank')]: blank };
  const baseKey = BASEMAPS.includes($('basemap').value) ? $('basemap').value : 'blank', BY_KEY = { photo, emap, blank };
  /** A place for the map: a voyage over 180° stays in one piece. @param {number} lat @param {number} lon @returns {[number, number]} */
  const near = (lat, lon) => [lat, DSP.lonNear(lon, ownMid[2])];
  /** The place of a report. @param {number[]} row time, latitude, longitude… */
  const here = row => near(row[1], row[2]);
  const map = L.map('map', { preferCanvas: true, renderer: stillCanvas(), layers: [BY_KEY[baseKey]] }).setView([ownMid[1], ownMid[2]], 15);
  $('map').dataset.basemap = tr('map.' + baseKey);
  map.on('baselayerchange', e => { $('map').dataset.basemap = e.name; rememberBasemap(e.layer === photo ? 'photo' : e.layer === emap ? 'emap' : 'blank'); if (e.layer === blank) { $('tilest').hidden = true; $('tilest').textContent = ''; } else tileSt(); });
  const over = {}, overlayLabels = [];
  // Light latitude and longitude lines with labels, drawn locally: a position reference without a basemap.
  const GRID_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800].map(m => m / 60), grid = L.layerGroup();
  map.createPane('graticule').style.zIndex = 250;
  const gridDM = (v, pos, neg) => {
    const minutes = Math.round(Math.abs(v) * 60), d = Math.floor(minutes / 60), m = minutes % 60;
    return d + '°' + String(m).padStart(2, '0') + '′' + (v >= 0 ? pos : neg);
  };
  const gridLabel = (html, cls) => L.divIcon({ className: 'grat-label ' + cls, html: '<span>' + html + '</span>', iconSize: null });
  function drawGrid() {
    grid.clearLayers();
    const view = map.getBounds(), b = view.pad(0.5), size = map.getSize();
    if (!size.x || !size.y) return;
    const pick = px => GRID_STEPS.find(s => s * px >= 90) || GRID_STEPS.at(-1);
    const sLat = pick(size.y / (view.getNorth() - view.getSouth())), sLon = pick(size.x / (view.getEast() - view.getWest()));
    const line = { pane: 'graticule', color: '#6f8f9e', weight: 1, opacity: 0.45, interactive: false };
    // Labels stay clear of the zoom buttons, the layer menu, the scale bar and the credit line.
    const at = ll => map.latLngToContainerPoint(ll), clearY = y => y > 70 && y < size.y - 28, clearX = x => x > 56 && x < size.x - 80;
    const mark = { pane: 'graticule', interactive: false, keyboard: false };
    for (let i = Math.ceil(b.getSouth() / sLat); i * sLat <= b.getNorth() && i * sLat <= 90; i++) {
      const lat = i * sLat;
      L.polyline([[lat, b.getWest()], [lat, b.getEast()]], line).addTo(grid);
      if (lat > view.getSouth() && lat < view.getNorth() && clearY(at([lat, view.getEast()]).y)) L.marker([lat, view.getEast()], { ...mark, icon: gridLabel(gridDM(lat, 'N', 'S'), 'lat') }).addTo(grid);
    }
    for (let i = Math.ceil(b.getWest() / sLon); i * sLon <= b.getEast(); i++) {
      const lon = i * sLon;
      L.polyline([[b.getSouth(), lon], [b.getNorth(), lon]], line).addTo(grid);
      if (lon > view.getWest() && lon < view.getEast() && clearX(at([view.getNorth(), lon]).x)) L.marker([view.getNorth(), lon], { ...mark, icon: gridLabel(gridDM(DSP.wrapLon(lon), 'E', 'W'), 'lon') }).addTo(grid);
    }
  }
  grid.on('add', drawGrid);
  map.on('moveend resize', () => { if (map.hasLayer(grid)) drawGrid(); });
  over[tr('map.graticule')] = grid; overlayLabels.push({ layer: grid, key: 'map.graticule' });
  // Every AIS target's last report received by the playhead. The selected vessel is drawn by its own locator instead.
  const targets = L.layerGroup();
  over[tr('map.aisTargets')] = targets; overlayLabels.push({ layer: targets, key: 'map.aisTargets' }); targets.addTo(map);
  const stationLayer = L.layerGroup();
  over[tr('map.aisStations')] = stationLayer; overlayLabels.push({ layer: stationLayer, key: 'map.aisStations' }); stationLayer.addTo(map);
  const measure = VDRMeasure.onMap({ map, tr: VDRI18n.t, name: () => otherName() });
  // Leaflet opens a collapsed list as soon as the pointer is over it, with the first base map where the button was: the click
  // meant for the button loaded it from the network. Here only the button opens and closes the list, and stays in place.
  const layerControl = L.control.layers(BASES, over, { collapsed: false }).addTo(map);
  layerControl.options.collapsed = true;
  // CSV 中的本船航跡依日期分圖層（可比對歷史航次）
  const history = [];
  function ownHistory() {
    for (const entry of history.splice(0)) {
      map.removeLayer(entry.layer); layerControl.removeLayer(entry.layer);
      overlayLabels.splice(overlayLabels.indexOf(entry), 1);
    }
    if (!S.csv || !ownM || !S.csv.tracks[ownM]) return;
    // A position off the ship's way is only a point: a line to it and back would cross the map.
    const ways = VDRVesselsView.ways(S.csv.tracks[ownM]), wayOf = new Map();
    ways.forEach((way, i) => { for (const r of way) wayOf.set(r, i); });
    const byDay = {};
    // AIS CSV timestamps are integral milliseconds. Reuse the displayed
    // day for each run, leaving pre-epoch dates to the original formatter.
    let lastDay, points;
    for (const r of S.csv.tracks[ownM]) {
      const local = r[0] + tz() * 1000, day = local >= 0 ? Math.floor(local / 86400000) : NaN;
      if (day !== lastDay) {
        lastDay = day;
        points = byDay[fmtDT(r[0]).slice(0, 10)] ||= [];
      }
      points.push(r);
    }
    const winDay = fmtDT(W0).slice(0, 10), colors = ['#c084fc', '#60a5fa', '#f472b6', '#a3e635', '#fb923c'];
    let ci = 0;
    // Each key is exactly ten code units. Default array sort would also
    // turn all of the position arrays into strings on every comparison.
    for (const [day, pts] of Object.entries(byDay).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      const cur = day === winDay, col = cur ? '#ffe066' : colors[ci++ % colors.length], g = L.layerGroup();
      ways.forEach((_, i) => L.polyline(DSP.trackLines(pts.filter((p) => wayOf.get(p) === i).map(here)), { color: col, weight: cur ? 3 : 2, opacity: 0.9, still: true }).addTo(g));
      const marks = L.layerGroup().addTo(g), lists = [pts.filter((p) => wayOf.has(p)), pts.filter((p) => !wayOf.has(p))];
      let marked = '';
      const mark = (/** @type {number} */ most) => {
        const every = lists.map((list) => Math.ceil(list.length / most));
        if (String(every) === marked) return;
        marked = String(every); marks.clearLayers();
        if (most) lists.forEach((list, k) => list.forEach((p, i) => {
          if (i % every[k] === 0) L.circleMarker(here(p), { radius: 2, color: col, weight: 1, still: true }).bindTooltip(() => esc(tr('map.positionTooltip', { time: day + ' ' + fmtDT(p[0]).slice(11), speed: p[3] ?? '—', heading: p[5] ?? '—' })).replace(/\n/g, '<br>')).addTo(marks);
        }));
      };
      const key = cur ? 'map.currentDay' : 'map.otherDay';
      const entry = { layer: g, key, day, mark, color: col };
      g.addTo(map); history.push(entry); overlayLabels.push(entry); layerControl.addOverlay(g, tr(key, { day }));
    }
    markHistory();
  }
  /** The lines hold every position. Points, with their time, are drawn for the days shown and evenly fewer where there are too many. */
  function markHistory() {
    const POINTS = 20000;
    const shown = history.filter((entry) => map.hasLayer(entry.layer));
    for (const entry of history) entry.mark(shown.includes(entry) ? Math.ceil(POINTS / shown.length) : 0);
  }
  map.on('overlayadd overlayremove', (e) => { if (history.some((entry) => entry.layer === e.layer)) markHistory(); });
  ownHistory();
  // The grid follows the basemap (on without one) until the person switches it themselves.
  let gridChosen = false, gridAuto = false;
  map.on('overlayadd overlayremove', e => { if (e.layer === grid && !gridAuto) gridChosen = true; });
  const gridFollowsBase = blankBase => {
    if (gridChosen) return;
    gridAuto = true;
    if (blankBase) grid.addTo(map); else grid.remove();
    gridAuto = false;
    // The list does not look at the map while one of its own choices is handled: with the old tick the next choice would bring the old grid back.
    for (const box of layerControl._layerControlInputs) if (box.layerId === L.stamp(grid)) box.checked = blankBase;
  };
  gridFollowsBase(baseKey === 'blank');
  map.on('baselayerchange', e => gridFollowsBase(e.layer === blank));
  // Scale bar in nautical miles and metres.
  const niceNumber = n => { const p = 10 ** Math.floor(Math.log10(n)), f = n / p; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p; };
  const Scale = L.Control.extend({
    options: { position: 'bottomleft' },
    onAdd(m) {
      const box = L.DomUtil.create('div', 'leaflet-control-scale map-scale');
      this._nm = L.DomUtil.create('div', 'leaflet-control-scale-line', box);
      this._m = L.DomUtil.create('div', 'leaflet-control-scale-line', box);
      m.on('zoomend moveend resize', this._update, this);
      this._update();
      return box;
    },
    onRemove(m) { m.off('zoomend moveend resize', this._update, this); },
    _update() {
      const m = this._map, y = m.getSize().y / 2, max = 110;
      const metres = m.distance(m.containerPointToLatLng([0, y]), m.containerPointToLatLng([max, y]));
      if (!(metres > 0)) return;
      const set = (el, per, unit) => {
        const value = niceNumber(per);
        el.style.width = Math.round(max * value / per) + 'px';
        el.textContent = String(+value.toPrecision(2)) + ' ' + unit;
      };
      set(this._nm, metres / 1852, 'NM');
      if (metres >= 1000) set(this._m, metres / 1000, 'km'); else set(this._m, metres, 'm');
    },
  });
  new Scale().addTo(map);
  // 海圖畫在同一個畫布、壓在航跡下面：開啟圖層時再移到最底層，滑鼠仍能看到圖徵說明。
  const CHART_COLOR = { lights: '#b45309', wrecks: '#374151', depth: '#2b7bb9', channels: '#c026d3', other: '#64748b' };
  function chartTip(layer, p) {
    const label = tr('chart.' + (layer.kind === 'other' ? 'feature' : layer.kind));
    const name = [p.NOBJNM, p.OBJNAM].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' / ');
    const lines = [name ? tr('chart.named', { kind: label, name }) : label];
    if (Number.isFinite(p.VALDCO)) lines.push(tr('chart.contour', { depth: p.VALDCO }));
    if (Number.isFinite(p.VALSOU)) lines.push(tr('chart.sounding', { depth: p.VALSOU }));
    for (const key of ['WATLEV', 'RESTRN', 'NINFOM', 'INFORM']) if (typeof p[key] === 'string') lines.push(p[key]);
    lines.push(tr('chart.dataDate', { date: layer.date || tr('chart.dateUnknown') }));
    return lines.map(esc).join('<br>');
  }
  /** For the lines and areas of a chart: their points are placed when they come into view, until then the corners tell where they lie. */
  const late = /** @type {any} */ ({
    _project() {
      const b = this._bounds;
      this._rings = null;
      this._rawPxBounds = L.bounds(map.latLngToLayerPoint(b.getSouthWest()), map.latLngToLayerPoint(b.getNorthEast())); this._updateBounds();
    },
    _clipPoints() {
      const { min, max } = this._pxBounds, view = this._renderer._bounds, edge = this.options.weight, usual = Object.getPrototypeOf(this);
      if (max.x < view.min.x - edge || min.x > view.max.x + edge || max.y < view.min.y - edge || min.y > view.max.y + edge) { this._parts = []; return; }
      if (!this._rings) usual._project.call(this);
      usual._clipPoints.call(this);
    },
  });
  function drawChart(layer, g) {
    const color = CHART_COLOR[layer.kind] || CHART_COLOR.other, dashed = layer.kind === 'channels' || layer.kind === 'lights';
    // Longitudes are taken nearest to the ship, each part of a feature as a whole.
    const beside = (/** @type {number[][]} */ line) => { const by = line.length ? near(line[0][0], line[0][1])[1] - line[0][1] : 0; return by ? line.map(([lat, lon]) => [lat, lon + by]) : line; };
    for (const f of layer.features) {
      let shape;
      if (layer.geometry === 'point') {
        const opts = { still: true, radius: layer.kind === 'wrecks' ? 4 : 3, color, weight: 1, fillColor: layer.kind === 'lights' ? '#facc15' : color, fillOpacity: 0.9 };
        for (const at of Array.isArray(f.g[0]) ? f.g : [f.g]) L.circleMarker(near(at[0], at[1]), opts).bindTooltip(() => chartTip(layer, f.p)).addTo(g);
        continue;
      }
      if (layer.geometry === 'line') shape = L.polyline(f.g.map(beside), { still: true, color, weight: layer.kind === 'depth' ? 1 : 1.5, opacity: layer.kind === 'depth' ? 0.55 : 0.9, dashArray: dashed ? '6 4' : null });
      else shape = L.polygon(f.g.map(beside), { still: true, color, weight: 1, opacity: 0.8, fillOpacity: 0.04, dashArray: layer.kind === 'channels' ? '6 4' : null });
      Object.assign(shape, late).bindTooltip(() => chartTip(layer, f.p), { sticky: true }).addTo(g);
    }
  }
  // One entry in the layer list for each kind of data, and for each date when a kind is loaded with several.
  /** @type {Map<string, { layer: any, chart: any, text: () => string, shapes: Map<any, any[]> }>} */
  const chartGroups = new Map();
  // Charts lie under the tracks: areas at the bottom, then lines, then points, so that pointing at a light gives its name and not that of the area around it.
  function chartsToBack() {
    const drawn = [...chartGroups.values()].filter((c) => map.hasLayer(c.layer)).flatMap((c) => c.layer.getLayers());
    const rank = (l) => l instanceof L.CircleMarker ? 0 : l instanceof L.Polygon ? 2 : 1;
    for (const r of [0, 1, 2]) for (const l of drawn) if (rank(l) === r) l.bringToBack();
  }
  map.on('overlayadd', (e) => { if ([...chartGroups.values()].some((c) => c.layer === e.layer)) chartsToBack(); });
  /** Draws layers; those they take the place of, from a file chosen again after a change, are taken off. */
  S.addCharts = (layers, replaced = []) => {
    for (const old of replaced) for (const entry of chartGroups.values()) { for (const shape of entry.shapes.get(old) || []) entry.layer.removeLayer(shape); entry.shapes.delete(old); }
    for (const layer of layers) {
      const key = [chartName(layer), layer.date].join('/');
      let entry = chartGroups.get(key);
      if (!entry) {
        const several = () => [...chartGroups.values()].some((c) => c.chart !== layer && chartName(c.chart) === chartName(layer));
        entry = { layer: L.layerGroup(), chart: layer, text: () => esc(tr('chart.layer', { kind: chartName(layer) }) + (several() ? ' ' + (layer.date || tr('chart.dateUnknown')) : '')), shapes: new Map() };
        chartGroups.set(key, entry); overlayLabels.push(entry);
        if (!chartFrames(layer)) entry.layer.addTo(map);
      }
      const before = entry.layer.getLayers().length;
      drawChart(layer, entry.layer);
      entry.shapes.set(layer, entry.layer.getLayers().slice(before));
    }
    for (const [key, entry] of chartGroups) if (!entry.shapes.size) { chartGroups.delete(key); overlayLabels.splice(overlayLabels.indexOf(entry), 1); layerControl.removeLayer(entry.layer); map.removeLayer(entry.layer); }
    for (const entry of chartGroups.values()) { layerControl.removeLayer(entry.layer); layerControl.addOverlay(entry.layer, entry.text()); }
    chartsToBack();
  };
  S.addCharts(S.charts);
  // What is drawn along with the layers: speed vectors and the trail.
  const drawn = $('mapDraw'), picked = name => +(/** @type {any} */ (drawn.querySelector('input[name=' + name + ']:checked'))?.value ?? 0);
  layerControl.getContainer().querySelector('.leaflet-control-layers-list').append(drawn);
  const layerBox = layerControl.getContainer(), layerToggle = layerBox.querySelector('.leaflet-control-layers-toggle');
  const layersOpen = () => layerBox.classList.contains('leaflet-control-layers-expanded');
  function showLayers(open) {
    if (open) layerControl.expand(); else layerControl.collapse();
    layerToggle?.setAttribute('aria-expanded', String(open));
  }
  showLayers(false);
  layerBox.addEventListener('click', e => {
    if (!layerToggle?.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation(); showLayers(!layersOpen());
  }, true);
  layerBox.addEventListener('keydown', e => {
    const button = layerToggle?.contains(e.target);
    if (e.key === 'Escape' && layersOpen()) { showLayers(false); layerToggle?.focus(); } else if (button && e.key === ' ') showLayers(!layersOpen());
    else { if (button && e.key === 'Enter') e.stopPropagation(); return; } // on a link it is a click as well
    e.preventDefault(); e.stopPropagation();
  }, true);
  map.on('click', () => showLayers(false));
  function mapLabels(rebuild = false) {
    if (rebuild) {
      for (const layer of [photo, emap, blank]) layerControl.removeLayer(layer);
      for (const entry of overlayLabels) layerControl.removeLayer(entry.layer);
      layerControl.addBaseLayer(photo, tr('map.photo')).addBaseLayer(emap, tr('map.emap')).addBaseLayer(blank, tr('map.blank'));
      for (const entry of overlayLabels) layerControl.addOverlay(entry.layer, entry.text ? entry.text() : tr(entry.key, { day: entry.day }));
      const previous = credit;
      credit = '<a href="https://maps.nlsc.gov.tw/pro/use_clause.jsp" target="_blank" rel="noopener">' + esc(tr('map.credit')) + '</a>';
      photo.options.attribution = credit; emap.options.attribution = credit;
      if (map.hasLayer(photo) || map.hasLayer(emap)) { map.attributionControl.removeAttribution(previous); map.attributionControl.addAttribution(credit); }
    }
    if (layerToggle) { layerToggle.textContent = tr('map.layers'); layerToggle.title = tr('map.layers'); layerToggle.setAttribute('aria-label', tr('map.layers')); }
    for (const [selector, key] of [['.leaflet-control-zoom-in', 'map.zoomIn'], ['.leaflet-control-zoom-out', 'map.zoomOut']]) {
      const node = $('map').querySelector(selector); if (node) { node.title = tr(key); node.setAttribute('aria-label', tr(key)); }
    }
    measure.labels();
    $('map').dataset.basemap = tr(map.hasLayer(photo) ? 'map.photo' : map.hasLayer(emap) ? 'map.emap' : 'map.blank');
  }
  mapLabels();
  const mapResize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if ($('map').clientWidth && $('map').clientHeight) map.invalidateSize({ animate: false });
  }) : null;
  mapResize?.observe($('map'));
  window.addEventListener('pagehide', () => mapResize?.disconnect());
  const hullLL = (lat, lon, hdg, st) => { const [y, x] = near(lat, lon), scale = DSP.lonScale(lat); return DSP.hullXY(0, 0, hdg, st).map(p => [y + p[1] / DSP.MLAT, x + p[0] / scale]); };
  /** The outline of a hull that lies along her course, as she sent no heading, is dashed. @param {any} poly @param {boolean} byCog */
  function outline(poly, byCog) { if (!!poly.byCog !== byCog) { poly.byCog = byCog; poly.setStyle({ dashArray: byCog ? '5 4' : null }); } }
  const ownPoly = L.polygon([], { color: '#007c80', weight: 3, fillOpacity: 0.45 }).addTo(map);
  const othPoly = L.polygon([], { color: '#e07b00', weight: 2, fillOpacity: 0.35 }).addTo(map);
  // Both sources of the selected vessel stay visible (VDR solid, GateHouse dashed); the one in use is drawn bolder.
  const othTracks = L.layerGroup().addTo(map);
  // A position does not require AIS dimensions. The small symbol is a locator,
  // not a vessel-size model; a missing heading is shown as a dot, not guessed.
  const ownMarker = L.marker([0, 0], { interactive: false, keyboard: false, zIndexOffset: 500,
    icon: L.divIcon({ className: 'ownship-pin', iconSize: [24, 24], iconAnchor: [12, 12],
      html: '<span class="own-dot">●</span>' }) });
  // Speed vectors: from the ship to where it will be after that many minutes at its speed and course over ground.
  // Without either there is none; the heading never stands in for the course.
  const VECTOR_KEY = 'vdrreview:vector', VECTOR = 3;
  let vectorMin = VECTOR;
  try { const kept = localStorage.getItem(VECTOR_KEY); if (['0', '1', '3', '6', '12'].includes(String(kept))) vectorMin = +String(kept); } catch { /* the default */ }
  /** A line with a light edge, to be seen on charts and on aerial pictures. @returns {any} */
  function vectorLine(color, weight) {
    const lines = [['#fff', weight + 2, 0.7], [color, weight, 1]].map(([c, w, opacity]) => L.polyline([], { color: c, weight: w, opacity, interactive: false }));
    return Object.assign(L.layerGroup(lines), { setLatLngs: ll => { for (const line of lines) line.setLatLngs(ll); } });
  }
  const ownVector = vectorLine('#10242f', 2).addTo(map), otherVector = vectorLine('#e07b00', 2).addTo(map);
  function vectorLL(lat, lon, sog, cog) {
    if (!vectorMin || sog == null || cog == null || sog < 0.2) return [];
    const to = VDRTargets.ahead({ lat, lon, sog, cog }, vectorMin * 60000);
    return [[lat, lon], [to.lat, lon + DSP.wrapLon(to.lon - lon)]];
  }
  const pick = (name, value) => { drawn.querySelector('input[name=' + name + '][value="' + value + '"]').checked = true; };
  pick('vector', vectorMin);
  function setVector(minutes) {
    vectorMin = minutes; pick('vector', minutes);
    for (const entry of targetMarks.values()) aimTarget(entry);
    drawMap(tNow());
  }
  drawn.onchange = e => {
    if (e.target.name === 'ghost') { lastGhostKey = ''; drawMap(tNow()); return; }
    setVector(+e.target.value);
    try { localStorage.setItem(VECTOR_KEY, e.target.value); } catch { /* kept for this page only */ }
  };
  // Restoring the layout also restores these two.
  drawn.resetDefault = () => {
    try { localStorage.removeItem(VECTOR_KEY); } catch { /* nothing was kept */ }
    pick('ghost', 20); lastGhostKey = '';
    setVector(VECTOR);
  };
  const ghosts = L.layerGroup().addTo(map), trail = L.polyline([], { color: '#00e0e0', weight: 2, dashArray: '4 4' }).addTo(map);
  const ownLine = L.polyline([], { color: '#007c80', weight: fleet ? 3 : 1, opacity: fleet ? 0.9 : 0.5 }).addTo(map);
  /** The lines of a track. Without a recording there is none over a long silence. @param {any[][]} way */
  const linesOf = way => (fleet ? fleet.pieces(way) : [way]).flatMap(part => DSP.trackLines(part.map(here)));
  function refreshOwnLine() {
    const points = own.filter(r => r[0] >= reviewStart() && r[0] <= reviewEnd());
    ownLine.setLatLngs(fleet ? VDRVesselsView.ways(points).flatMap(linesOf) : linesOf(points));   // two ships may have her number
  }
  refreshOwnLine();
  function drawOtherStatic() {
    othPoly.setLatLngs([]); othPoly.unbindTooltip(); othTracks.clearLayers();
    if (!osel.value) return;
    othPoly.bindTooltip(() => esc(names[osel.value] || osel.value) + ($('fixed').checked ? esc(tr('map.fixedMedian')) : ''));
    for (const [source, key, dashArray] of [['vdr', 'aisVdr', null], ['gatehouse', 'aisGatehouse', '6 6']]) {
      const arr = aisSources[source][osel.value], inUse = arr === otherTrack();
      // Two ships with one MMSI get a line each, and a wrong position none.
      for (const way of arr ? VDRVesselsView.ways(arr) : []) if (way.length > 1) L.polyline(linesOf(way), { color: '#e07b00', weight: inUse ? 3 : 2, opacity: inUse ? 0.95 : 0.6, dashArray: fleet ? null : dashArray })
        .bindTooltip(() => esc(tr(key))).addTo(othTracks);
    }
  }
  let lastGhostKey = '', trailEnd = 0;
  // ---- AIS targets ----
  /** @type {Map<string, { marker: any, vector: any, row: number[] | null, faded: boolean, shown: boolean, hull?: any, ll?: [number, number], h?: number | null, key?: string }>} */
  const targetMarks = new Map();
  let targetList = [], targetFrom = null, lastTargetMs = 0;
  const targetTrack = (m) => VDRVesselsView.aisTrack(aisSources, m, $('aisSource').value);
  const headingOf = (row) => fleet ? VDRVesselsView.pointing(row) : row[5] ?? row[4] ?? null;
  const entryHeading = (entry) => fleet ? entry.h : headingOf(entry.row);
  const targetName = (m) => tr(fleet ? 'map.stationTip' : 'map.targetLabel', { name: names[m] || tr('unknownVessel'), mmsi: m });
  const fmtNum = (v, digits = 0) => v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(digits);
  /** A ship symbol on its heading, or a dot without one. Narrower than the glyph: an even triangle looks the same every 120°. */
  function aim(symbol, h) {
    symbol.textContent = h == null ? '●' : '▲'; symbol.style.transform = h == null ? '' : 'rotate(' + h + 'deg) scale(.6,1.2)';
  }
  function pin(el, h, faded) {
    const symbol = el?.firstElementChild;
    if (!symbol) return;
    aim(symbol, h);
    el.classList.toggle('stale', faded);
  }
  function targetTip(m) {
    const entry = targetMarks.get(m), row = entry?.row;
    if (!row) return '';
    const track = targetTrack(m), source = track && track === aisSources.vdr[m] ? 'aisVdr' : 'aisGatehouse';
    return esc(tr('map.targetTip', { name: names[m] || tr('unknownVessel'), mmsi: m, time: fmtDT(row[0]).slice(11, 19),
      age: VDRViewUtil.apart(Math.max(0, lastTargetMs - row[0]), tr), source: tr(source),
      sog: fmtNum(row[3], 1), cog: fmtNum(row[4]), hdg: fmtNum(row[5]) }) + '\n' + tr(fleet && !own.length ? 'map.clickOwn' : 'map.clickOther')).replace(/\n/g, '<br>');
  }
  function makeTarget(m) {
    // No stop for Tab: a busy port has hundreds, between the map and the transcript. The table of the AIS targets has a button for each ship.
    const marker = L.marker([0, 0], { keyboard: false, riseOnHover: true,
      icon: L.divIcon({ className: 'ais-pin', iconSize: [16, 16], iconAnchor: [8, 8], html: '<span>●</span>' }) });
    marker.bindTooltip(() => targetTip(m), { direction: 'top', offset: [0, -8] });
    marker.on('click', () => chooseOther(m));
    marker.on('add', () => {
      const entry = targetMarks.get(m), el = marker.getElement();
      if (!entry?.row || !el) return;
      el.dataset.mmsi = m; el.setAttribute('aria-label', targetName(m));
      pin(el, entryHeading(entry), entry.faded);
    });
    return marker;
  }
  /** Its vector starts where its marker is; a target not heard for a while has none. */
  function aimTarget(entry) {
    const row = entry.row;
    entry.vector.setLatLngs(row && !entry.faded ? vectorLL(...(entry.ll || here(row)), row[3], row[4]) : []);
  }
  const takeOff = (entry) => { for (const layer of [entry.marker, entry.vector, entry.hull]) if (layer) targets.removeLayer(layer); entry.shown = false; };
  /** Pixels a hull must have in length to be drawn to scale. */
  const HULL_PX = 14;
  function makeHull(m) {
    const hull = L.polygon([], { color: '#334155', weight: 1, fillOpacity: 0.25 });
    return hull.bindTooltip(() => targetTip(m), { sticky: true }).on('click', () => chooseOther(m));
  }
  /** Without a recording: the ships in view, each on her way between two reports, with the shape of her hull once it is large enough to be seen. @param {VDRFleet} fleet @param {number} ms */
  function drawFleet(fleet, ms) {
    const view = map.getBounds().pad(0.15), zoom = map.getZoom(), scale = 256 * 2 ** zoom / 360 / DSP.lonScale(map.getCenter().lat);   // pixels in a metre
    for (const m of targetList) {
      const track = m === osel.value ? null : targetTrack(m), at = track && fleet.shipAt(track, ms), ll = at && near(at.lat, at.lon);
      let entry = targetMarks.get(m);
      if (!ll || !view.contains(ll)) { if (entry?.shown) takeOff(entry); continue; }
      if (!entry) targetMarks.set(m, entry = { marker: makeTarget(m), vector: vectorLine('#33434c', 1), hull: makeHull(m), row: null, faded: false, shown: false });
      const { row, faded, heading: h } = at, spot = map.latLngToLayerPoint(ll), key = [spot.x, spot.y, zoom, Math.round(h ?? -1), Math.round(at.hull ?? -1), at.byCog, faded].join();
      entry.row = row;
      if (entry.shown && entry.key === key) continue;
      Object.assign(entry, { faded, h, ll, key });
      entry.marker.setLatLng(ll);
      aimTarget(entry);
      const size = at.hull == null ? null : fleet.sizeOf(m);
      outline(entry.hull, at.byCog);
      entry.hull.setLatLngs(size && at.hull != null && (size.A + size.B) * scale >= HULL_PX ? hullLL(at.lat, at.lon, at.hull, size) : []);
      if (!entry.shown) { entry.shown = true; for (const l of [entry.hull, entry.vector, entry.marker]) l.addTo(targets); } else pin(entry.marker.getElement(), h, faded);
    }
  }
  let moving = false;   // the map is being moved along with the own ship: what is on it follows by itself
  if (fleet) map.on('moveend', () => { if (!moving) drawTargets(lastTargetMs); });
  function drawTargets(ms) {
    lastTargetMs = ms;
    if (targetFrom?.[0] !== aisSources.vdr || targetFrom?.[1] !== aisSources.gatehouse) {
      // The window or the AIS source changed: start again from the vessels the sources now hold.
      targetFrom = [aisSources.vdr, aisSources.gatehouse];
      targetList = [...new Set([...Object.keys(aisSources.vdr), ...Object.keys(aisSources.gatehouse)])];
      for (const [m, entry] of targetMarks) if (!targetList.includes(m)) { takeOff(entry); targetMarks.delete(m); }
    }
    if (!map.hasLayer(targets)) return;
    if (fleet) { drawFleet(fleet, ms); return; }
    for (const m of targetList) {
      const track = m === osel.value ? null : targetTrack(m), at = track ? VDRVesselsView.targetAt(track, ms) : null;
      let entry = targetMarks.get(m);
      if (!at) { if (entry?.shown) takeOff(entry); continue; }
      if (!entry) targetMarks.set(m, entry = { marker: makeTarget(m), vector: vectorLine('#33434c', 1), row: null, faded: false, shown: false });
      if (entry.row === at.row && entry.faded === at.faded && entry.shown) continue;
      const moved = entry.row !== at.row;
      entry.row = at.row; entry.faded = at.faded;
      if (moved) entry.marker.setLatLng(here(at.row));
      aimTarget(entry);
      if (!entry.shown) { entry.shown = true; entry.vector.addTo(targets); entry.marker.addTo(targets); } else pin(entry.marker.getElement(), headingOf(at.row), at.faded);
    }
  }
  // ---- Aids to navigation (type 21), base stations (type 4) and search and rescue aircraft (type 9) ----
  const STATION_SHAPES = { aid: 'M8 1.5 14.5 8 8 14.5 1.5 8Z', base: 'M3 3h10v10H3Z', sar: 'M8 1.5v13M1.5 7.5h13M5 14h6' };
  /** @type {{ kind: string, mmsi: string, one: any, marker: any, row: any[] | null, faded: boolean, shown: boolean }[]} */
  const stationMarks = Object.entries(stations || {}).flatMap(([kind, all]) => Object.entries(/** @type {any} */ (all)).map(([mmsi, one]) => {
    const marker = L.marker([0, 0], { keyboard: false, zIndexOffset: -300,
      icon: L.divIcon({ className: 'ais-station ' + kind + (one.virtual ? ' virtual' : ''), iconSize: [16, 16], iconAnchor: [8, 8],
        html: '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="halo" d="' + STATION_SHAPES[kind] + '"/><path d="' + STATION_SHAPES[kind] + '"/></svg>' }) });
    const entry = { kind, mmsi, one, marker, row: null, faded: false, shown: false };
    marker.bindTooltip(() => stationTip(entry), { direction: 'top', offset: [0, -8] });
    marker.on('add', () => dressStation(entry));
    return entry;
  }));
  const stationName = (e) => e.kind === 'aid' ? e.one.name || tr('map.station.aid') : tr('map.station.' + e.kind);
  // Types 9 to 19 are the marks as fixed beacons and 20 to 30 the same marks afloat (ITU-R M.1371).
  const aidType = (n) => n == null ? '' : n >= 9 && n <= 30 ? tr(n < 20 ? 'aton.beacon' : 'aton.floating', { mark: tr('aton.mark.m' + (n - 9) % 11) }) : tr('aton.type.t' + n);
  function stationTip(e) {
    if (!e.row) return '';
    const lines = [tr('map.stationTip', { name: stationName(e), mmsi: e.mmsi })];
    if (e.kind === 'aid') lines.push([aidType(e.one.type), e.one.virtual && tr('aton.virtual'), e.row[3] && tr('aton.offPosition')].filter(Boolean).join(tr('conn.sep')));
    if (e.kind === 'sar') lines.push(tr('map.stationMotion', { altitude: fmtNum(e.row[3]), sog: fmtNum(e.row[4]), cog: fmtNum(e.row[5]) }));
    lines.push(tr('map.stationReport', { time: fmtDT(e.row[0]).slice(11, 19), age: VDRViewUtil.apart(Math.max(0, lastTargetMs - e.row[0]), tr) }));
    return lines.filter(Boolean).map(esc).join('<br>');
  }
  function dressStation(e) {
    const el = e.marker.getElement();
    if (!el || !e.row) return;
    el.dataset.mmsi = e.mmsi; el.setAttribute('role', 'img'); el.setAttribute('aria-label', tr('map.stationTip', { name: stationName(e), mmsi: e.mmsi }));
    el.classList.toggle('stale', e.faded); el.classList.toggle('off', e.kind === 'aid' && e.row[3] === true);
  }
  function drawStations(ms) {
    if (!map.hasLayer(stationLayer)) return;
    for (const e of stationMarks) {
      const at = e.kind === 'sar' ? VDRVesselsView.targetAt(e.one.track, ms)
        : VDRVesselsView.targetAt(e.one.track, ms, VDRVesselsView.STATION_FADE_MS, VDRVesselsView.STATION_HIDE_MS);
      if (!at) { if (e.shown) { stationLayer.removeLayer(e.marker); e.shown = false; } continue; }
      if (e.row === at.row && e.faded === at.faded && e.shown) continue;
      e.row = at.row; e.faded = at.faded;
      e.marker.setLatLng(here(at.row));
      if (!e.shown) { e.shown = true; e.marker.addTo(stationLayer); } else dressStation(e);
    }
  }
  // ---- The selected vessel: a locator like the own ship's, a name label, and a hint at the map edge when it is off screen ----
  const otherMarker = L.marker([0, 0], { interactive: false, keyboard: false, zIndexOffset: 400,
    icon: L.divIcon({ className: 'other-pin', iconSize: [22, 22], iconAnchor: [11, 11], html: '<span>●</span>' }) });
  otherMarker.bindTooltip('', { permanent: true, direction: 'right', offset: [10, 0], className: 'other-label' });
  // The name stands where it is inside the map and does not cover the own ship: on the right, else above, below or on the left (#240).
  // It stays on a side as long as that side will do.
  const SIDES = { right: [1, 0], top: [0, -1], bottom: [0, 1], left: [-1, 0] };
  let nameSize = /** @type {{ w: number, h: number } | null} */ (null);   // measured once for a name
  function sideOfName(at, own, size) {
    const tip = otherMarker.getTooltip();
    if (!nameSize) {
      const el = tip?.getElement();
      if (!el?.offsetWidth) return;
      nameSize = { w: el.offsetWidth, h: el.offsetHeight };
    }
    const { w, h } = nameSize, now = tip.options.direction;
    const box = side => { const [a, b] = SIDES[side], x = at.x + a * (10 + w / 2), y = at.y + b * (10 + h / 2); return { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 }; };
    const fits = [now, ...Object.keys(SIDES)].filter(side => { const r = box(side); return r.left >= 0 && r.right <= size.x && r.top >= 0 && r.bottom <= size.y; });
    const side = fits.find(s => { const r = box(s); return !own || own.x < r.left - 12 || own.x > r.right + 12 || own.y < r.top - 12 || own.y > r.bottom + 12; }) || fits[0] || 'right';
    if (side === now) return;
    tip.options.direction = side; tip.options.offset = L.point(SIDES[side][0] * 10, SIDES[side][1] * 10); tip.update();
  }
  otherMarker.on('add', () => pin(otherMarker.getElement(), otherShown?.h ?? null, !!otherShown?.faded));
  /** The label with that name, while the ship is on the map. */
  const otherName = () => map.hasLayer(otherMarker) && otherMarker.getTooltip()?.getElement() || null;
  /** @type {{ ll: number[], h: number | null, faded: boolean, own: number[] | null } | null} */
  let otherShown = null;
  const fmtDistance = (m) => m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';
  let otherSpot = /** @type {any} */ (null);   // the pixel the marker was last put on; its label is measured whenever it is put somewhere
  function drawOther(ms, s, own) {
    const fixedOrModel = s?.[5], at = !fixedOrModel && otherTrack() ? VDRVesselsView.targetAt(otherTrack(), ms) : null;
    const next = fixedOrModel ? { ll: near(fixedOrModel[0], fixedOrModel[1]), h: fixedOrModel[5] ?? null, faded: !!fixedOrModel[3], own }
      : at ? { ll: here(at.row), h: headingOf(at.row), faded: at.faded, own } : null;
    otherShown = osel.value ? next : null;
    // The vector takes the speed and course last reported, also where the position is interpolated between reports.
    const said = otherShown && !otherShown.faded && otherTrack() ? VDRVesselsView.targetAt(otherTrack(), ms)?.row : null;
    otherVector.setLatLngs(said ? vectorLL(otherShown.ll[0], otherShown.ll[1], said[3], said[4]) : []);
    if (!otherShown) { if (map.hasLayer(otherMarker)) map.removeLayer(otherMarker); otherSpot = null; updateOtherHint(); return; }
    const spot = map.latLngToLayerPoint(otherShown.ll);
    if (!otherSpot || !spot.equals(otherSpot)) { otherSpot = spot; otherMarker.setLatLng(otherShown.ll); }
    const label = esc(names[osel.value] || osel.value);   // the map library writes it as markup
    if (otherMarker.getTooltip()?.getContent() !== label) { otherMarker.setTooltipContent(label); nameSize = null; }
    if (!map.hasLayer(otherMarker)) otherMarker.addTo(map); else pin(otherMarker.getElement(), otherShown.h, otherShown.faded);
    updateOtherHint();
  }
  let hintKey = '', hintSize = { letters: 0, width: 0 };   // measured again only when the text gets longer or shorter
  // Where the map lies in its panel, kept until something there changes size: asking at every step makes the browser lay out the page there and then.
  let corner = /** @type {{ x: number, y: number } | null} */ (null);
  const cornerWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { corner = null; }) : null;
  for (const el of [$('map'), $('map').parentElement]) if (el) cornerWatch?.observe(el);
  function updateOtherHint() {
    const btn = $('otherHint');
    if (!btn) return;
    const o = otherShown, size = map.getSize();
    const spot = o && size.x && size.y ? map.latLngToContainerPoint(o.ll) : null, pt = o?.own ? spot : null;
    if (spot) sideOfName(spot, o.own ? map.latLngToContainerPoint(o.own) : null, size);
    if (!pt || (pt.x >= 0 && pt.x <= size.x && pt.y >= 0 && pt.y <= size.y)) { if (!btn.hidden) { btn.hidden = true; btn.title = ''; btn.removeAttribute('aria-label'); } hintKey = ''; return; }
    const name = names[osel.value] || osel.value, metres = map.distance(o.own, o.ll);
    const distance = fmtDistance(metres) + ' · ' + (metres / 1852).toFixed(metres < 18520 ? 1 : 0) + ' NM';
    // Pointing from the map centre to the vessel; the hint sits on the edge it lies beyond, clear of the map controls.
    const cx = size.x / 2, cy = size.y / 2, dx = pt.x - cx, dy = pt.y - cy, angle = Math.atan2(dx, -dy) * 180 / Math.PI;
    const k = Math.min((cx - 70) / Math.max(1e-9, Math.abs(dx)), (cy - 52) / Math.max(1e-9, Math.abs(dy)), 1);
    const mapEl = $('map');
    if (!corner || !cornerWatch) corner = { x: mapEl.offsetLeft, y: mapEl.offsetTop };
    const words = name + ' ' + distance;
    if (btn.hidden || hintSize.letters !== words.length) {
      $('otherHintText').textContent = words; btn.hidden = false;
      hintSize = { letters: words.length, width: btn.offsetWidth };
    }
    const room = Math.max(0, cx - hintSize.width / 2 - 6);   // the hint stays inside the map
    const x = corner.x + cx + Math.max(-room, Math.min(room, dx * Math.max(0, k))), y = corner.y + cy + dy * Math.max(0, k);
    const key = [name, distance, Math.round(angle / 5), Math.round(x), Math.round(y)].join('|');
    if (key === hintKey) return;
    hintKey = key;
    $('otherHintText').textContent = words;
    btn.querySelector('.edge-arrow').style.transform = 'rotate(' + Math.round(angle) + 'deg)';
    const hint = tr('map.otherOffHint', { name, distance });
    btn.title = hint; btn.setAttribute('aria-label', hint);
    btn.style.left = Math.round(x) + 'px'; btn.style.top = Math.round(y) + 'px';
  }
  map.on('move zoomend resize', updateOtherHint);
  map.on('zoomend', () => { if (otherShown && map.hasLayer(otherMarker)) otherMarker.setLatLng(otherShown.ll); });   // a pixel before is several now
  // "Go there" from the map status: a seek like any other; the focus moves to the map, as the status then hides.
  $('mapstatus')?.addEventListener('click', e => {
    const b = /** @type {any} */ (e.target).closest?.('[data-jump]');
    if (!b) return;
    seekReport(+b.dataset.jump); drawMap(tNow()); $('map').focus();
  });
  $('otherHint')?.addEventListener('click', () => {
    const o = otherShown;
    if (!o?.own) return;
    stopFollowing();
    map.fitBounds(L.latLngBounds([o.own, o.ll]), { padding: [48, 48], maxZoom: 16, animate: false });
  });
  // Moving the map by hand (drag, or arrow keys on the map) stops following; 「回到本船」 brings it back.
  function showBackToShip() { $('backToShip').hidden = $('follow').checked || $('map').dataset.navState !== 'position'; }
  function stopFollowing() { if ($('follow').checked) { $('follow').checked = false; showBackToShip(); } }
  map.on('dragstart', stopFollowing);
  $('map').addEventListener('keydown', e => { if (e.target === $('map') && /^Arrow/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey) stopFollowing(); });
  $('follow').addEventListener('change', () => { if ($('follow').checked) drawMap(tNow()); else showBackToShip(); });
  $('backToShip').onclick = () => { $('follow').checked = true; drawMap(tNow()); };
  // Without a position at the playhead: when the next one arrives (in the review window), with a button to go
  // there (#75). The text changes only when that next position does, so the status is not announced every second.
  function nextFixAt(ms) {
    const at = own[VDRViewUtil.upTo(own, ms)]?.[0];
    return at != null && at <= reviewEnd() ? at : null;
  }
  function statusHTML(next) {
    if (!own.length) return esc(tr('map.noTrack'));
    if (next == null) return esc(tr('map.missingNow'));
    return esc(tr('map.nextFix', { time: fmtDT(next) })) + ' <button type="button" class="linkbtn" data-jump="' + next + '">' + esc(tr('radar.jumpFirst')) + '</button>';
  }
  // Leaflet reports a finished move even when the ship is still on the same pixel, and everything on the map is then placed again.
  function follow(place) {
    const at = map.latLngToContainerPoint(place), size = map.getSize();
    if (Math.trunc(at.x - size.x / 2) || Math.trunc(at.y - size.y / 2)) map.panTo(place, { animate: false });
  }
  function drawMap(t) {
    const ms = queryMs(t), s = hAt(t), p = ownAt(ms), od = dims('o'), td = dims('t'), box = $('map'), status = $('mapstatus');
    // Of a ship that sends no heading the way her hull lies is not known while she is slow: then there is none to draw.
    const mine = s && od && s[3] != null ? od : null, theirs = s?.[5] && td && s[5][2] != null ? td : null;
    outline(ownPoly, !!(fleet && p?.[5])); outline(othPoly, !!(theirs && s[5][4]));
    if (fleet && p && $('follow').checked) { moving = true; follow(near(p[0], p[1])); moving = false; }   // first, as only the ships in view are drawn
    drawTargets(ms);
    drawStations(ms);
    box.dataset.navState = p ? 'position' : 'missing';
    if (status) {
      const estimated = p?.[2] && p[2][0] !== ms, quiet = !!p || !!fleet && !own.length;
      // A real status message is announced; the interpolation badge is not, since it changes many times a second.
      status.hidden = quiet;
      const next = !quiet && own.length ? nextFixAt(ms) : null, key = quiet ? '' : String(next ?? own.length);
      if (status.dataset.key !== key) { status.dataset.key = key; status.innerHTML = quiet ? '' : statusHTML(next); }
      $('mapInterp').hidden = !estimated && !fleet;
      box.dataset.interpolated = String(!!estimated);
    }
    showBackToShip();
    if (!p) {
      if (map.hasLayer(ownMarker)) map.removeLayer(ownMarker);
      delete box.dataset.shipLat; delete box.dataset.shipLon;
      ownPoly.setLatLngs([]); othPoly.setLatLngs(fleet && theirs ? hullLL(s[5][0], s[5][1], s[5][2], theirs) : []); ownVector.setLatLngs([]); ghosts.clearLayers(); trail.setLatLngs([]); lastGhostKey = '';
      drawOther(ms, s, null);
      return s;
    }
    const place = near(p[0], p[1]);
    ownMarker.setLatLng(place); if (!map.hasLayer(ownMarker)) ownMarker.addTo(map);
    const h = ownPoints(t, s), symbol = ownMarker.getElement()?.firstElementChild;
    if (symbol) aim(symbol, h);
    if (fleet) ownMarker.getElement()?.classList.toggle('stale', p[3]);
    const motion = vectorMin ? ownMotion(t) : null;
    ownVector.setLatLngs(motion ? vectorLL(place[0], place[1], motion.sog, motion.cog) : []);
    box.dataset.shipLat = String(p[0]); box.dataset.shipLon = String(p[1]);
    ownPoly.setLatLngs(mine ? hullLL(s[1], s[2], s[3], mine) : []);
    othPoly.setLatLngs(theirs ? hullLL(s[5][0], s[5][1], s[5][2], theirs) : []);
    const gi = picked('ghost'), key = gi + ':' + Math.floor(t / (gi || 1));
    if (key !== lastGhostKey || t < trailEnd) {   // also after going back within one step
      lastGhostKey = key; ghosts.clearLayers(); const tr = [], H = samples();
      let lo = 0, hi = H.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (H[m][0] < t - 900) lo = m + 1; else hi = m; }
      for (let i = lo; i < H.length && H[i][0] <= t; i++) {
        const r = H[i];
        if (r[1] == null) continue;
        if (!fleet) tr.push(here(r));   // else her whole track is drawn, in the pieces that are known
        if (od && r[3] != null && gi && r[0] >= t - 600 && r[0] % gi === 0) L.polygon(hullLL(r[1], r[2], r[3], od), { color: '#7fd6d6', weight: 1, fill: false, opacity: 0.8, dashArray: r[6] ? '5 4' : undefined }).addTo(ghosts);
      }
      trail.setLatLngs(DSP.trackLines(tr)); trailEnd = t;
    }
    if ($('follow').checked) follow(place);
    drawOther(ms, s, place);
    return s;
  }
  /** The way the symbol of the own ship points. @param {number} t @param {any[] | null} s */
  function ownPoints(t, s) { return fleet ? ownAt(queryMs(t))?.[4] ?? null : s ? s[3] : ownHdgAt(t); }
  // After a language change: a missing position keeps its message in the new language.
  function refreshStatus() {
    const mapStatus = $('mapstatus');
    if (mapStatus && $('map').dataset.navState === 'missing') { mapStatus.dataset.key = ''; drawMap(tNow()); }
    hintKey = ''; updateOtherHint();
    for (const e of stationMarks) dressStation(e);
    for (const [m, entry] of targetMarks) entry.marker.getElement()?.setAttribute('aria-label', targetName(m));
  }
  // ---- The map as a picture for a report ----
  /** Where an element lies on the map. @param {Element} el */
  const lie = el => { const r = el.getBoundingClientRect(), box = $('map'), b = box.getBoundingClientRect(); return { x: r.left - b.left - box.clientLeft, y: r.top - b.top - box.clientTop, w: r.width, h: r.height }; };
  /** Words of the page as they are set there, in the colours of the day. @param {any} el @param {string} color @param {string} [edge] @param {'top' | 'bottom'} [open] */
  const wordsOf = (el, color, edge, open) => {
    const { paddingLeft, borderLeftWidth, fontWeight, fontSize, fontFamily, lineHeight } = el.ownerDocument.defaultView.getComputedStyle(el);
    return { ...lie(el), pad: parseFloat(paddingLeft) + parseFloat(borderLeftWidth), font: [fontWeight, fontSize, fontFamily].join(' '), lines: el.innerText.split('\n'), step: parseFloat(lineHeight) || parseFloat(fontSize) * 1.5, color, edge, open };
  };
  /** A tile of the basemap once more, now one that may go into a file: the browser still has it. Null where it cannot be had. @param {string} src @returns {Promise<HTMLImageElement | null>} */
  const tileAgain = src => new Promise(done => {
    const image = new Image();
    image.crossOrigin = 'anonymous'; image.onload = () => done(image); image.onerror = () => done(null); setTimeout(() => done(null), 10000);
    image.src = src;
  });
  /** What the map shows at this moment, at least two pixels to one of the page: the legend above, and below what the other saved pictures have there. The buttons stay out. */
  async function savePicture() {
    if (map._animatingZoom) await new Promise(done => map.once('zoomend', done));
    const t = tNow(), s = drawMap(t), size = map.getSize();
    if (!size.x || !size.y) return;
    const every = (/** @type {Element} */ el, /** @type {string} */ what) => /** @type {any[]} */ ([...el.querySelectorAll(what)]);
    const at = ll => { const { x, y } = map.latLngToContainerPoint(ll); return { x, y }; }, seen = p => p.x > -20 && p.y > -20 && p.x < size.x + 20 && p.y < size.y + 20;
    const tiles = every(map.getPane('tilePane'), '.leaflet-tile-container').sort((a, b) => b.style.zIndex - a.style.zIndex).flatMap((level, i) => every(level, i ? 'img.leaflet-tile-loaded' : 'img.leaflet-tile'))
      .map(img => ({ ...lie(img), src: img.src, failed: img.complete && !img.naturalWidth })).filter(r => r.x < size.x && r.y < size.y && r.x + r.w > 0 && r.y + r.h > 0);
    const beacons = !map.hasLayer(stationLayer) ? [] : stationMarks.filter(e => e.shown).map(e => ({ ...at(e.marker.getLatLng()), path: STATION_SHAPES[e.kind],
      color: e.kind !== 'aid' ? '#334155' : e.row?.[3] === true ? '#c81e1e' : '#86198f', dashed: !!e.one.virtual, faded: e.faded })).filter(seen);
    const ships = !map.hasLayer(targets) ? [] : [...targetMarks.values()].filter(e => e.shown && e.row)
      .map(e => ({ ...at(e.marker.getLatLng()), size: 13, color: '#334155', heading: entryHeading(e), faded: e.faded })).filter(seen).sort((a, b) => a.y - b.y);
    const otherPin = otherShown && map.hasLayer(otherMarker) ? [{ ...at(otherShown.ll), size: 21, color: '#c25e00', heading: otherShown.h, faded: otherShown.faded }].filter(seen) : [];
    const ownPin = map.hasLayer(ownMarker) ? [{ ...at(ownMarker.getLatLng()), size: 24, color: '#007c80', heading: ownPoints(t, s), faded: false }].filter(seen) : [];
    const words = [], label = otherName(), ruler = measure.label();
    if (label) words.push(wordsOf(label, '#8a4300', '#e07b00'));
    if (ruler) words.push(wordsOf(ruler, '#a3126b', '#a3126b'));
    every($('map'), '.map-scale .leaflet-control-scale-line').forEach((el, i) => words.push(wordsOf(el, '#243b47', '#243b47', i ? 'bottom' : 'top')));

    // The legend names what is in the picture and nothing else: a line by the box around what is left of it on the map.
    const ratio = Math.max(2, window.devicePixelRatio || 1), picture = document.createElement('canvas'), g = /** @type {CanvasRenderingContext2D} */ (picture.getContext('2d')), wide = Math.round(size.x * ratio);
    const view = L.bounds(map.containerPointToLayerPoint([0, 0]), map.containerPointToLayerPoint(size)), shown = [];
    const inView = (/** @type {any} */ l) => l.getLayers ? map.hasLayer(l) && l.getLayers().some(inView) : l._parts ? l._parts.some(part => L.bounds(part).intersects(view)) : l._pxBounds?.intersects(view);
    const sign = paint => (/** @type {number} */ x, /** @type {number} */ y) => { g.save(); g.translate(x, y); g.scale(ratio, ratio); paint(); g.restore(); };
    if (ownPin.length || inView(ownLine)) shown.push({ name: VDRI18n.t('ui.ownVessel'), color: '#007c80' });
    if (otherPin.length || inView(othTracks)) shown.push({ name: VDRI18n.t('ui.otherVessel') + ' ' + (names[osel.value] || osel.value) + ($('fixed').checked ? tr('map.fixedMedian') : '') + ' · ' + tr(otherTrack() === aisSources.gatehouse[osel.value] ? 'aisGatehouse' : 'aisVdr'), color: '#e07b00' });
    if (ships.length) shown.push({ name: tr(fleet ? 'map.aisTargets' : 'map.savedTargets'), color: '#334155', sign: sign(() => VDRMapPicture.pin(g, { x: 0, y: 0, size: 13, color: '#334155', heading: 0 })) });
    if (beacons.length) shown.push({ name: tr('map.aisStations'), color: '#86198f', sign: sign(() => VDRMapPicture.station(g, { x: 0, y: 0, path: STATION_SHAPES.aid, color: '#86198f' })) });
    for (const { layer, day, color } of history) if (inView(layer)) shown.push({ name: VDRI18n.t('ui.ownVessel') + ' ' + day + ' · ' + tr('aisGatehouse'), color });
    for (const { layer, chart } of chartGroups.values()) if (inView(layer)) shown.push({ name: tr('chart.layer', { kind: chartName(chart) }) + (chart.date ? ' ' + chart.date : ''), color: CHART_COLOR[chart.kind] || CHART_COLOR.other });
    const dashed = [ownPoly, othPoly, ...ghosts.getLayers(), ...(map.hasLayer(targets) ? [...targetMarks.values()].filter(e => e.shown && e.hull).map(e => e.hull) : [])].some(p => p.options.dashArray && inView(p));
    const legend = VDRRadarView.legend(g, wide, ratio, shown), head = shown.length ? legend.height : 0, onMap = () => g.setTransform(ratio, 0, 0, ratio, 0, head);
    picture.width = wide; picture.height = Math.round(head + size.y * ratio);
    onMap();
    VDRMapPicture.draw(g, { size, origin: map.layerPointToContainerPoint([0, 0]), canvases: [map._paneRenderers.graticule, map.options.renderer].filter(Boolean),
      labels: every(map.getPane('graticule'), '.grat-label span').map(el => wordsOf(el, '#4d6b79')), stations: beacons, pins: [...ships, ...otherPin, ...ownPin], words: words.filter(w => w.x < size.x && w.y < size.y && w.x + w.w > 0 && w.y + w.h > 0) });
    g.resetTransform(); legend.draw();
    // From here on the map may move: all that depends on it has been drawn or noted.
    const { navState, interpolated } = $('map').dataset, title = VDRI18n.t('layout.map'), time = fmtDT(queryMs(t)), about = fleet ? fleet.name() : NAME;
    // The picture is looked at without the page: it says itself when it shows no other ships because there are none in the recording or because they are switched off.
    const none = !Object.keys(aisSources.vdr).length && !Object.keys(aisSources.gatehouse).length;
    const state = [fleet ? tr('map.savedBetween') : navState !== 'position' ? tr('map.missingNow') : interpolated === 'true' ? tr('map.savedBetween') : '', none ? tr('map.noAis') : map.hasLayer(targets) ? '' : tr('map.savedHidden'), dashed ? tr('map.savedByCog') : ''].filter(Boolean).join(' · ');
    const images = await Promise.all(tiles.map(async tile => ({ ...tile, image: tile.failed ? null : await tileAgain(tile.src) }))), lost = images.filter(tile => !tile.image).length;
    onMap(); VDRMapPicture.ground(g, size, images); g.resetTransform();
    g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, picture.width, picture.height);
    const blob = await VDRRadarView.captioned(picture, picture.width, picture.height, [title + ' · ' + about,
      time.slice(0, 21) + ' (UTC' + (tz() >= 0 ? '+' : '') + tz() / 3600 + ')' + (state && ' · ' + state),
      [lost < images.length ? tr('map.credit') : '', lost && lost < images.length ? tr('map.partial') : '', VDRI18n.t('app.title') + ' v' + BUILD_INFO.version].filter(Boolean).join(' · ')], 13 * ratio);
    const file = about + '_' + title.replace(/[\\/:*?"<>|\s]+/g, '_') + '_' + time.slice(0, 19).replace(/[-:]/g, '').replace(' ', '-') + '.png';
    const note = $('mapSaved'), said = !blob ? tr('values.failed', { message: 'PNG' }) : tr('radar.saved', { file }) + (lost ? ' · ' + tr(lost < images.length ? 'map.partial' : 'map.failed') : '');
    note.textContent = said; setTimeout(() => { if (note.textContent === said) note.textContent = ''; }, 6000);
    if (blob) VDRViewUtil.download(file, blob);
  }
  const saveButton = $('mapSave');
  saveButton.onclick = async () => { saveButton.disabled = true; try { await savePicture(); } finally { saveButton.disabled = false; } };
  // Switched on again, the AIS layers show the moment of the playhead and not the one at which they were switched off.
  map.on('overlayadd', e => { if (e.layer === targets || e.layer === stationLayer) drawMap(tNow()); });
  return { map, ownMarker, drawMap, drawOtherStatic, refreshOwnLine, ownHistory, mapLabels, tileSt, refreshStatus,
    /** Another ship is the own one, or none. Only without a recording. @param {number[][]} track */
    ownChanged(track) { own = track; lastGhostKey = ''; refreshOwnLine(); },
    /** Redraw the trail and ghost hulls on the next drawMap(). */
    resetGhosts: () => { lastGhostKey = ''; } };
}
return { create };
})();
