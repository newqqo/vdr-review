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
async function open(records, { to = 600, cues = {}, inputs = null } = {}) {
  const S = { conning: await V.conningSeries(records), aisTexts: [], fixChanges: [], inputs, extras: null, cls: { audio: {} }, streams: { config: null }, screens: null };
  const nodes = {}, shown = {}, saved = {}, W0 = T0, W1 = T0 + to * 1000;
  const node = id => nodes[id] ||= { value: '', open: true, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, querySelector: () => null, querySelectorAll: () => [], closest: () => null, addEventListener() {}, setAttribute() {} };
  VDRViewUtil.download = (name, blob) => { saved.blob = blob; };
  const fmtDTAt = (ms, zone) => new Date(ms + zone * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const page = { $: node, tr, esc: VDRReport.esc || (s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')), html: (id, draw) => { shown[id] = draw(); }, text() {}, errorText: String,
    fmtDT: ms => fmtDTAt(ms, 0), fmtDTAt, fmtClock: seconds => clock(seconds * 1000, 21), sourceLabel: String, screenLabel: String, confText: c => c.name || '', chInputs: () => [], infoNote: () => '',
    S, W0, W1, NAME: 'case', tz: () => 0, ofs: () => 0, ofsBasis: () => '', reviewStart: () => W0, reviewEnd: () => W1, tNow: () => W0 / 1000, queryMs: t => t * 1000, seekReport() {},
    editor: () => ({ state: () => cues }), au: { paused: true }, coded: (group, code) => code === '' || code == null ? '' : tr('conn.' + group + '.' + (/^\d/.test(code) ? 'c' : '') + code),
    pumpText: String, timeLink: (ms, label) => label, clockMs: ms => clock(ms, 19), noteMarkers: () => [], shipAt: () => [] };
  const digital = DigitalView.create(page);
  S.refreshDigitalWindow?.(W0, W1);
  const view = EventsView.create({ ...page, digital });
  const rows = id => (shown[id].match(/<tr data-.*?<\/tr>/gs) || []).map(row => [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map(cell => cell[1].replace(/<[^>]*>/g, '')).filter(Boolean).join(' | '));
  const by = which => node('eventBy').onclick({ target: { closest: () => ({ dataset: { by: which } }) } });
  view.renderSeq();
  return { list: () => rows('eventList'), alarms: () => { by('alarm'); return rows('alarmList'); },
    pressCount(i) { node('alarmList').onclick({ target: { closest: s => s === '[data-find]' ? { closest: () => ({ dataset: { key: String(i) } }) } : null } }); return rows('eventList'); },
    async csv() { await node('seqCsv').onclick(); return (await saved.blob.text()).split('\r\n').slice(1); }, marks: S.eventMarks.length };
}
const traffic = to => Array.from({ length: Math.ceil(to / 50) }, (_, i) => rec(i * 50, 'ZZMTW,20,C'));

const cases = {
  /** The description that comes in a second sentence belongs to one occurrence; two alerts of one kind are told apart by their instance. */
  async alerts() {
    const twice = await open([alf(10, 2, 1, 'V'), more(10.1, 1, 'TARGET 111'), alf(60, 1, 2, 'N'), alf(300, 2, 3, 'V'), more(300.1, 3, 'TARGET 222'), alf(330, 1, 4, 'A'), alf(400, 1, 5, 'N'), alf(500, 1, 6, 'V')]);
    const two = await open([alf(10, 1, 1, 'V'), alf(20, 1, 2, 'V', 2), alf(60, 1, 3, 'N')]);
    return { twice: twice.list(), two: two.list(), rows: two.alarms(), second: two.pressCount(1) };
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
    const texts = await open([alr(60, '1', 'A', 'MADE UP PUMP'), alr(100, '1', 'A', 'MADE UP FIRE'), alr(200, '1', 'V', 'MADE UP FIRE')]);
    same.alarms();
    return { same: same.pressCount(0), texts: texts.list(), alarms: texts.alarms(), fire: texts.pressCount(1) };
  },
  async contacts() {
    const x = (second, id, state) => rec(second, `VRXDR,S,${state},,${id}`, 1), sensor = (number, id) => ({ number, name: 'MADE UP ' + id, port: 1, id, type: 'DI', unit: '', on: 'ON', off: 'OFF', curve: null });
    const records = [...Array.from({ length: 120 }, (_, i) => x(i * 10, 'S01', i % 2)), ...Array.from({ length: 40 }, (_, i) => x(i < 20 ? i * 5 : 900 + i * 5, 'S02', i < 20 ? 0 : 1))];
    return (await open(records, { to: 1200, inputs: await VDRInputs.transducers(records, [sensor(1, 'S01'), sensor(2, 'S02')], V.checksumOk) })).list();
  },
  async unclear() { return (await open([], { cues: { M1: [{ id: 1, start: 5, end: 7, text: '', spk: '', st: 2 }, { id: 2, start: 8, end: 9, text: '', spk: '', st: 1 }] } })).list(); },
};
I.setLocale('en');
(async () => process.stdout.write(JSON.stringify(await cases[process.argv[2]]())))();
