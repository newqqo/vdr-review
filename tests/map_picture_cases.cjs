// The map as a picture (src/map_picture.js) and the legend above it (src/view_radar.js), on a canvas that writes down what is painted, where and in which order.
const path = require('path'), read = name => require('fs').readFileSync(path.join(__dirname, '../scripts/vdr_review/src', name), 'utf8');
const P = new Function(read('map_picture.js') + ';return VDRMapPicture;')(), R = new Function(read('view_radar.js') + ';return VDRRadarView;')();
global.Path2D = class { constructor(d) { this.d = d; } };

/** A canvas: every place is written as it falls on the picture, after all that was moved, turned and enlarged. */
function surface() {
  const log = [], kept = [], round = v => Math.round(v * 10) / 10 + 0;
  let at = [1, 0, 0, 1, 0, 0], line = [];
  const by = (a, b, c, d, e, f) => { const [A, B, C, D, E, F] = at; at = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]; };
  const spot = (x, y) => [round(at[0] * x + at[2] * y + at[4]), round(at[1] * x + at[3] * y + at[5])], add = (kind, more) => log.push({ kind, over: g.globalCompositeOperation, alpha: g.globalAlpha, ...more });
  const g = { log, globalAlpha: 1, globalCompositeOperation: 'source-over', dash: [],
    save() { kept.push([at, g.globalAlpha, g.globalCompositeOperation, g.dash]); }, restore() { [at, g.globalAlpha, g.globalCompositeOperation, g.dash] = kept.pop(); },
    translate: (x, y) => by(1, 0, 0, 1, x, y), scale: (x, y) => by(x, 0, 0, y, 0, 0), rotate: a => by(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0),
    beginPath() { line = []; }, moveTo: (x, y) => line.push(spot(x, y)), lineTo: (x, y) => line.push(spot(x, y)), closePath() {}, rect: (x, y, w, h) => line.push(spot(x, y), spot(x + w, y + h)), arc: (x, y, r) => line.push([...spot(x, y), r]),
    setLineDash(d) { g.dash = d; }, clip: () => add('clip', { line }),
    stroke: p => add('stroke', { ink: g.strokeStyle, wide: g.lineWidth, dash: g.dash, ...p ? { path: p.d, line: [spot(8, 8)] } : { line } }), fill: () => add('fill', { ink: g.fillStyle, line }),
    fillRect: (x, y, w, h) => add('box', { ink: g.fillStyle, line: [spot(x, y), spot(x + w, y + h)] }), drawImage: (image, x, y, w, h) => add('image', { image, line: [spot(x, y), spot(x + w, y + h)] }),
    measureText: text => ({ width: 10 * text.length }), strokeText: (text, x, y) => add('halo', { text, line: [spot(x, y)] }), fillText: (text, x, y) => add('text', { text, ink: g.fillStyle, line: [spot(x, y)] }) };
  return g;
}
/** What the map library has for a canvas: its shapes in a list, each drawn from its points. */
const canvas = (...shapes) => { const own = { _ctx: 'its own' }; own._drawFirst = shapes.reduceRight((next, draw) => ({ next, layer: { _updatePath: () => own._drawing && draw(own._ctx) } }), null); return own; };
const path1 = (ink, ...line) => g => { g.globalAlpha = 0.3; g.setLineDash([4]); g.strokeStyle = ink; g.beginPath(); line.forEach(p => g.lineTo(...p)); g.stroke(); };
const words = (more = {}) => ({ x: 10, y: 20, w: 100, h: 40, pad: 7, font: 'bold 12px x', lines: ['ONE'], step: 18, color: 'ink', ...more });
const map = more => ({ size: { x: 300, y: 200 }, origin: { x: 0, y: 0 }, canvases: [], labels: [], stations: [], pins: [], words: [], ...more });

const CASES = {
  // From the bottom up as on the page, inside the edges of the map, and the library gets its own canvas back.
  order() {
    const g = surface(), grid = canvas(path1('grid', [0, 0], [5, 5])), rest = canvas(path1('track', [1, 2], [3, 4]), path1('hull', [5, 6], [7, 8]));
    P.draw(g, map({ origin: { x: 100, y: 40 }, canvases: [grid, rest], labels: [words({ lines: ['LABEL'] })], stations: [{ x: 50, y: 60, path: 'aid', color: 'aid' }], pins: [{ x: 9, y: 9, size: 20, color: 'ship' }], words: [words({ lines: ['NAME'], edge: 'edge' })] }));
    return { seen: g.log.map(e => e.path || e.text || e.ink || e.kind), track: g.log.find(e => e.ink === 'track'), after: g.log.slice(6).map(e => [e.alpha, e.dash?.length || 0]),
      edge: g.log[0], back: [grid._ctx, rest._ctx, rest._drawing] };
  },
  // A shape that cannot be drawn does not leave the page without its canvas.
  failing() {
    const rest = canvas(() => { throw new Error('no'); });
    try { P.draw(surface(), map({ canvases: [rest] })); return null; } catch (e) { return [e.message, rest._ctx, rest._drawing]; }
  },
  // Ships by their heading, a dot without one; a shape around its place; pale when the last report is old.
  signs() {
    const g = surface(), last = () => g.log.at(-1);
    P.pin(g, { x: 50, y: 60, size: 20, color: 'ship', heading: 90 }); const east = last().line;
    P.pin(g, { x: 50, y: 60, size: 20, color: 'ship', heading: 0 }); const north = last().line;
    P.pin(g, { x: 50, y: 60, size: 20, color: 'ship', heading: null, faded: true }); const dot = [last().line, last().alpha];
    P.station(g, { x: 50, y: 60, path: 'aid', color: 'aid', dashed: true, faded: true });
    return { east, north, dot, aid: g.log.slice(-2).map(e => [e.ink, e.wide, e.dash, e.line[0], e.alpha]) };
  },
  // Two lines around the middle of their box; a scale bar open at the top, one open at the bottom; without a box on the map itself.
  words() {
    const look = more => { const g = surface(); P.draw(g, map({ words: [words(more)] })); return g.log.slice(1).map(e => [e.kind, e.text || e.ink, e.line]); };
    return { two: look({ lines: ['ONE', 'TWO'], edge: 'edge' }), top: look({ edge: 'edge', open: 'top' })[1], bottom: look({ edge: 'edge', open: 'bottom' })[1], bare: look() };
  },
  // The basemap goes under what is there, a picture that could not be had is left out, and the colour of the map comes last.
  ground() {
    const g = surface(); g.scale(2, 2);
    P.ground(g, { x: 300, y: 200 }, [{ x: -10, y: 0, w: 256, h: 256, image: 'one' }, { x: 246, y: 0, w: 256, h: 256, image: null }]);
    return { painted: g.log.map(e => [e.kind, e.over, e.image || e.ink, e.line]), after: g.globalCompositeOperation };
  },
  // Whether the picture holds a hull estimated from the course, which it then says: any dashed one in view, also of the last ten minutes.
  estimated() {
    const code = read('view_map.js').match(/^ *const dashed = .*;$/m)[0] + 'return dashed;', hull = (dashArray, seen = true) => ({ options: { dashArray }, seen }), D = '5 4';
    const run = ({ own = hull(null), other = hull(null), before = [], ships = [], on = true }) => Function('ownPoly', 'othPoly', 'ghosts', 'map', 'targets', 'targetMarks', 'inView', code)(own, other, { getLayers: () => before }, { hasLayer: () => on }, {}, new Map(ships.map((e, i) => [i, e])), p => p.seen);
    return { yes: [{ own: hull(D) }, { other: hull(D) }, { before: [hull(), hull(D)] }, { ships: [{ shown: true }, { shown: true, hull: hull(D) }] }].map(run),
      no: [{ before: [hull()], ships: [{ shown: true, hull: hull(null) }] }, { own: hull(D, false), before: [hull(D, false)] }, { ships: [{ shown: false, hull: hull(D) }] }, { ships: [{ shown: true, hull: hull(D) }], on: false }].map(run) };
  },
  // The legend: a line or a sign, wrapped at the width of the picture, twice as large on a picture twice as sharp.
  legend() {
    const g = surface(), sign = (x, y) => g.fillText('SIGN', x, y), out = [];
    for (const items of [[{ name: 'OWN', color: 'a' }, { name: 'NOTE', color: 'b', dash: [4, 3] }, { name: 'SHIPS', color: 'c', sign }], []]) {
      const { height, draw } = R.legend(g, 250, 2, items); g.log.length = 0; draw();
      out.push([height, g.log.map(e => [e.text || e.ink, e.dash, e.line])]);
    }
    return out;
  },
};
process.stdout.write(JSON.stringify(CASES[process.argv[2]]()));
