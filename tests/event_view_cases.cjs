'use strict';
// Fixed Node entry point for test_vdr_event_view.py: the real event list, alarm table and contacts on a small stand-in for the page. Every sentence is invented.
const fs = require('node:fs'), path = require('node:path');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src');
global.window ||= globalThis;
global.localStorage = { getItem: () => null, setItem() {} };
global.DSP = require(SRC + '/dsp.js');
const I = global.VDRI18n = require(SRC + '/i18n_app.js');
require(SRC + '/i18n_ui.js');
global.VDRViewUtil = require(SRC + '/view_util.js');
global.VDRHeard = require(SRC + '/heard.js');
global.VDRSpeakers = require(SRC + '/speakers.js');
global.VDRReport = require(SRC + '/report.js');
global.VDRInputs = require(SRC + '/inputs.js');
global.VDRFuruno = require(SRC + '/furuno.js');
const V = global.VDR = require(SRC + '/vdr.js');
global.VDRProject = require(SRC + '/project.js');
const load = (file, name) => new Function(fs.readFileSync(path.join(SRC, file), 'utf8') + '\nreturn ' + name + ';')();
global.VDRAlarmsView = load('view_alarms.js', 'VDRAlarmsView');
const EventsView = load('view_events.js', 'VDREventsView'), DigitalView = load('view_digital.js', 'VDRDigitalView');

const seal = body => { let c = 0; for (const x of body) c ^= x.charCodeAt(0); return '$' + body + '*' + c.toString(16).toUpperCase().padStart(2, '0'); };
const T0 = Date.UTC(2031, 3, 6, 7), rec = (second, body, port = 'c1') => ({ t: T0 + Math.round(second * 1000), port, s: seal(body) });
const alr = (second, id, cond, text) => rec(second, `ZZALR,,${id},${cond},V,${text}`);
const alf = (second, parts, sequence, state, instance = 1) => rec(second, `ZZALF,${parts},1,${sequence},,B,W,${state},,3035,${instance},1,0,MADE UP CPA`);
const more = (second, sequence, text) => rec(second, `ZZALF,2,2,${sequence},,,,,,,,,,${text}`);
const tr = (key, params) => I.t('appui.' + key, params), clock = (ms, digits) => new Date(ms).toISOString().slice(11, digits);
/** The views on these sentences, for the period of `to` seconds from T0. */
async function open(records, { to = 600, cues = {}, inputs = null, extras = null, ais = [], layout = null, now = 0, playback = null, channels = {} } = {}) {
  const S = { conning: await V.conningSeries(records, null, null, layout), aisTexts: ais, fixChanges: [], inputs, extras, cls: { audio: {}, furuno: { digital_configs: [], analog_configs: [] } }, streams: { config: null }, screens: null };
  const nodes = {}, shown = {}, saved = {}, W0 = T0, W1 = T0 + to * 1000;
  let offset = 0;
  const node = id => nodes[id] ||= { value: '', open: true, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, querySelector: () => null, querySelectorAll: () => [], closest: () => null, addEventListener() {}, setAttribute() {} };
  VDRViewUtil.download = (name, blob) => { if (saved.fails) throw Error('MADE UP REASON'); Object.assign(saved, { name, blob }); };
  const fmtDTAt = (ms, zone) => new Date(ms + zone * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const page = { $: node, tr, esc: VDRReport.esc || (s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')), html: (id, draw) => { shown[id] = draw(); }, text: (id, key, params) => { shown[id] = tr(key, params); }, errorText: String,
    fmtDT: ms => fmtDTAt(ms, 0), fmtDTAt, fmtClock: seconds => clock(seconds * 1000, 21), sourceLabel: String, screenLabel: String, confText: c => c.name || '', chInputs: () => [], infoNote: () => '',
    S, CHS: channels, W0, W1, NAME: 'case', tz: () => 0, ofs: () => offset, ofsBasis: () => '', reviewStart: () => W0 + offset * 1000, reviewEnd: () => W1 + offset * 1000, tNow: () => W0 / 1000 + now, queryMs: t => t * 1000, seekReport() {},
    editor: () => ({ state: () => cues }), au: { paused: true }, coded: (group, code) => code === '' || code == null ? '' : tr('conn.' + group + '.' + (/^\d/.test(code) ? 'c' : '') + code),
    pumpText: s => [s.run ? 'Running' : 'Stopped', ...s.alarms].join(' · '), timeLink: (ms, label) => label, clockMs: ms => clock(ms, 19), noteMarkers: () => [], shipAt: () => [] };
  if (playback) Object.assign(page, load('view_raw.js', 'VDRRawView').create(page), playback);
  const digital = DigitalView.create(page);
  S.refreshDigitalWindow?.(W0, W1);
  const view = EventsView.create({ ...page, digital });
  const rows = id => (shown[id].match(/<tr data-.*?<\/tr>/gs) || []).map(row => [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map(cell => cell[1].replace(/<[^>]*>/g, '')).filter(Boolean).join(' | '));
  const by = which => node('eventBy').onclick({ target: { closest: () => ({ dataset: { by: which } }) } });
  view.renderSeq();
  return { node, shown, correct(seconds) { offset = seconds; view.refreshWindow(); view.renderSeq(); return rows('eventList'); }, list: () => rows('eventList'), alarms: () => { by('alarm'); return rows('alarmList'); }, active: () => { by('alarm'); node('alarmNow').checked = true; node('alarmNow').onchange(); return rows('alarmList'); },
    pressCount(i) { node('alarmList').onclick({ target: { closest: s => s === '[data-find]' ? { closest: () => ({ dataset: { key: String(i) } }) } : null } }); return rows('eventList'); },
    /** The time of the first row: what the channel menu then says, and how often it told of a change. */
    pressTime() {
      const channel = node('ch'); let told = 0; channel.value = 'M1'; channel.dispatchEvent = () => { told++; };
      node('eventList').onclick({ target: { closest: s => s.startsWith('[data-t]') ? { dataset: { t: '0' }, closest: () => ({ dataset: { i: '0' } }) } : null } });
      return [channel.value, told];
    },
    /** The CSV button pressed while the list is drawn anew, and once more when the file cannot be saved. */
    async pressCsv() {
      const button = node('seqCsv'), press = async () => { const written = button.onclick(); view.renderSeq(); const during = button.disabled; await written; return [during, button.disabled, shown.playstatus || '']; };
      const well = await press(); saved.fails = true;
      return { well, badly: await press().catch(String) };
    },
    async csv() { await node('seqCsv').onclick(); return (await saved.blob.text()).split('\r\n').slice(1); }, named: () => [shown.playstatus, saved.name], marks: S.eventMarks.length };
}
const traffic = to => Array.from({ length: Math.ceil(to / 50) }, (_, i) => rec(i * 50, 'ZZMTW,20,C'));
/** The sentences in a recording of ten minutes that holds something else all the time. */
const among = (...records) => [...traffic(600), ...records].sort((a, b) => a.t - b.t);

const cases = {
  /** A cue already mixed in keeps the selected channel. Both buttons use its exact corrected time. */
  async playback() {
    const actions = [], au = { paused: true, mix: { extra: [] } };
    const playback = { au, seekReport: ms => actions.push(['seek', ms - T0]), playBefore: ms => actions.push(['play', ms - T0]) };
    const cues = { M2: [-1, 0, 12.125, 600].map((start, id) => ({ id, start, end: start + 1, text: 'Test' })) };
    const p = await open(among(alr(70.5, '001', 'A', 'TEST')), { cues, playback, channels: { M1: {}, M2: {} } });
    const ch = p.node('ch');
    ch.value = 'M1'; ch.dispatchEvent = e => actions.push([e.type, ch.value]);
    p.correct(2);
    const times = id => [...p.shown[id].matchAll(/data-play-before="(\d+)"/g)].map(m => +m[1] - T0);
    const click = (id, i, key, ms) => {
      const button = { dataset: { [key]: String(T0 + ms) }, closest: () => ({ dataset: { i } }) };
      const selector = key === 't' ? '[data-t]' : '[data-play-before]';
      p.node(id).onclick({ target: { closest: s => s.includes(selector) ? button : null } });
    };
    const events = times('eventList');
    click('eventList', 2, 'playBefore', events[1]);
    ch.value = 'M1'; au.mix.extra = ['M2'];
    click('eventList', 2, 'playBefore', events[1]);
    click('eventList', 2, 't', events[1]);
    p.alarms();
    const alarms = times('alarmList');
    click('alarmList', 0, 'playBefore', alarms[0]);
    return { events, alarms, actions };
  },
  /** The CSV button of the event list: one file at a time, and the reason when there is none. */
  async csvButton() { return (await open(among(alr(100, '001', 'A', 'MADE UP')))).pressCsv(); },
  /** Per-stream export of a FURUNO VDR: every acknowledgement has the same words; its number says which alarm it belongs to. */
  async acknowledged() {
    const line = (second, rest) => '031/04/06/07/00/' + second + '/000/1:<1,2,3>:1|' + rest + '|';
    const text = [line(10, 'Alarm|MADE UP 1|301|Occurrence'), line(12, 'Alarm|MADE UP 2|302|Occurrence'), line(20, 'Alarm ACK|Alarm Ack|301|RAP'),
      line(30, 'Alarm ACK|Alarm Ack|302|VDR'), line(40, 'Alarm|MADE UP 1|301|Recovery'), line(50, 'Alarm ACK|Alarm Ack|301|VDR')].join('\n');
    const { alarms } = VDRFuruno.parseAlarmText(text, T0, true);
    return (await open(traffic(600), { extras: { digital: [], errors: [], alarms } })).list().filter(row => /MADE UP|Ack/.test(row));
  },
  /** The list behind the count of an alarm follows a correction of the clock. */
  async corrected() {
    const p = await open([...traffic(1200), alr(30, 5, 'A', 'MADE UP PUMP'), alr(60, 5, 'V', 'MADE UP PUMP'), alr(700, 5, 'A', 'MADE UP PUMP'), alr(760, 5, 'V', 'MADE UP PUMP')].sort((a, b) => a.t - b.t));
    p.alarms();
    return { before: p.pressCount(0), after: p.correct(300) };
  },
  /** The tooltip of an analog input gives the time of receipt, whatever the correction of the sound's clock; a mark on the overview bar names the input and its change. */
  inputs() {
    const at = second => T0 + second * 1000, reading = (state, second, order) => ({ id: 1, state, time: at(second), blockStart: T0, order, snapshot: false });
    const analog = VDRInputs.voltages([{ id: 3, time: at(40), volts: 2, blockStart: T0 }], [{ start: T0, analog: [{ id: 3, name: 'MADE UP ANGLE', category: '', unit: '', scale: [[1, -10], [3, 30]] }] }]);
    const furuno = { digital_configs: [{ start: T0, digital: [{ id: 1, name: 'MADE UP LAMP', category: '', on: 'ON', off: 'OFF' }] }], analog_configs: [] };
    return [0, -30].map(correction => {
      const shown = {}, nodes = {}, S = { cls: { furuno }, extras: { errors: [], digital: [reading(0, 1, 0), reading(1, 40, 1)] }, conning: { values: {} }, inputs: { analog } };
      DigitalView.create({ S, $: id => nodes[id] ||= { open: true, querySelector: () => null, closest: () => null }, tr, esc: String, errorText: String, infoNote: String, html: (id, draw) => { shown[id] = draw(); },
        fmtDT: ms => new Date(ms).toISOString(), fmtClock: seconds => clock(seconds * 1000, 21), W0: T0, W1: at(600), reviewStart: () => T0 + correction * 1000, reviewEnd: () => at(600) + correction * 1000, tNow: () => at(45) / 1000, queryMs: t => t * 1000, seekReport() {} });
      S.refreshDigitalWindow(T0, at(600));
      return [/title="(Analog input[^"]*)"/.exec(shown.digitalList)[1], S.digitalMarks.map((ms, k) => (ms - T0) / 1000 + ' ' + S.digitalMarkText(k))];
    });
  },
  /** The description that comes in a second sentence belongs to one occurrence; two alerts of one kind are told apart by their instance. */
  async alerts() {
    const twice = await open(among(alf(10, 2, 1, 'V'), more(10.1, 1, 'TARGET 111'), alf(60, 1, 2, 'N'), alf(300, 2, 3, 'V'), more(300.1, 3, 'TARGET 222'), alf(330, 1, 4, 'A'), alf(400, 1, 5, 'N'), alf(500, 1, 6, 'V')));
    const two = await open([alf(10, 1, 1, 'V'), alf(20, 1, 2, 'V', 2), alf(60, 1, 3, 'N')]);
    return { twice: twice.list(), two: two.list(), rows: two.alarms(), second: two.pressCount(1) };
  },
  /** Two descriptions with one sequence number within a second, each before its own alert. */
  async descriptions() { return (await open(among(more(10, 1, 'TARGET 111'), alf(10.1, 2, 1, 'V'), more(10.4, 1, 'TARGET 222'), alf(10.5, 2, 1, 'V', 2)))).list(); },
  /** Raised as a warning, an alarm after five minutes: the list by alarm says what it is now. */
  async priority() {
    const alert = (second, priority) => rec(second, `ZZALF,1,1,0,,B,${priority},V,,3035,1,1,0,MADE UP CPA`);
    return (await open(among(alert(60, 'W'), alert(360, 'A')))).alarms();
  },
  /** Found changed when the recording went on after 15 minutes: at some time in between. One that changed later in the period has its own time. */
  async hole() {
    const door = (second, state) => rec(second, `ZZDOR,E,,WT,CC,001,002,${state},O,MADE UP DOOR`), bell = (second, lever) => rec(second, `ZZETL,,O,${lever},20,B,1`);
    return (await open([alr(0, 'A1', 'V', 'MADE UP FIRE'), door(0, 'C'), bell(0, '05'), ...traffic(100), rec(1000, 'ZZMTW,20,C'), alr(1010, 'A1', 'A', 'MADE UP FIRE'), door(1010, 'O'), bell(1010, '00'), rec(1060, 'ZZMTW,20,C'), alr(1080, 'A1', 'V', 'MADE UP FIRE')], { to: 1200 })).list();
  },
  /** The message beside the play bar and the file it is about: for the list of events, then for the table by alarm, which the same button saves. */
  async named() {
    const view = await open(among(alr(100, '001', 'A', 'MADE UP'), alr(200, '001', 'V', 'MADE UP'))); await view.csv(); const events = view.named();
    view.alarms(); await view.csv(); return [events, view.named()];
  },
  /**
   * Half ahead, at 115 s stop, at 155 s full astern, at 400 s stop: heard every ten seconds with the answer half a second behind, every second,
   * only when it is moved, and answers alone. In the last one the bridge gives the control away in between. [change, seconds held, last report before]
   */
  async bells() {
    const moves = [[0, '03'], [115, '00'], [155, '14'], [400, '00']], bell = (second, order, lever, place = 'B') => rec(second, `ZZETL,,${order},${lever},20,${place},1`);
    const every = (gap, order, late = 0) => Array.from({ length: 600 / gap }, (_, i) => bell(i * gap + late, order, moves.filter(([from]) => from <= i * gap).pop()[1]));
    const read = async records => { const view = await open(among(...records)), csv = await view.csv(); return view.list().map((row, i) => [row.split(' | ').slice(3).join(' | '), ...csv[i].split('","').slice(-2).map(s => s.replace(/"$/, ''))]); };
    const out = { slow: await read([...every(10, 'O'), ...every(10, 'A', .5)]), quick: await read(every(1, 'O')), moved: await read(moves.map(([second, lever]) => bell(second, 'O', lever))), answers: await read(every(10, 'A')),
      place: await read([bell(0, 'O', '03'), bell(100, 'O', '03', 'S'), bell(115, 'O', '00', 'S')]) };
    for (const locale of ['zh-TW', 'ja', 'zh-CN']) { I.setLocale(locale); out[locale] = (await read(every(10, 'O')))[1][0]; }
    return out;
  },
  /** Sent again and again until eleven minutes before the end of the hour before: no occurrence in the period, perhaps still active. */
  async silent() {
    const records = [...Array.from({ length: 160 }, (_, i) => rec(-7200 + i * 50, 'ZZMTW,20,C'))]; for (let s = -7200; s < -1200; s += 30) records.push(alr(s, 'A1', 'A', 'MADE UP FIRE'));
    const view = await open([...records, alr(100, 'B2', 'A', 'MADE UP PUMP')].sort((a, b) => a.t - b.t), { now: 200 });
    return { list: view.list(), alarms: view.alarms(), active: view.active() };
  },
  async pumps() {
    const layout = { order: null, pumps: [{ port: 'c1', id: 'P', run: 5, toPort: 6, toStbd: 7, alarms: [[8, 'MADE UP LOW LEVEL'], [9, 'MADE UP NO POWER']] }] }, pump = (second, run, low, power) => rec(second, `PRMS,01,02,P,${run},0,0,${low},${power}`);
    const view = await open(among(pump(0, 0, 0, 0), pump(10, 1, 0, 0), pump(100, 1, 1, 1), pump(200, 0, 1, 1), pump(300, 0, 0, 1)), { layout });
    // The count of each alarm of one pump that has first the one and later the other.
    const later = await open(among(pump(0, 1, 0, 0), pump(100, 1, 1, 0), pump(150, 1, 0, 0), pump(300, 1, 0, 1), pump(350, 1, 0, 0)), { layout });
    return { list: view.list().map(row => row.split(' | ').slice(0, 2)), alarms: view.alarms(), counted: later.alarms().map((_, i) => later.pressCount(i).map(row => row.slice(0, 8))) };
  },
  /** Which rows of a telegraph say how long: one order among many answers; the answer lever on its way; two shafts that both have no number, one of them without orders. */
  async lengths() {
    const bell = (second, order, lever, port = 'c1', engine = 1) => rec(second, `ZZETL,,${order},${lever},20,B,${engine}`, port);
    const read = async (...records) => (await open(among(...records))).list().map(row => [row.slice(3, 8), /(order|answer), bridge/.exec(row)?.[1], (/ for (.*)/.exec(row) || [])[1] || '']);
    const answers = [[1, '04'], [100, '00'], [130, '13'], [200, '00'], [500, '02']].map(([s, lever]) => bell(s, 'A', lever));
    return { one: await read(bell(1, 'O', '04'), ...answers), passed: await read(bell(10, 'O', '13'), bell(11, 'A', '11'), bell(12, 'A', '12'), bell(13, 'A', '13')),
      shafts: await read(bell(10, 'O', '03', 'c1', 0), bell(11, 'A', '03', 'c1', 0), bell(12, 'A', '03', 'c2', 0), bell(150, 'O', '00', 'c1', 0), bell(151, 'A', '00', 'c1', 0), bell(152, 'A', '00', 'c2', 0)) };
  },
  /** The time of a line pressed in the list: its channel is heard, but only one that is loaded can be chosen. */
  async lineChannel() {
    const line = channel => ({ [channel]: [{ id: 1, start: 5, end: 7, text: 'MADE UP', spk: '', st: 0 }] }), press = async channel => (await open(traffic(600), { cues: line(channel), channels: { M1: {}, V1: {} } })).pressTime();
    return [await press('V1'), await press('V2')];
  },
  /** Two senders, each heard on two inputs. "One", "two" and "one" again are three messages. */
  async notices() {
    const said = [[0, 1, 'ONE'], [1, 1, 'ONE'], [5, 2, 'ONE'], [20, 1, 'TWO'], [40, 1, 'ONE'], [41, 1, 'ONE'], [45, 2, 'ONE']].map(([second, n, text], i) => ({ t: T0 + second * 1000, kind: 'ais', port: i % 2 ? 'c2' : 'c1', talker: 'AI', sentence: 'VDM', tag: '99200000' + n, text: 'MADE UP ' + text, prev: null }));
    return (await open(traffic(600), { ais: said })).list();
  },
  async messages() {
    const hatch = (second, text) => rec(second, 'ZZEVE,,H1,MADE UP HATCH ' + text);
    return (await open([hatch(0, 'OPEN'), hatch(5, 'OPEN'), hatch(20, 'CLOSED'), hatch(40, 'OPEN'), rec(41, 'ZZEVE,,H2,MADE UP DOOR'), hatch(45, 'OPEN')])).list();
  },
  async again() {
    const view = await open([...traffic(8000), alr(60, 'A1', 'A', 'MADE UP BILGE'), alr(65, 'A1', 'A', 'MADE UP BILGE'), alr(7200, 'A1', 'A', 'MADE UP BILGE')].sort((a, b) => a.t - b.t), { to: 8000 });
    return { list: view.list(), alarms: view.alarms() };
  },
  /** In every language: what stood before the period began, with and without the time it began. */
  async before() {
    const records = [];
    for (let s = -3600; s < 600; s += 30) records.push(alr(s, 'A1', 'A', 'MADE UP FIRE'), alr(s, 'B2', s < -600 ? 'V' : 'A', 'MADE UP PUMP'), rec(s, 'ZZETL,,O,05,20,B,1'));
    const out = {};
    for (const locale of ['zh-TW', 'en', 'ja', 'zh-CN']) { I.setLocale(locale); const view = await open(records); out[locale] = view.list(); out.csv = await view.csv(); out.marks = view.marks; }
    return out;
  },
  /** Alarm 1 of 1, 11 and 21 with the same words; one number with two texts. */
  async counts() {
    const same = await open(['1', '11', '21'].map((id, i) => alr(i * 10 + 60, id, 'A', 'MADE UP LEVEL')));
    const texts = await open(among(alr(60, '1', 'A', 'MADE UP PUMP'), alr(100, '1', 'A', 'MADE UP FIRE'), alr(200, '1', 'V', 'MADE UP FIRE')));
    same.alarms();
    return { same: same.pressCount(0), texts: texts.list(), alarms: texts.alarms(), fire: texts.pressCount(1) };
  },
  async contacts() {
    const x = (second, id, state) => rec(second, `VRXDR,S,${state},,${id}`, 1), sensor = (number, id) => ({ number, name: 'MADE UP ' + id, port: 1, id, type: 'DI', unit: '', on: 'ON', off: 'OFF', curve: null });
    const records = [...Array.from({ length: 120 }, (_, i) => x(i * 10, 'S01', i % 2)), ...Array.from({ length: 40 }, (_, i) => x(i < 20 ? i * 5 : 900 + i * 5, 'S02', i < 20 ? 0 : 1))];
    const list = async (sent, to, sensors) => (await open(sent, { to, inputs: await VDRInputs.transducers(sent, sensors, V.checksumOk) })).list();
    // S03 changed all the time an hour before and three times in the period; S04 changes every 200 s for two hours. S05 reports every five minutes.
    const early = Array.from({ length: 200 }, (_, i) => x(-4000 + i * 10, 'S03', i % 2)), few = Array.from({ length: 60 }, (_, i) => x(i * 20, 'S03', i < 10 || i > 40 ? 1 : 0)), slow = Array.from({ length: 360 }, (_, i) => x(i * 20, 'S04', Math.floor(i / 10) % 2));
    const rare = Array.from({ length: 12 }, (_, i) => x(i * 300, 'S05', +(i > 3)));
    return { often: await list(records, 1200, [sensor(1, 'S01'), sensor(2, 'S02')]), early: await list([...early, ...few], 1200, [sensor(1, 'S03')]), slow: (await list(slow, 7200, [sensor(1, 'S04')])).length, rare: await list(rare, 3600, [sensor(1, 'S05')]) };
  },
  /** FURUNO records a contact when it changes: 25 times before the period and four times in it. */
  async furuno() {
    const digital = Array.from({ length: 29 }, (_, i) => ({ id: 1, state: i % 2, time: T0 + (i < 25 ? -3000 + i * 100 : (i - 24) * 100) * 1000, blockStart: 0, order: i, snapshot: false }));
    return (await open(traffic(600), { extras: { digital, errors: [], alarms: [] } })).list().length;
  },
  async unclear() { return (await open([], { cues: { M1: [{ id: 1, start: 5, end: 7, text: '', spk: '', st: 2 }, { id: 2, start: 8, end: 9, text: '', spk: '', st: 1 }] } })).list(); },
};
I.setLocale('en');
(async () => process.stdout.write(JSON.stringify(await cases[process.argv[2]]())))();
