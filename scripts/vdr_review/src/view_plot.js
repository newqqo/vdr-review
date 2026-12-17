// @ts-check
// 曲線圖：SOG、STW、HDG 與船體模擬距離隨時間的變化，事件筆記畫成虛線，播放位置畫成游標；點圖即跳轉。
// The time plot under the map (canvas #cv): speeds, heading, modelled hull distance and note markers.
const VDRPlotView = (() => {
'use strict';
/**
 * Draws the plot of one loaded window; draw(t) moves the cursor and repaints only when the data changed.
 * @param {VDRViewContext & { nav: any, au: any, noteMarkers: () => any[], samples: () => any[], tick: () => void }} deps
 */
function create(deps) {
  const { $, fmtClock, T0, DUR, tz, ofs, tNow, nav, au, noteMarkers, samples, tick } = deps;
  const cv = $('cv'), ctx = cv.getContext('2d');
  // Drawn at the size it is shown (times the pixel ratio), so the axis labels stay 12 px at any width.
  let Lp = 70, Rp = 2330, TOP = 20, B = 540, px = 1;
  function fitChart() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    px = window.devicePixelRatio || 1;
    const w = Math.round(r.width * px), h = Math.round(r.height * px);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; plot = null; cursorX = null; }
    Lp = 50 * px; Rp = w - 40 * px; TOP = 8 * px; B = h - 24 * px;
    return true;
  }
  const X = t => Lp + (t - T0 - ofs()) / DUR * (Rp - Lp);
  let plot = null, plotTrack = null, plotMarkers = null, cursorX = null;
  function paintPlot(ctx) {
    const H = samples(), markers = noteMarkers();
    const xmin = T0 + ofs(), xmax = xmin + DUR;
    const inWin = nav.series.filter(o => o.utc >= xmin && o.utc <= xmax);
    const smax = Math.max(10, Math.ceil(inWin.reduce((m, o) => Math.max(m, o.sog || 0, o.stw || 0), 0) / 2) * 2);
    const hs = inWin.map(o => o.hdg).filter(v => v != null);
    const hmin = hs.length ? Math.floor(hs.reduce((m, v) => Math.min(m, v)) / 20) * 20 : 0;
    const hmax = Math.max(hmin + 40, hs.length ? Math.ceil(hs.reduce((m, v) => Math.max(m, v)) / 20) * 20 : 360);
    const Ys = v => B - (v / smax) * (B - TOP), Yh = v => B - (v - hmin) / (hmax - hmin) * (B - TOP), Yd = d => Ys(Math.min(d, 500) / 500 * smax);
    ctx.clearRect(0, 0, cv.width, cv.height); ctx.font = 12 * px + 'px sans-serif'; ctx.lineWidth = px; ctx.strokeStyle = '#d9e0de'; ctx.fillStyle = '#5b6b6f';
    const kstep = (B - TOP) / (smax / 2) >= 15 * px ? 2 : 4;
    for (let v = 0; v <= smax; v += 2) { ctx.beginPath(); ctx.moveTo(Lp, Ys(v)); ctx.lineTo(Rp, Ys(v)); ctx.stroke(); if (v % kstep === 0) ctx.fillText(v + 'kn', 4 * px, Ys(v) + 4 * px); }
    const room = Math.max(2, Math.floor((Rp - Lp) / (52 * px)));
    const step = [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200].find(v => DUR / v < room) || 86400;
    for (let t = Math.ceil((xmin + tz()) / step) * step - tz(); t <= xmax; t += step) { ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); ctx.stroke(); ctx.fillText(fmtClock(t).slice(0, 5), X(t) - 15 * px, B + 17 * px); }
    for (const [t, lab] of markers) { if (t < xmin || t > xmax) continue; ctx.strokeStyle = '#b03a2e'; ctx.setLineDash([4 * px, 4 * px]); ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); ctx.stroke(); ctx.setLineDash([]); ctx.save(); ctx.translate(X(t) + 3 * px, TOP + 4 * px); ctx.rotate(Math.PI / 2); ctx.fillStyle = '#b03a2e'; ctx.fillText(lab.slice(0, 28), 0, 0); ctx.restore(); }
    const line = (get, col, yf, w) => { ctx.strokeStyle = col; ctx.lineWidth = (w || 1.5) * px; ctx.beginPath(); let st = false, prev = null; for (const r of inWin) { const v = get(r); if (v == null) continue; const x = X(r.utc), y = yf(v); if (!st || r.utc - prev > 10) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); prev = r.utc; } ctx.stroke(); };
    line((o) => o.sog, '#277a7b', Ys); line((o) => o.stw, '#9a6b3e', Ys); line((o) => o.hdg, '#6b4fa0', Yh);
    ctx.strokeStyle = '#d0021b'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); let st = false; for (const r of H) { if (r[4] == null) { st = false; continue; } const x = X(r[0]), y = Yd(r[4]); if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); } ctx.stroke();
    ctx.fillStyle = '#6b4fa0'; for (let v = hmin; v <= hmax; v += (hmax - hmin > 120 ? 40 : 20)) ctx.fillText(v + '°', Rp + 4 * px, Yh(v) + 4 * px);
  }
  function draw(cur) {
    if (!cv.getClientRects().length || document.hidden || !fitChart()) return;
    const H = samples(), markers = noteMarkers();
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
    if (x != null) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, B); ctx.stroke(); }
  }
  cv.closest('details')?.addEventListener('toggle', () => draw(tNow()));
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw(tNow())).observe(cv);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(tNow()); });
  cv.addEventListener('click', (e) => { const b = cv.getBoundingClientRect(); const x = (e.clientX - b.left) / b.width * cv.width; au.currentTime = Math.max(0, Math.min(DUR, (x - Lp) / (Rp - Lp) * DUR)); tick(); });
  return { draw };
}
return { create };
})();
