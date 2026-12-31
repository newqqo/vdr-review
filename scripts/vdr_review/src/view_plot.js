// @ts-check
// 曲線圖：SOG、STW、HDG 與船體模擬距離隨時間的變化，事件筆記畫成虛線，事故時間畫成粗實線，播放位置畫成游標；點圖即跳轉。
// The time plot under the map (canvas #cv): speeds, heading, modelled hull distance, note markers and the time of the accident.
// 下方接操船曲線與逐字稿（view_trend.js），共用時間軸、游標、點選與讀值。
// The conning curves and the transcript (view_trend.js) follow below on the same time axis, cursor, click and readout.
const VDRPlotView = (() => {
'use strict';
// The modelled hull distance has its own scale (m, or km from 1 km up) in red at the right, after the heading
// labels; it used to be squeezed onto the speed axis, 0–500 m for 0–10 kn, so anything farther lay flat on the top (#77).
const DIST_STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
function distanceScale(H) {
  let max = -1;
  for (const r of H) if (r[4] != null && r[4] > max) max = r[4];
  if (max < 0) return null;
  const step = DIST_STEPS.find(s => max / s <= 5) || 200000;
  return { step, max: Math.max(step, Math.ceil(max / step) * step) };
}
/**
 * Headings as one curve: each is taken on the side of the one before it, so that a ship steering north does not jump between 0 and 360;
 * they can lie below 0 or above 360. After more than a whole circle they stay as received. @param {(number | null | undefined)[]} list
 */
function bearings(list) {
  let last = /** @type {number | null} */ (null), low = Infinity, high = -Infinity;
  const out = list.map(v => {
    if (v == null) return null;
    last = last == null ? v : v + 360 * Math.round((last - v) / 360);
    low = Math.min(low, last); high = Math.max(high, last);
    return last;
  });
  if (high - low > 360) return list;
  const shift = 360 * Math.floor((low + high) / 720);
  return shift ? out.map(v => v == null ? null : v - shift) : out;
}
/** What the chart can show, in the ink it is drawn with. */
const INK = { sog: '#277a7b', stw: '#9a6b3e', hdg: '#6b4fa0', astern: '#343a40', dist: '#d0021b', distCog: '#d0021b', note: '#b03a2e', incident: '#1864ab' }, DASHED = new Set(['note', 'distCog']);
/** The first of these steps whose figures have room on a scale of this height: they are 12 px high. @param {number[]} steps @param {number} range @param {number} height */
const stepFor = (steps, range, height) => steps.find(v => height / range * v >= 15) ?? steps[steps.length - 1];
const distLabel = d => d >= 1000 ? (d % 1000 ? (d / 1000).toFixed(1) : String(d / 1000)) + 'km' : d + 'm';
/**
 * Draws the plot of one loaded window; draw(t) moves the cursor and repaints only when the data changed.
 * @param {VDRViewContext & { nav: any, au: any, noteMarkers: () => any[], samples: () => any[], tick: () => void,
 *   navNear: (t: number, key: string) => any, hAt: (t: number) => any,
 *   conningRows: any[], lever: (code: string) => string }} deps
 */
function create(deps) {
  const { $, tr, esc, html, fmtClock, fmtDT, NAME, DUR, incident, timeAt, placeOf, tz, tNow, nav, au, noteMarkers, samples, tick, navNear, hAt, S, sourceLabel, editor, conningRows, lever } = deps;
  const cv = $('cv'), ctx = cv.getContext('2d'), panel = cv.closest('details');
  let dist = null, distFor = null;
  // Drawn at the size it is shown (times the pixel ratio), so the axis labels stay 12 px at any width.
  let Lp = 70, Rp = 2330, TOP = 20, B = 540, px = 1;
  // The conning lanes of this window, made when the plot is first shown and again after a clock correction.
  let lanes = [], cues = [], trendFor = null, cuesFor = null, trendTop = 0, trendEnd = 0;
  const trendNames = { tr, sourceLabel, lever, rowLabel: key => conningRows.find(r => r.key === key)?.label() ?? key };
  function readTrend() {
    const from = timeAt(0) * 1000;
    if (trendFor !== from) {
      trendFor = from; cuesFor = null;
      lanes = VDRTrend.lanes(S.conning?.values, from, from + DUR * 1000, trendNames);
    }
    // An edited transcript renews only its own row: a day of instrument data takes about half a second to read.
    if (cuesFor === from) return;
    cuesFor = from; plot = null;
    cues = lanes.length ? VDRTrend.cues(editor()?.state(), from) : [];
    cv.style.setProperty('--trend', VDRTrend.heightOf(lanes, cues) + 'px'); $('trendHint').hidden = !lanes.length;
  }
  /** Where everything lies on a canvas of this size, with this many pixels to one of the page. */
  function place(w, h, ratio) {
    px = ratio;
    Lp = 50 * px; Rp = w - (dist ? 84 : 40) * px; TOP = 8 * px;
    trendTop = h - VDRTrend.heightOf(lanes, cues) * px; trendEnd = h - VDRTrend.FOOT * px; B = trendTop - 24 * px;
  }
  function fitChart() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const ratio = (cv.ownerDocument?.defaultView || window).devicePixelRatio || 1, w = Math.round(r.width * ratio), h = Math.round(r.height * ratio);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; plot = null; cursorX = null; }
    place(w, h, ratio);
    return true;
  }
  // The legend above the chart names only what is drawn in this window.
  let drawn = null;
  function legend(/** @type {string[]} */ keys) {
    if (drawn === keys.join()) return;
    drawn = keys.join();
    html('plotLegend', () => keys.map(k => '<span><i' + (DASHED.has(k) ? ' class="dash"' : '') + ' style="--c:' + INK[/** @type {keyof typeof INK} */ (k)] + '"></i>' + esc(tr('plot.key.' + k)) + '</span>').join(''));
  }
  // The part shown, in seconds of the window: all of it, or some minutes around the position. It stays while the position is in
  // the middle half, so that something of what came before and after is always seen, and nothing moves on its own meanwhile.
  const scale = $('plotRange');
  let from = 0, span = DUR;
  scale.hidden = DUR <= 120;
  for (const o of scale.options) o.hidden = +o.value >= DUR;
  function frame(cur) {
    const wide = Math.min(DUR, +scale.value || DUR), t = cur == null ? null : placeOf(cur), last = DUR - wide;
    if (wide === span && (t == null || !last || (t >= from + (from > 0 ? wide / 4 : 0) && t <= from + (from < last ? wide * 3 / 4 : wide)))) return;
    from = Math.max(0, Math.min(last, (t ?? from) - wide / 2)); span = wide; plot = null;
  }
  const X = t => Lp + (placeOf(t) - from) / span * (Rp - Lp);
  let plot = null, plotTrack = null, plotMarkers = null, cursorX = null;
  let sternway = /** @type {[number, number][] | null} */ (null);
  /** From and to which second she goes astern over the ground, as the ship state says it: the speed over ground has no sign that would show it. */
  function astern() {
    if (!sternway) {
      sternway = [];
      for (const { utc } of nav.series) {
        const last = sternway[sternway.length - 1];
        if (!VDR.goesAstern(nav, utc * 1000)) continue;
        if (last && utc - last[1] <= 10) last[1] = utc + 1; else sternway.push([utc, utc + 1]);
      }
    }
    return sternway;
  }
  function paintPlot(ctx) {
    const H = samples(), markers = noteMarkers();
    const xmin = timeAt(from), xmax = xmin + span;
    const inWin = nav.series.filter(o => o.utc >= xmin && o.utc <= xmax);
    const smax = Math.max(10, Math.ceil(inWin.reduce((m, o) => Math.max(m, o.sog || 0, o.stw || 0), 0) / 2) * 2);
    // A ship going astern has a negative speed through the water; less than half a knot is a log at rest.
    const slowest = inWin.reduce((m, o) => Math.min(m, o.sog || 0, o.stw || 0), 0), smin = slowest < -0.5 ? Math.floor(slowest / 2) * 2 : 0;
    const headings = bearings(inWin.map(o => o.hdg)), hs = headings.filter(v => v != null);
    const hmin = hs.length ? Math.floor(hs.reduce((m, v) => Math.min(m, v)) / 20) * 20 : 0;
    const hmax = Math.max(hmin + 40, hs.length ? Math.ceil(hs.reduce((m, v) => Math.max(m, v)) / 20) * 20 : 360);
    // Two ships that meet: the last miles would lie flat on a scale made for the first.
    const gaps = H.filter(r => r[4] != null && r[0] >= xmin && r[0] <= xmax), apart = dist && distanceScale(gaps);
    // Where a course stands for the heading of the other ship the distance is dashed.
    const byCog = (/** @type {any[]} */ r) => !!r[5]?.[4], ways = [false, true].filter(way => gaps.some(r => byCog(r) === way));
    const Ys = v => B - (v - smin) / (smax - smin) * (B - TOP), Yh = v => B - (v - hmin) / (hmax - hmin) * (B - TOP), Yd = d => B - (apart ? d / apart.max : 0) * (B - TOP);
    ctx.clearRect(0, 0, cv.width, cv.height); ctx.font = 12 * px + 'px sans-serif'; ctx.lineWidth = px; ctx.strokeStyle = '#d9e0de'; ctx.fillStyle = '#5b6b6f';
    const tall = (B - TOP) / px, kstep = stepFor([2, 4, 10, 20], smax - smin, tall), hstep = stepFor(hmax - hmin > 120 ? [40, 90, 180] : [20, 40], hmax - hmin, tall);
    for (let v = smin; v <= smax; v += 2) { ctx.beginPath(); ctx.moveTo(Lp, Ys(v)); ctx.lineTo(Rp, Ys(v)); ctx.stroke(); if (v % kstep === 0) ctx.fillText(v + 'kn', 4 * px, Ys(v) + 4 * px); }
    const room = (/** @type {number} */ wide) => Math.max(2, Math.floor((Rp - Lp) / (wide * px)));
    const step = [10, 20, 30].find(v => span / v < room(72)) || [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200].find(v => span / v < room(52)) || 86400, digits = step < 60 ? 8 : 5;
    for (let t = Math.ceil((xmin + tz()) / step) * step - tz(); t <= xmax; t += step) { ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); ctx.stroke(); ctx.fillText(fmtClock(t).slice(0, digits), X(t) - 3 * digits * px, B + 17 * px);
      if (lanes.length) { ctx.beginPath(); ctx.moveTo(X(t), trendTop); ctx.lineTo(X(t), trendEnd); ctx.stroke(); ctx.fillText(fmtClock(t).slice(0, digits), X(t) - 3 * digits * px, trendEnd + 14 * px); } }
    for (const [t, lab] of markers) { if (t < xmin || t > xmax) continue; ctx.strokeStyle = INK.note; ctx.setLineDash([4 * px, 4 * px]); ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); if (lanes.length) { ctx.moveTo(X(t), trendTop); ctx.lineTo(X(t), trendEnd); } ctx.stroke(); ctx.setLineDash([]); ctx.save(); ctx.translate(X(t) + 3 * px, TOP + 4 * px); ctx.rotate(Math.PI / 2); ctx.fillStyle = '#b03a2e'; ctx.fillText(lab.slice(0, 28), 0, 0); ctx.restore(); }
    // `turn`: values a circle apart are the same heading, so no line is drawn from one end of the scale to the other.
    const line = (get, col, yf, turn = Infinity) => { ctx.strokeStyle = col; ctx.lineWidth = 1.5 * px; ctx.beginPath(); let st = false, prev = null, was = 0; for (let i = 0; i < inWin.length; i++) { const r = inWin[i], v = get(r, i); if (v == null) continue; const x = X(r.utc), y = yf(v); if (!st || r.utc - prev > 10 || Math.abs(v - was) > turn) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); prev = r.utc; was = v; } ctx.stroke(); VDRTrend.dots(ctx, inWin, (r, i) => get(r, i) == null ? null : X(r.utc), (r, i) => yf(get(r, i)), col, px); };
    line((o) => o.sog, INK.sog, Ys); line((o) => o.stw, INK.stw, Ys); line((_, i) => headings[i], INK.hdg, Yh, 180);
    const back = astern().filter(([a, b]) => b > xmin && a < xmax);
    ctx.fillStyle = INK.astern;
    for (const [a, b] of back) { const x = X(Math.max(a, xmin)); ctx.fillRect(x, B - 4 * px, Math.max(px, X(Math.min(b, xmax)) - x), 4 * px); }
    legend([...['sog', 'stw', 'hdg'].filter(k => inWin.some(o => o[k] != null)), ...(back.length ? ['astern'] : []), ...ways.map(way => way ? 'distCog' : 'dist'), ...(markers.some(([t]) => t >= xmin && t <= xmax) ? ['note'] : [])]);
    ctx.strokeStyle = INK.dist; ctx.lineWidth = 1.5 * px;
    for (const way of ways) {
      let last = /** @type {any} */ (null), on = false;
      ctx.setLineDash(way ? [5 * px, 4 * px] : []); ctx.beginPath();
      for (const r of gaps) {
        const joined = last && r[0] - last[0] === 1;
        if (byCog(r) !== way) on = false;
        else { if (!on || !joined) { const from = joined ? last : r; ctx.moveTo(X(from[0]), Yd(from[4])); } if (joined) ctx.lineTo(X(r[0]), Yd(r[4])); on = true; }
        last = r;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = '#6b4fa0'; for (let v = hmin; v <= hmax; v += hstep) ctx.fillText((v < 0 ? v + 360 : v > 360 ? v - 360 : v) + '°', Rp + 4 * px, Yh(v) + 4 * px);
    if (apart) {
      const every = (B - TOP) / (apart.max / apart.step) >= 15 * px ? 1 : 2;
      ctx.fillStyle = '#b3001b';
      for (let k = 0; k * apart.step <= apart.max; k += every) ctx.fillText(distLabel(k * apart.step), Rp + 42 * px, Yd(k * apart.step) + 4 * px);
    }
    if (lanes.length) {
      const at = { X, left: Lp, right: Rp, top: trendTop, px, end: xmax * 1000 };
      if (cues.length) VDRTrend.paintCues(ctx, cues, tr('seq.group.transcript'), at);
      const part = span < DUR ? lanes.map(l => ({ ...l, series: l.series.map(s => ({ ...s, points: VDRTrend.cut(s.points, xmin * 1000, xmax * 1000) })) })) : lanes;
      VDRTrend.paint(ctx, part, { ...at, top: trendTop + (cues.length ? VDRTrend.STRIP * px : 0) });
    }
    // The time of the accident as on the overview, over the plot and all lanes; its word stands once, away from the words of a note at that time.
    if (incident != null && incident >= xmin * 1000 && incident <= xmax * 1000) {
      const x = Math.round(X(incident / 1000)), word = tr('incidentMark');
      ctx.strokeStyle = ctx.fillStyle = INK.incident; ctx.lineWidth = 3 * px; ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, B); if (lanes.length) { ctx.moveTo(x, trendTop); ctx.lineTo(x, trendEnd); } ctx.stroke();
      ctx.font = 12 * px + 'px sans-serif';
      const left = x - 5 * px - ctx.measureText(word).width;
      ctx.fillText(word, left >= Lp ? left : x + 5 * px, TOP + 11 * px);
    }
  }
  function draw(cur) {
    // A closed panel is not measured either. In the second window the curves are seen while this one lies under another program.
    if (panel?.open === false || !cv.getClientRects().length || document.hidden && cv.ownerDocument === document) return;
    const H = samples(), markers = noteMarkers();
    if (H !== distFor) { distFor = H; dist = distanceScale(H); }
    readTrend();
    frame(cur);
    if (!fitChart()) return;
    if (!plot || plotTrack !== H || plotMarkers !== markers) {
      if (!plot) { plot = document.createElement('canvas'); plot.width = cv.width; plot.height = cv.height; }
      paintPlot(plot.getContext('2d'));
      plotTrack = H; plotMarkers = markers;
      ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(plot, 0, 0);
      cursorX = null;
    }
    const x = cur == null ? null : Math.round(X(cur));
    if (cursorX === x) return;
    const half = Math.ceil(2 * px);
    if (cursorX != null) {
      const left = cursorX - half;
      ctx.clearRect(left, 0, 2 * half + 1, cv.height);
      ctx.drawImage(plot, left, 0, 2 * half + 1, cv.height, left, 0, 2 * half + 1, cv.height);
    }
    cursorX = x;
    if (x != null) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, B); if (lanes.length) { ctx.moveTo(x, trendTop); ctx.lineTo(x, trendEnd); } ctx.stroke(); }
  }
  // Labels are painted, not page text, so a language change paints again; so does an edited transcript, once typing pauses.
  const repaint = () => { plot = null; draw(tNow()); };
  let typing = 0;
  const transcriptChanged = () => { clearTimeout(typing); typing = setTimeout(() => { cuesFor = null; repaint(); }, 300); };
  panel?.addEventListener('toggle', () => draw(tNow()));
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw(tNow())).observe(cv);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(tNow()); });
  cv.addEventListener('click', (e) => { const b = cv.getBoundingClientRect(); const x = (e.clientX - b.left) / b.width * cv.width; au.currentTime = Math.max(0, Math.min(DUR, from + (x - Lp) / (Rp - Lp) * span)); hideHover(); tick(); });
  scale.onchange = () => draw(tNow());
  // Hover: a thin line and the values at that second, the same ones the ship state would show there (#77).
  const hover = $('cvHover'), read = $('cvRead');
  const hideHover = () => { hover.hidden = read.hidden = true; read.textContent = ''; };
  cv.addEventListener('mousemove', (e) => {
    const b = cv.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * cv.width;
    if (x < Lp || x > Rp) { hideHover(); return; }
    const t = timeAt(from + (x - Lp) / (Rp - Lp) * span);
    const v = (k, unit = '') => { const r = navNear(t, k); return r ? (k === 'hdg' ? VDRViewUtil.bearing(r[0]) : VDRViewUtil.written(r[0])) + unit : '—'; };
    const sog = v('sog', ' kn');
    const s = hAt(t), d = s && s[4] != null ? (s[4] <= 0.05 ? tr('hullOverlap') : tr('hullApprox', { distance: s[4].toFixed(0) })) : null;
    const near = span / (Rp - Lp) * 1000, gap = VDRI18n.getLocale() === 'en' ? '  ' : '　';
    read.textContent = [tr(d ? 'plot.readoutDistance' : 'plot.readout', { time: fmtClock(t), sog: VDR.goesAstern(nav, t * 1000) ? tr('now.astern', { value: sog }) : sog, stw: v('stw', ' kn'), hdg: v('hdg'), distance: d && s[6] ? tr('hullByCog', { distance: d }) : d }),
      ...VDRTrend.readout(lanes, t * 1000, tr, gap),
      ...cues.filter(c => c.from <= t * 1000 + near && c.to >= t * 1000 - near).slice(0, 3).map(c => c.who + gap + (c.text.length > 40 ? c.text.slice(0, 40) + '…' : c.text))].join('\n');
    const left = cv.offsetLeft + (e.clientX - b.left);
    hover.style.left = left + 'px'; hover.style.top = cv.offsetTop + 'px'; hover.style.height = b.height + 'px';
    hover.hidden = read.hidden = false;
    // Beside the pointer on the side with room, at the end of the visible part that the pointer is not in.
    const room = cv.offsetLeft + b.width - read.offsetWidth - 4, pane = cv.closest('.tool-scroll')?.getBoundingClientRect() ?? b;
    const top = Math.max(b.top, pane.top), bottom = Math.min(b.bottom, pane.bottom), below = lanes.length > 0 && e.clientY < (top + bottom) / 2;
    read.style.left = Math.max(cv.offsetLeft + 4, left + 10 <= room ? left + 10 : Math.min(room, left - 10 - read.offsetWidth)) + 'px';
    read.style.top = cv.offsetTop - b.top + (below ? Math.max(top + 4, bottom - read.offsetHeight - 4) : top + 4) + 'px';
  });
  cv.addEventListener('mouseleave', hideHover);
  // The part of the curves shown, as a picture for a report: at least two pixels to one of the page, the legend above, and below what a saved radar
  // picture has there. Without the position and the values under the pointer, which belong to the page.
  $('plotSave').onclick = async () => {
    draw(tNow());
    const r = cv.getBoundingClientRect(), ratio = Math.max(2, px), w = Math.round(r.width * ratio), h = Math.round(r.height * ratio);
    if (!w || !h) return;
    const picture = document.createElement('canvas'), g = picture.getContext('2d');
    const keys = VDRRadarView.legend(g, w, ratio, (drawn || '').split(',').filter(Boolean).map((/** @type {string} */ k) => (
      { name: tr('plot.key.' + k), color: INK[/** @type {keyof typeof INK} */ (k)], dash: DASHED.has(k) ? [4, 3] : [] }))), head = keys.height;
    picture.width = w; picture.height = head + h;
    place(w, h, ratio); g.translate(0, head); paintPlot(g); g.translate(0, -head); fitChart();
    keys.draw();
    // What was painted has no ground of its own.
    g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, w, head + h);
    const [start, end] = [from, from + span].map(t => fmtDT(Math.round(timeAt(t) * 1000)).slice(0, 19)), title = VDRI18n.t('layout.navigation'), stamp = (/** @type {string} */ s) => s.replace(/[-:]/g, '').replace(' ', '-');
    const blob = await VDRRadarView.captioned(picture, w, head + h, [title + ' · ' + NAME,
      start + '–' + (end.slice(0, 10) === start.slice(0, 10) ? end.slice(11) : end) + ' (UTC' + (tz() >= 0 ? '+' : '') + tz() / 3600 + ')', VDRI18n.t('app.title') + ' v' + BUILD_INFO.version]);
    const file = NAME + '_' + title.replace(/[\\/:*?"<>|\s]+/g, '_') + '_' + stamp(start) + '-' + stamp(end).slice(9) + '.png';
    $('valuesNote').textContent = blob ? tr('radar.saved', { file }) : tr('values.failed', { message: 'PNG' });
    if (blob) VDRViewUtil.download(file, blob);
  };
  /** The conning lanes of the window as drawn now (used by the values export). */
  const windowLanes = () => { readTrend(); return lanes; };
  return { draw, refreshLanguage: repaint, transcriptChanged, windowLanes };
}
return { create, distanceScale, distLabel, bearings };
})();
