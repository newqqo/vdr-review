// SPDX-License-Identifier: MIT
// Cases for test_vdr_notes.py: event notes and "Mark" (src/view_notes.js) with a made-up period, player and page.
'use strict';
const path = require('node:path'), src = name => path.join(__dirname, '../scripts/vdr_review/src', name);
const Notes = require(src('view_notes.js')), R = require(src('review_state.js'));
const ZONE = 28800;

/** Ten minutes from 08:00 on 2030-01-01 in UTC+8. `said` lists what appeared under the notes and beside the clock, `clock.ofs` is the correction in seconds. */
function page(typed = '') {
  const nodes = {}, said = [], body = { id: 'body' }, clock = { ofs: 0, changes: 0 }, player = { currentTime: 0 };
  const W0 = R.parseDateTime('2030-01-01 08:00:00', ZONE), W1 = W0 + 600000, fmtDT = ms => new Date(ms + ZONE * 1000).toISOString().slice(0, 19).replace('T', ' ');
  globalThis.document = { body, activeElement: body };
  const $ = id => nodes[id] ||= { id, value: '', textContent: '', hidden: true, isConnected: true, on: {}, classes: {}, classList: { toggle(name, on) { nodes[id].classes[name] = on; } },
    focus() { document.activeElement = this; }, addEventListener(type, f) { this.on[type] = f; } };
  $('events').value = typed; $('clock').textContent = 'the clock';
  const notes = Notes.create({ $, text: (id, key, p) => said.push([id, key, ...Object.values(p)]), fmtDT, W0, W1, tz: () => ZONE, ofs: () => clock.ofs, reviewStart: () => W0 + clock.ofs * 1000, reviewEnd: () => W1 + clock.ofs * 1000,
    player: () => player, channel: () => 'M1', changed: () => { clock.changes++; } });
  return { $, notes, said, clock, player, marks: () => notes.marks().map(([t, clockAndLabel, label]) => [fmtDT(t * 1000), clockAndLabel, label]),
    press: (key, more = {}) => { let stopped = 0; $('markText').on.keydown({ key, preventDefault() { stopped++; }, stopPropagation() { stopped++; }, ...more }); return stopped; },
    /** Press "Mark" with the focus on a control. */
    mark: from => { if (from) $(from).focus(); $('mark').onmousedown(); $('mark').onclick(); } };
}

const cases = {
  // What is marked, and which lines are named under the field: first those whose time cannot be read, then those outside the period.
  read() {
    const lines = ['08:02:00 pilot on board', '2030-01-01 08:05 tug fast', '@2030-01-01T08:06:00+08:00 M1 whistle', 'a line without a time', '2030-01-01 09:30:00 berthed', '25:61:00 cannot be'];
    const look = typed => { const p = page(typed.join('\n')); p.notes.read(); return { marks: p.marks(), said: p.said.at(-1), warn: p.$('evst').classes.warn }; };
    const p = page(lines.join('\n')); p.clock.ofs = 90; p.notes.read();
    return { all: look(lines), readable: look(lines.slice(0, 5)), inside: look(lines.slice(0, 4)), corrected: p.marks() };
  },
  // Typing in the field reads it and tells the page that something changed.
  type() {
    const p = page(); p.$('events').value = '08:01:00 first'; p.$('events').oninput();
    return { marks: p.marks().length, changes: p.clock.changes };
  },
  // "Mark" at 125.4 s of a recording corrected by 90 s: the note keeps the place in the recording, and the focus goes back to where it was.
  mark() {
    const p = page('08:01:00 first'); p.clock.ofs = 90; p.player.currentTime = 125.4; p.mark('edcompose');
    const open = [p.$('markPop').hidden, document.activeElement.id, p.$('markAt').textContent];
    p.player.currentTime = 130; p.$('mark').onmousedown(); p.$('mark').onclick();   // pressed again while the field is open: it stays at the first moment
    p.$('markText').value = '  rudder  '; const composing = p.press('Enter', { isComposing: true }), letter = p.press('r'), before = p.$('events').value;
    const stopped = p.press('Enter');
    return { open, composing, letter, before, stopped, value: p.$('events').value, marks: p.marks(), said: p.said.at(-1), after: [p.$('markPop').hidden, document.activeElement.id, p.$('markText').value], changes: p.clock.changes };
  },
  // No words, a line break already there, and Esc; the focus goes to the button when the control it came from is gone.
  leave() {
    const p = page('08:01:00 first\n'); p.mark(); p.press('Enter'); const empty = p.$('events').value, button = document.activeElement.id;
    p.mark('edcompose'); p.$('edcompose').isConnected = false; p.$('markText').value = 'dropped'; const stopped = p.press('Escape');
    return { empty, button, stopped, same: p.$('events').value === empty, after: [p.$('markPop').hidden, document.activeElement.id, p.$('markText').value], changes: p.clock.changes };
  },
  // Notes of a case file: a time alone belongs to the period, the time zone and the correction it was saved with; so do dates written out before the clock moves.
  from() {
    const p = page(), file = (events, x = {}, origin = {}) => p.notes.from({ events, ...x }, origin);
    p.$('events').value = '08:03:00 here'; p.notes.settle();
    return { here: file('08:03:00 a'), corrected: file('@08:03:00 a', { time_offset_s: 60 }), zone: file('00:03:00 a', {}, { tz_hours: 0 }),
      otherDay: file('23:55:00 a', { note_duration_ms: 1200000 }, { t0_utc: '2030-01-04T15:50:00Z' }), none: file(undefined), settled: p.$('events').value };
  },
};

const name = process.argv[2];
if (!cases[name]) throw Error('unknown case ' + name);
process.stdout.write(JSON.stringify(cases[name]()));
