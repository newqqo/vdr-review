'use strict';
// Fixed Node entry point for test_vdr_trend.py (the conning curves, view_trend.js). All sentences are synthetic.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
global.DSP = require(SRC + '/dsp.js');
const V = require(SRC + '/vdr.js'), T = require(SRC + '/view_trend.js');

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
// Records at a second of the window, as every reader hands them over: receive time, input and sentence.
const rec = (sec, port, body) => ({ t: sec * 1000, port, s: nmea(body) });
const names = { tr: (key, p) => p ? key + '(' + Object.values(p).join('|') + ')' : key, sourceLabel: port => 'in ' + port, rowLabel: key => key, lever: code => 'c' + code };
const values = records => V.conningSeries(records).values;
const lanes = (records, from = 0, to = 60) => T.lanes(values(records), from * 1000, to * 1000, names);
const show = list => list.map(l => ({ key: l.key, title: l.title(), range: [l.min, l.max],
  series: l.series.map(s => [s.label(), s.order, s.points.map(p => [p[0] / 1000, p[1]])]) }));

// A drawing surface that keeps the strokes, the dots and the words.
function surface() {
  const log = [];
  let path = [], dash = [], spots = [];
  const ctx = { log, font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    measureText: t => ({ width: [...t].length * 7 * (parseFloat(ctx.font) || 12) / 12 }), setLineDash: d => { dash = d; },
    beginPath: () => { path = []; spots = []; }, arc: (x, y) => spots.push([Math.round(x), y]), fill: () => log.push({ kind: 'dots', ink: ctx.fillStyle, spots }), moveTo: (x, y) => path.push(['M', x, y]), lineTo: (x, y) => path.push(['L', x, y]),
    stroke: () => log.push({ kind: dash.length ? 'dashed' : 'solid', ink: ctx.strokeStyle, alpha: ctx.globalAlpha, path }),
    fillText: (text, x, y) => log.push({ kind: 'text', text, x, y }), fillRect: (...r) => log.push({ kind: 'rect', ink: ctx.fillStyle, r }),
    save() {}, restore() {}, rect() {}, clip() {}, rotate() {}, translate: (x, y) => log.push({ kind: 'moved', x, y }) };
  return ctx;
}

// The first curve in a box of this height, for a ship whose values are given for each second of ten minutes.
function plot(height) {
  const node = more => ({ style: { setProperty() {} }, listeners: {}, addEventListener(k, f) { this.listeners[k] = f; }, closest: () => null, ...more }), box = { width: 890, height, left: 0, top: 0 }, shown = surface(), painted = [];
  for (const k of ['clearRect', 'drawImage']) shown[k] = () => {};
  const nodes = { cv: node({ getContext: () => shown, getBoundingClientRect: () => box, getClientRects: () => [box] }), trendHint: {}, cvHover: {}, cvRead: {}, plotRange: { value: '0', options: [], hidden: null }, plotSave: {}, valuesNote: {} };
  global.VDR = V; global.VDRTrend = T; global.VDRI18n = { getLocale: () => 'zh-TW', t: key => key }; global.window = { devicePixelRatio: 1 };
  global.document = { hidden: false, addEventListener() {}, createElement: () => { const canvas = { getContext: () => { const g = surface(); g.clearRect = g.drawImage = () => {}; painted.push(g.log); g.log.canvas = canvas; return g; }, toBlob: done => done('png') }; return canvas; } };
  const plotted = new Function(require('fs').readFileSync(SRC + '/view_plot.js', 'utf8') + ';return VDRPlotView;')();
  const draw = (at, more = {}) => {
    plotted.create({ $: id => nodes[id], tr: names.tr, esc: String, html() {}, fmtClock: String, fmtDT: ms => new Date(ms).toISOString().slice(0, 23).replace('T', ' '), NAME: 'MADE UP', DUR: 600, tz: () => 0, timeAt: place => place, placeOf: utc => utc, tNow: () => 300,
      nav: { series: Array.from({ length: 600 }, (_, i) => ({ utc: i, sog: 5, stw: null, ...at(i) })) }, au: {}, noteMarkers: () => [], samples: () => [], tick() {},
      S: { conning: { values: values([]) } }, sourceLabel: String, editor: () => null, conningRows: [], lever: String, ...more }).draw(300);
    return painted.at(-1);
  };
  return { plotted, draw, nodes, painted };
}

const cases = {
  // Rudder orders: ROR first, HTD only without ROR and only when it moves; twin rudders and two inputs stay apart.
  rudder() {
    const rsa = (sec, stbd, port = 'd5') => rec(sec, port, `AGRSA,${stbd},A,,V`), htd = (sec, v, side) => rec(sec, 'd5', `AGHTD,V,${v},${side},M,N,,,,,,,,,,,,`);
    return {
      ror: show(lanes([rsa(1, 0), rsa(2, 5), rec(1, 'd5', 'AGROR,10.0,A,,V,B'), htd(1, 0, 'R'), htd(2, 9, 'R')])),
      htd: show(lanes([rsa(1, -3), htd(1, 0, 'R'), htd(2, 9, 'L')])),
      idleAutopilot: show(lanes([rsa(1, -3), htd(1, 0, 'R'), htd(2, 0, 'R')])),
      twin: show(lanes([rec(1, 'd5', 'AGRSA,4.0,A,-6.0,A'), rec(1, 'd5', 'AGROR,5.0,A,5.0,A,B')])),
      twinOrders: show(lanes([rec(1, 'd5', 'AGRSA,4.0,A,-6.0,A'), rec(1, 'd5', 'AGROR,5.0,A,-7.0,A,B')])),
      inputs: show(lanes([rsa(1, 20), rsa(1, 21, 'c3')])),
    };
  },

  // One lane per telegraph; engine and shaft speed apart; pitch only where it changes; nothing for absent instruments.
  engine() {
    const etl = (sec, port, order, lever, engine = 0) => rec(sec, port, `RCETL,,${order},${lever},30,B,${engine}`);
    const rpm = (sec, source, n, v, pitch) => rec(sec, 'd6', `ERRPM,${source},${n},${v},${pitch},A`);
    return {
      telegraph: show(lanes([etl(1, 'c12', 'A', '04'), etl(5, 'c12', 'O', '13'), etl(7, 'c12', 'A', '13'), etl(1, 'c2', 'A', '02'), etl(9, 'c2', 'A', '')])),
      // A ship going astern reaches below the zero line; a log at rest that reads −0.1 does not move it.
      astern: [-0.1, -3.4].map(v => T.speeds({ points: { stw: { t: [0, 1000, 2000], v: [8, 2, v] } } }, 0, 3000, names.tr).map(l => [l.key, l.min, l.max])),
      speeds: show(lanes([rpm(1, 'E', 0, -480, ''), rpm(1, 'S', 1, 95, 100), rpm(2, 'S', 1, 90, 100), rpm(1, 'S', 2, 94, 40), rpm(2, 'S', 2, 94, 35)])),
      rot: show(lanes([rec(1, 'c2', 'HEROT,-12.0,A'), rec(2, 'c2', 'HEROT,-13.0,V')])),
      none: [lanes([]).length, T.lanes(undefined, 0, 1, names).length, T.heightOf([], [{}])],
    };
  },

  // Propulsion orders lie over the value they order; without one, the lever; two engines and two possible lanes stay apart.
  propulsion() {
    const prc = (sec, body, port = 'd6') => rec(sec, port, 'ERPRC,' + body), rpm = (sec, source, n, v, pitch = '') => rec(sec, 'd7', `ERRPM,${source},${n},${v},${pitch},A`);
    return {
      over: show(lanes([rpm(1, 'E', 0, 50), rpm(2, 'E', 0, 20), prc(1, '40.0,A,55.0,R,,V,B,0'), prc(2, '-30.0,A,-35.0,R,,V,B,0')])),
      two: show(lanes([rpm(1, 'S', 1, 50), rpm(1, 'S', 2, 51), prc(1, ',V,55.0,R,,V,B,1'), prc(1, ',V,56.0,R,,V,B,2')])),
      apart: show(lanes([rpm(1, 'S', 1, 50), rpm(1, 'E', 1, 480), prc(1, ',V,55.0,R,,V,B,1')])).map(l => [l.key, l.range, l.series.length]),
      alone: show(lanes([prc(1, ',V,55.0,R,,V,B,0')])),
      pitch: show(lanes([rpm(1, 'S', 0, 100, 5), rpm(2, 'S', 0, 100, 20), prc(1, '10.0,A,100.0,P,10.0,P,B,0'), prc(2, '30.0,A,100.0,P,30.0,P,B,0')])),
      blades: show(lanes([prc(1, '10.0,A,,V,2.0,D,B,0'), prc(2, '-10.0,A,,V,-3.0,D,B,0')])),
      lever: show(lanes([prc(1, '10.0,A,,V,,V,B,0'), prc(2, '-60.0,A,,V,,V,B,0'), prc(1, '40.0,A,50.0,P,,V,B,1'), prc(2, '40.0,A,60.0,P,,V,B,1')])),
      invalid: lanes([prc(1, '10.0,V,,V,,V,B,0')]).length,
      before: show(lanes([prc(5, ',V,55.0,R,,V,B,0'), prc(15, ',V,60.0,R,,V,B,0')], 10, 30))[0].series[0][2],
    };
  },

  // Thrusters: the quantity that moves, order and response; an idle one is left out, and two inputs for one number are named.
  thruster() {
    const trc = (sec, body, port = 'c4') => rec(sec, port, 'ERTRC,' + body), trd = (sec, body, port = 'c4', talker = 'ER') => rec(sec, port, talker + 'TRD,' + body);
    const sides = list => show(list).map((l, i) => ({ ...l, sided: list[i].sided }));
    const list = lanes([trc(1, '1,,V,0.0,D,,B,C'), trc(5, '1,,V,-15.0,D,,B,C'), trd(1, '1,,V,0.2,D,'), trd(6, '1,,V,-14.0,D,'), trc(1, '2,40.0,P,10.0,P,,B,C'), trc(5, '2,60.0,P,10.0,P,,B,C')]);
    return {
      lanes: sides(list), readout: T.readout(list, 6000, names.tr),
      bare: sides(lanes([rec(1, 'c4', 'ERTRC,1,,0.0,A'), rec(2, 'c4', 'ERTRC,1,,-33.5,A'), rec(3, 'c4', 'ERTRD,1,,-30.0,A')])),
      idle: lanes([trd(1, '1,,V,0.2,D,'), trd(2, '1,,V,0.4,D,'), trd(1, '2,,V,5.0,D,'), trd(2, '2,,V,5.0,D,')]).length,
      inputs: show(lanes([trd(1, '1,0.0,R,,V,'), trd(2, '1,90.0,R,,V,'), trd(1, '1,3.0,R,,V,', 'c9', 'II')]))[0],
    };
  },

  // Depth: one line per reference and input, 0 m at the top; two sentences of one sounder for the same reference are one line.
  depth() {
    const list = lanes([rec(1, 'd4', 'SDDPT,12.0,2.5'), rec(2, 'd4', 'SDDBT,39.7,f,12.1,M,6.6,F'), rec(3, 'd4', 'SDDBK,16.4,f,5.0,M,2.7,F'), rec(4, 'd4', 'SDDPT,,'), rec(20, 'd4', 'SDDPT,8.0,2.5')]);
    const two = lanes([rec(1, 'd4', 'SDDPT,12.0,2.5'), rec(1, 'c1', 'SDDPT,12.5,0.0')]), ctx = surface(), at = { X: t => 50 + t * 5, left: 50, right: 450, top: 100, px: 1, end: 60000 };
    T.paint(ctx, list, at);
    return { lanes: show(list), two: show(two)[0].series.map(s => s[0]), readout: T.readout(list, 3000, names.tr),
      drawn: ctx.log.filter(e => e.ink === '#1c6dd0' && e.path?.length > 2).map(e => e.path), words: ctx.log.filter(e => e.kind === 'text').map(e => [e.text, e.y]) };
  },

  // Two instruments on one input are two lines with their talkers; one input each is named by the input alone.
  sources() {
    const at = (make, a, b) => lanes([[1, a], [2, b]].flatMap(([i, talker]) => [0, 1, 2].map(s => rec(s + i / 10, 'c1', talker + make(i * 10 + s)))).sort((x, y) => x.t - y.t));
    const labels = list => show(list).map(l => [l.key, l.series.map(s => [s[0], s[2].length])]);
    return { rudder: labels(at(v => `RSA,${v}.0,A,,V`, 'AG', 'II')), order: labels(at(v => `ROR,${v}.0,A,,V,B`, 'AG', 'II')), steer: labels(at(v => `HTD,V,${v}.0,R,M,N,,,,,,,,,,,,`, 'AG', 'AP')),
      depth: labels(at(v => `DPT,${v}.0,0.5`, 'SD', 'VD')), rot: labels(at(v => `ROT,${v}.0,A`, 'HE', 'TI')),
      // An order and its answer from two talkers are one telegraph; two answers for one engine are two.
      pair: labels(lanes([rec(1, 'e1', 'IIETL,,O,04,30,B,0'), rec(2, 'e1', 'RCETL,,A,04,30,B,0')])),
      telegraphs: labels(lanes([rec(1, 'e1', 'IIETL,,A,04,30,B,0'), rec(2, 'e1', 'RCETL,,A,11,30,B,0')])) };
  },
  // The first moment of the window has the last value of every instrument, not only of the one that reported last.
  before() {
    const rpm = (sec, n, v) => rec(sec, 'd6', `ERRPM,E,${n},${v},,A`), list = lanes([rpm(60, 1, 90), rpm(75, 2, 95), rpm(90, 1, 91), rpm(105, 2, 96), rpm(120, 1, 92)], 80, 140);
    const old = lanes([rec(1, 'c1', 'HEROT,5.0,A'), rec(300, 'c2', 'TIROT,6.0,A')], 290, 320), etl = lanes([rec(1, 'd5', 'RCETL,,A,04,30,B,0')], 900, 960);
    return { values: list[0].series.map(s => T.valueAt(s, 80000)), old: show(old).map(l => l.series.length), etl: show(etl)[0].series[0][2] };
  },
  // Speeds change when they were received, not at the start of that second; of several in one second the last one counts.
  speeds() {
    const nav = { points: { sog: { t: [200, 950, 1950, 2950], v: [8, 8.1, 6, 5] }, stw: { t: [], v: [] } } }, list = T.speeds(nav, 0, 5000, names.tr);
    return { lanes: list.map(l => [l.key, l.series[0].points]), at: [1000, 1949, 1950].map(ms => T.valueAt(list[0].series[0], ms).value), none: T.speeds({ points: {} }, 0, 1, names.tr).length };
  },

  // The window: reports outside it are left out, except the last one before it, which may still apply.
  window() {
    return show(lanes([1, 8, 12, 25, 31].map(s => rec(s, 'c2', `HEROT,${s}.0,A`)), 10, 30));
  },

  // A report that says invalid ends the value before it, in the readout, the line and the steps, until the next valid one.
  invalid() {
    const x = t => t / 1000, y = v => -v, sent = [[0, 26], [16, 26], [32, 1639], [48, -49], [64, -49], [80, -50]];
    const speeds = (list, to = 90, from = 0) => lanes(list.map(([s, v]) => rec(s, 'c3', `ERXDR,T,${v}.0,R,TST1`)), from, to)[0].series[0];
    const s = speeds(sent), step = { ...s, step: true }, at = sec => T.valueAt(s, sec * 1000)?.value ?? null;
    const twice = speeds([[0, 26], [16, 1639], [32, 1639], [48, 26]]), last = speeds([[0, 26], [16, 26], [32, 1639]]);
    return {
      values: [0, 31.9, 32, 47.9, 48, 90].map(at), starts: T.trace(s.points, s.limit, x, y, s.ends).filter(p => p[2]).map(p => p[0]),
      steps: T.steps(step, 90000).map(p => [p.from / 1000, p.to / 1000, p.value, p.joined]),
      twice: [15, 16, 40, 48].map(sec => T.valueAt(twice, sec * 1000)?.value ?? null), last: [31, 32, 45].map(sec => T.valueAt(last, sec * 1000)?.value ?? null),
      // The window begins while the value is invalid.
      inside: [40, 48].map(sec => T.valueAt(speeds(sent, 90, 40), sec * 1000)?.value ?? null),
      readout: T.readout(lanes(sent.map(([sec, v]) => rec(sec, 'c3', `ERXDR,T,${v}.0,R,TST1`)), 0, 90), 40000, names.tr),
    };
  },

  // A line stops where reports stop; a telegraph stays at its last position, faint after two minutes.
  gaps() {
    const x = t => t / 1000, y = v => -v;
    const rot = lanes([1, 2, 3, 30, 31].map(s => rec(s, 'c2', `HEROT,${s}.0,A`)))[0].series[0];
    const slow = lanes([0, 20, 40, 60, 200].map(s => rec(s, 'c2', `HEROT,${s}.0,A`)), 0, 300)[0].series[0];
    const etl = lanes([rec(10, 'd6', 'RCETL,,A,04,30,B,0'), rec(300, 'd6', 'RCETL,,A,00,30,B,0')], 0, 400)[0];
    const order = lanes([rec(1, 'd5', 'AGROR,5.0,A,,V,B'), rec(2, 'd5', 'AGROR,6.0,A,,V,B'), rec(30, 'd5', 'AGROR,7.0,A,,V,B')])[0].series[0];
    const at = (s, sec) => T.valueAt(s, sec * 1000);
    return {
      starts: T.trace(rot.points, rot.limit, x, y).filter(p => p[2]).map(p => p[0]),
      columns: T.trace([[0, 1], [100, 5], [200, -5], [300, 2]], 10000, () => 7, y),
      slow: [slow.limit / 1000, T.trace(slow.points, slow.limit, x, y).filter(p => p[2]).map(p => p[0])],
      telegraph: T.steps(etl.series[0], 400000).map(p => [p.from / 1000, p.to / 1000, p.value, p.faint, p.joined]),
      order: T.steps(order, 60000).map(p => [p.from / 1000, p.to / 1000, p.value, p.faint, p.joined]),
      values: [at(rot, 0.5), at(rot, 13), at(rot, 13.1), at(etl.series[0], 131), at(etl.series[0], 350)],
      readout: T.readout([etl], 200000, names.tr),
    };
  },

  cues() {
    return T.cues({ A2: [{ start: 5, end: 6, spk: 'pilot', text: ' starboard\n ten ' }, { start: 1, end: 2, text: '  ' }], A1: [{ start: 2, text: 'midships' }] }, 1000);
  },

  // Painting: the order lies under the actual value, words fit their room, and nothing is drawn for an empty transcript.
  paint() {
    const list = lanes([rec(1, 'd5', 'AGRSA,4.0,A,,V'), rec(2, 'd5', 'AGRSA,5.0,A,,V'), rec(1, 'd5', 'AGROR,10.0,A,,V,B'), rec(1, 'd6', 'RCETL,,A,04,30,B,0')]);
    const ctx = surface(), at = { X: t => 50 + t * 5, left: 50, right: 350, top: 100, px: 1, end: 60000 };
    T.paint(ctx, list, at);
    const strip = surface();
    T.paintCues(strip, T.cues({ A1: [{ start: 1, end: 3, text: 'starboard ten and hold it' }, { start: 20, end: 21, text: 'midships' }] }, 0), 'words', at);
    const drawn = ctx.log.filter(e => e.path?.length && (e.kind === 'dashed' || e.ink === '#1c6dd0'));
    const inside = ctx.log.filter(e => e.path).flatMap(e => e.path).every(([, , y]) => y >= at.top && y <= at.top + T.heightOf(list, []));
    return { lines: drawn.map(e => [e.kind, e.path.length]), inside, height: [T.heightOf(list, []), T.heightOf(list, [{}])],
      words: ctx.log.filter(e => e.kind === 'text').map(e => e.text), strip: strip.log.filter(e => e.kind === 'text').map(e => e.text),
      bars: strip.log.filter(e => e.kind === 'rect').map(e => [e.r[0], e.r[2]]) };
  },

  // Values that come every ten seconds: a dot where each was reported, and the title says so. Not where they come every second, or when a lever is moved.
  sparse() {
    const every = (gap, make, to = 120) => Array.from({ length: to / gap }, (_, i) => make(i * gap, i)), rpm = (sec, i, n = 0) => rec(sec, 'd6', `ERRPM,S,${n},${i % 7 * 10},,A`), etl = (sec, i, order = 'A') => rec(sec, 'd6', `RCETL,,${order},0${i % 3},30,B,0`);
    const draw = (records, wide = 780, until = 120) => {
      const list = lanes(records.sort((a, b) => a.t - b.t), 0, until), ctx = surface();
      T.paint(ctx, list, { X: t => 50 + t / until * wide, left: 50, right: 50 + wide, top: 100, px: 1, end: until * 1000 });
      return { title: list[0].title(), words: ctx.log.filter(e => e.kind === 'text').map(e => e.text).filter(t => t.startsWith(list[0].title())), dots: ctx.log.filter(e => e.kind === 'dots').map(e => [e.ink, e.spots.map(p => p[0])]) };
    };
    const speeds = plot(400).draw(i => ({ sog: i % 20 ? null : 5, stw: i % 5 ? null : 4 }));
    return {
      ten: draw(every(10, rpm)), step: draw([...every(10, etl), ...every(10, (sec, i) => etl(sec, i, 'O'))]), second: draw(every(1, rpm)), narrow: draw(every(10, rpm), 130),
      // Each sentence twice; one shaft every second beside one every ten; a lever that reports only when it is moved.
      twice: draw(every(10, rpm).flatMap(r => [r, { ...r, t: r.t + 50 }])), two: draw([...every(10, rpm), ...every(1, (sec, i) => rpm(sec, i, 1))]),
      moved: draw([1, 3, 9, 14, 31, 35, 36, 60, 80, 83, 99, 119].map((sec, i) => etl(sec, i))),
      speeds: speeds.filter(e => e.kind === 'dots').map(e => [e.ink, e.spots.length, e.spots[1][0] - e.spots[0][0]]),
    };
  },

  // The curves saved as a picture: what the page shows, twice as sharp, with the legend above and what it is below.
  async picture() {
    const p = plot(400), saved = [], au = {}, marks = [[100, 'MADE UP NOTE']], hull = [], rudder = Array.from({ length: 60 }, (_, i) => rec(i * 10, 'd5', `AGRSA,${i % 30}.0,A,,V`));
    global.VDRI18n.t = key => ({ 'layout.navigation': 'Speed & heading' })[key] || key; global.BUILD_INFO = { version: '1.2.3' }; global.VDRViewUtil = { download: (...file) => saved.push(file) };
    global.VDRRadarView = new Function(require('fs').readFileSync(SRC + '/view_radar.js', 'utf8') + ';return VDRRadarView;')();
    const page = p.draw(i => ({ hdg: 90 + i / 60 }), { au, noteMarkers: () => marks, samples: () => hull, tz: () => 28800, S: { conning: { values: values(rudder) } } }), painted = p.painted.length;
    await p.nodes.plotSave.onclick();
    const [picture, strip] = p.painted.slice(painted), words = log => log.filter(e => e.kind === 'text').map(e => e.text);
    const drawn = (e, k) => e.path?.map(([c, x, y]) => [c, x * k, y * k]) ?? e.spots?.length ?? (e.r || [e.x, e.y]).map(v => v * k).concat(e.text || ''), chart = picture.slice(1, page.length + 1), rest = picture.slice(page.length + 1);
    const alike = (a, b) => typeof a === 'number' ? Math.abs(a - b) <= 1 : Array.isArray(a) ? a.length === b.length && a.every((x, i) => alike(x, b[i])) : a === b;
    p.nodes.cv.listeners.click({ clientX: 450 });
    return { twice: alike(chart.map(e => drawn(e, 1)), page.map(e => drawn(e, 2))), size: [picture.canvas.width, picture.canvas.height], below: strip.canvas.height - picture.canvas.height, legend: words(rest), ground: rest.at(-1),
      words: words(strip), saved, note: p.nodes.valuesNote.textContent, clicked: au.currentTime, painted: p.painted.length - painted };
  },

  // The distance between the hulls: solid where both headings are known, dashed where a course over the ground stands for that of the other ship, and nothing where neither is.
  distance() {
    const row = (t, metres, byCog) => [t, 1, 2, 0, metres, [1, 2, 0, false, byCog, 0]], keys = [], run = of => {
      const p = plot(400), html = (id, make) => { keys.push(make().match(/plot\.key\.\w+/g).filter(k => k.includes('dist'))); };
      const log = p.draw(() => ({}), { html, samples: () => Array.from({ length: 601 }, (_, t) => of(t)) });
      return log.filter(e => e.ink === '#d0021b' && e.path?.length).map(e => [e.kind, e.path.reduce((all, [c, x]) => { const t = Math.round((x - 50) / 756 * 600); if (c === 'M') all.push([t, t]); else all.at(-1)[1] = t; return all; }, [])]);
    };
    return { headings: run(t => row(t, 100 + t, false)), both: run(t => row(t, t >= 400 && t < 450 ? null : 100 + t, t >= 200 && t < 300 || t >= 500)), course: run(t => row(t, 100, true)), keys };
  },

  // Going astern has no sign in the speed over ground: a bar at the foot of the curve, and its name in the legend of the saved
  // picture, which has the keys of the page. Once with two stretches astern, a gap of ten seconds between two reports in the first; once with a course a little off, and never astern.
  async astern() {
    const p = plot(400), rmc = (sec, sog, cog) => rec(sec, 'c1', `GPRMC,,A,2400.0000,N,12100.0000,E,${sog.toFixed(1)},${cog.toFixed(1)},010130,,`), hdt = (sec, hdg) => rec(sec, 'c2', `HEHDT,${hdg.toFixed(1)},T`);
    global.VDRI18n.t = key => key; global.BUILD_INFO = { version: '1.2.3' }; global.VDRViewUtil = { download() {} }; global.VDRRadarView = new Function(require('fs').readFileSync(SRC + '/view_radar.js', 'utf8') + ';return VDRRadarView;')();
    const look = async cog => {
      const nav = await V.navSeries(Array.from({ length: 600 }, (_, sec) => [rmc(sec, 2, cog(sec)), hdt(sec, 90)]).flat().filter(r => r.t < 210000 || r.t > 218000));
      const log = p.draw(() => ({}), { nav }), bars = list => list.filter(e => e.kind === 'rect' && e.ink === '#343a40').map(e => e.r.map(v => +v.toFixed(1)));
      const start = p.painted.length; await p.nodes.plotSave.onclick();
      return { bars: bars(log), picture: p.painted.slice(start).flat().filter(e => e.kind === 'text').map(e => e.text).filter(t => t.startsWith('plot.key.')) };
    };
    return { two: await look(sec => sec >= 200 && sec < 260 || sec >= 500 ? 270 : 90), little: await look(() => 172) };
  },

  // Playing goes on while this window lies under another program: curves in the second window are seen all the time.
  covered() {
    const paint = seen => { const p = plot(400); document.hidden = true; p.nodes.cv.ownerDocument = seen ? {} : document; p.draw(() => ({})); return p.painted.length; };
    return { here: paint(false), second: paint(true) };
  },

  // The plot with its curves over three hours, then over one minute on either side of the position.
  range() {
    const node = more => ({ style: { setProperty() {} }, listeners: {}, addEventListener(k, f) { this.listeners[k] = f; }, closest: () => null, ...more });
    const options = [0, 600, 120].map(value => ({ value: String(value), hidden: false }));
    const box = { width: 890, height: 400, left: 0, top: 0 }, shown = surface(), painted = [];
    for (const k of ['clearRect', 'drawImage']) shown[k] = () => {};
    const nodes = { cv: node({ getContext: () => shown, getBoundingClientRect: () => box, getClientRects: () => [box] }), trendHint: {}, cvHover: {}, cvRead: {}, plotRange: { value: '0', options, hidden: null }, plotSave: {} };
    global.VDR = V; global.VDRTrend = T; global.VDRI18n = { getLocale: () => 'zh-TW' }; global.window = { devicePixelRatio: 1 };
    global.document = { hidden: false, addEventListener() {}, createElement: () => ({ getContext: () => { const g = surface(); g.clearRect = () => {}; painted.push(g.log); return g; } }) };
    const plotted = new Function(require('fs').readFileSync(SRC + '/view_plot.js', 'utf8') + ';return VDRPlotView;')();
    const at = t => new Date(t * 1000).toISOString().slice(11, 21), au = {}, make = DUR => plotted.create({ $: id => nodes[id], tr: names.tr, esc: String, html() {}, fmtClock: at, DUR, incident: 5430000, tz: () => 0, timeAt: place => place, placeOf: utc => utc,
      tNow: () => now, nav: { series: Array.from({ length: DUR }, (_, i) => ({ utc: i, sog: 5, stw: 5, hdg: 90 })) }, au, noteMarkers: () => marks, samples: () => hull, tick() {}, S: { conning: { values: values(rudder) } },
      sourceLabel: String, editor: () => null, conningRows: [], lever: String });
    let hull = [];
    const marks = [], rudder = Array.from({ length: 1080 }, (_, i) => rec(i * 10, 'd5', `AGRSA,${(i % 30).toFixed(1)},A,,V`));
    let now = 5400;
    const plot = make(10800), times = () => painted.at(-1).filter(e => e.kind === 'text' && /^\d\d:/.test(e.text)).map(e => e.text), cursor = () => shown.log.at(-1).path[0][1];
    const look = t => { now = t; plot.draw(t); return [times()[0], times().at(-1), cursor(), painted.length]; };
    // The line of the accident: where it is drawn, and whether it is the last thing painted, with its word.
    const accident = () => { const log = painted.at(-1), lines = log.filter(e => e.ink === '#1864ab'), words = log.filter(e => e.text === 'incidentMark'); return [lines.map(e => e.path), words.map(e => [e.x, e.y]), lines.length ? log.length - log.indexOf(lines[0]) : 0]; };
    const out = { choice: [nodes.plotRange.hidden, options.map(o => o.hidden)], whole: look(5400), accident: [accident()] };
    nodes.plotRange.value = '120'; nodes.plotRange.onchange(); out.near = look(5400); out.accident.push(accident());
    out.points = painted.at(-1).filter(e => e.ink === '#1c6dd0' && e.path).map(e => e.path.length);
    out.dots = [painted[0], painted.at(-1)].map(log => log.filter(e => e.kind === 'dots').map(e => [e.ink, e.spots.length]));
    // It stays while the position is in the middle half, and follows it from there; at the ends there is nothing to follow to.
    out.on = look(5429); out.moved = look(5431); out.start = look(3); out.accident.push(accident()); out.end = look(10799);
    nodes.cv.listeners.click({ clientX: 50 }); out.clicked = au.currentTime;
    nodes.plotRange.value = '0'; nodes.plotRange.onchange(); out.back = look(5400);
    // The distance between the hulls, from 18 km to 60 m at the position and out again: its scale, and how much of the height its line takes.
    const metres = value => {
      nodes.plotRange.value = value; plot.draw(now);
      const log = painted.at(-1), ys = log.filter(e => e.ink === '#d0021b' && e.path).flatMap(e => e.path.map(p => p.at(-1)));
      return [log.filter(e => e.kind === 'text' && /^[\d.]+k?m$/.test(e.text)).map(e => e.text), ys.length ? Math.round(Math.max(...ys) - Math.min(...ys)) : 0];
    };
    hull = Array.from({ length: 10800 }, (_, i) => [i, 24, 121, 5, 60 + Math.abs(i - 5400) * 10 / 3, null]); out.apart = ['0', '120'].map(metres);
    hull = hull.map(r => Math.abs(r[0] - 5400) < 100 ? [...r.slice(0, 4), null, null] : r); out.unknown = metres('120');
    make(100); out.short = nodes.plotRange.hidden;
    return out;
  },

  // The heading of a ship that steers north, and of one that turned more than once round: the scale, and how far the line goes within a second.
  north() {
    const { plotted, draw } = plot(400);
    const run = heading => {
      const log = draw(i => ({ hdg: ((heading(i) % 360) + 360) % 360 })), path = log.find(e => e.ink === '#6b4fa0' && e.path).path, drawn = path.map((q, i) => q[0] === 'L' ? Math.abs(q[2] - path[i - 1][2]) : 0);
      return [log.filter(e => e.kind === 'text' && e.text.endsWith('°')).map(e => e.text), Math.max(...drawn) < 100];
    };
    return { yaw: run(i => 1.5 * Math.sin(i / 6)), left: run(i => 10 - i / 30), below: run(i => 350 + i / 60), round: run(i => i), plain: run(i => 100 + i / 60),
      list: [[358.5, 0, 1.5, null, 359], [340, 350, 0, 10, 20, 30], [0, 100, 200, 300, 40], [10, 20], []].map(plotted.bearings) };
  },

  // The figures of both scales and the least distance between two of them, from the lowest chart to one of full height.
  low() {
    return [115, 200].map(height => {
      const log = plot(height).draw(i => ({ sog: i / 25, hdg: i % 360 }));
      return ['kn', '°'].map(unit => {
        const list = log.filter(e => e.kind === 'text' && e.text.endsWith(unit));
        return [list.map(e => parseFloat(e.text)), Math.min(...list.slice(1).map((e, i) => Math.abs(e.y - list[i].y)))];
      });
    });
  },

  scale() {
    return [0, 0.4, 9, 11, 16, 21, 95, 101, 480].map(T.roundUp);
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown curve test');
Promise.resolve(cases[name]()).then(result => console.log(JSON.stringify(result)));
