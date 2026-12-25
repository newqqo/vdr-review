'use strict';
// Fixed Node entry point for test_vdr_alarms.py: one row for each alarm (alarmTable in conning.js). Every sentence is invented.
const path = require('node:path');
const src = path.resolve(__dirname, '../scripts/vdr_review/src');
global.VDRI18n = require(path.join(src, 'i18n.js'));
const V = require(path.join(src, 'vdr.js'));
const seal = s => { let c = 0; for (const x of s.slice(1)) c ^= x.charCodeAt(0); return s + '*' + c.toString(16).toUpperCase().padStart(2, '0'); };
const T = 1.9e12, at = (second, body, port = 1) => ({ t: T + second * 1000, port, s: seal('$' + body) });
const alr = (second, id, cond, ack, text = 'MADE UP ' + id) => at(second, `ZZALR,,${id},${cond},${ack},${text}`);
const seconds = t => t == null ? null : (t - T) / 1000;
const brief = rows => rows.map(a => ({ id: a.event.id || a.event.text, count: a.count, first: seconds(a.first), last: seconds(a.last), total: a.total / 1000, acks: a.acks,
  waited: a.waited == null ? null : a.waited / 1000, before: a.before, open: a.open }));
/** Something else that the recording holds all the time, so that a silence is one of the alarm and not of the recording. */
const traffic = (from, to) => Array.from({ length: Math.ceil((to - from) / 50) }, (_, i) => at(from + i * 50, 'ZZMTW,20,C'));
const every = (from, to, step, ...make) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => make.map(f => f(from + i * step))).flat();
const tableAt = (c, from, to) => V.alarmTable(c.rawEvents, c, T + from * 1000, T + to * 1000);
const standingAt = (c, from, to, events = c.rawEvents) => V.standingAt(events, c, T + from * 1000, T + to * 1000).map(({ event, known }) => [event.id || event.kind, known, seconds(event.t)]);

async function table(records, end, start = 0, layout = null) {
  const c = await V.conningSeries(records.sort((a, b) => a.t - b.t), null, null, layout);
  return { c, rows: tableAt(c, start, end) };
}
/** Active alarms at every second by the table and by the count of the ship-state strip. */
function counts({ c, rows }, end) {
  const out = [];
  for (let s = 0; s <= end; s++) {
    let n = 0; for (const x of c.alerts) if (x.t <= T + s * 1000) n = x.n;
    const mine = rows.filter(a => V.alarmSpanAt(a.spans, T + s * 1000)).length;
    if (n !== mine) out.push([s, n, mine]);
  }
  return out;
}

const cases = {
  async repeats() {
    const records = [
      alr(1, 'A1', 'V', 'V'), alr(10, 'A1', 'A', 'V'), alr(15, 'A1', 'A', 'V'), alr(20, 'A1', 'V', 'V'),
      alr(30, 'A1', 'A', 'V'), alr(34, 'A1', 'A', 'A'), alr(40, 'A1', 'V', 'V'), alr(50, 'A1', 'A', 'V'), alr(52, 'A1', 'V', 'V'), alr(70, 'A1', 'V', 'A'),
      alr(5, 'B2', 'A', 'A'), alr(25, 'B2', 'V', 'V'), alr(6, 'C3', 'A', 'V'), alr(90, 'C3', 'A', 'V'), alr(80, 'D4', 'A', 'A'),
      at(12, 'ZZDOR,E,,CC,003,000,O,O,MADE UP HATCH'), at(13, 'ZZWAT,E,,HL,CC,003,000,001,H,V,MADE UP WATER'),
    ];
    const t = await table(records, 100);
    return { rows: brief(t.rows), counts: counts(t, 100), clipped: brief(tableAt(t.c, 32, 51)) };
  },
  async alf() {
    const alf = (second, state) => at(second, `ZZALF,1,1,0,,A,W,${state},,3001,1,1,0,MADE UP ALERT`);
    const t = await table([alf(1, 'N'), alf(10, 'V'), alf(14, 'S'), alf(20, 'A'), alf(30, 'N'), alf(40, 'V'), alf(45, 'U'), alf(50, 'N')], 60);
    return { rows: brief(t.rows), counts: counts(t, 60) };
  },
  /** Sent again and again and then no more (A1), once and again as it was (B2), and only when its state changes (C3). */
  async quiet() {
    const t = await table([...traffic(0, 2000), alr(0, 'A1', 'V', 'V'), alr(60, 'A1', 'A', 'V'), alr(120, 'A1', 'A', 'V'), alr(0, 'B2', 'V', 'V'), alr(60, 'B2', 'A', 'V'), alr(1500, 'B2', 'A', 'V'), alr(60, 'C3', 'A', 'V'), alr(1500, 'C3', 'A', 'A')], 2000);
    return { rows: brief(t.rows), counts: counts(t, 2000), stale: t.c.alerts.filter(a => a.stale).map(a => [seconds(a.t), a.stale]) };
  },
  /** Sent only while active, two hours apart: another alarm while the recording went on, the same one across a hole in the recording. */
  async again() {
    const twice = [alr(60, 'A1', 'A', 'V'), alr(65, 'A1', 'A', 'V'), alr(7200, 'A1', 'A', 'V'), alr(7205, 'A1', 'V', 'V')];
    const sent = await table([...traffic(0, 8500), ...twice], 8000), hole = await table(twice, 8000);
    // Hours later another input began to be recorded: the files of one input come after those of another.
    const other = await V.conningSeries([...twice, ...traffic(0, 8500)]);
    return { sent: brief(sent.rows), spans: sent.rows[0].spans.map(s => [seconds(s.from), seconds(s.to)]), counts: counts(sent, 8000), hole: brief(hole.rows), other: brief(tableAt(other, 0, 8000)) };
  },
  /** The recording has nothing from 100 s to 3700 s; the period begins in that time. */
  async start() {
    const gone = s => alr(s, 'B2', 'A', 'V'), here = s => alr(s, 'A1', 'A', 'V');
    const hole = await table([...traffic(0, 100), ...traffic(3700, 5400), ...every(0, 90, 30, here), ...every(3700, 5390, 30, here)], 5400, 3000);
    // While the rest goes on: B2 was sent every 30 s and then no more, C3 only once.
    const silent = await table([...traffic(0, 8000), ...every(0, 1500, 30, gone), alr(600, 'C3', 'A', 'V'), ...every(5000, 8000, 30, gone)], 4000, 3000);
    return { hole: [standingAt(hole.c, 3000, 5400), brief(hole.rows)], silent: [standingAt(silent.c, 3000, 4000), brief(silent.rows)], marks: counts(silent, 4000).filter(x => x[0] >= 3000), later: brief(tableAt(silent.c, 1000, 2000)) };
  },
  /** An alert sent on change, in a list that is sent again and again: until the whole device is silent. */
  async listed() {
    const alf = (second, state) => at(second, `ZZALF,1,1,0,,A,W,${state},,3001,1,1,0,MADE UP ALERT`), list = s => at(s, 'ZZALC,1,1,0,1,,3001,1,1');
    const t = await table([...traffic(0, 7000), alf(60, 'V'), alf(1200, 'A'), alf(2400, 'N'), ...every(60, 2370, 30, list), alf(3000, 'V'), ...every(3000, 3600, 30, list), ...every(6000, 6900, 30, list)], 5000);
    return { rows: brief(t.rows), spans: t.rows[0].spans.map(s => [seconds(s.from), seconds(s.to)]), stale: t.c.alerts.filter(a => a.stale).map(a => seconds(a.t)), listed: t.c.rawEvents.filter(e => e.kind === 'alf').map(e => seconds(e.t)), all: brief(tableAt(t.c, 0, 6900)), counts: counts(t, 5000) };
  },
  /** The recording begins an hour before the period: what stood then, and an alarm raised in the first minute of the period. */
  async before() {
    const bell = (second, code) => at(second, `ZZETL,,O,${code},20,B,1`), records = [];
    for (let s = 0; s <= 3600; s += 30) records.push(alr(s, 'A1', 'A', 'V'), alr(s, 'B2', s < 600 ? 'V' : 'A', 'V'), alr(s, 'C3', s < 900 ? 'A' : 'V', 'V'), bell(s, '05'));
    records.push(alr(1200, 'D4', 'A', 'V'), alr(3580, 'E5', 'V', 'V'));
    for (let s = 3630; s <= 4200; s += 30) records.push(alr(s, 'A1', 'A', 'V'), alr(s, 'F6', 'A', 'V'));
    const t = await table(records, 4200, 3600);
    return { standing: standingAt(t.c, 3600, 4200), first: standingAt(t.c, 0, 600).length,
      rows: t.rows.map(a => [a.event.id, a.before]) };
  },
  /** One number for two alarms: a row each. Only a reading that changes makes no new alarm. */
  async texts() {
    const t = await table([alr(1, '1', 'A', 'V', 'MADE UP PUMP 1.5 BAR'), alr(5, '1', 'A', 'V', 'MADE UP PUMP 1.4 BAR'), alr(9, '1', 'A', 'V', 'MADE UP FIRE'), alr(20, '1', 'V', 'V', 'MADE UP FIRE')], 60);
    return { rows: t.rows.map(a => [a.event.text, a.count, a.total / 1000, a.seen.length]), listed: t.c.rawEvents.map(e => [(e.t - T) / 1000, e.text, e.cond]), counts: counts(t, 60) };
  },
  /** One number that stands for several alarms at once, sent in turn: each has its own states. */
  async turns() {
    const records = [];
    for (let s = 2; s < 40; s += 4) records.push(alr(s, '1', 'A', s < 20 ? 'V' : 'A', 'MADE UP FIRE'), alr(s + 2, '1', 'A', 'V', `MADE UP PUMP ${s} BAR`));
    const all = await table([...records, alr(50, '1', 'V', 'V', '')], 60), one = await table([...records, alr(50, '1', 'V', 'V', 'MADE UP FIRE')], 60);
    return [all, one].map(t => ({ rows: t.rows.map(a => [a.event.text, a.count, a.total / 1000, a.acks]), listed: t.c.rawEvents.map(e => [(e.t - T) / 1000, e.text, e.cond + e.ack]) }));
  },
  /** One text after another under one number, each sent again and again: LOW, HIGH and LOW again, cleared without a text. Then other ways to say so. */
  async stages() {
    const low = s => alr(s, '1', 'A', 'V', 'MADE UP LOW'), high = s => alr(s, '1', 'A', 'V', 'MADE UP HIGH'), show = t => ({ rows: t.rows.map(a => [a.event.text, a.count, a.total / 1000, a.before]), listed: t.c.rawEvents.map(e => [seconds(e.t), e.text, e.prev && e.prev.cond, e.cond]), counts: counts(t, 200) });
    const stages = await table([alr(0, '1', 'V', 'V', 'MADE UP LOW'), ...every(10, 40, 10, low), ...every(50, 80, 10, high), ...every(90, 120, 10, low), alr(130, '1', 'V', 'V', ''), ...traffic(0, 200)], 200);
    // Only a digit tells them apart.
    const digits = await table([...every(0, 40, 10, s => alr(s, '1', 'A', 'V', 'MADE UP STAGE 1')), ...every(50, 80, 10, s => alr(s, '1', 'A', 'V', 'MADE UP STAGE 2')), ...traffic(0, 200)], 200);
    // The text of the normal state is another one, each time.
    const fine = s => alr(s, '1', 'V', 'V', 'MADE UP PUMP RUNS'), fault = s => alr(s, '1', 'A', 'V', 'MADE UP PUMP STOPPED');
    const twoTexts = await table([fine(0), fault(20), fine(40), fine(60), fault(80), fine(100), ...traffic(0, 200)], 200);
    // Two alarms under one number, each with its state again and again; each sentence is sent twice.
    const both = await table([...every(0, 80, 20, s => alr(s, '1', s < 40 ? 'V' : 'A', 'V', 'MADE UP LOW'), s => alr(s + 0.1, '1', s < 40 ? 'V' : 'A', 'V', 'MADE UP LOW'), s => alr(s + 1, '1', 'V', 'V', 'MADE UP HIGH'), s => alr(s + 1.1, '1', 'V', 'V', 'MADE UP HIGH')), ...traffic(0, 200)], 200);
    return { stages: show(stages), digits: show(digits), twoTexts: show(twoTexts), both: show(both) };
  },
  /** Two alarms under one number in turn, LOW active from the first sentence on and normal at the end; and a fault that comes and goes, whose normal state has another text. */
  async shared() {
    const show = t => ({ rows: t.rows.map(a => [a.event.text, a.count, a.total / 1000, a.before]), events: t.c.rawEvents.length, counts: counts(t, 400).length });
    const low = await table([...every(0, 390, 10, s => alr(s, '012', s <= 300 ? 'A' : 'V', 'V', 'MADE UP LOW'), s => alr(s + 5, '012', 'V', 'V', 'MADE UP HIGH')), ...traffic(0, 400)], 400);
    const fault = await table([...every(0, 380, 20, s => alr(s, '013', s % 40 ? 'V' : 'A', 'V', s % 40 ? 'MADE UP PUMP RUNS' : 'MADE UP PUMP STOPPED')), ...traffic(0, 400)], 400);
    return { low: show(low), fault: show(fault) };
  },
  /** Readings: with a decimal point, with a unit, and one that takes many values. A few whole numbers are part of the text. */
  async readings() {
    const names = async text => (await table(every(0, 190, 10, s => at(s, 'ZZALR,,,A,V,' + text(s / 10))), 200)).rows.map(a => a.event.text), ala = s => at(s, `ZZALA,,ER,01,01,007,H,V,MADE UP ${(60 + s / 100).toFixed(1)} C`);
    return { decimal: await names(i => 'MADE UP ' + i + '.5'), unit: await names(i => 'MADE UP ' + (i % 5) + ' BAR'), many: await names(i => 'MADE UP LEVEL ' + (50 + i)), zones: await names(i => 'MADE UP TANK ' + (1 + i % 3) + 'C'), ala: (await table(every(0, 190, 10, ala), 200)).c.rawEvents.length };
  },
  /** Each time without an acknowledgment and each acknowledgment; one that comes along with the clearing is none. */
  async stretches() {
    const t = await table([...traffic(0, 1000), alr(0, 'A1', 'V', 'V'), alr(10, 'A1', 'A', 'V'), alr(20, 'A1', 'A', 'A'), alr(100, 'A1', 'A', 'V'), alr(400, 'A1', 'A', 'A'), alr(500, 'A1', 'V', 'V'), alr(0, 'B2', 'V', 'V'), alr(70, 'B2', 'A', 'V'), alr(100, 'B2', 'V', 'A')], 1000);
    return brief(t.rows);
  },
  /** The recording begins ten minutes after the period: active from the first sentence, and raised in the third minute. */
  async first() { return brief((await table([...traffic(600, 1200), ...every(610, 1200, 30, s => alr(s, 'A1', 'A', 'V')), alr(730, 'B2', 'A', 'V')], 1200)).rows); },
  /** With and without a time in the sentence: one alarm. */
  async times() { const fir = (s, time, cond) => at(s, `ZZFIR,E,${time},FD,CC,001,002,${cond},V,MADE UP ZONE`); return brief((await table([fir(0, '', 'V'), fir(10, '101500', 'A'), fir(20, '', 'A'), fir(30, '101500', 'V')], 60)).rows); },
  /** What stood at the start, of sources that had been sent again and again until 20 minutes before: a door, a list, a position fix. The second door came back in the period. */
  async sources() {
    const door = (s, id) => at(s, `ZZDOR,E,,WT,CC,001,${id},O,O,MADE UP DOOR`), gga = s => at(s, 'GPGGA,,,,,,0,00,,,M,,M,,', 2), list = s => at(s, 'ZZALC,1,1,0,1,,3001,1,1');
    const records = [...traffic(0, 3600), ...every(0, 1800, 30, s => door(s, '001'), s => door(s, '002'), gga, list), ...every(3100, 3600, 30, s => door(s, '002'))].sort((a, b) => a.t - b.t);
    const c = await V.conningSeries(records), nav = await V.navSeries(records), events = [...c.rawEvents, ...nav.fixChanges].sort((a, b) => a.t - b.t), show = from => V.standingAt(events, c, T + from * 1000, T + 3600e3).map(({ event }) => event.where || event.kind);
    return { silent: show(3000), sent: show(1500) };
  },
  /** A row for each alarm of a pump; both are active at once. */
  async pumps() {
    const layout = { order: null, pumps: [{ port: 1, id: 'P', run: 5, toPort: 6, toStbd: 7, alarms: [[8, 'MADE UP LOW LEVEL'], [9, 'MADE UP NO POWER']] }] }, pump = (s, run, low, power) => at(s, `PRMS,01,02,P,${run},0,0,${low},${power}`);
    const t = await table([...traffic(0, 200), pump(0, 1, 0, 0), pump(10, 1, 1, 0), pump(30, 1, 1, 1), pump(60, 0, 1, 1), pump(100, 0, 0, 1)], 200, 0, layout);
    return { rows: t.rows.map(a => [a.event.alarms.join(), a.count, seconds(a.first), a.total / 1000, a.acks, a.waited, a.open]), counts: counts(t, 200) };
  },
};
(async () => process.stdout.write(JSON.stringify(await cases[process.argv[2]]())))();
