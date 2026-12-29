// @ts-check
// 地圖存圖：把地圖此刻看到的重畫一次，清晰度至少是畫面的兩倍，一律用日間配色。圖例與下方說明和其他存圖共用（view_radar.js）。
// The map as a picture: what it shows is drawn once more from its points, at least twice as sharp as on the page and always in the
// colours of the day. Everything is given in pixels of the map; view_map.js collects it. Legend and strip: view_radar.js.
/** @typedef {{ x: number, y: number, size: number, color: string, heading?: number | null, faded?: boolean }} VDRMapPin a ship: a triangle on its heading, a dot without one */
/** @typedef {{ x: number, y: number, path: string, color: string, dashed?: boolean, faded?: boolean }} VDRMapStation the shape of an aid or a base station, 16 by 16 around its place */
/** @typedef {{ x: number, y: number, w: number, h: number, pad: number, font: string, lines: string[], step: number, color: string, edge?: string, open?: 'top' | 'bottom' }} VDRMapWords lines `step` apart, in a box with this edge or on the map itself; `open` is the side a scale bar has no line on */
const VDRMapPicture = (() => {
'use strict';
/** The map library keeps the shapes of a canvas as a list from the bottom up, their points ready to be drawn. @param {CanvasRenderingContext2D} g @param {any} canvas */
function shapes(g, canvas) {
  const own = canvas._ctx;
  canvas._ctx = g; canvas._drawing = true;
  try { for (let at = canvas._drawFirst; at; at = at.next) at.layer._updatePath(); } finally { canvas._ctx = own; canvas._drawing = false; }
  g.globalAlpha = 1; g.setLineDash([]);
}
/** As large as the signs ▲ and ● the page writes in a font of this size. @param {CanvasRenderingContext2D} g @param {VDRMapPin} pin */
function pin(g, { x, y, size, color, heading, faded }) {
  g.save(); g.translate(x, y); g.globalAlpha = faded ? 0.45 : 1; g.beginPath();
  if (heading == null) g.arc(0, 0, size * 0.25, 0, 2 * Math.PI);
  else { g.rotate(heading * Math.PI / 180); g.moveTo(0, -size * 0.425); g.lineTo(size * 0.23, size * 0.425); g.lineTo(-size * 0.23, size * 0.425); g.closePath(); }
  g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = color; g.fill();
  g.restore();
}
/** @param {CanvasRenderingContext2D} g @param {VDRMapStation} station */
function station(g, { x, y, path, color, dashed, faded }) {
  const shape = new Path2D(path);
  g.save(); g.translate(x - 8, y - 8); g.globalAlpha = faded ? 0.45 : 1;
  g.lineWidth = 4.5; g.strokeStyle = '#fff'; g.stroke(shape);
  g.lineWidth = 1.8; g.strokeStyle = color; if (dashed) g.setLineDash([3, 2]); g.stroke(shape);
  g.restore();
}
/** @param {CanvasRenderingContext2D} g @param {VDRMapWords} words */
function words(g, { x, y, w, h, pad, font, lines, step, color, edge, open }) {
  g.save(); g.lineJoin = 'round'; g.font = font; g.textBaseline = 'middle';
  if (edge) {
    g.fillStyle = '#fff'; g.fillRect(x, y, w, h);
    const [l, t, r, b] = [x + 0.5, y + 0.5, x + w - 0.5, y + h - 0.5];
    g.lineWidth = 1; g.strokeStyle = edge; g.beginPath();
    if (open === 'top') { g.moveTo(l, t); g.lineTo(l, b); g.lineTo(r, b); g.lineTo(r, t); } else if (open) { g.moveTo(l, b); g.lineTo(l, t); g.lineTo(r, t); g.lineTo(r, b); } else g.rect(l, t, w - 1, h - 1);
    g.stroke();
  }
  lines.forEach((line, i) => {
    const middle = y + h / 2 + (i - (lines.length - 1) / 2) * step;
    if (!edge) { g.lineWidth = 3; g.strokeStyle = '#fff'; g.strokeText(line, x + pad, middle); }
    g.fillStyle = color; g.fillText(line, x + pad, middle);
  });
  g.restore();
}
/**
 * Everything over the basemap, from the bottom up as on the page: the grid and its labels, the lines and hulls, the stations and ships, names and the scale.
 * @param {CanvasRenderingContext2D} g its unit is one pixel of the map
 * @param {{ size: { x: number, y: number }, origin: { x: number, y: number }, canvases: any[], labels: VDRMapWords[], stations: VDRMapStation[], pins: VDRMapPin[], words: VDRMapWords[] }} map
 *   `origin`: where the points of the shapes start; `canvases`: the grid, then all the other shapes
 */
function draw(g, map) {
  g.save(); g.beginPath(); g.rect(0, 0, map.size.x, map.size.y); g.clip();
  map.canvases.forEach((canvas, i) => {
    g.save(); g.translate(map.origin.x, map.origin.y); shapes(g, canvas); g.restore();
    if (!i) for (const label of map.labels) words(g, label);
  });
  for (const one of map.stations) station(g, one);
  for (const one of map.pins) pin(g, one);
  for (const one of map.words) words(g, one);
  g.restore();
}
/**
 * Below what is drawn already: the pictures of the basemap, those on top first, and the colour of the map where there are none.
 * @param {CanvasRenderingContext2D} g @param {{ x: number, y: number }} size @param {{ x: number, y: number, w: number, h: number, image: CanvasImageSource | null }[]} tiles
 */
function ground(g, size, tiles) {
  g.save(); g.beginPath(); g.rect(0, 0, size.x, size.y); g.clip(); g.globalCompositeOperation = 'destination-over';
  for (const { x, y, w, h, image } of tiles) if (image) g.drawImage(image, x, y, w, h);
  g.fillStyle = '#dfeef3'; g.fillRect(0, 0, size.x, size.y);
  g.restore();
}
return { draw, ground, pin, station };
})();
