// @ts-check
// 「事件」頁籤的「依警報」：每種警報一列，發生幾次、第一次與最後一次、合計時間、最久多久沒有確認。
// The Events tab by alarm: one row for each alarm with how often it came up, when, for how long, and how long it stood unacknowledged.
const VDRAlarmsView = (() => {
'use strict';
/** @typedef {{ from: number, to: number, lasts: number, open: boolean }} Span */
/** @typedef {{ name: string, key: string, spans: Span[], count: number, first: number | null, last: number | null, total: number, acks: number | null, waited: number | null, before: boolean, open: boolean, event: any, seen: any[] }} Alarm */
const COLUMNS = ['name', 'count', 'acks', 'first', 'last', 'total', 'waited'];
/** Hours, minutes and seconds, always all three: 0:07 could be minutes or hours. @param {number} ms */
const lasting = ms => { const s = Math.round(ms / 1000); return Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
/**
 * @param {VDRViewContext & { events: any[], eventCells: (e: any, zone?: number) => string[], timeLink: (ms: number, label: string) => string, clockMs: (ms: number) => string,
 *   matches: (text: string) => boolean, marked: (text: string) => string, showEvents: (words: string, key: string) => void }} deps
 */
function create(deps) {
  const { $, tr, esc, html, fmtDTAt, S, NAME, tz, tNow, queryMs, reviewStart, reviewEnd, seekReport, events, eventCells, timeLink, clockMs, matches, marked, showEvents } = deps;
  /** @type {Alarm[]} */
  let alarms = [];
  let sort = { key: 'count', down: true }, nowOnly = false, active = '';
  /** @param {Alarm} a @param {number} t */
  const isOn = (a, t) => VDR.alarmSpanAt(a.spans, t);
  const activeAt = (/** @type {number} */ t) => alarms.filter(a => isOn(a, t));
  /** Active, but not received for over ALERT_STALE_MS: the ones the ship-state strip counts in brackets. @param {Alarm} a @param {number} t */
  const isStale = (a, t) => (S.conning?.alertQuiet?.get(a.key) || []).some((/** @type {{ at: number, to: number }} */ q) => q.at <= t && t < q.to);
  const marks = (/** @type {number} */ t) => new Map(activeAt(t).map(a => [a, isStale(a, t) ? 'on stale' : 'on']));
  const signature = (/** @type {Map<Alarm, string>} */ on) => [...on].map(([a, mark]) => a.name + ' ' + mark).join('\n');
  /** @param {Alarm} a */
  const cells = (a, zone = tz()) => { const c = eventCells(a.event, zone); return [c[0], a.event.kind === 'pump' ? a.event.alarms.join(tr('conn.sep')) : c[1] === '—' ? '' : c[1]]; };
  /** One that was not received in the period is listed only while it may still be active. @returns {{ alarm: Alarm, text: string[] }[]} */
  function listed(on = nowOnly ? marks(queryMs(tNow())) : null) {
    const rows = alarms.map(alarm => ({ alarm, text: cells(alarm) })).filter(r => (on ? on.has(r.alarm) : r.alarm.count) && matches(r.text.join(' ')));
    const side = sort.down ? -1 : 1;
    const value = (/** @type {any} */ r) => sort.key === 'name' ? r.text[1] || r.text[0] : r.alarm[sort.key];
    return rows.sort((a, b) => {
      const x = value(a), y = value(b);
      if (x === y) return (a.alarm.first ?? Infinity) - (b.alarm.first ?? Infinity) || 0;
      if (x == null || y == null) return x == null ? 1 : -1; // nothing known goes last, whichever way the column is sorted
      return side * (typeof x === 'string' ? x.localeCompare(y, undefined, { numeric: true }) : x - y);
    });
  }
  function table() {
    const on = marks(queryMs(tNow())), rows = listed(nowOnly ? on : null);
    active = signature(on);
    const time = (/** @type {number | null} */ t, /** @type {string} */ before = '') => t == null ? '' : before + timeLink(t, clockMs(t).slice(0, 8));
    $('alarmNow').checked = nowOnly; $('alarmNowCount').textContent = String(on.size);
    return (rows.length ? '<div class="seqwrap"><table class="alarms"><thead><tr>' + COLUMNS.map(key => '<th data-k="' + key + '"' + (key === sort.key ? ' aria-sort="' + (sort.down ? 'descending' : 'ascending') + '"' : '')
          + '><button type="button"' + (key === 'count' ? ' title="' + esc(tr('alarms.countHint')) + '"' : '') + '>' + esc(tr(key === 'name' ? 'seq.group.alert' : 'alarms.col.' + key)) + '</button></th>').join('') + '</tr></thead><tbody>'
        + rows.map(({ alarm: a, text }) => '<tr data-key="' + alarms.indexOf(a) + '"' + (on.has(a) ? ' class="' + on.get(a) + '"' : '') + '><td>' + (text[1] ? marked(text[1]) + ' <span class="note">' + marked(text[0]) + '</span>' : marked(text[0]))
          + '</td><td><button type="button" class="linkbtn" data-find title="' + esc(tr('alarms.show')) + '" aria-label="' + a.count + ' · ' + esc(tr('alarms.show')) + '">' + a.count + '</button></td><td>' + (a.acks ?? '—') + '</td><td>' + time(a.first, a.before ? '≤ ' : '') + '</td><td>' + (a.count > 1 ? time(a.last) : '')
          + '</td><td>' + lasting(a.total) + '</td><td>' + (a.waited == null ? '—' : lasting(a.waited)) + '</td></tr>').join('') + '</tbody></table></div>'
        : '<p class="note">' + esc(tr('seq.empty')) + '</p>');
  }
  function render() { html('alarmList', table); }
  /** The alarms of the review window, again after a clock correction. */
  function refreshWindow() { alarms = VDR.alarmTable(events, S.conning, reviewStart(), reviewEnd()); }
  /** While playing: mark the alarms that are active now; the table is drawn again only when it lists just those. @param {number} t */
  function tick(t) {
    const on = marks(queryMs(t)), keys = signature(on);
    if (keys === active) return;
    if (nowOnly) { render(); return; }
    active = keys;
    for (const row of $('alarmList').querySelectorAll('tr[data-key]')) row.className = on.get(alarms[+row.dataset.key]) || '';
    $('alarmNowCount').textContent = String(on.size);
  }
  function csv() {
    // Texts may start with a sign a spreadsheet would take for a formula.
    const q = (/** @type {any} */ v) => { let x = String(v ?? ''); if (typeof v === 'string' && /^\s*[=+@-]/.test(x)) x = "'" + x; return '"' + x.replace(/"/g, '""') + '"'; };
    const zone = tz(), utc = (/** @type {number | null} */ t) => t == null ? '' : new Date(t).toISOString(), at = (/** @type {number | null} */ t) => t == null ? '' : fmtDTAt(t, zone) + ' UTC' + local.zone, seconds = (/** @type {number | null} */ ms) => ms == null ? '' : (ms / 1000).toFixed(3);
    const local = { zone: (zone >= 0 ? '+' : '') + zone / 3600 };
    const head = [tr('event.col.item'), tr('event.col.content'), tr('alarms.col.count'), tr('alarms.csv.acks'), tr('alarms.csv.before'), tr('alarms.csv.first', local), tr('alarms.csv.last', local),
      tr('alarms.csv.firstUtc'), tr('alarms.csv.lastUtc'), tr('alarms.csv.total'), tr('alarms.csv.waited'), tr('alarms.csv.open')];
    return [head, ...listed().map(({ alarm: a, text }) => [...text, a.count, a.acks, a.before ? 1 : 0, at(a.first), at(a.last), utc(a.first), utc(a.last), seconds(a.total), seconds(a.waited), a.open ? 1 : 0])]
      .map(row => row.map(q).join(',')).join('\r\n');
  }
  /** The table as listed now, to paste into a document: the times with their date, the zone in the headings. */
  function copy() {
    const zone = tz(), at = (/** @type {number | null} */ t) => t == null ? '' : fmtDTAt(t, zone).slice(0, 19), local = { zone: (zone >= 0 ? '+' : '') + zone / 3600 };
    const rows = listed().map(({ alarm: a, text }) => [text[1] || text[0], text[1] ? text[0] : '', String(a.count), String(a.acks ?? '—'), (a.before ? '≤ ' : '') + at(a.first), at(a.last),
      lasting(a.total), a.waited == null ? '—' : lasting(a.waited)]);
    return VDRReport.grid([tr('seq.group.alert'), tr('event.col.item'), tr('alarms.col.count'), tr('alarms.col.acks'), tr('alarms.csv.first', local), tr('alarms.csv.last', local), tr('alarms.col.total'), tr('alarms.col.waited')], rows);
  }
  /** What every sentence of this alarm has in common, to find them in the list by time: a text may carry a value that changes. @param {Alarm} a */
  function wordsOf(a) {
    const texts = a.seen.map(e => eventCells(e).join(' '));
    return cells(a).join(' ').split(/\s+/).filter((word, i, all) => word && all.indexOf(word) === i && texts.every(text => text.includes(word))).join(' ');
  }
  $('alarmList').onclick = (/** @type {any} */ e) => {
    const time = e.target.closest('[data-t]'), head = e.target.closest('th'), find = e.target.closest('[data-find]');
    if (time) seekReport(+time.dataset.t);
    else if (head) { sort = { key: head.dataset.k, down: head.dataset.k === sort.key ? !sort.down : head.dataset.k !== 'name' && head.dataset.k !== 'first' }; render(); }
    else if (find) { const a = alarms[+find.closest('tr').dataset.key]; showEvents(wordsOf(a), a.key); }
  };
  $('alarmNow').onchange = () => { nowOnly = $('alarmNow').checked; render(); };
  return { refreshWindow, render, tick, csv, copy, name: () => NAME + tr('alarms.csvSuffix'), any: () => alarms.length > 0,
    /** What was received of one alarm in the period. @param {string} key */
    seen: (key) => new Set(alarms.find(a => a.key === key)?.seen),
    /** List just the alarms that are active now, or all of them when none is. */
    showActive: () => { nowOnly = activeAt(queryMs(tNow())).length > 0; } };
}
return { create };
})();
