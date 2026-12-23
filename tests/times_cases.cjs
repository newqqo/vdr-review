'use strict';
// Fixed Node entry point for test_vdr_times.py: times and dates as they are typed, and the focus after a redraw. Everything here is invented.
const fs = require('node:fs'), path = require('node:path');
const src = name => path.resolve(__dirname, '../scripts/vdr_review/src', name), app = fs.readFileSync(src('app.js'), 'utf8').replace(/\r\n/g, '\n');
const R = require(src('review_state.js')), U = require(src('view_util.js'));
const cut = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); if (a < 0 || b < 0) throw Error('not found: ' + from); return app.slice(a, b); };
const shown = (ms, tz) => new Date(ms + tz * 1000).toISOString().slice(0, 19).replace('T', ' ');

const cases = {
  // The same moment in the forms people type, in notes on what happened.
  notes() {
    const tz = 28800, start = R.parseDateTime('2030-01-02 08:00:00', tz), end = R.parseDateTime('2030-01-02 09:00:00', tz);
    const read = line => { const r = R.eventNotes(line, start, end, tz, 0); return [r.rows.map(x => [shown(x.t, tz), x.label]), r.unresolved, r.text]; };
    return Object.fromEntries(['08:40 x', '2030/01/02 08:40:00 x', '2030/1/2 08:40 x', '2030-1-2 08:40 x', '08：40：05 x', '@2030/01/02 08:40 x', '2030/1/3 08:4 x', '08：4 x', 'only words'].map(l => [l, read(l)]));
  },
  // A time without its date, in review windows over one, two and three days.
  jump() {
    const run = (from, to, value, tz = 28800) => {
      const at = s => R.parseDateTime(s, tz), body = cut('  const timeHere = (value) => {', "  $('gobtn').onclick");
      const t = Function('reviewStart', 'reviewEnd', 'fmtDT', 'parseDT', body + 'return timeHere;')(() => at(from), () => at(to), ms => shown(ms, tz), at)(value);
      return t == null ? null : shown(t, tz);
    };
    const long = ['2030-01-01 18:00:00', '2030-01-03 06:00:00'], night = ['2030-01-01 18:00:00', '2030-01-02 17:00:00'];
    return { one: run('2030-01-01 08:00:00', '2030-01-01 09:00:00', '08:30'), night: [run(...night, '20:00'), run(...night, '03:00'), run(...night, '17:30')],
      long: [run(...long, '12:00'), run(...long, '20:00'), run(...long, '03:00'), run(...long, '2030-01-02 03:00')], west: run(...long, '12:00', -12600) };
  },
  digits() {
    const read = Function(cut('const withColons = ', "\n$('evt').addEventListener('change'") + '\nreturn withColons;')();
    return ['1159', ' 115930 ', '11:59', '0010', '123', '12345', '2030-01-01 1159', '+90', ''].map(read);
  },
  zone() {
    const typed = value => Function('$', cut('function typedZone()', '\n}\n') + '\n}\n' + 'return typedZone();')(() => ({ value }));
    return ['8', '-3.5', '0', '', ' ', '15', '-13', 'x'].map(typed);
  },
  // The picture of a screen whose own clock is right, ten minutes slow or in local time.
  pictures() {
    const body = cut("          const vendor = f.hldb ? 'hldb'", '\n        }\n'), recv = Date.UTC(2030, 0, 1);
    const one = (time, f = {}) => { const screens = { frames: [] }; Function('screens', 'f', 'r', 'x', body)(screens, { unit: 'E1', ...f }, { time, recv }, {}); const g = screens.frames[0]; return [g.time - recv, g.noTime, g.vendor, ...(g.ownTime != null ? [g.ownTime - recv] : [])]; };
    return { right: one(recv - 1500), slow: one(recv - 600000), local: one(recv + 28800000), none: one(null), other: one(recv - 600000, { dm100: true }) };
  },
  correction() {
    const said = [], node = { classList: { toggle() {} } };
    for (const OFS of [0, 2, -12.25, 0.04, 37.125]) Function('$', 'timeHint', 'text', 'tr', 'OFS', 'OFS_BASIS', cut('  function offsetLabels() {', '  function updateUtc(t)') + 'offsetLabels();')(
      () => node, () => {}, (id, key, p) => said.push(p.offset + (OFS ? ' ' : '')), (k, p) => { if (p) said.push(p.sign + p.seconds); return k; }, OFS, 'x');
    return said;
  },
  // Buttons drawn anew: the focus stays with the keyboard, on the same one or the nearest before it, and is left alone after a click.
  focus() {
    const page = { activeElement: null }, make = (k, disabled = false) => ({ tagName: 'BUTTON', id: '', dataset: { k }, disabled, keyed: true,
      matches(s) { return s === ':focus-visible' && this.keyed; }, focus() { page.activeElement = this; } });
    const run = (before, after, on, keyed = true) => {
      let list = before; const node = { ownerDocument: page, contains: el => list.includes(el), querySelectorAll: () => list };
      page.activeElement = list[on]; list[on].keyed = keyed;
      U.keepFocus(node, () => { list = after; page.activeElement = null; });
      return page.activeElement?.dataset.k ?? null;
    };
    const two = () => ['a', 'b', 'c'].map(k => make(k));
    return { same: run(two(), two(), 1), clicked: run(two(), two(), 1, false), off: run(two(), [make('a'), make('b'), make('c', true)], 2), gone: run(two(), [make('a')], 2) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
