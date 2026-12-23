'use strict';
// Fixed Node entry point for test_vdr_alarms.py: one row for each alarm (alarmTable in vdr.js). Every sentence is invented.
const path = require('node:path');
const src = path.resolve(__dirname, '../scripts/vdr_review/src');
global.VDRI18n = require(path.join(src, 'i18n.js'));
const V = require(path.join(src, 'vdr.js'));
const seal = s => { let c = 0; for (const x of s.slice(1)) c ^= x.charCodeAt(0); return s + '*' + c.toString(16).toUpperCase().padStart(2, '0'); };
const T = 1.9e12, at = (second, body, port = 1) => ({ t: T + second * 1000, port, s: seal('$' + body) });
const alr = (second, id, cond, ack, text = 'MADE UP ' + id) => at(second, `ZZALR,,${id},${cond},${ack},${text}`);
const brief = (rows, start = T) => rows.map(a => ({ id: a.event.id || a.event.text, count: a.count, first: (a.first - start) / 1000, last: (a.last - start) / 1000, total: a.total / 1000, acks: a.acks,
  waited: a.waited == null ? null : a.waited / 1000, before: a.spans[0].before, open: a.spans[a.spans.length - 1].open }));

async function table(records, end, start = 0) {
  const c = await V.conningSeries(records);
  return { c, rows: V.alarmTable(c.rawEvents, c.alertQuiet, T + start * 1000, T + end * 1000) };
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
    return { rows: brief(t.rows), counts: counts(t, 100), clipped: brief(V.alarmTable(t.c.rawEvents, t.c.alertQuiet, T + 32000, T + 51000)) };
  },
  async alf() {
    const alf = (second, state) => at(second, `ZZALF,1,1,0,,A,W,${state},,3001,1,1,0,MADE UP ALERT`);
    const t = await table([alf(1, 'N'), alf(10, 'V'), alf(14, 'S'), alf(20, 'A'), alf(30, 'N'), alf(40, 'V'), alf(45, 'U'), alf(50, 'N')], 60);
    return { rows: brief(t.rows), counts: counts(t, 60) };
  },
  /** An alarm that is no longer received: counted until it was last received; one heard lately, until the end. */
  async quiet() {
    const t = await table([alr(0, 'A1', 'V', 'V'), alr(60, 'A1', 'A', 'V'), alr(120, 'A1', 'A', 'V'), alr(0, 'B2', 'V', 'V'), alr(60, 'B2', 'A', 'V'), alr(1500, 'B2', 'A', 'V')], 2000);
    return { rows: brief(t.rows), quiet: [...t.c.alertQuiet.values()].flat().map(([a, b]) => [(a - T) / 1000, b === Infinity ? null : (b - T) / 1000]), counts: counts(t, 2000) };
  },
  /** Sent only while active, two hours apart: another alarm while the recording went on, the same one across a hole in the recording. */
  async again() {
    const other = Array.from({ length: 170 }, (_, i) => at(i * 50, 'ZZMTW,20,C')), twice = [alr(60, 'A1', 'A', 'V'), alr(65, 'A1', 'A', 'V'), alr(7200, 'A1', 'A', 'V'), alr(7205, 'A1', 'V', 'V')];
    const sent = await table([...other, ...twice].sort((a, b) => a.t - b.t), 8000), hole = await table(twice, 8000);
    return { sent: brief(sent.rows), spans: sent.rows[0].spans.map(s => [(s.from - T) / 1000, (s.to - T) / 1000]), counts: counts(sent, 8000), hole: brief(hole.rows) };
  },
  /** The recording begins an hour before the period: what stood then, and an alarm raised in the first minute of the period. */
  async before() {
    const bell = (second, code) => at(second, `ZZETL,,O,${code},20,B,1`), records = [];
    for (let s = 0; s <= 3600; s += 30) records.push(alr(s, 'A1', 'A', 'V'), alr(s, 'B2', s < 600 ? 'V' : 'A', 'V'), alr(s, 'C3', s < 900 ? 'A' : 'V', 'V'), bell(s, '05'));
    records.push(alr(1200, 'D4', 'A', 'V'), alr(3580, 'E5', 'V', 'V'));
    for (let s = 3630; s <= 4200; s += 30) records.push(alr(s, 'A1', 'A', 'V'), alr(s, 'F6', 'A', 'V'));
    const t = await table(records, 4200, 3600), standing = V.standingAt(t.c.rawEvents, t.c.alertQuiet, T + 3600e3, t.c.first);
    return { standing: standing.map(({ event, known }) => [event.id || event.kind, known, (event.t - T) / 1000]), first: V.standingAt(t.c.rawEvents, t.c.alertQuiet, T, t.c.first).length,
      rows: V.alarmTable(t.c.rawEvents, t.c.alertQuiet, T + 3600e3, T + 4200e3, t.c.first).map(a => [a.event.id, a.spans[0].before]) };
  },
  /** One number for two alarms: a row each. Only a reading that changes makes no new alarm. */
  async texts() {
    const t = await table([alr(1, '1', 'A', 'V', 'MADE UP PUMP 1.5 BAR'), alr(5, '1', 'A', 'V', 'MADE UP PUMP 1.4 BAR'), alr(9, '1', 'A', 'V', 'MADE UP FIRE'), alr(20, '1', 'V', 'V', 'MADE UP FIRE')], 60);
    return { rows: t.rows.map(a => [a.event.text, a.count, a.total / 1000, a.seen.length]), listed: t.c.rawEvents.map(e => [(e.t - T) / 1000, e.text, e.cond]), counts: counts(t, 60) };
  },
  /** One number that stands for several alarms at once, sent in turn: each has its own states. */
  async turns() {
    const records = [];
    for (let s = 2; s < 40; s += 4) records.push(alr(s, '1', 'A', s < 20 ? 'V' : 'A', 'MADE UP FIRE'), alr(s + 2, '1', 'A', 'V', 'MADE UP PUMP ' + s));
    const all = await table([...records, alr(50, '1', 'V', 'V', '')], 60), one = await table([...records, alr(50, '1', 'V', 'V', 'MADE UP FIRE')], 60);
    return [all, one].map(t => ({ rows: t.rows.map(a => [a.event.text, a.count, a.total / 1000, a.acks]), listed: t.c.rawEvents.map(e => [(e.t - T) / 1000, e.text, e.cond + e.ack]) }));
  },
  pump() {
    const e = (second, alarms, prev) => ({ t: T + second * 1000, kind: 'pump', key: 'p1', id: 'P1', text: '', run: true, alarms, prev });
    const rows = V.alarmTable([e(5, [], null), e(10, ['MADE UP LOW LEVEL'], { alarms: [] }), e(16, [], { alarms: ['MADE UP LOW LEVEL'] })], null, T, T + 60000);
    return brief(rows);
  },
};
(async () => process.stdout.write(JSON.stringify(await cases[process.argv[2]]())))();
