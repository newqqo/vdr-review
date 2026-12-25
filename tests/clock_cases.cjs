// SPDX-License-Identifier: MIT
// Cases for test_vdr_clock.py: the clock of the recording (src/view_clock.js) with a made-up period, player and page.
'use strict';
const path = require('node:path'), src = name => path.join(__dirname, '../scripts/vdr_review/src', name);
const Clock = require(src('view_clock.js')), R = require(src('review_state.js'));
const shown = (ms, tz) => new Date(ms + tz * 1000).toISOString().slice(0, 19).replace('T', ' ');
globalThis.VDRI18n = { t: key => key };
globalThis.document = { activeElement: null };

/** A period from `from` to `to` in the time zone `tz` (s). `calls` lists what the clock told the rest of the page, `alerts` what it told the reviewer. */
function page(from = '2030-01-01 08:00:00', to = '2030-01-01 08:10:00', tz = 28800) {
  const at = s => R.parseDateTime(s, tz), nodes = {}, calls = [], alerts = [], player = { currentTime: 0 };
  const $ = id => nodes[id] ||= { id, value: '', hidden: true, dataset: {}, on: {}, attributes: {}, classList: { toggle() {} }, setCustomValidity(why) { this.why = why; }, reportValidity() {}, focus() { calls.push('focus ' + id); },
    addEventListener(type, f) { this.on[type] = f; }, setAttribute(k, v) { this.attributes[k] = v; } };
  globalThis.alert = key => alerts.push(key);
  const clock = Clock.create({ $, tr: (key, p) => key + (p ? ' ' + Object.values(p).join(' ') : ''), text: (id, key, p) => { $(id).text = p?.offset ?? key; }, rawText: (id, value) => { $(id).text = value; }, fmtDT: ms => shown(ms, tz),
    parseDT: at, W0: at(from), W1: at(to), player: () => player, fields: ['exportStart', 'exportEnd'], before: () => calls.push('before'), moved: (seconds, quiet) => calls.push([seconds, quiet]), arrived: () => calls.push('arrived') });
  return { $, clock, calls, alerts, player, at, shown: ms => ms == null ? null : shown(ms, tz) };
}

const cases = {
  // A time without its date, in periods over one, two and three days.
  read() {
    const run = (from, to, value, tz) => { const p = page(from, to, tz); return p.shown(p.clock.read(value)); };
    const long = ['2030-01-01 18:00:00', '2030-01-03 06:00:00'], night = ['2030-01-01 18:00:00', '2030-01-02 17:00:00'];
    return { one: run('2030-01-01 08:00:00', '2030-01-01 09:00:00', '08:30'), wide: ['０８：３０', '２０３０-０１-０１ ０８：３０'].map(v => run('2030-01-01 08:00:00', '2030-01-01 09:00:00', v)), night: [run(...night, '20:00'), run(...night, '03:00'), run(...night, '17:30')],
      long: [run(...long, '12:00'), run(...long, '20:00'), run(...long, '03:00'), run(...long, '2030-01-02 03:00')], west: run(...long, '12:00', -12600),
      near: [['2030-01-01 23:50:00', '2030-01-02 00:10:00', '00:12'], ['2030-01-01 20:00:00', '2030-01-02 00:00:00', '00:00'], ['2030-01-01 08:00:00', '2030-01-01 09:00:00', '09:30'], ['2030-01-01 08:00:00', '2030-01-01 09:00:00', '07:30'],
        ['2030-01-01 00:00:00', '2030-01-02 00:00:00', '00:00'], ['2030-01-01 08:00:00', '2030-01-01 09:00:00', 'soon']].map(x => run(...x)) };
  },
  // The field to go to a time, before and after a correction of 62.5 s: the place in the recording, or why not.
  go() {
    const p = page(), jump = value => { p.player.currentTime = -1; p.calls.length = 0; p.$('go').value = value; p.$('gobtn').onclick(); return p.calls.length ? [Math.round(p.player.currentTime * 1000) / 1000, p.calls[0], p.$('go').why] : p.$('go').why; };
    const all = () => ['08:01', '080130', '+1:20', '+0:00:05.5', '2030-01-01 08:10:00', '08:11', '07:59', 'soon', ''].map(jump), before = all();
    p.clock.set(62.5, 'synthetic', true);
    return { before, after: all() };
  },
  // The first click into the field takes the time asked for before as a whole, so that what is typed replaces it; the next one is a place in it, and a part dragged over stays chosen.
  enter() {
    const p = page(), go = p.$('go'); let taken = 0;
    Object.assign(go, { value: '08:01', selectionStart: 2, selectionEnd: 2, select() { taken++; } });
    const press = () => { go.on.click(); return taken; };
    go.on.focus(); const clicks = [press(), press()];
    go.on.focus(); go.selectionEnd = 4;
    return [...clicks, press()];
  },
  // The correction as people type it: with the plus sign the button shows, in full width. What is no number leaves the correction there is.
  typed() {
    return ['60', '+62.5', '＋６２．５', '−1.5', ' -0.25 ', '.5', '', '1-2', '2,3', '4000', 7].map(value => {
      const p = page(); p.$('tcofs').value = value; p.$('tcbasis').value = 'synthetic'; p.$('tcok').onclick();
      return p.alerts.length ? [p.alerts[0], p.clock.offset(), p.calls.length] : p.clock.offset();
    });
  },
  // Applied by hand, taken back, and read from a case file: who is told, in which order, and that a reason is asked for.
  apply() {
    const p = page(), step = f => { p.calls.length = p.alerts.length = 0; f(); return [p.clock.offset(), p.clock.basis(), p.$('tcofs').value, p.$('tcbasis').value, p.$('tcpanel').hidden, ...p.calls, ...p.alerts]; };
    const type = (v, why) => () => { p.$('tcbtn').onclick(); p.$('tcofs').value = v; p.$('tcbasis').value = why; p.$('tcok').onclick(); };
    return { none: step(type('5', ' ')), hand: step(type('5', ' heard twice ')), more: step(type('7.5', 'again')), file: step(() => p.clock.set(-2, 'from a file', true)), broken: step(() => p.clock.set(NaN, 'x', true)), cleared: step(() => { p.clock.set(3, 'y', true); p.calls.length = 0; p.$('tcclr').onclick(); }) };
  },
  // What the button says and its tip.
  labels() {
    const p = page();
    return [0, 2, -12.25, 0.04, 37.125].map(v => { p.clock.set(v, 'x', true); return [p.$('tcbtn').text, p.$('tcbtn').title]; });
  },
  // The fields of the export range keep their place in the recording when the clock is corrected, also those with a time alone.
  fields() {
    return [['08:05:00', '08:07:00', 60], ['2030-01-01 08:05:00', '08:07:00', 60], ['08:05:00', '', -30], ['not a time', '08:07', 2]].map(([from, to, offset]) => {
      const p = page(); p.$('exportStart').value = from; p.$('exportEnd').value = to; p.clock.set(offset, 'synthetic', true);
      return [p.$('exportStart').value, p.$('exportEnd').value];
    });
  },
  // Places in the recording as times and back, and both times of the moment in the open panel.
  times() {
    const p = page(), { clock, player } = p; clock.set(-0.75, 'synthetic', true); player.currentTime = 90.25;
    const now = clock.now(); clock.tick(now); const closed = p.$('sourceUtc').textContent ?? null; p.$('tcbtn').onclick();
    return { now: now - p.at('2030-01-01 08:00:00') / 1000, back: clock.place(clock.at(33.5)), period: [p.shown(clock.start() + 750), p.shown(clock.end() + 750)], closed, open: [p.$('sourceUtc').textContent, p.$('correctedUtc').textContent], expanded: p.$('tcbtn').attributes['aria-expanded'] };
  },
  // Opened with the keyboard the panel takes the focus, opened with the mouse it does not; closing it leaves the focus alone.
  opened() {
    const press = keyed => { const p = page(), open = p.$('tcbtn').onclick; globalThis.document.activeElement = { matches: s => s === ':focus-visible' && keyed };
      try { return [1, 2].map(() => { p.calls.length = 0; open(); return [p.$('tcpanel').hidden, ...p.calls]; }); } finally { globalThis.document.activeElement = null; } };
    return { keyed: press(true), clicked: press(false) };
  },
  // Within one day the field asks for the time alone.
  hint() {
    const night = page('2030-01-01 23:50:00', '2030-01-02 00:00:00'), first = night.$('go').placeholder; night.clock.set(1, 'x', true);
    return [page().$('go').placeholder, first, night.$('go').placeholder];
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
