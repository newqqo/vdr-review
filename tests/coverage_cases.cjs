'use strict';
// Fixed Node entry point for test_vdr_coverage.py (what was recorded when, view_coverage.js). All data is synthetic.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
const V = require(SRC + '/vdr.js'), C = require(SRC + '/view_coverage.js');

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const rec = (sec, body) => ({ t: sec * 1000, port: 1, s: nmea(body) });
const every = (step, from, to) => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => (from + i * step) * 1000);
const gaps = (list, from, to) => C.silences(list, from * 1000, to * 1000)?.map(g => g.map(x => x / 1000)) ?? null;

const cases = {
  silences: () => ({
    steady: gaps(every(1, 0, 600), 0, 600),
    hole: gaps([...every(1, 0, 100), ...every(1, 160, 600)], 0, 600),
    // Six reports lost from one that comes each second: 6 s is not worth a mark.
    short: gaps([...every(1, 0, 100), ...every(1, 106, 600)], 0, 600),
    // Every 20 s: 40 s without a report is normal, 100 s is not.
    slow: gaps([...every(20, 0, 200), ...every(20, 220, 400), ...every(20, 480, 600)], 0, 600),
    // Two sentences of one moment, every 20 s, such as DPT with DBT, are one report.
    pairs: gaps(every(20, 0, 600).flatMap(t => [t, t + 120]), 0, 600), pairsHole: gaps([...every(20, 0, 200), ...every(20, 480, 600)].flatMap(t => [t, t + 120]), 0, 600),
    late: gaps(every(1, 60, 600), 0, 600), early: gaps(every(1, 0, 540), 0, 600),
    // The reports just outside the window say that the silence at its edges is a usual one.
    edges: gaps(every(60, -40, 700), 0, 600), outside: gaps([...every(1, -100, -50), ...every(1, 30, 600)], 0, 600),
    none: gaps(every(1, 700, 800), 0, 600), before: gaps(every(1, -500, -100), 0, 600), between: gaps([...every(1, -100, -5), ...every(1, 65, 100)], 0, 60),
    // Every 100 s: one report in the window, or none, is usual.
    rare: gaps(every(100, -270, 400), 0, 60), rarer: gaps(every(100, -250, 400), 0, 40), empty: gaps([], 0, 600), unsorted: gaps([...every(1, 160, 600), ...every(1, 0, 100)], 0, 600), one: gaps([300000], 0, 600),
  }),
  // A correction of the sound's clock moves the instruments and pictures along the bar; their times stay those of the recorder. The last row: all reports 0.97 s later.
  corrected: () => [[0], [60], [-60], [0, 970]].map(([offset, late = 0]) => {
    let shown = '';
    C.create({ $: () => ({ style: { setProperty() {} } }), tr: (key, p) => p ? Object.values(p).join(' ') : key, esc: String, html: (_, draw) => { shown = draw(); }, fmtClock: s => new Date(Math.round(s * 10) * 100).toISOString().slice(11, 21), fmtDur: s => s + ' s',
      chLabel: String, screenLabel: () => 'RADAR', S: { cls: { audio: {} } }, CHS: {}, DUR: 600, timeAt: place => 1000 + place + offset, reviewStart: () => 1000000 + offset * 1000, tz: () => 0, au: { currentTime: 0, addEventListener() {} }, ais: null, seekTicks: () => ({ times: [] }),
      nav: { points: { hdg: { t: [...every(1, 900, 1200), ...every(1, 1300, 1800)].map(t => t + late) } } }, radarUnits: [{ frames: [...every(1, 900, 1400), ...every(1, 1500, 1800)].map(recv => ({ recv: recv + late })) }] });
    return [...shown.matchAll(/data-t="([^"]*)"[^>]*title="([^"]*)"/g)].map(m => [+m[1], m[2]]);
  }),
  /** Folded up, nothing is looked through; opened, it is, and a correction of the clock then needs no second look at the reports. */
  folded: () => {
    let shown = '', reads = 0, start = 1000000; const listeners = [], tool = { open: false, addEventListener: (type, f) => { if (type === 'toggle') listeners.push(f); } }, turn = open => { tool.open = open; for (const f of listeners) f(); };
    const chart = C.create({ $: id => id === 'streamDetails' ? tool : { style: { setProperty() {} } }, tr: (key, p) => p ? Object.values(p).join(' ') : key, esc: String, html: (_, draw) => { shown = draw(); }, fmtClock: s => String(Math.round(s)), fmtDur: s => s + 's',
      seekTicks: () => ({ times: [], label: String }), chLabel: String, screenLabel: () => 'RADAR', S: { cls: { audio: {} } }, CHS: {}, DUR: 600, timeAt: place => start / 1000 + place, reviewStart: () => start, tz: () => 0, au: { currentTime: 0, addEventListener() {} },
      nav: { points: { get hdg() { reads++; return { t: [...every(1, 900, 1200), ...every(1, 1300, 1800)] }; } } }, radarUnits: [] });
    const gap = () => +(shown.match(/data-t="([^"]*)"/)?.[1] ?? -1), steps = [[gap(), reads]], step = () => steps.push([gap(), reads]);
    start += 60000; chart.render(); step();
    turn(true); step(); start += 60000; chart.render(); step(); turn(false); start -= 60000; chart.render(); step(); turn(true); step();
    return steps;
  },
  share: () => [C.share([], 600), C.share([[0, 60]], 600), C.share([[0, 0.1]], 600), C.share([[0, 600]], 600), C.share([], 0)],
  instruments: () => {
    const records = [];
    for (let s = 0; s < 120; s++) {
      if (s < 30 || s >= 60) records.push(rec(s, 'GPRMC,000000,A,2000.000,N,13000.000,E,12.0,045.0,010130,,,A'));
      records.push(rec(s, 'HEHDT,45.0,T'));
      if (s % 5 === 0) records.push(rec(s, 'IIRSA,2.0,A,,V'));
      if (s < 50) records.push(rec(s, 'ERRPM,E,1,80.0,,A'));
    }
    const nav = V.navSeries(records), values = V.conningSeries(records).values;
    const other = { ownFixes: [], positions: { 1: [[5000, 0, 0], [15000, 0, 0]] }, stations: { base: { 2: { track: [[24000, 0, 0]] } } } };
    const show = rows => rows.map(r => [r.key, r.gaps.map(g => g.map(x => x / 1000))]);
    return { rows: show(C.instruments(nav, values, other, 0, 120000)), none: show(C.instruments(nav, null, null, 500000, 600000)),
      own: show(C.instruments({ fixes: [], points: {} }, {}, { ownFixes: every(3, 0, 120).map(t => ({ t })), positions: {}, stations: {} }, 0, 120000)) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
