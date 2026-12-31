'use strict';
// Fixed Node entry point for test_vdr_inputs.py (analog inputs and sensor contacts, inputs.js and view_digital.js).
// All names, calibrations and curves are invented.
const fs = require('node:fs');
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
global.DSP = require(SRC + '/dsp.js');
global.VDRViewUtil = require(SRC + '/view_util.js');
global.VDRGauges = require(SRC + '/view_gauges.js');
global.VDRInputs = require(SRC + '/inputs.js');
global.VDRFuruno = require(SRC + '/furuno.js');
global.VDRI18n = require(SRC + '/i18n.js');
global.window ||= globalThis;
const I = global.VDRInputs, V = require(SRC + '/vdr.js'), H = require(SRC + '/hldb.js'), T = require(SRC + '/view_trend.js'), M = require(SRC + '/view_moves.js');
const I18N = require(SRC + '/i18n_app.js');
const load = (file, name) => new Function(fs.readFileSync(SRC + '/' + file, 'utf8') + '\nreturn ' + name + ';')();
const ConningView = load('view_conning.js', 'VDRConningView'), DigitalView = load('view_digital.js', 'VDRDigitalView');

const nmea = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const rec = (sec, port, body) => ({ t: sec * 1000, port, s: nmea(body) });
const tr = (key, params) => I18N.t('appui.' + key, params);
const round = v => v == null ? v : Math.round(v * 1000) / 1000;

// The settings file of an HLD-B export, reduced to its sensor map.
const ini = channels => H.parseIni(Buffer.from('[General]\r\nVesselName=SYNTHETIC\r\n' + channels.map(([n, ...lines]) => '[Channel-' + n + ']\r\n' + lines.join('\r\n')).join('\r\n') + '\r\n', 'latin1')).sensors;
const contact = (n, id, name = 'Synthetic contact ' + n, format = 'PUSHED/RELEASED') => [n, 'Name=' + name, 'Source=S1_XDR' + id, 'Type=DI', 'Format=' + format];
const counts = (n, id, name, unit, curve) => [n, 'Name=' + name, 'Source=S1_XDR' + id, 'Type=AI', 'Unit=' + unit, 'Curve=' + curve];

const setting = (id, name, unit, scale) => ({ id, name, category: '', unit, scale });
const volts = (id, sec, v, block = 0) => ({ id, time: sec * 1000, volts: v, blockStart: block * 1000 });
const samples = input => input.samples.map(x => [x.t / 1000, round(x.raw), round(x.value)]);

// The panels as the page builds them, for S as app.js leaves it.
function panels(S, conning = { values: {} }) {
  const shown = {}, nodes = {}, sourceLabel = p => S.inputs?.analog.find(a => a.key === p)?.name || 'in ' + p;
  const node = id => nodes[id] ||= { open: true, querySelector: () => null, closest: () => null };
  let now = 0;
  const context = { S: { cls: {}, conning, ...S }, $: node, tr, esc: String, errorText: String, infoNote: text => '(i ' + text + ')', sourceLabel, queryMs: t => t * 1000, tNow: () => now,
    html: (id, render) => { shown[id] = render(); }, fmtDT: ms => 'day ' + ms / 1000, fmtClock: sec => String(sec).padStart(8, '0'), W0: 0, W1: 600e3, reviewStart: () => 0, reviewEnd: () => 600e3, seekReport() {} };
  const plain = html => html.replace(/<\/t[dh]>/g, '|').replace(/<\/tr>/g, '\n').replace(/<[^>]*>/g, '');
  return {
    digital() {
      const view = DigitalView.create(context);
      return { view, all: () => plain(shown.digitalList), hidden: node('digitalDetails').hidden,
        click(selector, dataset) { node('digitalList').onclick({ target: { closest: s => s === selector ? { dataset } : null } }); return plain(shown.digitalList).split('\n載入時段內的變化')[1]; }, at(sec) { now = sec; view.tick(sec); return { now: plain(nodes.digitalNow?.innerHTML || ''), analog: plain(nodes.analogNow?.innerHTML || '') }; } };
    },
    conning(sec) { const view = ConningView.create(context); now = sec; view.tick(sec); return { list: plain(shown.conningList.replace(/<\/div>(?=<\/div>)/g, '').replace(/<\/div>/g, '|')), rudder: shown.conningRudder || '', rows: view.rows.map(r => r.key) }; },
  };
}
const names = { tr: (key, p) => p ? key + '(' + Object.values(p).join('|') + ')' : key, sourceLabel: port => 'in ' + port, rowLabel: key => key, lever: code => 'c' + code };
const empty = () => V.conningSeries([]).values;

const cases = {
  kinds() {
    return Object.fromEntries([['RUDDER ANGLE', ''], ['Rudder response', 'DEG'], ['STEERING GEAR ORDER', ''], ['RUDDER COMMAND', 'deg'], ['RUDDER', 'V'], ['RUDDER PUMP PRESSURE', ''],
      ['AUTOPILOT / ORDER', ''], ['ROTATE SPEED', 'R/MIN'], ['SHAFT TACHOMETER', 'rpm'], ['SHAFT TACHOMETER', ''], ['TACHOMETER', '%'], ['TURBOCHARGER RPM', 'rpm'], ['ENGINE SPEED ORDER', 'rpm'],
      ['BOW THRUSTER RPM', 'rpm'], ['WIND SPEED', 'm/s']].map(([name, unit]) => [name + '|' + unit, I.kindOf(name, unit)]));
  },

  // Volts: extended past both points, no value at the limits; a renamed input is another entry; a new calibration from its own block on.
  volts() {
    const input = [setting(3, 'RUDDER ANGLE', '', [[1, -10], [3, 10]]), setting(5, 'TANK GAUGE', 'm', null)];
    const list = I.voltages([volts(3, 1, 2), volts(3, 2, 4), volts(3, 3, 32767 * 10 / 32768), volts(3, 4, -10), volts(5, 1, 1.5), volts(9, 1, 1), volts(3, 21, 2, 20), volts(3, 41, 2, 40), volts(3, 21, 2.5, 20)],
      [{ start: 0, analog: input }, { start: 20e3, analog: [setting(3, 'RUDDER ANGLE', '', [[1, 0], [3, 40]])] }, { start: 40e3, analog: [setting(3, 'STERN GAUGE', '', [[1, 0], [3, 40]])] }]);
    return list.map(a => ({ key: a.key, name: a.name, kind: a.kind, scaled: a.scaled, samples: samples(a) }));
  },

  counts() {
    const curve = [[1000, 0], [2000, 100], [3000, 180]];
    return { values: Object.fromEntries([0, 1, 899, 900, 1000, 1500, 2500, 3000, 3100, 3101, 4095].map(x => [x, round(I.fromCounts(curve, x))])), none: I.fromCounts(null, 1500),
      whole: [0, 1, 4094, 4095].map(x => round(I.fromCounts([[0, -35], [4094, 35]], x))) };
  },

  // A comma for a semicolon still gives the curve; anything else that does not add up gives no curve, not a guess.
  settings() {
    const curve = text => ini([counts(1, '0201', 'A', 'DEG', text)])[0].curve;
    return { curves: [curve('100,0;200,10,300,30;'), curve('100,0;200,10'), curve('100,0;'), curve('100,0;200;'), curve('200,0;100,10;'), curve('100,x;200,10;'), curve('')],
      list: ini([contact(2, '0102', 'B', ''), contact(1, '0101', 'A', 'OPEN/SHUT'), [3, 'Name=C', 'Source=S2_HDT', 'Type=SR'], [4, 'Name=D', 'Source=S2_XDR0104', 'Type=SR'], contact(5, '0105', ''),
        contact(1, '0106', 'again'), [6, 'Name=caf\u00e9', 'Source=S1_XDR0107', 'Type=DI']]).map(x => [x.number, x.port, x.id, x.name, x.on, x.off]) };
  },

  // The first state and the same state after a pause are no changes; another state after a pause is one.
  async contacts() {
    const sensors = ini([contact(1, '0101'), contact(2, '0102'), counts(3, '0201', 'SHAFT SPEED', 'R/MIN', '1000,0;2000,100;')]);
    const x = (sec, ...groups) => rec(sec, 'c1', 'VRXDR,' + groups.join(','));
    const records = [x(1, 'S,0,,0101', 'G,1500,,0201'), x(2, 'S,0,,0101'), x(3, 'S,1,,0101'), x(100, 'S,1,,0101'), ...[200, 201, 202, 203, 204, 260].map(t => x(t, 'S,0,,0101')),
      rec(4, 'c1', 'VRXDR,S,0,,0101,S'), { ...x(5, 'S,0,,0101'), s: '$VRXDR,S,0,,0101*00' }, rec(6, 'c2', 'VRXDR,S,0,,0101'), x(7, 'S,2,,0101', 'G,0,,0101', 'S,5,,0201', 'G,1.5,,0201')];
    const r = await I.transducers(records, sensors, V.checksumOk), nothing = await I.transducers([rec(1, 'c1', 'VRXDR,C,20,C,TEMP')], sensors, V.checksumOk);
    return { nothing, late: [...r.timeline.values()].map(seq => seq.filter(s => s.late).map(s => s.time / 1000)), busy: [[20, 3600e3], [20, 3600e3 - 1], [19, 1000]].map(x => I.often(...x)),
      states: [...r.timeline].map(([n, seq]) => [n, seq.map(s => [s.time / 1000, s.state, s.until / 1000, s.quiet])]), analog: r.analog.map(a => [a.key, a.kind, samples(a)]), ports: [...r.ports] };
  },

  // The same sentence from two converters, each with its own curve, from two inputs whose contacts have the same address, and from two lamp panels; between them thousands that come once.
  async alike() {
    const sensors = ini([counts(1, '0101', 'SYNTHETIC LEVEL', 'cm', '0,0;4000,100;'), [2, 'Name=SYNTHETIC DEPTH', 'Source=S2_XDR0101', 'Type=AI', 'Unit=cm', 'Curve=0,0;4000,200;'], contact(3, '0102')]);
    const named = ['c8', 'c9'].map(port => ({ port, word: 'XDR', key: '77', at: 0, name: 'TEST ' + port, off: '', on: '' })), records = [];
    for (let i = 0; i < 9000; i++) {
      const on = +(i % 3000 >= 1500);
      records.push(...['c1', 'c2'].map(port => rec(i, port, `VRXDR,G,1000,,0101,S,${on},,0102`)), rec(i, 'c1', `VRXDR,G,${i % 4000 + 1},,0101,G,${i},,0999`),
        rec(i, 'c8', 'ZZXDR,S,1,,77'), rec(i, 'c9', `ZZXDR,S,${on},,77`), ...['c6', 'c7'].map(port => rec(i, port, `QLC,S,${on},,TEST LAMP`)));
    }
    let turns = 0;
    const states = r => [...r.timeline.values()].map(seq => seq.map(s => [s.time / 1000, s.state])), near = (a, b) => Math.abs(a - b) < 1e-9;
    const a = await I.transducers(records, sensors, V.checksumOk), b = await I.points(records, named, V.checksumOk), c = await I.switches(records, V.checksumOk, V.isBellStep, async () => { turns++; }), [level, depth] = a.analog.map(x => x.samples);
    return { level: [level.length, level.every((x, i) => x.t === (i >> 1) * 1000 && x.raw === (i % 2 ? (i >> 1) % 4000 + 1 : 1000) && near(x.value, x.raw / 40))], depth: [depth.length, depth.every((x, i) => x.t === i * 1000 && x.raw === 1000 && near(x.value, 50))],
      contact: states(a), points: states(b), used: [...b.ports], lamps: c.digital.map(d => d.name), lit: states(c), turns: turns - Math.floor(54000 / 4096) };
  },

  // Contacts named by a layout. In $PDAND contact 1 is the lowest bit. A contact that changes all the time is listed on request only and is no event.
  async points() {
    I18N.setLocale('zh-TW');
    const named = [['d9', '0A', 2, 'TEST DOOR', 'OPEN', 'SHUT'], ['d9', '0A', 23, 'TEST ORDER', 'OFF', 'ON'], ['d9', '0B', 14, 'TEST PUMP', 'STOP', 'RUN'], ['c3', '0B', 14, 'TEST PUMP', 'STOP', 'RUN'], ['d9', '0A', 30, 'PAST THE END', 'A', 'B']]
      .map(([port, key, at, name, off, on]) => ({ port, word: 'PDAND', key, at, name, off, on }));
    const x = (sec, group, ...closed) => rec(sec, 'd9', `PDAND,${group},,24,${closed.reduce((n, c) => n | 1 << c - 1, 0).toString(16).toUpperCase().padStart(6, '0')}`);
    const records = [x(3, '0A', 2), x(1, '0A'), x(2, '0A', 1, 3), x(4, '0a', 2), x(1, '0B', 14), ...Array.from({ length: 40 }, (_, i) => x(10 + i, '0A', 2, ...(i % 2 ? [23] : []))),
      { ...x(5, '0A'), s: '$PDAND,0A,,24,000000*00' }, rec(5, 'd9', 'PDAND,0A,,24,0000'), rec(5, 'd9', 'PDAND,0A,,24,00000G'), rec(5, 'd8', 'PDAND,0A,,24,000000'), rec(5, 'd9', 'PDAND,0C,,24,000000')];
    const inputs = await I.points(records, named, V.checksumOk), shown = panels({ extras: null, inputs }).digital();
    const click = only => shown.click('[data-only]', { only });
    return { nothing: await I.points([x(1, '0C')], named, V.checksumOk), names: inputs.digital.map(d => [d.name, d.input]), ports: [...inputs.ports],
      states: [...inputs.timeline].map(([n, seq]) => [n, seq.length, seq.slice(0, 2).map(s => [s.time / 1000, s.state, s.until / 1000, s.quiet])]),
      now: shown.at(20).now, all: shown.all(), events: shown.view.rows().map(shown.view.text()), source: shown.view.source({ id: 2 }), one: click('2'), back: click('') };
  },

  // The other two kinds: a switch in XDR by its identifier, and a field with one digit for each contact.
  async switches() {
    const at = (word, key, at, name, port = 'c9') => ({ port, word, key, at, name, off: 'OPEN', on: 'SHUT' });
    const named = [at('XDR', '77', 0, 'A'), at('XDR', '78', 0, 'B'), at('QQABC', 3, 2, 'C'), at('QQABC', 3, 9, 'D')];
    const r = await I.points([rec(1, 'c9', 'ZZXDR,S,0,,76,S,1,,77'), rec(2, 'c9', 'ZZXDR,S,0,,77'), rec(3, 'c9', 'ZZXDR,T,1,R,77,S,,,78'), rec(4, 'c9', 'ZZXDR,S,1.0,,77'), rec(5, 'c8', 'ZZXDR,S,1,,77'),
      rec(1, 'c9', 'QQABC,00,010'), rec(2, 'c9', 'QQABC,00,000'), rec(3, 'c9', 'QQABC,00,0x0'), rec(4, 'c9', 'QQABC,01')], named, V.checksumOk);
    // Reported at every change and otherwise every 500 s: the state holds between the reports, and for 750 s after the last one.
    const slow = await I.points([[0, 0], [500, 0], [700, 1], [705, 0], [1205, 0], [1705, 0], [9000, 0]].map(([t, v]) => rec(t, 'c9', `ZZXDR,S,${v},,77`)), named, V.checksumOk);
    return { slow: [slow.digital[0].pause / 1000, slow.timeline.get(1).map(s => [s.time / 1000, s.state, s.until / 1000, s.quiet])], states: [...r.timeline].map(([n, seq]) => [n, seq.map(s => [s.time / 1000, s.state])]), sources: r.digital.map(d => d.source), ports: [...r.ports] };
  },

  // A contact that changes at 2.000457 s, read when the position is that very moment.
  async fraction() {
    const named = [{ port: 'd9', word: 'PDAND', key: '0A', at: 1, name: 'TEST DOOR', off: 'OPEN', on: 'SHUT' }];
    const inputs = await I.points([rec(1, 'd9', 'PDAND,0A,,24,000000'), rec(2.000457, 'd9', 'PDAND,0A,,24,000001'), rec(3, 'd9', 'PDAND,0A,,24,000001')], named, V.checksumOk);
    const shown = panels({ extras: null, inputs }).digital();
    return [2, 2.000457, 2.5].map(sec => shown.at(sec).now);
  },

  // Sentences that hold a shaft speed, a contact and a switch with its name: each counts once, wherever it is read.
  async counted() {
    const named = [{ port: 'c9', word: 'XDR', key: '77', at: 0, name: 'TEST DOOR', off: 'OPEN', on: 'SHUT' }];
    const records = [rec(1, 'c9', 'ZZXDR,T,60.0,R,SHAFT,S,1,,77'), rec(2, 'c9', 'ZZXDR,S,1,,77,S,0,,ROOM CONTROL'), rec(3, 'c9', 'ZZXDR,S,1,,ROOM CONTROL')];
    const inputs = await I.points(records, named, V.checksumOk, undefined, V.hasEngineReport);
    const switches = await I.switches(records, V.checksumOk, V.isBellStep, undefined, r => V.hasEngineReport(r.s) || inputs.used.has(r));
    return { engine: records.filter(r => V.hasEngineReport(r.s)).length, contacts: [...inputs.ports], switches: [...switches.ports], states: [...inputs.timeline.values(), ...switches.timeline.values()].map(seq => seq.map(s => s.state)) };
  },

  // Some devices send no checksum: the last field is then the end of the sentence, and says the same.
  async bare() {
    const sensors = ini([contact(1, '0101'), counts(2, '0201', 'SHAFT SPEED', 'R/MIN', '1000,0;2000,100;')]), named = [{ port: 'd9', word: 'PDAND', key: '0A', at: 1, name: 'TEST DOOR', off: 'OPEN', on: 'SHUT' }];
    const records = [rec(1, 'c1', 'VRXDR,G,1500,,0201,S,1,,0101'), rec(1, 'c1', 'VRXDR,S,1,,0101,G,2000,,0201'), rec(2, 'd9', 'PDAND,0A,,24,000001'), rec(3, 'c7', 'QLC,S,1,,TEST LAMP A,S,0,,TEST LAMP B')];
    const states = r => r && [r.digital.map(d => d.name), [...r.timeline.values()].map(seq => seq.map(s => s.state)), r.analog.map(a => samples(a))];
    const read = async list => [await I.transducers(list, sensors, V.checksumOk), await I.points(list, named, V.checksumOk), await I.switches(list, V.checksumOk, V.isBellStep)].map(states);
    return { checked: await read(records), bare: await read(records.map(r => ({ ...r, s: r.s.slice(0, -3) }))) };
  },

  // Switches that carry their name: the sentence of a lamp panel and XDR. Telegraph steps, names without words and other sentences are left out.
  async named() {
    I18N.setLocale('zh-TW');
    const lamps = (sec, a, b, port = '7') => rec(sec, port, `QLC,S,${a},,Test lamp A,S,${b},,Test lamp B`);
    const records = [lamps(2, 1, 2), lamps(1, 1, 2), lamps(3, 1, 1), lamps(4, 1, 1), lamps(4, 2, 2, '8'), rec(3, '7', 'ZZXDR,S,1,,BR STOP,T,60.0,R,SHAFT,S,0,,ROOM CONTROL'), rec(5, '7', 'ZZXDR,S,1,,0101,S,1.0,,PART,S,1,V,UNIT'),
      { ...lamps(6, 2, 2), s: '$QLC,S,2,,Test lamp A,S,2,,Test lamp B*00' }, rec(6, '7', 'GPGLL,2000.000,S,1,,Test lamp A'), rec(6, '7', 'QLC,S,2,,Test lamp A,9')];
    const sw = await I.switches(records, V.checksumOk, V.isBellStep);
    // One state to a sentence, the name in place of the reading; beside the contacts of an HLD-B recording.
    const watch = await I.switches([rec(1, 'c5', 'ZZXDR,A,TEST AUTO,,1'), rec(2, 'c5', 'ZZXDR,A,TEST AUTO,,0'), rec(3, 'c5', 'ZZXDR,A,05,,1'), rec(4, 'c5', 'ZZXDR,C,30.0,,2'), rec(4, 'c5', 'ZZXDR,A,TEST\u00f0\u0009AUTO,,1'), rec(5, 'c5', 'GPXTE,A,TEST AUTO,,0')], V.checksumOk, V.isBellStep);
    // The last digit of the checksum after a zero counts for this form only.
    const cut = (sec, body, digit) => ({ t: sec * 1000, port: 'c5', s: '$' + body + '*0' + (digit ?? nmea(body).slice(-1)) });
    const short = await I.switches([cut(1, 'ZZXDR,A,TEST CALLS,,1'), cut(2, 'ZZXDR,A,TEST CALLS,,0', '0'), cut(3, 'ZZXDR,S,1,,TEST PARTS')], V.checksumOk, V.isBellStep);
    const contact = { digital: [{ id: 4, name: 'Test port', category: '', on: 'SHUT', off: 'OPEN', input: '0101' }], timeline: new Map([[4, [{ time: 1000, state: 1, until: 4000, quiet: true }]]]), analog: [], ports: new Set(['c1']) };
    const hldb = panels({ extras: null, inputs: { ...contact, switches: watch } }).digital();
    const furuno = { digital_configs: [{ start: 0, digital: [{ id: 1, name: 'ZONE 1', category: 'FIRE', on: 'Closed', off: 'Opened' }] }], analog_configs: [] };
    const extras = { digital: [{ id: 1, state: 1, time: 1000, blockStart: 0, order: 0, snapshot: false }], errors: [] };
    const alone = panels({ extras: null, inputs: sw }).digital(), beside = panels({ cls: { furuno }, extras, inputs: { analog: [], switches: sw } }).digital(), rows = beside.view.rows();
    return { nothing: await I.switches([rec(1, '7', 'ZZXDR,S,1,,BR STOP')], V.checksumOk, V.isBellStep), ports: [...sw.ports], apart: [...(await I.switches(records, V.checksumOk, V.isBellStep, undefined, r => V.hasEngineReport(r.s))).ports], list: sw.digital.map(d => [d.id - I.NAMED_FROM, d.category, d.name]),
      short: [nmea('ZZXDR,A,TEST CALLS,,1').slice(-2), nmea('ZZXDR,A,TEST CALLS,,0').slice(-2), nmea('ZZXDR,S,1,,TEST PARTS').slice(-2), short.digital.map(d => d.name), [...short.timeline.values()].map(seq => seq.map(s => s.state))],
      watch: [watch.digital.map(d => d.source), hldb.at(3).now, hldb.all().split('(i ')[1], hldb.view.rows().map(hldb.view.text())],
      states: [...sw.timeline.values()].map(seq => seq.map(s => [s.time / 1000, s.state, s.until / 1000, s.quiet])), alone: alone.at(4).now, note: alone.all().split('(i ')[1], beside: beside.at(4).now, both: beside.all().split('(i ')[1],
      rows: rows.map(beside.view.text()), from: [rows[1], { id: 1 }].map(r => [beside.view.origin(r), beside.view.source(r)]) };
  },

  // Inputs only stand in where the recording has no sentence for the value.
  fill() {
    const inputs = I.voltages([volts(1, 1, 2), volts(2, 1, 3), volts(3, 1, 1), volts(4, 1, 5)], [{ start: 0, analog: [setting(1, 'RUDDER ANGLE', '', [[1, 0], [3, 20]]), setting(2, 'STEERING GEAR ORDER', '', [[1, 0], [3, 20]]),
      setting(3, 'SHAFT SPEED', 'rpm', [[1, 60], [3, 90]]), setting(4, 'RUDDER ANGLE AFT', '', [[1, 0], [2, 50]])] }]);
    const brief = values => ({ rudder: values.rudder.map(x => [x.port, x.stbd, !!x.signed]), order: values.order.map(x => [x.port, x.stbd, !!x.signed]), rpm: values.rpm.map(x => [x.port, x.source, x.rpm]) });
    const none = empty(), own = V.conningSeries([rec(1, 'd5', 'AGRSA,8.0,A,,V'), rec(1, 'd6', 'ERRPM,S,1,75.0,,A')]).values;
    I.fill(none, inputs);
    I.fill(own, inputs);
    return { none: brief(none), own: brief(own) };
  },

  // The signed angle has no side in the text, the picture, the curve and the list of places.
  views() {
    I18N.setLocale('zh-TW');
    const steady = (id, from, to, v) => Array.from({ length: to - from }, (_, i) => volts(id, from + i, v));
    const analog = I.voltages([...steady(1, 0, 20, 2), ...steady(1, 20, 40, -2.5), ...steady(1, 40, 60, 3.5), ...steady(2, 0, 60, -2), ...steady(3, 0, 60, 2)],
      [{ start: 0, analog: [setting(1, 'RUDDER RESPONSE', '', [[0, 0], [1, 10]]), setting(2, 'STEERING GEAR ORDER', '', [[0, 0], [1, 10]]), setting(3, 'SHAFT SPEED', 'rpm', [[1, 60], [3, 90]])] }]);
    const conning = { values: empty() };
    I.fill(conning.values, analog);
    const lanes = T.lanes(conning.values, 0, 60e3, names), rudder = lanes.find(l => l.key === 'rudder'), shown = panels({ inputs: { analog } }, conning).conning(30);
    const found = M.choices(lanes, 0, 60e3).map(c => [c.key, c.hits.map(h => [h.t / 1000, h.to / 1000, h.peak])]);
    return { list: shown.list, bar: [...shown.rudder.matchAll(/<rect class="([a-z]+)[ "]/g)].map(m => m[1]), words: shown.rudder.replace(/<[^>]*>/g, ' ').replace(/ +/g, ' ').trim(), rows: shown.rows,
      lane: { sided: rudder.sided, signed: rudder.signed, range: [rudder.min, rudder.max], ticks: [-20, 0, 20].map(rudder.tick), text: rudder.text(-4.25) }, lanes: lanes.map(l => [l.key, ...l.series.map(s => s.label())]), found };
  },

  // An order input beside RSA sentences: its value is in the text, but not in the pictures, where its sign would be read as a side.
  mixed() {
    I18N.setLocale('zh-TW');
    const analog = I.voltages([volts(1, 1, 2), volts(1, 2, 2)], [{ start: 0, analog: [setting(1, 'STEERING GEAR ORDER', '', [[0, 0], [1, 10]])] }]);
    const draw = records => {
      const conning = V.conningSeries(records);
      I.fill(conning.values, analog);
      const lanes = T.lanes(conning.values, 0, 60e3, names), shown = panels({ inputs: { analog } }, conning).conning(3);
      return { list: shown.list, bar: shown.rudder.replace(/<[^>]*>/g, ' ').replace(/ +/g, ' ').trim(), lane: [lanes[0].sided, lanes[0].signed, ...lanes[0].series.map(s => s.label())] };
    };
    return { sided: draw([rec(1, 'd5', 'AGRSA,-8.0,A,,V'), rec(2, 'd5', 'AGRSA,-9.0,A,,V')]), alone: draw([]) };
  },

  async panel() {
    I18N.setLocale('zh-TW');
    const sensors = ini([contact(1, '0101', 'NFU PORT'), contact(2, '0102', 'PANEL', ''), counts(3, '0201', 'SHAFT SPEED', 'R/MIN', '1000,0;2000,100;'), counts(4, '0202', 'TANK', '', '')]);
    const x = (sec, nfu, raw) => rec(sec, 'c1', `VRXDR,S,${nfu},,0101,S,0,,0102,G,${raw},,0201,G,700,,0202`);
    const records = [...Array.from({ length: 30 }, (_, i) => x(i + 1, +(i >= 10), i < 20 ? 1500 : 4095))];
    const inputs = await I.transducers(records, sensors, V.checksumOk), shown = panels({ extras: null, inputs }).digital();
    return { hidden: shown.hidden, all: shown.all(), start: shown.at(0), early: shown.at(5), late: shown.at(25), ended: shown.at(200), origin: shown.view.origin({ id: 1 }), source: shown.view.source({ id: 1 }),
      rows: shown.view.rows().map(shown.view.text()), closed: panels({ extras: null, inputs: null }).digital().view.text() };
  },

  // FURUNO states hold until the next record, as before; its analog inputs are listed in the same panel.
  furuno() {
    I18N.setLocale('en');
    const digital = [{ id: 1, name: 'ZONE 1', category: 'FIRE', on: 'Closed', off: 'Opened' }], analog = [setting(2, 'RUDDER ANGLE', '', [[0, 0], [4, 20]])];
    const state = (time, value) => ({ id: 1, state: value, time: time * 1000, blockStart: 0, order: 0, snapshot: false });
    const furuno = { digital_configs: [{ start: 0, digital }], analog_configs: [{ start: 0, analog }] }, voltages = [volts(2, 1, -2.5), volts(2, 30, 2.5)];
    const shown = panels({ cls: { furuno }, extras: { digital: [state(1, 1), state(20, 0)], errors: [] }, inputs: { analog: I.voltages(voltages, furuno.analog_configs) } }).digital();
    return { all: shown.all(), early: shown.at(5), late: shown.at(500), origin: shown.view.origin({ id: 1 }), source: shown.view.source({ id: 1 }) };
  },

  // Whoever fitted the recorder gave three inputs one name, and two of them one group as well.
  sameName() {
    I18N.setLocale('zh-TW');
    const input = (id, category, name) => ({ id, name, category, on: 'Alarm', off: 'Normal' }), state = (id, time, value) => ({ id, state: value, time: time * 1000, blockStart: 0, order: 0, snapshot: false });
    const digital = [input(3, 'LEVEL', 'LEVEL'), input(10, 'LEVEL', 'LEVEL'), input(11, 'TANK', 'LEVEL'), input(12, 'DOOR', 'DOOR')], furuno = { digital_configs: [{ start: 0, digital }], analog_configs: [] };
    const shown = panels({ cls: { furuno }, extras: { digital: [3, 10, 11, 12].flatMap(id => [state(id, 1, 0), state(id, 20 + id, 1)]), errors: [] }, inputs: { analog: [] } }).digital();
    return { now: shown.at(5).now, rows: shown.view.rows().map(shown.view.text()).map(cells => cells[0]) };
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown input test');
Promise.resolve(cases[name]()).then(r => console.log(JSON.stringify(r)));
