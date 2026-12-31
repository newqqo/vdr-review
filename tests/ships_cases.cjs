// SPDX-License-Identifier: MIT
// Cases for test_vdr_ships.py: AIS files without a recording (src/ships.js) and what src/gatehouse.js and src/view_vessels.js read for it.
// Every ship, number, name and place is invented.
'use strict';
const path = require('node:path'), src = name => path.join(__dirname, '../scripts/vdr_review/src', name);
const G = require(src('gatehouse.js')), V = require(src('view_vessels.js')), S = require(src('ships.js'));

const T = Date.UTC(2030, 0, 1), ONE = 200000101, TWO = 200000102;
/** The headings of a raw data export that has all the columns read here. */
const HEAD = 'Base station time stamp,MMSI,Ship name,Latitude,Longitude,Course over ground,Speed over ground,AIS Message ID,IMO,Callsign,Heading,Size A,Size B,Size C,Size D,Type of ship and cargo';
/** A row of kind `kind` of ship `mmsi`, `s` seconds after T. */
const row = (s, mmsi, kind, { lat = '', lon = '', sog = '', cog = '', hdg = '', name = '', call = '', imo = '', size = ['', '', '', ''], type = '' } = {}, zone = ' UTC') =>
  [new Date(T + s * 1000).toISOString().slice(0, 19).replace('T', ' ') + zone, mmsi, name, lat, lon, cog, sog, kind, imo, call, hdg, ...size, type].join(',');
const read = (...rows) => G.parseCsvText([HEAD, ...rows].join('\r\n'), 8);
/** Tracks with seconds after T instead of ms. */
const seconds = track => track.map(([t, ...rest]) => [(t - T) / 1000, ...rest]);
const all = (of, f) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, f(v)]));

const cases = {
  /** One file as a harbour gives it: rows out of order, particulars in rows of their own, stations among the ships, the headings again in between. */
  reader() {
    const r = read(
      row(20, ONE, 1, { lat: 1, lon: 2, sog: 5, cog: 90, hdg: 91 }),
      row(0, ONE, 1, { lat: 1, lon: 1.9, sog: 102.3, cog: 360, hdg: 511 }),
      row(1, 0, 1, { lat: 1, lon: 2 }),
      HEAD,
      row(2, ONE, 5, { name: 'MADE UP ONE', call: 'SYN1', imo: 1234567, size: [100, 20, 10, 8], type: 70 }),
      row(3, TWO, 24, { name: 'MADE UP TWO' }),
      row(4, TWO, 18, { lat: 1.5, lon: 2.5, sog: 0, cog: 0 }),
      row(5, 2000001, 4, { lat: 1.1, lon: 2.2 }), row(3, 2000001, 4, { lat: 1.1, lon: 2.2 }), row(3, 2000001, 4, { lat: 1.1, lon: 2.2 }),
      row(6, 992000001, 21, { lat: 1.2, lon: 2.3 }),
      row(7, 111200001, 9, { lat: 1.3, lon: 2.4, sog: 120, cog: 45 }),
      row(8, 200000103, 5, { name: 'NEVER SEEN' }),
      row(9, TWO, 18, { lat: 91, lon: 181 }));
    const plain = G.parseCsvText('time,mmsi,lat,lon\n2030-01-01 00:00:00 UTC,2000001,1,2\n2030-01-01 00:00:00 UTC,002000002,1,2\n2030-01-01 00:00:00 UTC,' + ONE + ',1,2\n', 8);
    return { tracks: all(r.tracks, seconds), names: { ...r.names }, ships: { ...r.ships }, stations: all(r.stations, kind => all(kind, one => seconds(one.track))), rows: r.rows, skipped: r.skipped, missing: r.missing,
      without: [Object.keys(plain.tracks), Object.keys(plain.stations.base)] };
  },
  /** The long-range report gives only a tenth of a minute, and the same message can come again with the time of another station. */
  rough() {
    const at = (s, kind, lat, more) => row(s, ONE, kind, { lat, lon: 2, sog: 8, cog: 0, ...more });
    return { long: seconds(read(at(0, 1, 1), at(60, 27, 1.0017), at(300, 27, 1.0117), at(480, 27, 1.0183), at(700, 1, 1.0259)).tracks[ONE]).map(r => r[0]),
      late: seconds(read(at(0, 1, 1), at(5, 1, 1.0002), at(9, 1, 1), at(12, 1, 1.0004), at(50, 1, 1.0004)).tracks[ONE]).map(r => r[0]),
      resting: seconds(read(at(0, 1, 1, { sog: 0 }), at(9, 1, 1, { sog: 0 })).tracks[ONE]).map(r => r[0]) };
  },
  /** Two files of one evening, and the zone of the page changed: only times that name no zone move, those of the stations too. */
  files() {
    const one = read(row(0, ONE, 1, { lat: 1, lon: 2 }, ''), row(2, 2000001, 4, { lat: 1, lon: 2 }, ''), row(4, ONE, 5, { call: 'SYN1' }, '')), two = read(row(0, ONE, 1, { lat: 1, lon: 2 }, ''), row(10, ONE, 1, { lat: 1.1, lon: 2 }, ''), row(1, 2000001, 4, { lat: 1, lon: 2 }, ''), row(5, ONE, 5, { size: [100, 20, 10, 8] }, ''));
    const both = G.merge([one, two]), named = G.merge([read(row(0, ONE, 1, { lat: 1, lon: 2 }))]), hour = -8 * 3600000;
    const say = c => [c.rows, (c.first - hour - T) / 1000, (c.last - hour - T) / 1000, seconds(c.tracks[ONE]).map(r => r[0] + 8 * 3600), seconds(c.stations.base[2000001]?.track || []).map(r => r[0] + 8 * 3600)];
    return { both: say(both), about: { ...both.ships[ONE] }, moved: say(G.moved(both, -1)), kept: say(both), own: G.moved(named, 5) === named };
  },
  /** Files that have the same reports, not all of them alike: whichever comes first, one row or one file, the tracks and the particulars are the same, and what contradicts is counted once. */
  anyOrder() {
    const own = (s, more) => row(s, ONE, 1, { lat: 1 + s / 1e4, lon: 2, sog: 8, cog: 90, hdg: 91, ...more }), about = (s, name, ...size) => row(s, ONE, 5, { name, size });
    // Each has what the other lacks; written differently; another speed and course; a third and a fourth copy; another name in one second; and a size sent later.
    const a = [own(0, { hdg: '' }), own(20, { sog: 8.04 }), own(40, { sog: 12, cog: 270 }), own(60, { sog: '', cog: '' }), about(70, 'SYN A', 100, 20, 10, 10), about(100, 'SYN A', 60, 20, 8, 8), row(30, TWO, 5, { size: [50, '', 5, 5] })],
      b = [own(0, { sog: '', cog: '' }), own(20), own(40), own(60, { hdg: '' }), own(60, { hdg: 92 }), about(70, 'SYN B', 100, 20, 10, 10), about(80, '', 90, 20, 10, 10), row(31, TWO, 5, { size: [0, 50, 0, 10] })];
    const say = c => ({ track: seconds(c.tracks[ONE]), names: { ...c.names }, ships: { ...c.ships }, rows: c.rows, conflicts: c.conflicts }), merge = (...files) => say(G.merge(files.map(rows => read(...rows))));
    const first = merge(a, b), back = list => [...list].reverse(), before = read(...a), kept = JSON.stringify(before.tracks); G.merge([before, read(...b)]);
    return { first, same: [merge(b, a), merge(back(b), back(a)), merge([...a, ...b]), merge(back([...a, ...b])), merge(a, b, a, b)].map(c => JSON.stringify(c) === JSON.stringify(first)), alone: [merge(a).conflicts, merge(b).conflicts], kept: JSON.stringify(before.tracks) === kept };
  },
  /** An aircraft of which one file lacks speed and course, and contradicts the other once; a long-range message at the second and place of another report. */
  otherKinds() {
    const air = (s, more) => row(s, 111200101, 9, { lat: 1 + s / 1e4, lon: 2, ...more }), orders = list => list.length < 2 ? [list] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map(rest => [x, ...rest]));
    const a = [air(0, { sog: 120, cog: 45 }), air(10, { sog: 121, cog: 46 })], b = [air(0), air(10, { sog: 90, cog: 46 })], say = (...files) => { const c = G.merge(files.map(rows => read(...rows))); return JSON.stringify([all(c.stations.sar, s => seconds(s.track)), c.conflicts]); };
    const near = [row(0, ONE, 1, { lat: 1, lon: 2, sog: 10.4, cog: 90.4, hdg: 91 }), row(0, ONE, 27, { lat: 1, lon: 2, sog: 10, cog: 90 }), row(60, ONE, 1, { lat: 1, lon: 2.003, sog: 10.4, cog: 90.4, hdg: 91 })];
    const ways = list => [...new Set(list)].map(x => JSON.parse(x));
    return { air: ways([say(a, b), say(b, a), say([...a, ...b]), say([...b, ...a])]), long: ways(orders(near).map(rows => { const r = read(...rows); return JSON.stringify([seconds(r.tracks[ONE]), r.conflicts.size]); })) };
  },
  /** The way a hull lies where a ship sends no heading: along her course from 5 knots on, else not known. Her symbol goes by the course at a lower speed too. */
  hull() {
    const at = (s, [sog, hdg]) => [T + s * 1000, 1, 2 + s / 1e5, sog, 90, hdg], say = (a, b = a, s = 5) => { const p = S.shipAt([at(0, a), at(10, b)], T + s * 1000); return [p.heading, p.hull, p.byCog]; };
    return { said: say([3, 80]), fast: say([5, null]), slow: say([4.9, null]), unknown: say([null, null]), one: say([8, 80], [8, null]), slowing: [2, 8].map(s => say([6, null], [3, null], s)), last: say([6, null], [6, null], 60) };
  },
  /** Which ships there are in a period, and which of their reports; the own one is not among them. */
  heard() {
    const every = (from, to, step) => { const out = []; for (let s = from; s <= to; s += step) out.push([T + s * 1000, 1, 2 + s / 1e5, 5, 90, 90]); return out; };
    const tracks = { 200000101: every(0, 3600, 10), 200000102: every(0, 600, 10), 200000103: every(3000, 3600, 10), 200000104: every(1500, 1520, 10), 200000105: [] };
    const seen = own => all(V.heardIn(tracks, own, T + 1200000, T + 1800000), t => [(t[0][0] - T) / 1000, (t.at(-1)[0] - T) / 1000]);
    return [seen(null), Object.keys(seen('200000101'))];
  },
  /** A ship on her way between two reports, over a silence and after her last report: seconds after T, [north and east in thousandths of a degree, heading, faded, between]. */
  place() {
    const at = (s, north, east, hdg = null, sog = 6, cog = 0) => [T + s * 1000, 1 + north / 1000, 2 + east / 1000, sog, cog, hdg], round = x => x == null ? null : Math.round(x * 100) / 100 || 0;
    const show = (track, ...times) => times.map(s => { const p = S.shipAt(track, T + s * 1000); return p && [round((p.lat - 1) * 1000), round((p.lon - 2) * 1000), round(p.heading), p.faded, p.between]; });
    const track = [at(0, 0, 0, 350), at(10, 0.2, 0, 10), at(190, 4, 0, 10), at(420, 8, 0, 10)];
    // Two ships with one number, a mile apart: the one heard last. A single wrong position counts for nobody.
    const near = Array.from({ length: 20 }, (_, i) => at(i * 10, 0, 0, null, 0)), far = Array.from({ length: 20 }, (_, i) => at(i * 10 + 5, 20 + i * 0.03, 0, null, 0.6));
    const wrong = Array.from({ length: 12 }, (_, i) => at(i * 10, i === 5 ? 900 : i * 0.2, 0));
    return { way: show(track, -1, 0, 5, 10, 100, 190, 300, 420, 590, 610, 1021), two: show([...near, ...far].sort((a, b) => a[0] - b[0]), 100, 105, 111), wrong: show(wrong, 45, 50, 55),
      none: S.shipAt([], T), pieces: S.pieces(track).map(p => p.map(r => (r[0] - T) / 1000)), limit: S.JOIN_MS };
  },
  /** The clock that runs where there is no sound: it goes by the time that has passed, not by the number of its steps. */
  clock() {
    let now = 0, step = null, started = 0; const said = [], { setInterval, clearInterval } = globalThis;
    globalThis.setInterval = f => { step = f; return ++started; }; globalThis.clearInterval = () => { step = null; };
    try {
      const p = S.silent(100, () => now), out = []; for (const name of ['play', 'pause', 'timeupdate', 'ended', 'seeked', 'ratechange']) p.addEventListener(name, () => said.push(name));
      const pass = ms => { now += ms; step?.(); }, note = () => out.push([Math.round(p.currentTime * 1000) / 1000, p.paused, p.ended]);
      note(); p.play(); p.play(); pass(1000); note();            // twenty times as fast as it was
      pass(100); pass(1900); note();                             // the steps of a page nobody sees come late
      now += 500; p.playbackRate = 2; pass(1000); note();        // what has passed counts at the old speed
      p.pause(); now += 9000; p.currentTime = 10; note();        // standing still, and put somewhere
      p.play(); pass(500); note(); p.currentTime = 99; pass(1000); note();   // it stops at the end
      p.play(); pass(1000); note(); p.pause(); p.currentTime = -5; note(); p.currentTime = 1e9; note();
      return { out, started, said: [...new Set(said)], ends: said.filter(x => x === 'ended').length };
    } finally { Object.assign(globalThis, { setInterval, clearInterval }); }
  },
};

process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
