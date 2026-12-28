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

  // Which of two speeds in one sentence is the order: it jumps first and stays, the shaft follows and varies.
  roles() {
    const demand = [0, 40, 40, 70, 40, 0, -30, 0, 55, 30], every = 12, count = demand.length * every;
    const order = i => demand[Math.floor(i / every)];
    // The shaft closes half of the gap at each report, starting one report late, and never quite stands still while it turns.
    const shaft = []; for (let i = 0, v = 0; i < count; i++) { if (i) v += (order(i - 1) - v) / 2; shaft.push(Math.abs(v) < 1 ? 0 : v + Math.sin(i * 1.7)); }
    const send = (groups, port = 'c3', n = count, wait = 5) => Array.from({ length: n }, (_, i) => ({ ...xdr(i * wait, ...groups(i).flatMap(([id, v]) => ['T', v.toFixed(1), 'R', id])), port }));
    const both = i => [['TST1', shaft[i]], ['TST2', order(i)]];
    const read = (records, layout) => V.conningSeries(records, null, null, layout);
    const roles = c => Object.fromEntries(c.values.rpm.map(x => [x.port + ' ' + x.n, x.role || '']));
    // The layout names them the wrong way round.
    const layout = { order: null, pumps: [], speeds: [{ port: 'c3', field: 3, name: 'TEST ORDER' }, { port: 'c3', field: 7, name: 'TEST ANSWER' }] };
    const c = read(send(both), layout), lane = lanes(c.values).find(l => l.key === 'rpmX');
    // Nothing recorded just before each change: what came first is not known.
    const gap = send(both).filter((_, i) => i % every < every - 4);
    return {
      found: roles(c), mixed: new Set(c.values.rpm.filter(x => x.n === 'TST2').map(x => x.role)).size,
      labels: shown(c, 300).map(r => r[0]), english: shown(c, 300, 'en').map(r => r[0]), drawn: lane.series.map(s => [s.order, s.step]), legend: lane.series.map(s => s.brief()),
      first: roles(read(send(i => both(i).reverse()))),
      // An order that sends the over-range value first.
      invalid: roles(read(send(i => i && order(i) !== order(i - 1) ? [['TST1', shaft[i]], ['TST2', 1639]] : both(i)))),
      none: {
        both_measured: roles(read(send(i => [['TST1', shaft[i]], ['TST2', shaft[i] + Math.sin(i * 2.3)]]))),
        same_value_rounded: roles(read(send(i => [['TST1', shaft[i]], ['TST2', Math.round(shaft[i] / 5) * 5]]))),
        a_delayed_copy: roles(read(send(i => [['TST1', shaft[Math.max(0, i - 2)]], ['TST2', shaft[i]]]))),
        // From the middle on, the value that stays put comes after the shaft.
        not_always_first: roles(read(send(i => [['TST1', shaft[i]], ['TST2', order(i < count / 2 ? i : i - 5)]]))),
        a_fixed_limit: roles(read(send(i => [['TST1', shaft[i]], ['TST2', 70]]))),
        a_dead_input: roles(read(send(i => [['TST1', 0], ['TST2', order(i)]]))),
        steady_passage: roles(read(send(i => [['TST1', 60 + Math.sin(i)], ['TST2', 60]]))),
        too_short: roles(read(send(both, 'c3', 2 * every))),
        nearly_stopped: roles(read(send(i => [['TST1', shaft[i] / 100], ['TST2', order(i) / 100]]))),
        three_speeds: roles(read(send(i => [...both(i), ['TST3', shaft[i]]]))),
        one_in_two_pairs: roles(read([...send(both), ...send(i => [['TST1', shaft[i]], ['TST3', order(i)]])])),
        only_across_gaps: roles(read(gap)),
      },
      two_inputs: roles(read([...send(both), ...send(i => [['TST1', shaft[i]], ['TST2', shaft[i]]], 'c4')])),
    };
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

  // Sentences of the equipment's own: a remote control with a clutch, and a rudder angle indicator.
  async own() {
    const remote = (sec, engine, shaft, states, sum = '00') => ({ t: sec * 1000, port: 'c7', s: `$RYRCS, 300, ${engine},${String(shaft).padStart(4)},2,${states},0001*${sum}` });
    const recs = [remote(1, 310, 50, '0000'), remote(2, 310, 0, '0028'), remote(3, 305, 0, '0800'), remote(4, 300, 0, '0000'), remote(5, 300, 80, '0800'), remote(6, 300, 80, '0000'),
      remote(7, 300, 20, '0000'), remote(8, 290, 20, '1000'), remote(9, 290, 70, '1000'), remote(10, 290, 70, '0000'), remote(11, 310, 0, '0000'),
      remote(12, 290, 70, '1000', '11'), remote(13, 290, 70, '100', '00'), { t: 14000, port: 'c7', s: nmea('ZZRCS,300,290,70,2,1000,0001') },
      { t: 2000, port: 'c9', s: '$LDXA+05.5' }, { t: 3000, port: 'c9', s: '$LDXA-12.0' }, { t: 4000, port: 'c9', s: '$LDXA+99.9' }, { t: 5000, port: 'c9', s: '$LDXB+01.0' },
      { t: 3000, port: 'c2', s: nmea('AGRSA,-11.5,A,,V') }];
    const v = (await V.conningSeries(recs)).values, streams = await V.streamSummary(recs);
    return { engine: v.rpm.filter(x => x.source === 'E').map(x => [x.t / 1000, x.port, x.rpm]), shaft: v.rpm.filter(x => x.source === 'S').map(x => [x.t / 1000, x.rpm]),
      rudder: v.rudder.map(x => [x.t / 1000, x.port, x.stbd]), streams: streams.map(s => [s.port, s.uses, s.types.map(x => x.join(' '))]) };
  },

  // Position codes in XDR, on an input that the settings of the recording call the telegraph.
  async codes() {
    const both = (sec, a, b, port = 'c4') => rec(sec, port, `ZZXDR,A,${a},,1,A,1,${b},,2,A,0,0,,3`), plain = (sec, a, b, port) => rec(sec, port, `ZZXDR,,${a},,1,,${b},,2`);
    const names = [['c4', 'MAIN TELE'], ['c5', 'Test Telegraph 2'], ['c6', 'AUX TELE'], ['c7', 'TELEPHONE'], ['c8', 'E/M TELEGH'], ['c9', 'SUB-TELEGRAPH'], ['d1', 'DAU']].map(([port, name]) => ({ port, name }));
    const records = [both(10, '00', '00'), both(20, '01', '00'), both(21, '02', '00'), both(23, '02', '02'), both(40, '13', '02'), both(44, '13', '13'), both(50, '09', '13'), rec(51, 'c4', 'ZZXDR,A,02,,1,A,1,02,,3'),
      // The second identifier moves first: then it is the order.
      plain(10, '03', '03', 'c5'), plain(20, '03', '05', 'c5'), plain(22, '05', '05', 'c5'), both(10, '01', '01', 'c6')];
    const bells = V.bellPorts(names), c = V.conningSeries(records, null, null, null, bells), streams = await V.streamSummary(records, null, null, null, bells);
    return { bells: [...bells], telegraph: ['c4', 'c5'].map(p => c.values.telegraph.filter(x => x.port === p).map(x => [x.t / 1000, x.order, x.lever])), events: c.events.map(e => [e.t / 1000, e.port, e.kind, e.order, e.lever, e.prev.lever]),
      at: shown(c, 41), astern: found(c.values).astern, unnamed: V.conningSeries(records).values.telegraph.length, streams: streams.map(o => [o.port, o.uses, o.engine_reports || 0]) };
  },

  // An alarm system with an address that begins with P, though the fields are those of ALR.
  async alarms() {
    const records = [rec(1, 'c1', 'PZALR,010203.00,TA01,V,A,TEST PUMP'), rec(2, 'c1', 'PZALR,010203.00,TA02,A,V,TEST FAN'), rec(3, 'c1', 'PZALR,010203.00,TA01,A,V,TEST PUMP'), rec(4, 'c1', 'PZALR,1,2,3'), rec(5, 'c1', 'PZETL,010203.00,O,03,,B,1')];
    const c = V.conningSeries(records);
    return { events: c.events.map(e => [e.t / 1000, e.kind, e.talker, e.id, e.cond, e.ack, e.text]), telegraph: c.values.telegraph.length, uses: (await V.streamSummary(records))[0].uses };
  },

  // Four fields for a thruster and six for the speed log, beside the complete sentences.
  short() {
    const c = V.conningSeries([rec(1, 'c4', 'ERTRC,1,,-33.5,A'), rec(1, 'c4', 'ERTRD,1,,-30.0,A'), rec(2, 'c4', 'ERTRC,1,,12.0,V'), rec(2, 'c4', 'ERTRD,1,,,A'),
      rec(1, 'c5', 'VDVBW,7.5,,A,,,V'), rec(2, 'c5', 'VDVBW,-1.5,0.3,A,6.0,,A'), rec(1, 'c4', 'ERTRC,2,40.0,P,10.0,D,,B')]);
    return { thruster: c.values.thruster.map(x => [x.t / 1000, x.n, x.kind, x.value ?? null, x.rpm, x.pitch]), log: c.values.speedLog.map(x => [x.water, x.ground]), at: [1, 2].map(s => shown(c, s)) };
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
