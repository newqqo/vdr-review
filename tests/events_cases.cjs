'use strict';
// Fixed Node entry point for test_vdr_events.py: the search in the Events tab (view_events.js) and the repeated messages (conning.js). Every row is invented.
const path = require('node:path'), fs = require('node:fs');
const source = fs.readFileSync(path.resolve(__dirname, '../scripts/vdr_review/src/view_events.js'), 'utf8');
const section = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); if (a < 0 || b < 0) throw new Error(from); return source.slice(a, b); };
const row = (group, ...cells) => ({ t: 0, group, cells: () => cells });
const rows = [
  row('conn', 'Telegraph (engine 1)', 'Order', 'Half ahead → ', 'Full astern'),
  row('conn', 'Telegraph (engine 1)', 'Answer', 'Half ahead → ', 'Full astern'),
  row('alert', 'Autopilot', 'OFF COURSE (a+b)', 'normal → ', 'active'),
  row('cue', 'M1 Pilot', 'ＦＵＬＬ astern <now>', '', 'unclear'),
  row('text', 'AIS', '992000001 “buoy”', ''),
];
const build = new Function('rows', `
  const localStorage = { getItem: () => null }, tr = key => key, esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  ${section('const SEQ_GROUPS =', 'let recordingRows;')}
  ${section('const seqCells =', 'function seqHTML(')}
  seqRows = rows; for (const r of rows) counts.set(r.group, (counts.get(r.group) || 0) + 1);
  return { search(query, off = []) { searchSeq(query); seqOff.clear(); off.forEach(g => seqOff.add(g)); filterSeq(); return { rows: seqShown.map(r => rows.indexOf(r)), counts: Object.fromEntries(found) }; }, marked };`);

const cases = {
  /** The list as a table to paste, with the ship's state at the time of each row; `state` gives what was known then. */
  table() {
    const make = new Function('tr', 'tz', 'shipAt', 'VDRReport', `
      ${section('function changeText(', '/** One line for a mark')}
      ${section('function sequenceTable(', "$('seqCopy').onclick")}
      return sequenceTable;`);
    const I = require('../scripts/vdr_review/src/i18n_ui.js'), R = require('../scripts/vdr_review/src/report.js');
    I.setLocale('en');
    const T = Date.UTC(2031, 4, 6, 7, 8, 9, 900), at = (second, ...cells) => ({ t: T + second * 1000, cells: () => cells });
    const state = ms => [{ label: 'HDG', value: ms < T + 5000 ? '—' : '12.3°' }, { label: 'SOG', value: '—' }, { label: 'Rudder angle', value: 'stbd 5.0°' }];
    const table = make((key, p) => p ? key + ' ' + JSON.stringify(p) : key, () => 28800, state, R);
    return {
      day: table([at(0, 'M1 Pilot', 'Hard to port', '', 'unclear'), at(3, 'Telegraph', 'Order', 'Half ahead → ', 'Full astern'), at(9, 'Steering', '', '— → ', 'Manual'), at(12, 'Note', '=1+1')]).text,
      days: table([at(0, 'A', 'x'), at(86400, 'A', 'y')]).text,
    };
  },
  search() {
    const ui = build(rows), out = {};
    for (const q of ['', '  ', 'full ASTERN', 'order astern', 'pilot astern', 'a+b', '.*', '992000001', 'alert', 'nothing']) out[q] = ui.search(q);
    out.hidden = ui.search('astern', ['cue']);
    return out;
  },
  telegraphWords() {
    const words = ['俥鐘', '车钟', '車鐘', '車鍾', '俥鍾'];
    const ui = build([row('conn', '俥鐘', '半速', ''), row('conn', '车钟', '全速', ''), row('cue', 'M1', '車鍾半速', ''), row('cue', 'M2', '車門和鐘聲', '')]);
    const all = words.map(word => ui.search(word).rows), half = ui.search('車鐘 半速', ['cue']);
    return { all, half, marked: words.map(ui.marked), single: ['車', '鐘', '俥'].map(word => ui.search(word).rows) };
  },
  marks() {
    const ui = build(rows), out = [ui.marked('a <b>')];
    ui.search('full a+b');
    return out.concat(['Full astern', 'OFF COURSE (a+b)', '<full>', 'none'].map(ui.marked));
  },
  regular() {
    global.VDRI18n = require('../scripts/vdr_review/src/i18n.js');
    const V = require('../scripts/vdr_review/src/vdr.js');
    const at = (second, text, more = {}) => ({ t: second * 1000, kind: 'eve', port: 1, talker: 'ZZ', tag: '', text, ...more });
    const every = (from, step, n, text, more) => Array.from({ length: n }, (_, i) => at(from + i * step + (i % 2 ? 0.4 : 0), text, more));
    const shown = events => V.eventsInWindow(events.sort((a, b) => a.t - b.t), 0, 1e9).map(e => [e.t / 1000, e.text, e.count, e.last / 1000, e.every ? Math.round(e.every / 1000) : null]);
    return {
      steady: shown(every(10, 180, 6, 'MADE UP ALIVE')),
      three: shown(every(10, 180, 3, 'MADE UP ALIVE')),
      // Something else from the same source, a repeat that did not come, and another device with the same words.
      between: shown([...every(0, 180, 5, 'MADE UP ALIVE'), at(800, 'MADE UP DOOR'), ...every(900, 180, 4, 'MADE UP ALIVE'), ...every(50, 100, 4, 'MADE UP ALIVE', { port: 2 })]),
      missed: shown([...every(0, 180, 4, 'MADE UP ALIVE'), ...every(900, 180, 2, 'MADE UP ALIVE')]),
      // Two messages in turn, as sent for port and starboard; a third one that is not repeated cuts both.
      pair: shown([...every(0, 300, 9, 'MADE UP PORT'), ...every(0.1, 300, 9, 'MADE UP STARBOARD')]),
      cut: shown([...every(0, 300, 9, 'MADE UP PORT'), ...every(0.1, 300, 9, 'MADE UP STARBOARD'), at(1300, 'MADE UP DOOR')]),
      uneven: shown([0, 100, 250, 330, 600].map(s => at(s, 'MADE UP CALL'))),
      later: shown([at(0, 'MADE UP ALIVE'), ...every(500, 90, 4, 'MADE UP ALIVE')]),
      ais: shown(every(0, 180, 5, 'MADE UP NOTICE', { kind: 'ais', tag: '992000001' })),
    };
  },
  /**
   * States that used to be missed or listed twice: the count of a section message, a telegraph whose control moves to another
   * position and back, a warning that becomes an alarm, alarms without a number. Every text and place is invented.
   */
  async changes() {
    const src = '../scripts/vdr_review/src/', I = require(src + 'i18n_app.js'), V = (global.VDRI18n = require(src + 'i18n.js'), require(src + 'vdr.js'));
    const tr = (key, params) => I.t('appui.' + key, params), coded = (group, code) => code === '' ? '' : tr('conn.' + group + '.' + (/^\d/.test(code) ? 'c' : '') + code);
    const read = async (...rows) => {
      // Beside a water temperature every 50 s, as a recording holds something all the time.
      const water = Array.from({ length: 5 }, (_, i) => [i * 50, 'XXMTW,20,C']);
      const conning = await V.conningSeries([...rows, ...water].sort((a, b) => a[0] - b[0]).map(([second, body]) => ({ t: second * 1000, port: 'c1', s: '$' + body })));
      const write = new Function('S', 'VDR', 'tr', 'lostInput', 'coded', `${section('const pick =', '/** One line for a mark')} return [eventCells, changeText];`)({ conning }, V, tr, () => '', coded);
      I.setLocale('en');
      const cells = conning.rawEvents.map(e => { const c = write[0](e, 0); return e.t / 1000 + ' ' + c[1] + ' | ' + write[1](c); });
      return { cells, alerts: conning.alerts.map(a => [a.t / 1000, a.n]), spans: V.alarmTable(conning.rawEvents, conning, 0, 1e6).map(a => [a.event.kind, a.count, a.first / 1000, a.last / 1000, a.total / 1000]) };
    };
    const fir = (second, count, cond, ack) => [second, `XXFIR,S,010000,FD,01,002,${count},${cond},${ack},MADE UP DECK`], etl = (second, order, lever, loc) => [second, `XXETL,010000,${order},${lever},20,${loc},1`];
    const alf = (second, priority, state) => [second, `XXALF,1,1,0,010000,B,${priority},${state},,3015,1,1,0,MADE UP INPUT`], alr = (second, cond, text, id = '') => [second, `XXALR,010000,${id},${cond},V,${text}`];
    return {
      fire: await read(fir(0, '001', 'A', 'V'), fir(10, '002', 'A', 'V'), fir(20, '002', 'A', 'V'), fir(30, '000', 'V', 'V')),
      // A system that says "activated" with nothing activated is quiet.
      quiet: await read(...[0, 60, 120].map(s => fir(s, '000', 'A', 'A'))),
      doors: await read([0, 'XXDOR,S,010000,WT,01,002,000,C,O,MADE UP DOORS'], [10, 'XXDOR,S,010100,WT,01,002,002,O,O,MADE UP DOORS'], [20, 'XXDOR,S,010200,WT,01,002,000,C,O,MADE UP DOORS']),
      // The count without a condition says nothing about the state; it stays part of the place as before.
      bare: await read([0, 'XXDOR,S,,WT,,,005,,,'], [10, 'XXDOR,S,,WT,,,004,,,']),
      // Forms of single devices: fields left out or added before the text.
      forms: await read([0, 'XXWAT,S,,BI,22,,,H,MADE UP WELL,'], [5, 'XXWAT,S,,BI,22,,,V,MADE UP WELL,'], [10, 'XXFIR,S,,FD,99,999,,A,V,,MADE UP FIRE,']),
      telegraph: await read(etl(0, 'O', '05', 'B'), etl(1, 'A', '05', 'B'), etl(100, 'O', '00', 'C'), etl(101, 'A', '00', 'C'), etl(200, 'O', '05', 'B'), etl(201, 'A', '05', 'B'), etl(230, 'O', '05', 'B')),
      // A device that reports two positions in turn has a state for each.
      turns: await read(...Array.from({ length: 24 }, (_, i) => etl(i * 5, 'O', i === 23 ? '01' : i % 2 ? '00' : '05', i % 2 ? 'C' : 'B'))),
      escalated: await read(alf(0, 'W', 'V'), alf(60, 'W', 'V'), alf(120, 'A', 'V'), alf(180, 'A', 'N')),
      unnumbered: await read(alr(0, 'A', 'MADE UP PUMP'), alr(10, 'A', 'MADE UP TANK'), alr(20, 'V', 'MADE UP PUMP'), alr(30, 'V', 'MADE UP TANK')),
      numbered: await read(alr(0, 'A', 'MADE UP PUMP 20.1', '021'), alr(10, 'A', 'MADE UP PUMP 20.2', '021'), alr(20, 'V', 'MADE UP PUMP', '021')),
    };
  },
  /** The numbers of alerts as Events writes them, with real texts. Titles, makers and instances are invented. */
  async alerts() {
    const src = '../scripts/vdr_review/src/', I = require(src + 'i18n_app.js'), V = (global.VDRI18n = require(src + 'i18n.js'), require(src + 'vdr.js'));
    const seal = s => { let c = 0; for (const x of s.slice(1)) c ^= x.charCodeAt(0); return s + '*' + c.toString(16).toUpperCase().padStart(2, '0'); };
    const at = (second, body, port = 1) => ({ t: 1.9e12 + second * 1000, port, s: seal('$' + body) });
    const alf = (second, maker, id, instance, title, priority = 'W', port = 1) => at(second, `ZZALF,1,1,0,,B,${priority},V,${maker},${id},${instance},1,0,${title}`, port);
    const conning = await V.conningSeries([
      alf(1, '', '3022', 2, 'MADE UP SUPPLY'), alf(2, 'ABC', '12345', 1, 'MADE UP INPUT'), alf(3, '', '3015', 7, 'OTHER DEVICE', 'W', 2),
      alf(4, '', '0004', 1, 'MADE UP FIRE', 'E'), alf(5, '', '4', 9, 'MADE UP NUMBER FOUR'), alf(6, '', '', 1, 'NO NUMBER'),
      alf(7, '', '3048', '', 'NO INSTANCE'),
      at(10, 'ZZALC,01,01,00,11,,3022,1,1,,3022,2,1,ABC,12345,1,1,ABC,54321,1,1,,3015,7,1,,3015,8,1,,4,5,1,,3999,1,1,ABC,3022,1,1,,3048,,1,,3052,,1'), at(20, 'ZZALC,01,01,01,0'),
    ]);
    const write = new Function('S', 'VDR', 'tr', 'lostInput', `${section('const pick =', '/** One line for a mark')} return eventCells;`)({ conning }, V, (key, params) => I.t('appui.' + key, params), () => '');
    const lines = locale => { I.setLocale(locale); return conning.rawEvents.map(e => write(e, 0).join(' | ')); };
    const texts = [...Array(4000).keys()].flatMap(n => { const s = V.standardAlert('', String(n), 'E'); return s ? [[n, s.text, s.priority]] : []; });
    return { zh: lines('zh-TW'), en: lines('en'), numbers: texts, missing: ['zh-TW', 'en', 'ja', 'zh-CN'].flatMap(l => texts.filter(x => !I.has('appui.event.std.n' + x[1], l)).map(x => [l, x[0]])),
      none: [V.standardAlert('ABC', '3022'), V.standardAlert('', '3020'), V.standardAlert('', '12345'), V.standardAlert('', '4', 'W'), V.standardAlert('', '')] };
  },
  /** A changed state of a positioning device, in every language. */
  fix() {
    const src = '../scripts/vdr_review/src/', I = require(src + 'i18n_app.js');
    const write = new Function('S', 'VDR', 'tr', 'lostInput', `${section('const pick =', '/** What changed,')} return eventCells;`)({}, {}, (key, params) => I.t('appui.' + key, params), () => '');
    const states = ['none', 'estimated', 'manual', 'simulator', 'ok'], base = { t: 0, kind: 'fix', port: 'c1', talker: 'GP', sentence: 'GGA' };
    return Object.fromEntries(['zh-TW', 'en', 'ja', 'zh-CN'].map(l => { I.setLocale(l); return [l, states.map((state, i) => write({ ...base, state, prev: i ? { state: states[i - 1] } : null }, 0).join(' | '))]; }));
  },
  /** The first telegraph sentence has no state before it; a mode of steering is only listed when it changes. */
  first() {
    const src = '../scripts/vdr_review/src/', I = require(src + 'i18n_app.js');
    const write = new Function('S', 'VDR', 'tr', 'lostInput', 'coded', `${section('const pick =', '/** One line for a mark')} return [eventCells, changeText];`)({}, {}, (key, params) => I.t('appui.' + key, params), () => '', (kind, code) => code);
    const event = { t: 0, kind: 'etl', port: 'c1', talker: 'RC', order: 'O', engine: 0, loc: 'B', lever: '03', sub: '' };
    return Object.fromEntries(['zh-TW', 'en', 'ja', 'zh-CN'].map(l => { I.setLocale(l); return [l, [null, { lever: '04', sub: '' }].map(prev => write[1](write[0]({ ...event, prev }, 0)))]; }));
  },
  /** The input an alert of a FURUNO recorder is about. Port names are invented. */
  lost() {
    const S = { cls: { furuno: {} }, streams: { config: { nmea: ['c2', 'c3', 'd5'].map(key => ({ key })) } } };
    const lost = new Function('S', 'tr', 'named', 'sourceLabel', 'confText', `${section('const lostInput =', '// The event captions and stream list')} return lostInput;`)(S, () => ' ', x => x, x => x, c => 'MADE UP ' + c.key);
    const split = (category, value) => lost({ kind: 'vdr', split: true, category, value }), log = (id, instance = '') => lost({ kind: 'vdr', id, instance }), alf = (talker, id, instance) => lost({ kind: 'alf', talker, id, instance });
    const out = { split: [split('Alarm', '303'), split('Alarm ACK', '372'), split('Alarm', '373'), split('Alarm', '300'), split('MIC', '303')],
      log: ['412300', '412301', '412302', '412316', '412317', '412321', '412380', '412381', '412802', '412026', ''].map(n => log(n)),
      bam: [1, 2, 3, 17, 18, 22, 81, 82, ''].map(n => log('3003', String(n))), sent: [alf('VR', '3003', '22'), alf('VR', '412321', ''), alf('RA', '3003', '22'), alf('VR', '3016', '3')] };
    S.cls.furuno = null;
    return { ...out, other: alf('VR', '3003', '22') };
  },
  /** A clock that stood years ahead or years back for a record or two: what was still open when the period began follows from the order of writing. Input n lost (1) or back (0). */
  jrcClock() {
    const V = require('../scripts/vdr_review/src/vdr.js'), W0 = Date.UTC(2030, 5, 1), W1 = Date.UTC(2030, 5, 2);
    const rec = ([y, m, d], code, input) => { const b = Buffer.alloc(16); b.set([y - 1900, m, d, 0, 0, 1, 0, 0]); b.writeUInt16BE(0x18, 8); b.writeUInt16BE(code, 10); b.writeUInt32BE(input, 12); return b; };
    const file = (...records) => V.parseJrcEvents(new Uint8Array(Buffer.concat([...records, Buffer.alloc(32)])), 'x'), ahead = [2040, 1, 1], inside = rec([2030, 6, 1], 1, 9);
    const run = (...files) => { const log = V.jrcEventLog(files, W0, W1); return [log.open.map(x => x.key), log.rows.map(x => x.key)]; };
    const lost = n => rec([2030, 1, 1], 1, n), back = n => rec([2030, 1, 2], 0, n);
    return { other: run(file(lost(1), rec(ahead, 1, 3), back(1), rec([2030, 3, 1], 1, 5), inside)), cleared: run(file(lost(1), rec(ahead, 0, 1), rec([2030, 1, 3], 1, 2), inside)),
      first: run(file(rec([2030, 2, 1], 0, 2), inside), file(rec(ahead, 1, 4), lost(2))),
      // Set back in the newer file, 1024 weeks as after a rollover: that file is still the newer one.
      behind: run(file(rec([2030, 4, 1], 1, 5), rec([2010, 8, 1], 1, 3), rec([2030, 4, 2], 0, 3), inside), file(lost(1), back(2))),
      // Nothing inside the period: what was open after the last record before it, and nothing of what follows.
      none: run(file(lost(1), lost(2), back(2), rec([2030, 7, 1], 1, 6))), after: run(file(rec([2030, 7, 1], 1, 6))) };
  },
  /** The event log of the JCY-1800/1850, in the observed layout: 16 bytes a record, no header. Times, inputs and names are invented. */
  jrcOld() {
    const src = '../scripts/vdr_review/src/', I = require(src + 'i18n_app.js'), V = (global.VDRI18n = require(src + 'i18n.js'), require(src + 'vdr.js'));
    const rec = ([day, clock, ticks, cat, code, param]) => { const b = Buffer.alloc(16), [h, m, s] = clock.split(':').map(Number);
      b.set([126, 10, day, h, m, s, ticks, 0]); b.writeUInt16BE(cat, 8); b.writeUInt16BE(code, 10); b.writeUInt32BE(param, 12); return b; };
    const file = (...records) => new Uint8Array(Buffer.concat([...records.map(rec), Buffer.alloc(32)]));
    const refuse = (bytes) => { try { return V.parseJrcEvents(bytes, 'x').records.length; } catch (e) { return e.i18nKey; } };
    const one = file([23, '09:00:00', 199, 0x18, 1, 3]), patched = (at, value) => { const b = one.slice(); b[at] = value; return b; };
    // Older file: inputs 2 (not in the settings) and 3 lost, microphone 2 fails. The start at 08:00 begins afresh, and only input 1 is reported lost after it.
    const older = file([22, '06:00:00', 0, 0x18, 1, 1], [22, '06:00:01', 0, 0x18, 1, 2], [22, '12:00:00', 0, 0x12, 3, 0x20002],
      [23, '05:00:00', 0, 1, 0xb, 0], [23, '07:01:12', 40, 1, 0xd, 0], [23, '08:00:00', 0, 1, 1, 0], [23, '08:00:05', 0, 0x18, 1, 0], [23, '08:00:06', 0, 0x20, 1, 0]);
    const newer = file([23, '09:00:10', 0, 0x18, 0, 0], [23, '09:00:20', 0, 0x18, 1, 0x20], [23, '09:00:20', 0, 0x18, 1, 0x10000], [23, '09:01:00', 1, 0x15, 8, 0x12],
      [23, '09:01:08', 0, 2, 1, 0x7000], [23, '09:01:09', 0, 2, 1, 0x6003], [23, '09:01:10', 0, 2, 1, 0x6046], [23, '09:01:11', 0, 2, 1, 0x0300], [23, '09:02:00', 0, 0x15, 8, 0x11],
      [23, '09:03:00', 0, 0x12, 3, 0x10002], [23, '09:04:00', 0, 1, 0xb, 0], [23, '09:04:20', 0, 1, 0xc, 0], [23, '09:05:00', 0, 0x1b, 6, 0],
      [23, '09:10:00', 0, 1, 1, 0], [23, '09:10:05', 0, 0x18, 1, 1], [23, '09:10:06', 0, 0x18, 1, 2]);
    const S = { conning: null, jrcConfig: { inputs: { M2: { enabled: true, location: 'Made-up desk', comment: '' } }, nsk: [{ channel: 33, enabled: true, equipment: 'MADE UP GYRO', model: '' }] }, cls: { audio: { A1: 1 } },
      streams: { config: { nmea: [{ port: 0, name: 'MADE UP GPS', equipment: 'G-1' }, { port: 2, name: 'MADE UP LOG', equipment: '' }] } }, screens: { frames: [{ member: 'R1', legacy: true }] },
      jrcEvents: { parsed: [newer, older].map(b => V.parseJrcEvents(b, 'x')), files: [], errors: [] } };
    const W0 = Date.UTC(2026, 9, 23, 9), W1 = Date.UTC(2026, 9, 23, 10), tr = (key, params) => I.t('appui.' + key, params), clock = t => new Date(t).toISOString().slice(8, 21).replace('T', ' ');
    const list = new Function('S', 'VDR', 'tr', 'fmtDT', 'sourceLabel', 'confText', 'screenLabel', 'chInputs', 'reviewStart', 'reviewEnd', 'rawEvents', 'seqGroup', 'markText',
      `${section('let eventRows = [], jrcRows = [];', 'const pick =')} return jrcRows;`)(S, V, tr, clock, p => tr('streams.port', { number: p }), c => [c.name, c.equipment].filter(Boolean).join('｜'),
      () => tr('screen.radarLegacy'), () => [1, 2, 3], () => W0, () => W1, [], () => '', () => '');
    const lines = locale => { I.setLocale(locale); return list.map(r => clock(r.t) + ' ' + r.origin + ' | ' + r.cells().join(' | ')); };
    const codes = [...Array(0x10000).keys()].map(n => V.jrcPanelCode(n)).filter(Boolean), keys = new Set(codes.flatMap(p => ['err.' + p.error, ...(p.source > 59 && p.source < 68 || [41, 42, 51, 68, 70].includes(p.source) || !p.source ? [] : ['source.s' + p.source])]));
    return { zh: lines('zh-TW'), en: lines('en'), records: S.jrcEvents.records, other: S.jrcEvents.other, open: S.jrcEvents.open.map(o => [o.key, clock(o.since)]),
      refused: { ticks: refuse(patched(6, 200)), byte7: refuse(patched(7, 1)), month: refuse(patched(1, 13)), cut: refuse(one.subarray(0, 47)), empty: refuse(new Uint8Array(64)), read: refuse(one) },
      ms: V.parseJrcEvents(one, 'x').records[0].t % 1000, codes: codes.length, missing: ['zh-TW', 'en', 'ja', 'zh-CN'].flatMap(l => [...keys].filter(k => !I.has('appui.jrclog.' + k, l)).map(k => [l, k])),
      unknown: [0x0300, 0x6000, 0x6035, 0x6069, 0x6074, 0x7001, 0x7700, 0x9900, 0x60ab].map(n => V.jrcPanelCode(n)) };
  },
  speed() {
    const many = Array.from({ length: 100000 }, (_, i) => rows[i % rows.length]), ui = build(many), t = performance.now();
    ui.search('full astern');
    return Math.round(performance.now() - t);
  },
};
(async () => process.stdout.write(JSON.stringify(await cases[process.argv[2]]())))();
