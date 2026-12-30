'use strict';
// Fixed Node entry point for test_vdr_moves.py (finding conning moves, view_moves.js). All sentences are synthetic.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
global.DSP = require(SRC + '/dsp.js');
const V = require(SRC + '/vdr.js'), T = require(SRC + '/view_trend.js'), M = require(SRC + '/view_moves.js');

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const rec = (sec, port, body) => ({ t: sec * 1000, port, s: nmea(body) });
const names = { tr: (key, p) => p ? key + '(' + Object.values(p).join('|') + ')' : key, sourceLabel: port => 'in ' + port, rowLabel: key => key, lever: code => 'c' + code };
const lanes = (records, from, to) => T.lanes(V.conningSeries(records.sort((a, b) => a.t - b.t)).values, from * 1000, to * 1000, names);
const find = (records, from = 0, to = 600) => Object.fromEntries(M.choices(lanes(records, from, to), from * 1000, to * 1000).map(c => [c.key, c.hits.map(h => ({
  t: h.t / 1000, to: h.to / 1000, peak: h.peak, already: h.already, order: h.order == null ? null : h.order / 1000, answer: h.answer == null ? null : h.answer / 1000,
  alone: h.alone, who: h.who.map(w => w()), first: h.first, at: h.at / 1000 }))]));
// Engine telegraph: order (O) or answer (A), lever step and engine.
const etl = (sec, kind, step, engine = 1, port = 'd2') => rec(sec, port, `IIETL,000000,${kind},${step},20,B,${engine}`);
const rsa = (sec, stbd) => rec(sec, 'd5', `AGRSA,${stbd.toFixed(1)},A,,V`);
const rpm = (sec, value, n = 0) => rec(sec, 'd6', `IIRPM,S,${n},${value.toFixed(1)},,A`);
// A value reported every second, given as [from, to, value] stretches.
const every = (make, ...parts) => parts.flatMap(([a, b, v]) => Array.from({ length: b - a }, (_, i) => make(a + i, v)));

/** Merged navigation data (nmea.js navSeries) with one report a second. */
const navOf = rows => ({ points: Object.fromEntries(['sog', 'stw'].map(key => { const some = rows.filter(o => o[key] != null); return [key, { t: some.map(o => o.utc * 1000), v: some.map(o => o[key]) }]; })) });
/** The view on these sentences, for so many seconds. */
function view(records, seconds, nav = navOf([])) {
  global.localStorage = { getItem: () => null, setItem() {} };
  const nodes = {}, shown = {}, revealed = [], $ = id => nodes[id] ||= { open: true, value: '', querySelector: () => null };
  const moves = M.create({ $, tr: names.tr, esc: String, html: (id, draw) => { shown[id] = draw(); }, fmtClock: s => String(s).padEnd(8), fmtDT: String, S: { conning: V.conningSeries(records.sort((a, b) => a.t - b.t)) }, CHS: {}, DUR: seconds, tz: () => 0, timeAt: place => place, tNow: () => 0, queryMs: t => t * 1000,
    seekReport() {}, reviewStart: () => 0, reviewEnd: () => seconds * 1000, editor: () => null, sourceLabel: names.sourceLabel, nav, conningRows: [], lever: names.lever, timeLink: (t, label) => label, clockMs: ms => 'at ' + ms / 1000, activity: () => [], analyse: async () => {}, reveal: id => revealed.push(id) });
  moves.tick(0);
  return { nodes, shown, revealed, pick: key => { nodes.movePick.value = key; nodes.movePick.onchange(); } };
}

const cases = {
  // Count time comparisons as well as the matches exactly at and just beyond the 30 s boundary.
  grouped() {
    let reads = 0;
    const time = ms => ({ valueOf() { reads++; return ms; } });
    const inputs = [0, 1].map(k => ({ label: () => String(k), limit: 10000,
      points: Array.from({ length: 300 }, (_, i) => {
        const t = i * 90000 + k * (30000 + i % 2);
        return [[time(t), 5 + k], [time(t + 1000), 0]];
      }).flat() }));
    const hits = M.meeting({ series: inputs }, 'over', 3, 0, 27000000);
    const show = h => [+h.t, h.to - h.t, h.peak, h.who.map(w => w())];
    // Both moves of one rudder are still in range. The other joins the first one.
    const rudders = [[[0, 6], [1000, -1], [10000, 7], [11000, -1]], [[20000, 9], [21000, -1]]];
    const lane = { series: rudders.map((points, k) => ({ ...inputs[k], points })) };
    return { count: hits.length, reads, first: hits.slice(0, 3).map(show), both: M.meeting(lane, 'stbd', 3, 0, 22000).map(show) };
  },
  // One place per order with its answer; an unanswered order and an answer alone are told apart.
  telegraph() {
    return find([etl(10, 'O', '04'), etl(12, 'A', '04'), etl(100, 'O', '14'), etl(103, 'A', '14'), etl(160, 'O', '00'), etl(161, 'A', '00'),
      etl(300, 'O', '12'), etl(320, 'O', '00'), etl(500, 'A', '13'), etl(540, 'A', '00')]);
  },
  /**
   * The answer of each order: the same step ordered again soon, answered within 2 s, late, and only the second time; the answer lever that stands
   * there already; an answer after the end of the period; the answer lever that passes the step and comes back, once in 3 s and once after 5 minutes;
   * one order that is never answered, before three answered in the same sentence; one answered after 12 s, before one that is never answered.
   */
  pairs() {
    const [stop, slow, dead, full] = ['00', '02', '11', '14'], pairs = (records, step, to = 600) => find(records.sort((a, b) => a.t - b.t), 0, to)[step].map(h => [h.t, h.to, h.order, h.answer, h.alone]);
    const again = late => [etl(100, 'O', stop), etl(100 + late, 'A', stop), etl(104, 'O', slow), etl(104 + late, 'A', slow), etl(108, 'O', stop), etl(108 + late, 'A', stop), etl(300, 'O', slow), etl(301, 'A', slow)];
    const passed = [etl(100, 'O', dead), etl(102, 'A', dead), etl(103, 'A', '12'), etl(105, 'A', dead), etl(400, 'O', stop), etl(402, 'A', stop)];
    return { soon: pairs(again(1), 'step0'), late: pairs(again(5), 'step0'), second: pairs(again(1).filter(r => r.t !== 101000), 'step0'),
      stood: pairs([etl(100, 'O', stop), etl(103, 'A', stop), etl(120, 'O', slow), etl(125, 'O', stop), etl(300, 'O', slow), etl(301, 'A', slow)], 'step0'),
      cut: [600, 700].map(to => pairs([etl(1, 'O', slow), etl(2, 'A', slow), etl(598.5, 'O', full), etl(600.5, 'A', full)], 'astern', to)),
      skipped: pairs([100, 160, 240, 340].flatMap((t, k) => [etl(t, 'O', stop), ...k ? [etl(t, 'A', stop)] : [], etl(t + 5, 'O', slow), etl(t + 5, 'A', slow)]), 'step0'),
      slowly: pairs([etl(80, 'O', stop), etl(92, 'A', stop), etl(94, 'O', slow), etl(95, 'A', slow), etl(100, 'O', stop), etl(300, 'O', slow), etl(301, 'A', slow)], 'step0'),
      passed: pairs(passed, 'step-1'), apart: pairs([etl(100, 'O', full), etl(102, 'A', full), etl(150, 'A', stop), etl(400, 'A', full)], 'astern') };
  },
  // Astern in steps: the first step is what was ordered at the start, the highest came later. The answer may be recorded first.
  steps() {
    const r = find([etl(99, 'A', '11'), etl(100, 'O', '11'), etl(102, 'O', '12'), etl(103, 'A', '12'), etl(240, 'O', '13'), etl(241, 'A', '13'), etl(400, 'O', '12'), etl(401, 'A', '12'), etl(500, 'O', '00')]);
    const late = find([etl(40, 'O', '11'), etl(41, 'A', '11'), etl(150, 'O', '13'), etl(152, 'A', '13')], 100, 600).astern;
    return { astern: r.astern, late, replied: [[0, 1011], [1011, 0], [0, 400], [400, 0], [0, 2600]].map(([order, answer]) => M.replied(order, answer)) };
  },
  // An order given before the window still applies at its start.
  before() {
    return find([etl(40, 'O', '14', 1), etl(50, 'O', '14', 2), etl(52, 'A', '14', 2), etl(130, 'O', '00', 1), etl(130, 'O', '00', 2), etl(131, 'A', '00', 2)], 100, 600).astern;
  },
  // Both engines together are one place; one engine alone is named.
  engines() {
    return find([etl(5, 'O', '03', 1), etl(5, 'O', '03', 2), etl(100, 'O', '14', 1), etl(102, 'O', '14', 2), etl(140, 'O', '00', 1), etl(140, 'O', '00', 2), etl(300, 'O', '12', 2), etl(330, 'O', '00', 2)]).astern;
  },
  // Two engines moved within the same half minute, but not alike.
  apart() {
    const one = [etl(100, 'O', '13'), etl(103, 'A', '13'), etl(300, 'O', '00'), etl(302, 'A', '00')], other = (t, step = '13', answer = null) =>
      [etl(20, 'A', '03', 2), etl(t, 'O', step, 2), ...(answer ? [etl(answer, 'A', step, 2)] : []), etl(300, 'O', '00', 2), etl(302, 'A', '00', 2)];
    const astern = (...records) => find(records.flat().sort((a, b) => a.t - b.t)).astern;
    return { silent: astern(one, other(105)), silentFirst: astern(one, other(95)), same: astern(one, other(101, '13', 110)),
      steps: astern([etl(100, 'O', '11'), etl(103, 'A', '11'), etl(300, 'O', '00'), etl(302, 'A', '00')], other(105, '14', 107)) };
  },
  // Propulsion orders of a ship without a telegraph: astern and stop, one place each; the engine that follows is listed apart.
  demand() {
    const prc = (sec, v, n = 0) => rec(sec, 'd8', `ERPRC,,V,${v.toFixed(1)},R,,V,B,${n}`), both = (s, v) => [prc(s, v, 1), prc(s, v, 2)].flat();
    const orders = every(prc, [0, 60, 50], [60, 90, 2], [90, 100, -20], [100, 150, -60], [150, 200, -2], [200, 260, 30]);
    const shaft = every((s, v) => rpm(s, v), [0, 70, 50], [70, 110, 5], [110, 160, -58], [160, 260, 0]);
    const twin = every(both, [0, 60, 50], [60, 90, -40], [90, 120, 0]).flat();
    const bells = [etl(10, 'O', '03', 0), etl(12, 'A', '03', 0)];
    const helm = every(rsa, [0, 260, 0]), show = p => [p.telegraph, p.rudder], of = r => ({ astern: r.demandAstern, stop: r.demandStop, reverse: r.reverse, keys: Object.keys(r) });
    return { one: of(find([...orders, ...shaft])), twin: of(find(twin)), astern: find(every(prc, [0, 60, -40])).demandAstern,
      busy: M.busy(lanes([...orders, ...helm], 0, 600), 0, 600e3).map(show), withBells: M.busy(lanes([...orders, ...helm, ...bells], 0, 600), 0, 600e3).map(show), none: Object.keys(find(shaft)) };
  },
  // Two engine speeds sent as XDR: the one inferred to be the order is found like an order.
  inferred() {
    const xdr = (role, n) => (s, v) => ({ t: s * 1000, port: 'c3', source: 'X', n, rpm: v, role });
    const parts = [[0, 60, 50], [60, 90, 1], [90, 150, -40], [150, 200, 0]], later = [[0, 65, 50], [65, 100, 2], [100, 160, -38], [160, 200, 0]];
    const pair = (...roles) => [...every(xdr(roles[0], 'T2'), ...parts), ...every(xdr(roles[1], 'T1'), ...later)], known = pair('order', 'actual');
    const drawn = (speeds, ...others) => T.lanes({ ...V.conningSeries(others).values, rpm: speeds }, 0, 600e3, names);
    const hits = (...of) => Object.fromEntries(M.choices(drawn(...of), 0, 600e3).map(c => [c.key, c.hits.map(h => [h.t / 1000, h.to / 1000, h.peak])]));
    return { plain: hits(known), unknown: hits(pair()), withBells: Object.keys(hits(known, etl(10, 'O', '03', 0), etl(12, 'A', '03', 0))),
      withDemands: Object.keys(hits(known, rec(5, 'd8', 'ERPRC,,V,50.0,R,,V,B,0'))), busy: M.busy(drawn(known, ...every(rsa, [0, 200, 0])), 0, 600e3).map(p => [p.telegraph, p.rudder]) };
  },
  // Large angles: one place until the rudder is back inside 25 degrees, a new one after reports stopped.
  rudder() {
    const r = find(every(rsa, [0, 20, 0], [20, 40, 31], [40, 45, 27], [45, 60, 35], [60, 80, 10], [80, 90, -33], [90, 100, 0], [100, 110, 32], [200, 210, 32], [210, 220, 0]));
    // Never 30 degrees: the largest angle to each side, in steps of 5, and no less than 10.
    const small = M.choices(lanes(every(rsa, [0, 20, 0], [20, 40, 17], [40, 50, 11], [50, 60, 0], [60, 80, -7], [80, 90, 0]), 0, 600), 0, 600e3)
      .map(c => [c.key, c.degrees, c.hits.map(h => [h.t / 1000, h.to / 1000, h.peak])]);
    return { stbd: r.stbd, port: r.port, keys: Object.keys(r), small };
  },
  // The sign of RPM is a direction of rotation: the shaft that always turns negative is not astern.
  shafts() {
    const r = find([...every((s, v) => rpm(s, v, 1), [0, 100, 90], [100, 130, 0], [130, 160, -60], [160, 170, 0]), ...every((s, v) => rpm(s, v, 2), [0, 100, -90], [100, 170, 0])]);
    // Where the clutch says which way is ahead, a ship that mostly went astern was still ahead for the rest.
    const clutch = [[0, 100, 80, '1000'], [100, 130, 0, '0000'], [130, 160, 60, '0800'], [160, 170, 0, '0000']].flatMap(([a, b, v, state]) =>
      Array.from({ length: b - a }, (_, i) => ({ t: (a + i) * 1000, port: 'c7', s: `$RYRCS, 300, 300, ${v},2,${state},0001*00` })));
    return { reverse: r.reverse, keys: Object.keys(r), clutch: find(clutch).reverse };
  },
  // A harbour manoeuvre, mostly astern (10 to 400 s) and a little ahead (400 to 480 s): the orders say which sign is ahead, for each shaft by itself.
  harbour() {
    const shaft = (n, way) => every((s, v) => rpm(s, v * way, n), [0, 15, 0], [15, 405, -60], [405, 412, 0], [412, 485, 60], [485, 500, 0]);
    const bells = [etl(10, 'O', '13'), etl(12, 'A', '13'), etl(400, 'O', '03'), etl(402, 'A', '03'), etl(480, 'O', '00'), etl(481, 'A', '00')];
    const prc = every((s, v) => rec(s, 'd8', `ERPRC,,V,${v.toFixed(1)},R,,V,B,0`), [0, 10, -2], [10, 400, -60], [400, 480, 60], [480, 500, 3]);
    const pitched = every((s, v) => rec(s, 'd6', `IIRPM,S,0,-90.0,${v.toFixed(1)},A`), [0, 15, 0], [15, 405, -40], [405, 485, 40], [485, 500, 0]);
    const of = (...records) => find(records.flat()).reverse.map(h => [h.t, h.to, h.peak, h.who]);
    return { bells: of(bells, shaft(0, 1)), other: of(bells, shaft(0, -1)), twin: of(bells, shaft(1, 1), shaft(2, -1)), prc: of(prc, shaft(0, 1)), idle: of(bells, etl(5, 'O', '00', 2), shaft(0, 1)),
      none: of(shaft(0, 1)), stopped: of(etl(5, 'O', '00'), shaft(0, 1)), pitched: of(bells, pitched), oneWay: of(bells, every((s, v) => rpm(s, v), [0, 500, 90])) };
  },
  // Rudder movements of 10 degrees or more: small corrections and a slow drift do not count, a turn back does.
  helm() {
    const moves = (...parts) => M.helmMoves(every((s, v) => [s * 1000, v], ...parts)).map(t => t / 1000);
    return { still: moves([0, 60, 2]), small: moves([0, 20, 0], [20, 40, 5], [40, 60, -4]), there: moves([0, 20, 0], [20, 40, 15], [40, 60, 0]),
      ramp: M.helmMoves(Array.from({ length: 40 }, (_, i) => [i * 1000, Math.min(20, Math.max(0, i - 10))])).map(t => t / 1000),
      zigzag: moves([0, 20, 0], [20, 23, 20], [23, 26, -20], [26, 40, 20]) };
  },
  // Periods: many moves within 5 minutes, not overlapping, in time order; sound changes the ranking only.
  busy() {
    const quiet = every(rsa, [0, 3600, 0]).filter(r => !(r.t >= 1000e3 && r.t < 1200e3) && !(r.t >= 2400e3 && r.t < 2600e3));
    const first = Array.from({ length: 4 }, (_, i) => every(rsa, [1000 + i * 40, 1020 + i * 40, 20], [1020 + i * 40, 1040 + i * 40, 0])).flat();
    const second = every(rsa, [2400, 2430, 20], [2430, 2460, 0], [2460, 2600, 0]);
    const bells = [etl(1, 'O', '04'), etl(1, 'A', '04'), etl(2400, 'A', '00'), etl(2430, 'A', '14'), etl(2500, 'A', '00'), etl(3400, 'A', '02')];  // orders are hardly recorded
    const list = M.busy(lanes([...quiet, ...first, ...second, ...bells], 0, 3600), 0, 3600e3), show = p => [p.from / 1000, p.to / 1000, p.telegraph, p.rudder];
    const plain = M.ranked(list).map(show);
    const heard = M.ranked(list.map((p, i) => ({ ...p, sound: i ? 300e3 : 0 }))).map(show);
    return { list: list.map(show), plain, heard };
  },
  // The moves in the half minute before the one a period begins with count too: the busiest five minutes would be missed.
  whole() {
    const bells = times => times.map((s, i) => etl(s, 'O', i % 2 ? '03' : '00')), of = times => M.busy(lanes([etl(1, 'O', '03'), ...bells(times)], 0, 3600), 0, 3600e3).map(p => [p.from / 1000, p.to / 1000, p.telegraph]);
    return [of([100, 115, 130, 375, 380]), of([200, 210, 220, 230, 495, 500, 505])];
  },
  // The helm reported by two instruments, one of which stands still: the periods are those of the one that moves, whichever input comes first.
  still() {
    const helm = port => Array.from({ length: 5 }, (_, i) => every((s, v) => rec(s, port, `AGRSA,${v.toFixed(1)},A,,V`), [100 + i * 30, 115 + i * 30, 20], [115 + i * 30, 130 + i * 30, 0])).flat();
    const fixed = port => every((s, v) => rec(s, port, `IIRSA,${v.toFixed(1)},A,,V`), [0, 400, 0]), of = records => M.busy(lanes(records, 0, 600), 0, 600e3).map(p => [p.from / 1000, p.rudder]);
    return [of(helm('c4')), of([...fixed('c2'), ...helm('c4')]), of([...helm('c2'), ...fixed('c4')])];
  },
  // At sea the autopilot corrects all the time; then the ship is steered by hand. Only what was steered by hand counts, as far as the recording says who steered.
  autopilot() {
    const htd = (mode, override = 'V', port = 'd6', talker = 'AG') => (s) => rec(s, port, `${talker}HTD,${override},,,${mode},N,,,,,90.0,,,T,A,A,,90.0`);
    const swings = (from, count, gap) => Array.from({ length: count }, (_, i) => every(rsa, [from + i * gap, from + (i + .5) * gap, 12], [from + (i + .5) * gap, from + (i + 1) * gap, 0])).flat();
    const sea = swings(0, 15, 40), hand = swings(1200, 4, 60), helm = [...sea, ...hand];
    const of = (...modes) => { const records = [...helm, ...modes.flat()].sort((a, b) => a.t - b.t), V1 = V.conningSeries(records).values;
      return M.busy(T.lanes(V1, 0, 1800e3, names), 0, 1800e3, V1.steer).map(p => [p.from / 1000, p.rudder]); };
    const said = (make, from, to) => Array.from({ length: to - from }, (_, i) => make(from + i));
    return { silent: of([]), hand: of(said(htd('S'), 0, 1200), said(htd('M'), 1200, 1800)), track: of(said(htd('T'), 0, 1200), said(htd('M'), 1200, 1800)),
      override: of(said(htd('S'), 0, 1200), said(htd('S', 'A'), 1200, 1800)), rudder: of(said(htd('R'), 0, 1800)), always: of(said(htd('H'), 0, 1800)),
      two: of(said(htd('S'), 0, 1800), said(htd('M', 'V', 'd7'), 0, 1800)), stopped: of(said(htd('S'), 0, 300)), blank: of(said(htd('S'), 0, 300), said(htd(''), 300, 1800)) };
  },
  // Two places in turn: every lever keeps its own moves.
  turns() {
    return find(Array.from({ length: 300 }, (_, s) => rec(s, 'd2', `IIETL,,O,${s % 2 ? '00' : s < 200 ? '04' : '03'},20,${s % 2 ? 'C' : 'B'},0`)), 0, 300);
  },
  // What an own condition can be set for: all values drawn as curves but the telegraph, and the speed.
  offered() {
    const records = [etl(1, 'O', '04'), etl(2, 'A', '04'), ...every(rsa, [0, 60, 5]), ...every((s, v) => rec(s, 'd3', `SDDPT,${v.toFixed(1)},2.0,`), [0, 60, 30]),
      ...every((s, v) => rec(s, 'd7', `TIROT,${v.toFixed(1)},A`), [0, 60, 12]), ...every((s, v) => rec(s, 'd8', `ERTRD,1,,,${v.toFixed(1)},P,`), [0, 30, 0], [30, 60, 40])];
    const { nodes, shown, pick } = view(records, 60, navOf(Array.from({ length: 60 }, (_, i) => ({ utc: i, sog: 8 }))));
    pick('own'); nodes.ownValue.value = 'thruster1'; nodes.ownValue.onchange(); nodes.ownLimit.value = '30'; nodes.ownLimit.valueAsNumber = 30; nodes.ownLimit.oninput();
    return { keys: [...shown.ownValue.matchAll(/value="([^"]*)"/g)].map(m => m[1]), found: [...shown.moveList.matchAll(/at ([\d.]+)/g)].map(m => +m[1]) };
  },
  // A telegraph heard every ten seconds, every second, and only when it is moved: at 115 s stop, at 155 s full astern, at 400 s stop.
  heard() {
    const moves = [[0, '03'], [115, '00'], [155, '14'], [400, '00']], step = s => moves.filter(([from]) => from <= s).pop()[1];
    const rows = records => { const { shown, pick } = view(records, 600); pick('astern'); return shown.moveList.replace(/<[^>]*>/g, ''); };
    const sent = gap => Array.from({ length: 600 / gap }, (_, i) => [etl(i * gap, 'O', step(i * gap)), etl(i * gap + .4, 'A', step(i * gap))]).flat();
    return { ten: rows(sent(10)), second: rows(sent(1)), moved: rows(moves.map(([s, lever]) => etl(s, 'O', lever))) };
  },
  // Asked for from the curves: the panel comes to the front with the losses of speed. Without a speed there is nothing to ask for.
  asked() {
    const slowed = view([], 600, navOf(Array.from({ length: 600 }, (_, i) => ({ utc: i, sog: i < 300 ? 8 : Math.max(4, 8 - (i - 300)) })))), { nodes, shown, revealed } = slowed;
    nodes.plotFalls.onclick();
    return { hidden: [nodes.plotFalls.hidden, view([], 60).nodes.plotFalls.hidden], revealed, chosen: nodes.movePick.value, places: [...shown.moveList.matchAll(/moves\.fell/g)].length };
  },
  // An hour of port manoeuvres does not push out a short event later on.
  crowded() {
    const port = Array.from({ length: 90 }, (_, i) => every(rsa, [i * 40, i * 40 + 20, 20], [i * 40 + 20, i * 40 + 40, -20])).flat();
    const sea = [...every(rsa, [3600, 9000, 0]), ...every(rsa, [9000, 9030, 25], [9030, 9060, -25], [9060, 9090, 0])];
    return M.busy(lanes([...port, ...sea], 0, 9100), 0, 9100e3).map(p => [p.from / 1000, p.rudder]);
  },
  // A condition of the person's own: a value that wavers around the number is one place, and the peak is on the side asked for.
  own() {
    const depth = every((s, v) => rec(s, 'd3', `SDDPT,${v.toFixed(1)},2.0,`), [0, 60, 30], [60, 80, 14], [80, 90, 16], [90, 120, 12], [120, 200, 40], [300, 320, 9]);
    const helm = every(rsa, [0, 40, 5], [40, 60, 22], [60, 80, 0], [80, 100, -25], [100, 120, 0]);
    const twin = [...every((s, v) => rpm(s, v, 1), [0, 100, 90], [100, 140, 40], [140, 200, 90]), ...every((s, v) => rpm(s, v, 2), [0, 100, 90], [100, 140, 45], [140, 300, 90], [300, 330, 20])];
    const order = every((s, v) => rec(s, 'd4', `AGROR,${v.toFixed(1)},A,,V,B`), [0, 120, 30]);
    // Eased to 5 degrees and back is one place; over to the other side for a moment and back is two, also when only one side is looked for.
    const eased = every(rsa, [0, 20, -22], [20, 25, -5], [25, 45, -24], [45, 200, 0]), swung = every(rsa, [0, 20, -22], [20, 22, -5], [22, 24, 6], [24, 26, -5], [26, 45, -24], [45, 200, 0]);
    const of = (records, key, side, number, from = 0) => { const all = lanes(records, from, 400), lane = all.find(l => l.key === key);
      return M.meeting(lane, side, number, from * 1000, 400e3).map(h => [h.t / 1000, h.to / 1000, lane.text(h.peak), h.already, h.who.map(w => w())]); };
    const nav = Array.from({ length: 120 }, (_, i) => ({ utc: i, sog: i < 60 ? 8 : 12.5, stw: null, hdg: 90 })), speed = T.speeds(navOf(nav), 30e3, 100e3, names.tr);
    return { shallow: of(depth, 'depth', 'under', 15), deep: of(depth, 'depth', 'over', 30), late: of(depth, 'depth', 'under', 15, 100),
      stbd: of([...helm, ...order], 'rudder', 'stbd', 20), port: of(helm, 'rudder', 'port', 20), either: of(helm, 'rudder', 'either', 20).map(x => x.slice(0, 3)), none: of(helm, 'rudder', 'either', 30),
      eased: of(eased, 'rudder', 'port', 20).map(x => x.slice(0, 3)), swung: ['port', 'either'].map(side => of(swung, 'rudder', side, 20).map(x => x.slice(0, 3))),
      ordersOnly: of(order, 'rudder', 'stbd', 20), engines: of(twin, 'rpmS', 'under', 50), sides: Object.fromEntries(lanes([...depth, ...helm], 0, 400).map(l => [l.key, M.sidesOf(l)])),
      usual: Object.fromEntries([...lanes([...depth, ...helm, ...twin], 0, 400), ...speed].map(l => [l.key, M.usual(l)])), slow: M.usual(T.speeds(navOf([{ utc: 1, stw: 3.4 }]), 0, 9e3, names.tr)[0]),
      speeds: speed.map(l => [l.key, l.title(), l.series[0].points.length, l.max]), fast: M.meeting(speed[0], 'over', 12, 30e3, 100e3).map(h => [h.t / 1000, h.to / 1000, h.peak]) };
  },
  // Losses of speed, in time order: a sharp one, a slow one, one wrong report, a gap in the reports, and the scatter of a ship at rest.
  falls() {
    const lane = (points, limit = 10000) => ({ key: 'sog', title: () => 'SOG', text: v => v.toFixed(1) + ' kn', series: [{ label: () => 'SOG', points: points.map(([t, v]) => [t * 1000, v]), order: false, hold: false, limit }] });
    const line = (from, to, a, b) => Array.from({ length: to - from }, (_, i) => [from + i, Math.round((a + (b - a) * i / (to - from)) * 10) / 10]);
    const of = (points, from = 0, to = 4000, limit) => M.falls(lane(points, limit), from * 1000, to * 1000).map(h => [h.t / 1000, h.to / 1000, ...h.fell]);
    const sharp = [...line(0, 300, 8, 8), ...line(300, 304, 8, 4.6), ...line(304, 600, 4.6, 4.6), ...line(600, 900, 4.6, 1), ...line(900, 1200, 1, 1)];
    const wrong = [...line(0, 100, 6, 6), [100, 0], ...line(101, 200, 6, 6)], gap = [...line(0, 100, 6, 6), ...line(115, 200, 3, 3)];
    const rest = Array.from({ length: 600 }, (_, i) => [i, i % 7 < 3 ? .2 : 0]), many = Array.from({ length: 8 }, (_, i) => [...line(i * 200, i * 200 + 100, 5, 5), ...line(i * 200 + 100, i * 200 + 105, 5, 4 - i * .1), ...line(i * 200 + 105, i * 200 + 200, 4 - i * .1, 4 - i * .1)]).flat();
    const nav = sharp.map(([t, v]) => ({ utc: t, sog: v, stw: 3, hdg: 0 })), found = l => M.choices(l, 0, 1200e3).map(c => [c.key, c.group, c.hits.length]);
    return { sharp: of(sharp), late: of(sharp, 400, 500), wrong: of(wrong), gap: of(gap), slowReports: of(gap, 0, 4000, 30000), rest: of(rest), many: of(many).map(x => x[0]),
      choices: [found(T.speeds(navOf(nav), 0, 1200e3, names.tr)), found(T.speeds(navOf(nav.map(o => ({ ...o, sog: null }))), 0, 1200e3, names.tr)), found([])] };
  },
  covered() {
    return [M.covered([[0, 10], [5, 20], [30, 40]], 0, 100), M.covered([[0, 10], [2, 4]], 5, 8), M.covered([], 0, 5)];
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown moves test');
console.log(JSON.stringify(cases[name]()));
