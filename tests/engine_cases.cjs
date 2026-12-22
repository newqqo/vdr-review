'use strict';
// Fixed Node entry point for test_vdr_engine.py (engine speed, telegraph, lever and thruster in the less common sentence forms).
// All identifiers, names and values are invented.
const fs = require('node:fs');
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
global.DSP = require(SRC + '/dsp.js');
global.VDRViewUtil = require(SRC + '/view_util.js');
global.VDRGauges = require(SRC + '/view_gauges.js');
global.VDRI18n = require(SRC + '/i18n.js');
global.window ||= globalThis;
const V = require(SRC + '/vdr.js'), I = require(SRC + '/inputs.js'), T = require(SRC + '/view_trend.js'), M = require(SRC + '/view_moves.js');
const I18N = require(SRC + '/i18n_app.js');
const ConningView = new Function(fs.readFileSync(SRC + '/view_conning.js', 'utf8') + '\nreturn VDRConningView;')();

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const rec = (sec, port, body) => ({ t: sec * 1000, port, s: nmea(body) });
const xdr = (sec, ...groups) => rec(sec, 'c3', 'ERXDR,' + groups.join(','));
const names = { tr: (key, p) => p ? key + '(' + Object.values(p).join('|') + ')' : key, sourceLabel: port => 'in ' + port, rowLabel: key => key, lever: code => 'c' + code };
const lanes = values => T.lanes(values, 0, 600e3, names);
const found = values => Object.fromEntries(M.choices(lanes(values), 0, 600e3).map(c => [c.key, c.hits.map(h => [h.t / 1000, h.to / 1000, h.peak])]));
const rpm = values => values.rpm.map(x => [x.t / 1000, x.source, x.n, x.rpm, ...(x.invalid == null ? [] : ['invalid', x.invalid])]);

// The text rows of the conning panel at a time, as [name, value].
function shown(conning, sec, locale = 'zh-TW') {
  I18N.setLocale(locale);
  const view = ConningView.create({ S: { conning }, $: () => ({}), tr: (key, p) => I18N.t('appui.' + key, p), esc: String, html() {}, sourceLabel: port => 'in ' + port, queryMs: t => t, tNow: () => 0 });
  return view.rows.map(row => { const v = view.value(row, sec * 1000); return [row.label(), v && v.text + v.age]; });
}

const cases = {
  // Numbers padded to a fixed width; a demand sentence that leaves out the operating location ends with the engine number.
  padded() {
    const c = V.conningSeries([rec(1, 'c1', 'ERRPM,E,1,  51.5,,A'), rec(2, 'c1', 'ERRPM,E,1, -12.0,,A'), rec(3, 'c1', 'ERRPM,E,1,      ,,A'), rec(4, 'c1', 'ERRPM,E,1,  5 1.5,,A'),
      rec(5, 'c1', 'ERPRC,  37.5,A,0.0,A,,V,1'), rec(6, 'c1', 'ERPRC,  40.0,A,,V,,V,B,2')]);
    return { rpm: rpm(c.values), prc: c.values.prc.map(x => [x.t / 1000, x.n, x.lever, x.rpm, x.loc]) };
  },

  // Several identifiers in one sentence; pressure, temperature and a tachometer without the unit R are left alone.
  speeds() {
    const both = (sec, a, b) => xdr(sec, 'T', a.toFixed(1), 'R', 'TST1', 'P', '2.5', 'B', 'TST9', 'T', b.toFixed(1), 'R', 'TST2', 'C', '88.0', 'C', 'TST8', 'T', '7.0', '', 'TST7');
    const layout = { order: null, pumps: [], speeds: [{ port: 'c3', field: 3, name: 'TEST ANSWER' }, { port: 'c9', field: 11, name: 'OTHER INPUT' }] };
    const c = V.conningSeries([both(10, 60, 62), both(20, 60, 1639), both(30, 20, 15), both(40, -30, -32), both(50, 0, 0),
      // A shaft that does turn this fast keeps its value.
      { ...xdr(60, 'T', '1200.0', 'R', 'FAST'), port: 'c6' }, { ...xdr(70, 'T', '1639.0', 'R', 'FAST'), port: 'c6' }, xdr(80, 'T', 'x', 'R', 'TST1'), xdr(90, 'T', '5.0', 'R', '')], null, null, layout);
    const drawn = lanes(c.values).find(l => l.key === 'rpmX');
    return { rpm: rpm(c.values), at20: shown(c, 20), at30: shown(c, 30, 'en'), drawn: drawn.series.map(s => [s.label(), s.points.length]), max: drawn.max, reverse: found(c.values).reverse };
  },

  // One named switch per telegraph step, for the order (BR) and the answer (RE).
  telegraph() {
    const steps = ['AS.MAX', 'AS.F', 'AS.H', 'AS.S', 'AS.D.S', 'STOP', 'AH.D.S', 'AH.S', 'AH.H', 'AH.F', 'AH.NAV'];
    const all = (sec, order, answer) => xdr(sec, ...steps.flatMap(s => ['S', s === order ? '1' : '0', '', 'BR ' + s]), ...steps.flatMap(s => ['S', s === answer ? '1.0' : '0', '', 'RE ' + s]), 'S', '1', '', 'BR CONTROL');
    const c = V.conningSeries([all(10, 'AH.H', 'AH.H'), all(20, 'AS.F', 'AH.H'), all(30, 'AS.F', 'AS.F'), all(40, '', ''), all(50, 'STOP', 'STOP')]);
    const each = V.conningSeries(steps.map((s, i) => all(i, s, ''))).values.telegraph.map(x => x.lever);
    return { each, telegraph: c.values.telegraph.map(x => [x.t / 1000, x.order, x.lever]), events: c.events.map(e => [e.t / 1000, e.kind, e.order, e.lever, e.prev.lever]),
      at: shown(c, 20), astern: found(c.values).astern };
  },

  // Four fields for a thruster and six for the speed log, beside the complete sentences.
  short() {
    const c = V.conningSeries([rec(1, 'c4', 'ERTRC,1,,-33.5,A'), rec(1, 'c4', 'ERTRD,1,,-30.0,A'), rec(2, 'c4', 'ERTRC,1,,12.0,V'), rec(2, 'c4', 'ERTRD,1,,,A'),
      rec(1, 'c5', 'VDVBW,7.5,,A,,,V'), rec(2, 'c5', 'VDVBW,-1.5,0.3,A,6.0,,A'), rec(1, 'c4', 'ERTRC,2,40.0,P,10.0,D,,B')]);
    return { thruster: c.values.thruster.map(x => [x.t / 1000, x.n, x.kind, x.value ?? null, x.rpm, x.pitch]), log: c.values.speedLog.map(x => [x.water, x.ground]), at: shown(c, 2) };
  },

  // The list of data streams names what each input is used for; a speed under an identifier leaves a named input in place.
  async uses() {
    const records = [xdr(1, 'T', '60.0', 'R', 'TST1'), xdr(2, 'S', '1', '', 'BR STOP'), xdr(3, 'P', '2.5', 'B', 'TST9'), rec(4, 'c4', 'ERXDR,P,2.5,B,TST9'), { ...xdr(5, 'T', '61.0', 'R', 'TST1'), port: 'c5' }];
    records[4].s = records[4].s.slice(0, -2) + '00'; // damaged on the way
    const streams = (await V.streamSummary(records)).map(o => [o.port, o.uses.filter(u => u !== 'alerts'), o.engine_reports || 0]);
    const values = V.conningSeries(records).values;
    I.fill(values, [{ key: 'a7', name: 'SHAFT SPEED', kind: 'rpm', scaled: true, samples: [{ t: 0, raw: 2, value: 55 }, { t: 9000, raw: 2, value: 56 }] }]);
    return { streams, rpm: rpm(values).map(x => x.slice(0, 4)) };
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown engine test');
Promise.resolve(cases[name]()).then(r => console.log(JSON.stringify(r)));
