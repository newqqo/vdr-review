'use strict';
// Fixed Node entry point for test_vdr_targets.py: range, bearing, CPA and TCPA of AIS targets, their order and what
// they said about themselves (view_targets.js, vdr.js decodeAis). Every identity, position and text is invented.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
const T = require(SRC + '/view_targets.js'), V = require(SRC + '/vdr.js'), W = require(SRC + '/view_vessels.js'), D = require(SRC + '/dsp.js');
const round = (o, n = 3) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(n) + 0 : v]));
const mile = 1 / 60;

const bits = (value, width) => (BigInt(value) & ((1n << BigInt(width)) - 1n)).toString(2).padStart(width, '0');
const text = (value, chars) => [...value.padEnd(chars, '@')].map(c => bits(c.charCodeAt(0) % 64, 6)).join('');
function sentences(body, sec, seq = 1) {
  const fill = (6 - body.length % 6) % 6, padded = body + '0'.repeat(fill); let payload = '';
  for (let i = 0; i < padded.length; i += 6) { const v = parseInt(padded.slice(i, i + 6), 2); payload += String.fromCharCode(v + (v < 40 ? 48 : 56)); }
  const parts = payload.match(/.{1,56}/g);
  return parts.map((part, i) => { const line = `AIVDM,${parts.length},${i + 1},${parts.length > 1 ? seq : ''},A,${part},${i === parts.length - 1 ? fill : 0}`;
    return { t: sec * 1000, port: 3, s: '!' + line + '*' + [...line].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0') }; });
}
const voyage = (mmsi, { imo = 0, type = 0, destination = '' }) => bits(5, 6) + '00' + bits(mmsi, 30) + '00' + bits(imo, 30) + text('SYN01', 7) + text('SYNTHETIC ONE', 20) + bits(type, 8)
  + bits(50, 9) + bits(30, 9) + bits(8, 6) + bits(7, 6) + bits(1, 4) + bits(0, 20) + bits(85, 8) + text(destination, 20) + '00';

const cases = {
  approach() {
    const own = { lat: 0, lon: 0, sog: 10, cog: 0 };
    return {
      // Head on, 6 miles apart at 10 kn each: met in 18 minutes.
      headOn: round(T.approach(own, { lat: 6 * mile, lon: 0, sog: 10, cog: 180 })),
      // 3 miles on the beam, crossing towards us at the same speed.
      crossing: round(T.approach(own, { lat: 3 * mile, lon: 3 * mile, sog: 10, cog: 270 })),
      passed: round(T.approach(own, { lat: -2 * mile, lon: 0.5 * mile, sog: 0, cog: null })),
      together: round(T.approach(own, { lat: 0, lon: -1 * mile, sog: 10, cog: 0 })),
      silent: round(T.approach(own, { lat: 0, lon: 1 * mile, sog: null, cog: null })),
      noCourse: round(T.approach(own, { lat: 0, lon: 1 * mile, sog: 5, cog: null })),
      dateLine: round(T.approach({ lat: 60, lon: 179.99, sog: 0, cog: null }, { lat: 60, lon: -179.99, sog: 0, cog: null })),
    };
  },
  ahead() {
    return { north: round(T.ahead({ lat: 60, lon: 10, sog: 12, cog: 90 }, 300000), 6), over: round(T.ahead({ lat: 0, lon: 179.999, sog: 60, cog: 90 }, 60000), 6),
      unknown: T.ahead({ lat: 1, lon: 2, sog: null, cog: 90 }, 60000) };
  },
  closest() {
    const lat = 24, east = nm => nm / 60 / Math.cos(lat * Math.PI / 180), north = nm => nm / 60, min = 60000;
    // Own ship: 12 kn north, a position every second for 20 minutes.
    const own = [];
    for (let s = 0; s <= 1200; s++) own.push([s * 1000, lat + north(12 * s / 3600), 121]);
    const run = (track, { speed = () => 12, from = 0, to = 20 * min, mine = own } = {}) => { const r = W.closest(mine, speed, from, to)(track); return r && { ...round({ t: r.t, range: r.range, bearing: r.bearing }), row: r.row[0] }; };
    // Another ship 2 NM ahead and 0.4 NM to the right, 8 kn south: abeam after 6 minutes. Reports every 10 s, 3 s off the full minute.
    const meet = (dt, first = 3) => { const out = []; for (let s = first; s <= 1200; s += dt) out.push([s * 1000, lat + north(2 - 8 * s / 3600), 121 + east(0.4), 8, 180]); return out; };
    const wrong = meet(10); wrong.splice(20, 0, [198 * 1000 + 500, lat + north(0.6), 121, 8, 180]);
    const berth = [[0, lat, 121 + east(0.05), 0, null], [180000, lat, 121 + east(0.05), 0, null], [360000, lat, 121 + east(0.05), 0, null]], still = own.map(([t]) => [t, lat, 121]);
    return {
      meet: run(meet(10)),
      // Heard only once every two minutes: nothing between is assumed, the closest report counts.
      seldom: run(meet(120)),
      // A window that ends before they meet.
      early: run(meet(10), { to: 4 * min }), late: run(meet(10), { from: 8 * min }),
      wrong: run(wrong),
      // A ship on the next berth: not while both are stopped, but as soon as the own ship moves.
      berthed: run(berth, { mine: still, speed: () => 0 }), leaving: run(berth, { mine: still, speed: t => t >= 200000 ? 1 : 0 }), unknown: run(berth, { mine: still, speed: () => null }),
      nothing: [run([]), run(meet(10), { mine: [] }), run([[99 * min, lat, 121, 5, 0]])],
      line: run([[0, 0, -179.99, 5, 0], [30000, 0, -179.99, 5, 0]], { mine: [[0, 0, 179.99], [30000, 0, 179.99]] }),
    };
  },
  hulls() {
    // The own ship, 200 m by 30 m with the antenna 20 m from the stern, makes 12 kn north past a ship at a berth, bow towards it, 0.1 NM to the east.
    const lat = 24, east = nm => nm / 60 / Math.cos(lat * Math.PI / 180), north = nm => nm / 60, own = [], mine = { A: 180, B: 20, C: 15, D: 15 }, size = { A: 100, B: 50, C: 10, D: 10 };
    for (let s = 0; s <= 1200; s++) own.push([s * 1000, lat + north(12 * s / 3600), 121]);
    const berth = (heading, x = 0.1) => [0, 180, 360, 540].map(s => [s * 1000, lat + north(1), 121 + east(x), 0, null, heading]);
    const run = (track, theirs = size, hull = { size: mine, heading: () => 0 }) => { const r = W.closest(own, () => 12, 0, 1200000, hull)(track, theirs); return { t: r.t, hull: r.hull == null ? null : +r.hull.toFixed(1), metres: Math.round(r.range * 1852) }; };
    return { bow: run(berth(270)), away: run(berth(90)), noHeading: run(berth(null)), noSize: run(berth(270), null), noOwn: run(berth(270), size, null), silent: run(berth(270), size, { size: mine, heading: () => null }),
      far: run(berth(270, 1.2)), through: run(berth(270, 0.05)),
      // Without a heading the course serves, but only for a ship that is moving.
      course: run([[290000, lat + north(1), 121 + east(0.1), 0.6, 270, null], [310000, lat + north(1), 121 + east(0.1), 0.6, 270, null]]),
      order: T.sorted([['1', 30, 0.2], ['2', null, 0.01], ['3', null, 0.5], ['4', 0, 0.3]].map(([mmsi, hull, range]) => ({ mmsi, hull, range })), 'hull', false).map(r => r.mmsi).join('') };
  },
  /** A heading that stops shortly before the closest moment: the hulls are compared only where no nearer moment lacks one. */
  headings() {
    const lat = 24, east = nm => nm / 60 / Math.cos(lat * Math.PI / 180), north = nm => nm / 60, size = { A: 100, B: 50, C: 10, D: 10 }, own = [];
    for (let s = 0; s <= 1200; s++) own.push([s * 1000, lat + north(12 * s / 3600), 121]);
    // At a berth 0.1 NM off the course line, passed after 5 minutes.
    const other = heading => Array.from({ length: 21 }, (_, i) => [i * 60000, lat + north(1), 121 + east(0.1), 0, null, heading(i * 60)]);
    const run = (mine, theirs = () => 0) => { const r = W.closest(own, () => 12, 0, 1200000, { size, heading: mine })(other(theirs), size); return [Math.round(r.t / 1000), Math.round(r.range * 1852), r.hull == null ? null : Math.round(r.hull)]; };
    return { known: run(() => 0), before: run(ms => ms < 240000 ? 0 : null), after: run(ms => ms > 420000 ? 0 : null), far: run(ms => ms < 240000 || ms > 360000 ? null : 0), theirs: run(() => 0, s => s < 240 ? 0 : null) };
  },
  /** The list of vessels near the own ship: the distance between two reports of a ship at anchor, and wrong positions. */
  vessels() {
    const lat = 24, place = (sec, y, x, sog = 0, hdg = null) => [sec * 1000, lat + y / 111132, 121 + x / D.lonScale(lat), sog, null, hdg], every = (step, make) => Array.from({ length: 3600 / step + 1 }, (_, i) => make(i * step));
    const own = every(1, s => place(s, s * 5 - 9000, 0)), moored = every(1, s => place(s, 0, 0)), list = (mine, track) => Math.round((W.closest(mine, () => null, 0, 3600000)(W.plausible(W.windowTrack(track, 0, 3600000)))?.range ?? NaN) * 1852);
    // With a limit, as the list uses it: the same for all that came nearer, and never a nearer one for the others.
    const limited = [0, 1000, 2900, 3100, 9000].map(x => { const t = every(10, s => place(s, 0, x, 5)), [a, b] = [Infinity, 3000 / 1852].map(limit => W.closest(own, () => null, 0, 3600000, null, limit)(t)?.range ?? Infinity); return a < 3000 / 1852 ? a === b : b >= a; });
    const anchored = Array.from({ length: 22 }, (_, i) => place(i * 180 - 90, 0, 100)), wrong = every(10, s => place(s, 0, 4000, 0)); wrong.splice(180, 1, place(1800, 0, 0, 0));
    const still = W.windowTrack(anchored, 0, 3600000), known = Array.from({ length: 3601 }, (_, s) => W.placeAt(still, s * 1000)).filter(p => p).length;
    return { limited, passing: list(own, anchored), berth: list(moored, every(180, s => place(s, 40, 0))), wrong: list(own, wrong), dropped: wrong.length - W.plausible(wrong).length, same: W.plausible(wrong) === W.plausible(wrong), known,
      few: [[], [place(0, 0, 0)], [place(0, 0, 0), place(10, 0, 90000)]].map(t => W.plausible(t).length),
      headings: [[359, 1, 0], [340, 20, 340, 20, 350], [90, null, 100, 80], [181, 179, 180], [null], []].map(W.middleHeading) };
  },
  order() {
    const rows = [['1', 3, 0.4, 5, 'B'], ['2', 1, 2, -4, ''], ['3', 2, null, null, 'A'], ['4', 0.5, 0.1, -1, 'C']].map(([mmsi, range, cpa, tcpa, name]) => ({ mmsi, range, cpa, tcpa, name }));
    const order = (key, down = false) => T.sorted(rows, key, down).map(r => r.mmsi).join('');
    return { range: order('range'), far: order('range', true), cpa: order('cpa'), cpaDown: order('cpa', true), tcpa: order('tcpa'), name: order('name'),
      close: [[0.4, 5], [0.4, 13], [0.6, 5], [0.4, -1], [0.4, null], [null, null]].map(([cpa, tcpa]) => T.close({ cpa, tcpa }, { cpa: 0.5, tcpa: 12 })) };
  },
  /** What the hull model may use: sizes with a known antenna, and a heading or the course of a vessel under way. */
  sizes() {
    const size = (A, B, C, D) => W.hullSize({ A, B, C, D }) !== null, row = (sog, cog, hdg) => W.pointing([0, 0, 0, sog, cog, hdg]);
    // Part B of the static data of a craft that belongs to a ship (98...) names the ship where others send their size.
    const part = mmsi => bits(24, 6) + '00' + bits(mmsi, 30) + '01' + bits(37, 8) + bits(0, 42) + text('SYN04', 7) + bits(200000103, 30) + bits(0, 6);
    const { statics } = V.decodeAis([...sentences(part(982000001), 0), ...sentences(part(200000104), 1)]);
    return { sizes: [size(100, 20, 10, 10), size(0, 120, 10, 10), size(0, 120, 0, 20), size(0, 0, 10, 10), size(NaN, 20, 10, 10), size(-1, 20, 10, 10)],
      pointing: [row(5, 90, 80), row(5, 90, null), row(0.4, 90, 80), row(0.4, 90, null), row(null, 90, null), row(5, null, null)],
      craft: statics[982000001], other: Object.keys(statics[200000104]).sort(),
      lon: [[179.9, -179.95], [-179.95, 179.9], [10, 20], [-90, 90], [120.5, 120.25]].map(([lon, ref]) => +D.lonNear(lon, ref).toFixed(6)) };
  },
  statements() {
    const m = 200000101, d = V.decodeAis([...sentences(voyage(m, { imo: 9000001, type: 71, destination: 'PORT ONE' }), 0), ...sentences(voyage(m, { imo: 9000001, type: 71, destination: 'PORT ONE' }), 360),
      ...sentences(voyage(m, { destination: 'PORT TWO' }), 720), ...sentences(voyage(200000102, {}), 730),
      ...sentences(bits(24, 6) + '00' + bits(200000103, 30) + '01' + bits(37, 8) + bits(0, 42) + text('SYN03', 7) + bits(5, 9) + bits(5, 9) + bits(2, 6) + bits(2, 6) + bits(0, 6), 740)]);
    const list = d.details[m].destinations;
    return { details: d.details, statics: d.statics[m], at: [-1, 0, 719999, 720000].map(ms => T.destinationAt(list, ms)), types: [30, 32, 52, 71, 89, 99, 0, 38, null].map(T.shipType) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
