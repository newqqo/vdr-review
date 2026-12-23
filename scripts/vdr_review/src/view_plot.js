// @ts-check
// 曲線圖：SOG、STW、HDG 與船體模擬距離隨時間的變化，事件筆記畫成虛線，播放位置畫成游標；點圖即跳轉。
// The time plot under the map (canvas #cv): speeds, heading, modelled hull distance and note markers.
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
/** What the chart can show, in the ink it is drawn with. */
const INK = { sog: '#277a7b', stw: '#9a6b3e', hdg: '#6b4fa0', dist: '#d0021b', note: '#b03a2e' };
const distLabel = d => d >= 1000 ? (d % 1000 ? (d / 1000).toFixed(1) : String(d / 1000)) + 'km' : d + 'm';
/**
 * Draws the plot of one loaded window; draw(t) moves the cursor and repaints only when the data changed.
 * @param {VDRViewContext & { nav: any, au: any, noteMarkers: () => any[], samples: () => any[], tick: () => void,
 *   navNear: (t: number, key: string) => any, hAt: (t: number) => any,
 *   conningRows: any[], lever: (code: string) => string }} deps
 */
function create(deps) {
  const { $, tr, esc, html, fmtClock, T0, DUR, tz, ofs, tNow, nav, au, noteMarkers, samples, tick, navNear, hAt, S, sourceLabel, editor, conningRows, lever } = deps;
  const cv = $('cv'), ctx = cv.getContext('2d'), panel = cv.closest('details');
  let dist = null, distFor = null;
  // Drawn at the size it is shown (times the pixel ratio), so the axis labels stay 12 px at any width.
  let Lp = 70, Rp = 2330, TOP = 20, B = 540, px = 1;
  // The conning lanes of this window, made when the plot is first shown and again after a clock correction.
  let lanes = [], cues = [], trendFor = null, cuesFor = null, trendTop = 0, trendEnd = 0;
  const trendNames = { tr, sourceLabel, lever, rowLabel: key => conningRows.find(r => r.key === key)?.label() ?? key };
  function readTrend() {
    const from = (T0 + ofs()) * 1000;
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
  function fitChart() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    px = (cv.ownerDocument?.defaultView || window).devicePixelRatio || 1;
    const w = Math.round(r.width * px), h = Math.round(r.height * px);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; plot = null; cursorX = null; }
    Lp = 50 * px; Rp = w - (dist ? 84 : 40) * px; TOP = 8 * px;
    trendTop = h - VDRTrend.heightOf(lanes, cues) * px; trendEnd = h - VDRTrend.FOOT * px; B = trendTop - 24 * px;
    return true;
  }
  // The legend above the chart names only what is drawn in this window.
  let drawn = null;
  function legend(/** @type {string[]} */ keys) {
    if (drawn === keys.join()) return;
    drawn = keys.join();
    html('plotLegend', () => keys.map(k => '<span><i' + (k === 'note' ? ' class="dash"' : '') + ' style="--c:' + INK[/** @type {keyof typeof INK} */ (k)] + '"></i>' + esc(tr('plot.key.' + k)) + '</span>').join(''));
  }
  const X = t => Lp + (t - T0 - ofs()) / DUR * (Rp - Lp);
  let plot = null, plotTrack = null, plotMarkers = null, cursorX = null;
  function paintPlot(ctx) {
    const H = samples(), markers = noteMarkers();
    const xmin = T0 + ofs(), xmax = xmin + DUR;
    const inWin = nav.series.filter(o => o.utc >= xmin && o.utc <= xmax);
    const smax = Math.max(10, Math.ceil(inWin.reduce((m, o) => Math.max(m, o.sog || 0, o.stw || 0), 0) / 2) * 2);
    // A ship going astern has a negative speed through the water; less than half a knot is a log at rest.
    const slowest = inWin.reduce((m, o) => Math.min(m, o.sog || 0, o.stw || 0), 0), smin = slowest < -0.5 ? Math.floor(slowest / 2) * 2 : 0;
    const hs = inWin.map(o => o.hdg).filter(v => v != null);
    const hmin = hs.length ? Math.floor(hs.reduce((m, v) => Math.min(m, v)) / 20) * 20 : 0;
    const hmax = Math.max(hmin + 40, hs.length ? Math.ceil(hs.reduce((m, v) => Math.max(m, v)) / 20) * 20 : 360);
    const Ys = v => B - (v - smin) / (smax - smin) * (B - TOP), Yh = v => B - (v - hmin) / (hmax - hmin) * (B - TOP), Yd = d => B - (dist ? d / dist.max : 0) * (B - TOP);
    ctx.clearRect(0, 0, cv.width, cv.height); ctx.font = 12 * px + 'px sans-serif'; ctx.lineWidth = px; ctx.strokeStyle = '#d9e0de'; ctx.fillStyle = '#5b6b6f';
    const kstep = (B - TOP) / ((smax - smin) / 2) >= 15 * px ? 2 : 4;
    for (let v = smin; v <= smax; v += 2) { ctx.beginPath(); ctx.moveTo(Lp, Ys(v)); ctx.lineTo(Rp, Ys(v)); ctx.stroke(); if (v % kstep === 0) ctx.fillText(v + 'kn', 4 * px, Ys(v) + 4 * px); }
    const room = Math.max(2, Math.floor((Rp - Lp) / (52 * px)));
    const step = [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200].find(v => DUR / v < room) || 86400;
    for (let t = Math.ceil((xmin + tz()) / step) * step - tz(); t <= xmax; t += step) { ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); ctx.stroke(); ctx.fillText(fmtClock(t).slice(0, 5), X(t) - 15 * px, B + 17 * px);
      if (lanes.length) { ctx.beginPath(); ctx.moveTo(X(t), trendTop); ctx.lineTo(X(t), trendEnd); ctx.stroke(); ctx.fillText(fmtClock(t).slice(0, 5), X(t) - 15 * px, trendEnd + 14 * px); } }
    for (const [t, lab] of markers) { if (t < xmin || t > xmax) continue; ctx.strokeStyle = INK.note; ctx.setLineDash([4 * px, 4 * px]); ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); if (lanes.length) { ctx.moveTo(X(t), trendTop); ctx.lineTo(X(t), trendEnd); } ctx.stroke(); ctx.setLineDash([]); ctx.save(); ctx.translate(X(t) + 3 * px, TOP + 4 * px); ctx.rotate(Math.PI / 2); ctx.fillStyle = '#b03a2e'; ctx.fillText(lab.slice(0, 28), 0, 0); ctx.restore(); }
    const line = (get, col, yf, w) => { ctx.strokeStyle = col; ctx.lineWidth = (w || 1.5) * px; ctx.beginPath(); let st = false, prev = null; for (const r of inWin) { const v = get(r); if (v == null) continue; const x = X(r.utc), y = yf(v); if (!st || r.utc - prev > 10) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); prev = r.utc; } ctx.stroke(); };
    line((o) => o.sog, INK.sog, Ys); line((o) => o.stw, INK.stw, Ys); line((o) => o.hdg, INK.hdg, Yh);
    legend([...['sog', 'stw', 'hdg'].filter(k => inWin.some(o => o[k] != null)), ...(dist ? ['dist'] : []), ...(markers.some(([t]) => t >= xmin && t <= xmax) ? ['note'] : [])]);
    ctx.strokeStyle = INK.dist; ctx.lineWidth = 1.5 * px; ctx.beginPath(); let st = false; for (const r of H) { if (r[4] == null) { st = false; continue; } const x = X(r[0]), y = Yd(r[4]); if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); } ctx.stroke();
    ctx.fillStyle = '#6b4fa0'; for (let v = hmin; v <= hmax; v += (hmax - hmin > 120 ? 40 : 20)) ctx.fillText(v + '°', Rp + 4 * px, Yh(v) + 4 * px);
    if (dist) {
      const every = (B - TOP) / (dist.max / dist.step) >= 15 * px ? 1 : 2;
      ctx.fillStyle = '#b3001b';
      for (let k = 0; k * dist.step <= dist.max; k += every) ctx.fillText(distLabel(k * dist.step), Rp + 42 * px, Yd(k * dist.step) + 4 * px);
    }
    if (lanes.length) {
      const at = { X, left: Lp, right: Rp, top: trendTop, px, end: xmax * 1000 };
      if (cues.length) VDRTrend.paintCues(ctx, cues, tr('seq.group.transcript'), at);
      VDRTrend.paint(ctx, lanes, { ...at, top: trendTop + (cues.length ? VDRTrend.STRIP * px : 0) });
    }
  }
  function draw(cur) {
    if (panel?.open === false || !cv.getClientRects().length || document.hidden) return;   // a closed panel is not measured either
    const H = samples(), markers = noteMarkers();
    if (H !== distFor) { distFor = H; dist = distanceScale(H); }
    readTrend();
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
  cv.addEventListener('click', (e) => { const b = cv.getBoundingClientRect(); const x = (e.clientX - b.left) / b.width * cv.width; au.currentTime = Math.max(0, Math.min(DUR, (x - Lp) / (Rp - Lp) * DUR)); tick(); });
  // Hover: a thin line and the values at that second, the same ones the ship state would show there (#77).
  const hover = $('cvHover'), read = $('cvRead');
  const hideHover = () => { hover.hidden = read.hidden = true; read.textContent = ''; };
  cv.addEventListener('mousemove', (e) => {
    const b = cv.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * cv.width;
    if (x < Lp || x > Rp) { hideHover(); return; }
    const t = T0 + ofs() + (x - Lp) / (Rp - Lp) * DUR;
    const v = (k) => { const r = navNear(t, k); return r ? r[0].toFixed(1) : '—'; };
    const s = hAt(t), d = s && s[4] != null ? (s[4] <= 0.05 ? tr('hullOverlap') : tr('hullApprox', { distance: s[4].toFixed(0) })) : null;
    const near = DUR / (Rp - Lp) * 1000, gap = VDRI18n.getLocale() === 'en' ? '  ' : '　';
    read.textContent = [tr(d ? 'plot.readoutDistance' : 'plot.readout', { time: fmtClock(t), sog: v('sog'), stw: v('stw'), hdg: v('hdg'), distance: d }),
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
  /** The conning lanes of the window as drawn now (used by the values export). */
  const windowLanes = () => { readTrend(); return lanes; };
  return { draw, refreshLanguage: repaint, transcriptChanged, windowLanes };
}
return { create, distanceScale, distLabel };
})();
