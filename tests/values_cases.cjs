'use strict';
// Fixed Node entry point for test_vdr_values.py: the values table (view_values.js) and the caption lines of a saved
// picture (view_radar.js). Every value is invented.
const path = require('node:path'), fs = require('node:fs'), vm = require('node:vm');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src');
const VALUES = require(SRC + '/view_values.js'), TREND = require(SRC + '/view_trend.js');
const T = Date.UTC(2030, 0, 1, 8);
const tr = (key, p) => key + (p ? '(' + Object.values(p).join('|') + ')' : '');
const names = { tr, sourceLabel: port => 'P' + port, rowLabel: key => key, lever: code => 'L' + code };
const values = { rudder: [{ t: T, port: 3, stbd: -5, portSide: null }, { t: T + 1000, port: 3, stbd: 10.25, portSide: null }],
  telegraph: [{ t: T, port: 3, engine: 1, order: 'A', lever: '04' }], depth: [{ t: T + 2000, port: 3, ref: 'T', m: 45.25 }],
  wind: [{ t: T, port: 3, ref: 'R', angle: 30, speed: 10, unit: 'M' }, { t: T + 1000, port: 4, ref: 'T', angle: 200, speed: 12, unit: 'N' }, { t: T + 1000, port: 5, ref: 'T', angle: 210, speed: 18.52, unit: 'K' }] };
const at = (ms, list) => ({ t: ms, v: list });
const nav = { points: { sog: at([T, T + 1000], [12.3, 12.4]), hdg: at([T + 500], [45.5]), cog: at([], []) } };
const source = (from, to) => ({ lanes: TREND.lanes(values, from, to, names), nav, positions: [{ t: T, lat: -1.5, lon: 170.1234567 }], age: 10000, wind: values.wind, tr, sourceLabel: names.sourceLabel });

const cases = {
  async table() {
    const to = T + 180000, list = VALUES.columns(source(T, to));
    let rests = 0;
    const { parts, rows } = await VALUES.table(list, { from: T, to, step: 1, local: ms => 'local ' + (ms - T) / 1000, heads: ['=when', 'UTC', 'play'], rest: async () => { rests++; } });
    const text = parts.join(''), lines = text.split('\r\n');
    return { rows, first: text.charCodeAt(0), heads: lines[0].slice(1).split(','), at: Object.fromEntries([0, 1, 2, 7, 11, 13, 121, 180].map(i => [i, lines[i + 1].split(',')])), end: lines.at(-1), count: lines.length };
  },
  // Propulsion orders and thrusters are lanes of the curves, so they are columns here.
  async orders() {
    const more = { rpm: [{ t: T, port: 3, source: 'E', n: 0, rpm: 50, pitch: null }], prc: [{ t: T, port: 3, n: 0, lever: null, rpm: -35, rpmUnit: 'R', pitch: null, pitchUnit: '', loc: 'B' }],
      thruster: [{ t: T, port: 4, talker: 'ZZ', n: 1, kind: 'order', rpm: 0, rpmUnit: 'P', pitch: null, pitchUnit: '' }, { t: T + 1000, port: 4, talker: 'ZZ', n: 1, kind: 'order', rpm: -80, rpmUnit: 'P', pitch: null, pitchUnit: '' }] };
    const list = VALUES.columns({ lanes: TREND.lanes(more, T, T + 60000, names), nav: { points: {} }, positions: [], wind: undefined, tr, sourceLabel: names.sourceLabel });
    return list.map(c => [c.head, c.at(T), c.at(T + 2000), c.at(T + 60000)]);
  },
  // After a report that says invalid the cell is empty until the next valid one, however slowly the instrument reports.
  async invalid() {
    const rpm = (s, v, invalid) => ({ t: T + s * 1000, port: 3, source: 'X', n: 'TST1', rpm: v, pitch: null, ...(invalid ? { invalid } : {}) });
    const rows = [rpm(0, 26), rpm(16, 26), rpm(32, null, 1639), rpm(48, -49)];
    const list = VALUES.columns({ lanes: TREND.lanes({ rpm: rows }, T, T + 60000, names), nav: { points: {} }, positions: [], wind: undefined, tr, sourceLabel: names.sourceLabel });
    return list.map(c => [0, 31, 32, 47, 48, 60].map(s => VALUES.cell(c.at(T + s * 1000))));
  },
  // Two rudders reported every half minute, the starboard one not valid from 90 s on; then the period after that alone.
  async rudders() {
    const rudder = [0, 30, 60, 90, 120, 150, 180].map(s => ({ t: T + s * 1000, port: 3, talker: 'AG', stbd: s < 90 ? -7.5 : null, portSide: 7.5 }));
    const table = (from, to, at) => { const lanes = TREND.lanes({ rudder }, T + from * 1000, T + to * 1000, names);
      return [VALUES.columns({ lanes, nav: { points: {} }, positions: [], wind: undefined, tr, sourceLabel: names.sourceLabel }).map(c => [c.head, ...at.map(s => VALUES.cell(c.at(T + s * 1000)))]), TREND.readout(lanes, T + at.at(-1) * 1000, tr, ' ')]; };
    return [table(0, 180, [0, 89, 90, 119]), table(120, 180, [120, 150])];
  },
  // The state of the fix is a column only where some position is no satellite fix, or the fix was lost. A lost position is not held.
  async fix() {
    const list = positions => VALUES.columns({ lanes: [], nav: { points: {} }, positions, age: 10000, wind: undefined, tr, sourceLabel: names.sourceLabel }).map(c => [c.head, c.at(T), c.at(T + 5000), c.at(T + 30000)]);
    // Own AIS comes up to 12 s apart: its position holds a little longer than that of GPS.
    const held = age => VALUES.columns({ lanes: [], nav: { points: {} }, positions: [{ t: T, lat: 1, lon: 2 }], age, wind: undefined, tr, sourceLabel: names.sourceLabel })[0], at = [10, 12, 13];
    return { held: [10000, 12500].map(age => at.map(s => held(age).at(T + s * 1000) != null)), plain: list([{ t: T, lat: 1, lon: 2 }]).length, marked: list([{ t: T, lat: 1, lon: 2 }, { t: T + 5000, lat: 1, lon: 2, fix: 'estimated' }])[2],
      lost: list([{ t: T, lat: 1, lon: 2, lost: T + 4000 }]) };
  },
  // Two wind gauges on one input have columns of their own, named by their talkers; one gauge needs no name.
  winds() {
    const wind = (talker, angle) => ({ t: T, port: 3, talker, ref: 'R', angle, speed: 10, unit: 'N' }), of = list => VALUES.columns({ lanes: [], nav: { points: {} }, positions: [], wind: list, tr, sourceLabel: names.sourceLabel }).map(c => [c.head, c.at(T)]);
    return { two: of([wind('II', 30), wind('WI', 200)]), one: of([wind('II', 30)]) };
  },
  async steps() {
    const out = {};
    for (const step of VALUES.STEPS) out[step] = (await VALUES.table([], { from: T, to: T + 60000, step, local: String, heads: ['a'] })).rows;
    return out;
  },
  cells() { return [null, undefined, NaN, 0, -1.5, 'a"b', '=1+1', ' -x', '−5', 'a,b'].map(VALUES.cell); },
  caption() {
    const box = {}; vm.createContext(box); vm.runInContext(fs.readFileSync(SRC + '/view_radar.js', 'utf8') + ';this.V=VDRRadarView', box);
    const wrap = (text, width) => [...box.V.wrapText(text, width, s => s.length)];
    return [wrap('one line', 20), wrap('two words here', 9), wrap('雷達一二三四五', 4), wrap('a verylongword b', 6), wrap('', 5)];
  },
};
Promise.resolve(cases[process.argv[2]]()).then(r => process.stdout.write(JSON.stringify(r)));
