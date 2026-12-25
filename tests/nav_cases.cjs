'use strict';
// Fixed Node entry point for test_vdr_nav.py (one device per navigation value, nmea.js). All sentences are synthetic.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
global.DSP = require(SRC + '/dsp.js');
const V = require(SRC + '/vdr.js');

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const rec = (sec, port, body) => ({ t: Math.round(sec * 1000), port, s: nmea(body) });
const every = (from, to, step, make) => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => make(from + i * step)).flat();
const read = records => V.navSeries(records.sort((a, b) => a.t - b.t));
const hdt = (port, talker, value) => sec => rec(sec, port, `${talker}HDT,${value},T`);
const vtg = (port, talker, cog, sog) => sec => rec(sec, port, `${talker}VTG,${cog},T,,M,${sog},N,,K,A`);
const gga = (port, talker, minutes) => sec => rec(sec, port, `${talker}GGA,000000,1000.${minutes},N,12000.0,E,1,08,1,0,M,0,M,,`);
// Runs of one value: [first second, value].
const runs = p => [...p.v].reduce((out, v, i) => { if (!out.length || out[out.length - 1][1] !== v) out.push([p.t[i] / 1000, v]); return out; }, []);

const cases = {
  // Satellite receiver before speed log, gyro before satellite compass, log and autopilot, whatever the input order.
  kinds() {
    const n = read([...every(0, 20, 1, vtg('c1', 'VD', 41, 4.3)), ...every(.5, 20, 1, vtg('c5', 'GP', 40, 4)),
      ...every(0, 20, 1, hdt('c1', 'AG', 91.5)), ...every(.2, 20, 1, sec => rec(sec, 'c2', 'VDTHS,92.5,A')), ...every(.7, 20, 1, hdt('c9', 'HE', 90)),
      ...every(0, 20, 1, sec => rec(sec, 'c3', 'IIVHW,,T,,M,6.0,N,,K')), ...every(.5, 20, 1, sec => rec(sec, 'c4', 'VDVBW,7.0,,A,,,V'))]);
    return { sog: runs(n.points.sog), cog: runs(n.points.cog), hdg: runs(n.points.hdg), stw: runs(n.points.stw),
      second: n.series[10], tag: V.navSampleAt(n, 'hdg', 15000).tag, near: V.navNearestAt(n, 'sog', 15000, 3000).tag,
      others: [...new Set(n.otherHeadings.map(x => [x.port, x.talker, x.type, x.ref, x.heading].join(' ')))], count: n.otherHeadings.length };
  },
  // The next device only once the first has been silent for 6 s, and back again; no report from ahead decides.
  fallback() {
    const n = read([...every(0, 20, 1, hdt('c1', 'HE', 90)), ...every(40, 60, 1, hdt('c1', 'HE', 90)), ...every(.5, 60, 1, hdt('c2', 'GP', 95))]);
    const at = sec => V.navSampleAt(n, 'hdg', sec * 1000)?.value ?? null;
    return { runs: runs(n.points.hdg), at: [19, 25, 25.4, 26, 39.9, 40].map(at) };
  },
  // Two receivers: the first input, both for the track and for the position list. Numbers and letters sort as inputs do.
  receivers() {
    const one = (a, b) => { const n = read([...every(0, 10, 1, gga(a, 'GP', '1')), ...every(.5, 10, 1, gga(b, 'GP', '5')), ...every(.6, 10, 1, vtg(b, 'GP', 50, 5)), ...every(.1, 10, 1, vtg(a, 'GP', 10, 1))]);
      return { ports: [...new Set(n.fixes.map(f => f.port))], n: n.fixes.length, lat: [...new Set(n.series.map(o => +(o.lat * 60).toFixed(3)))], sog: runs(n.points.sog) }; };
    return { letters: one('c2', 'c10'), swapped: one('c10', 'c2'), numbers: one(12, 9) };
  },
  // A second receiver 0.01' north (18.52 m), then 0.05' for one report, while the ship moves 0.002' a second; read between
  // the reports of the first. A third one is alone in time: nothing to compare. Across 180 degrees the difference stays small.
  positions() {
    const at = (port, minutes, lon = '12000.0,E') => sec => rec(sec, port, `GPGGA,000000,1000.${String(Math.round(minutes(sec) * 1e4)).padStart(4, '0')},N,${lon},1,08,1,0,M,0,M,,`);
    const n = read([...every(0, 60, 1, at('c1', sec => .1 + sec * .002)), ...every(.5, 59, 1, at('c2', sec => .1 + sec * .002 + (sec === 30.5 ? .05 : .01))), ...every(100, 110, 1, at('c3', () => .5))]);
    const line = read([...every(0, 10, 1, at('c1', () => .1, '17959.999,W')), ...every(.5, 9, 1, at('c2', () => .1, '17959.999,E'))]);
    return { found: n.positions.map(p => ({ ...p, median: +p.median.toFixed(2), high: +p.high.toFixed(2), max: +p.max.toFixed(1) })), dateline: +line.positions[0].max.toFixed(2),
      one: read(every(0, 10, 1, at('c1', () => .1))).positions };
  },
  // One receiver of several satellite systems, and one device repeating itself, are one device.
  single() {
    const n = read([...every(0, 10, 1, gga('c1', 'GP', '1')), ...every(.2, 10, 1, vtg('c1', 'GN', 10, 1)), ...every(.4, 10, 1, sec => rec(sec, 'c1', 'GPVTG,20,T,,M,2,N,,K,A')),
      ...every(0, 10, 1, sec => rec(sec, 'c2', 'HEHDT,90,T')), ...every(.5, 10, 1, sec => rec(sec, 'c2', 'HETHS,91,A'))]);
    return { sog: n.points.sog.t.length, hdg: n.points.hdg.t.length, fixes: n.fixes.length, others: n.otherHeadings.length };
  },
  // A device that only reports every 10 s would let the other one in between its reports: the steady one is used.
  slow() {
    const n = read([...every(0, 120, 10, sec => [rec(sec, 'c1', 'GPRMC,000000,A,1000.0,N,12000.0,E,4.0,40,010126,,,A'), vtg('c1', 'GP', 40, 4)(sec + .3)]), ...every(.5, 120, 1, vtg('c2', 'VD', 41, 4.3))]);
    return { sog: runs(n.points.sog), port: n.fixes[0].port, fixes: n.fixes.length };
  },
  // Speed through water with a direction (VBW, astern below zero) and without (VHW): the ship goes astern from 20 s on.
  signs() {
    const way = sec => sec < 20 ? 5 : -4.2, vbw = (port, talker) => sec => rec(sec, port, `${talker}VBW,${way(sec)},,A,,,V`);
    const vhw = (port, talker, more = 0) => sec => rec(sec, port, `${talker}VHW,,T,,M,${Math.abs(way(sec)) + more},N,,K`), stw = (...lists) => read(lists.flat()).points.stw;
    const stops = [every(0, 60, 2, vbw('c1', 'VD')), every(1, 300, 2, vhw('c1', 'VD')), every(240, 260, 2, vbw('c1', 'VD'))], gone = { points: { stw: stw(...stops) } };
    return { turns: runs(stw(every(0, 60, 2, vbw('c1', 'VD')), every(1, 60, 2, vhw('c1', 'VD')))),
      two: runs(stw(every(0, 60, 1, vhw('c1', 'VD')), every(3, 60, 10, vbw('c9', 'II')))), late: runs(stw(every(0, 60, 1, vhw('c1', 'VD')), every(30, 60, 2, vbw('c1', 'VD')))),
      stops: runs(gone.points.stw), at: [58, 70, 179, 181, 239, 240].map(sec => V.navSampleAt(gone, 'stw', sec * 1000)?.value ?? null),
      only: runs(stw(every(0, 60, 2, vhw('c1', 'VD')))), devices: runs(stw(every(0, 30, 1, vhw('c9', 'VD', .5)), every(.5, 60, 1, vhw('c1', 'II')))) };
  },
  // Records out of time order: the values come back in time order, from one device.
  // What each receiver says of its own position. Differential or not makes no change; one sentence decides for one receiver.
  states() {
    const pos = '1000.1,N,12000.0,E', ggas = (from, codes) => [...codes].map((q, i) => rec(from + i, 'c1', `GPGGA,000000,${pos},${q},08,1,0,M,0,M,,`));
    const rmc = (sec, port, talker, status, mode) => rec(sec, port, `${talker}RMC,000000,${status},${pos},5.0,90.0,010130,,${mode === undefined ? '' : ',' + mode}`);
    const gns = (sec, mode) => rec(sec, 'c3', `GNGNS,000000,${pos},${mode},12,1,0,0,,`);
    const n = read([...ggas(0, '1210061789x1'), rmc(.5, 'c1', 'GP', 'V', 'N'), rmc(1.5, 'c1', 'GP', 'A', 'A'),
      rmc(0, 'c2', 'GP', 'V'), rmc(1, 'c2', 'GP', 'A'), rmc(2, 'c2', 'GP', 'V', 'E'), rmc(3, 'c2', 'GP', 'V', 'S'), rmc(4, 'c2', 'GP', 'A', 'D'),
      gns(0, 'AN'), gns(1, 'NN'), gns(2, 'EN'), gns(3, ''), gns(4, 'NA')]);
    return { changes: n.fixChanges.map(e => [e.t / 1000, e.kind, e.port, e.talker, e.sentence, e.prev?.state ?? null, e.state]),
      fixes: n.fixes.map(f => [f.t / 1000, f.fix ?? null]), alone: read(ggas(0, '1210061789x1')).fixes.map(f => [f.t / 1000, f.fix ?? null]), plain: Object.keys(read(ggas(0, '1')).fixes[0]) };
  },
  // From 100 to 200 s the first receiver only estimates (6), has its position typed in (7) or simulates it (8): the other one is used if it has a satellite fix.
  guessed() {
    const said = { 1: 'A', 6: 'E', 7: 'M', 8: 'S' };
    const first = q => every(0, 300, 1, sec => { const now = sec >= 100 && sec < 200 ? q : 1; return [rec(sec, 'c1', `GPGGA,000000,1000.1,N,12000.0,E,${now},08,1,0,M,0,M,,`), rec(sec + .1, 'c1', `GPVTG,40,T,,M,${now === 1 ? 9 : 14},N,,K,${said[now]}`)]; });
    const second = (step, to = 300) => every(.5, to, step, sec => [gga('c2', 'GP', '2')(sec), vtg('c2', 'GP', 41, 10)(sec + .1)]);
    // Another receiver that estimates at the same time, and a chart display that sends the position on without saying that it is an estimate.
    const also = every(.5, 300, 1, sec => { const now = sec >= 100 && sec < 200; return [rec(sec, 'c2', `GPGGA,000000,1000.2,N,12000.0,E,${now ? 6 : 1},08,1,0,M,0,M,,`), rec(sec + .1, 'c2', `GPVTG,41,T,,M,${now ? 15 : 10},N,,K,${now ? 'E' : 'A'}`)]; });
    const passedOn = every(.6, 300, 1, sec => [rec(sec, 'c5', `IIRMC,000000,A,1000.1,N,12000.0,E,${sec >= 100 && sec < 200 ? 14 : 9}.0,40.0,010130,,`)]);
    const say = list => { const n = read(list.flat()), ports = []; for (const f of n.fixes) if (ports.at(-1)?.[1] !== f.port) ports.push([f.t / 1000, f.port]); return { ports, sog: runs(n.points.sog), marked: n.fixes.filter(f => f.fix).length }; };
    return { two: [6, 7, 8].map(q => say([first(q), second(1)])), alone: say([first(6)]), seldom: say([first(6), second(10)]), stops: say([first(6), second(1, 150)]), both: say([first(6), also]), passedOn: say([first(6), passedOn]) };
  },
  /** A GNS mode has a letter for each satellite system: one with a fix is enough. */
  mixed() {
    const modes = ['AN', 'NA', 'AAN', 'NNR', 'EN', 'NM', 'NN', 'N', '', 'A?'];
    return Object.fromEntries(modes.map(mode => { const n = read([rec(0, 'c3', `GNGNS,000000,1000.1,N,12000.0,E,${mode},12,1,0,0,,`)]); return [mode, n.fixes.map(f => f.fix ?? 'ok')]; }));
  },
  /** The last position is no longer held once its own device reports no fix; another device does not decide that. */
  held() {
    const gga = (sec, port, talker, q) => rec(sec, port, `${talker}GGA,000000,${q ? '1000.1,N,12000.0,E' : ',,,'},${q},08,1,0,M,0,M,,`);
    const lost = list => { const n = read(list); return V.markLost(n.fixes, n.fixChanges).map(f => [f.t / 1000, (f.lost ?? null) && f.lost / 1000]); };
    const again = read([gga(0, 'c1', 'GP', 1), gga(4, 'c1', 'GP', 0)]);
    V.markLost(V.markLost(again.fixes, again.fixChanges), again.fixChanges);
    return { own: lost([gga(0, 'c1', 'GP', 1), gga(4, 'c1', 'GP', 0), gga(5, 'c1', 'GP', 0), gga(6, 'c1', 'GN', 1), gga(9, 'c1', 'GP', 0)]),
      other: lost([gga(0, 'c1', 'GP', 1), gga(1, 'c2', 'GP', 1), gga(4, 'c2', 'GP', 0), gga(5, 'c1', 'GP', 1)]), twice: again.fixes[0].lost / 1000, first: lost([gga(0, 'c1', 'GP', 0), gga(2, 'c1', 'GP', 1)]) };
  },
  // North is written as 0 or as 360; AIS uses 360 for a course that is not available (test_vdr_ais.py).
  north() {
    const n = read([rec(0, 'c1', 'HEHDT,359.9,T'), rec(1, 'c1', 'HEHDT,360.0,T'), rec(2, 'c1', 'HEHDT,0.1,T'), rec(3, 'c1', 'HEHDT,360.1,T'), rec(0, 'c2', 'GPVTG,360.0,T,,M,5.0,N,,K,A')]);
    return { hdg: runs(n.points.hdg), cog: runs(n.points.cog) };
  },
  unsorted() {
    const n = V.navSeries([...every(0, 10, 1, hdt('c1', 'HE', 90)), ...every(.5, 10, 1, hdt('c2', 'GP', 95)), ...every(-5, 0, 1, hdt('c1', 'HE', 89))]);
    return { runs: runs(n.points.hdg), rising: n.points.hdg.t.every((t, i, a) => !i || t >= a[i - 1]), others: n.otherHeadings.length };
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown navigation test');
console.log(JSON.stringify(cases[name]()));
