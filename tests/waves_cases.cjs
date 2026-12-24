// SPDX-License-Identifier: MIT
// Cases for test_vdr_waves.py: the strip of lines and the waveforms (src/waves.js) with made-up lines, a player and canvases.
'use strict';
const path = require('node:path'), Waves = require(path.join(__dirname, '../scripts/vdr_review/src/waves.js'));
const listeners = {};
globalThis.window = { addEventListener(type, f) { listeners[type] = f; } };
globalThis.VDRI18n = { t: key => key, getLocale: () => 'en', errorText: String };

/** A page element 600 pixels wide and 60 high; what is written on a canvas is kept with its place, in halves of a pixel. */
function element() {
  const on = {}, e = { on, dataset: {}, title: '', textContent: '', value: '', texts: [], children: [], clientWidth: 600, clientHeight: 60, style: { setProperty() {} }, classList: { toggle() {} },
    addEventListener(type, f) { on[type] = f; }, appendChild(child) { e.children.push(child); }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 60 }),
    getContext() {
      const own = { canvas: e, measureText: text => ({ width: 10 * text.length }), clearRect() { e.texts = []; }, fillText(text, x) { e.texts.push([text, Math.round(x * 10) / 10]); } };
      return new Proxy(own, { get: (o, k) => k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
    } };
  return e;
}
globalThis.document = { createElement: element };

/** Two channels of `dur` seconds from `T0` on, with lines on A1. `calls` is what the waveforms asked for. */
function page({ dur = 600, T0 = 0, lines = [] } = {}) {
  const nodes = {}, $ = id => nodes[id] ??= element(), calls = [], p = { $, calls, at: 0, ch: 'A1', selected: null, bounded: false };
  const iso = t => new Date(Math.round((T0 + t) * 1000)).toISOString().replace('T', ' ').slice(0, 23) + ' UTC+0', on = ch => ch === 'A1' ? lines : [];
  p.waves = Waves.create({ $, esc: String, rec: { au: { get currentTime() { return p.at; }, set currentTime(t) { p.at = t; calls.push(['at', t]); } }, sel: { get value() { return p.ch; } },
    T0, LT: 0, ENV: {}, ENVR: 4, channels: ['A1', 'A2'], dur },
  sound: { nearby: pairs => pairs || [], gaps: () => [], known: () => null, pending: () => 0 },
  time: { clock: t => new Date(Math.floor(T0 + t) * 1000).toISOString().slice(11, 19), date: iso, offset: () => 0 },
  lines: { selected: () => lines.find(c => c.id === p.selected), channel: () => 'A1', heard: () => on(p.ch), on, open: () => false, color: () => '#000' },
  play: { line: id => calls.push(['line', id]), hear(ch, time) { calls.push(['hear', ch, time]); p.ch = ch; if (time != null) p.at = time; }, part: async (from, to) => { calls.push(['part', from, to]); }, inPart: () => false, bounded: () => p.bounded },
  edge: { take: () => calls.push(['take']), move: (edge, time) => calls.push([edge, Math.round(time * 100) / 100]), leave: moved => calls.push(['leave', moved]) } });
  const rows = $('edwaveRows').dataset;
  return Object.assign(p, {
    /** The sound is at `at` now: the page shown, and what the menu says. */
    show(at) { p.at = at; p.waves.draw(); return p.shown(); },
    shown: () => [...[rows.start, rows.end].map(t => Math.round(t * 10) / 10), $('edwaveScale').value],
    /** What was asked for since the last time. */
    asked: () => calls.splice(0),
  });
}

const cases = {
  // The page of time all channels share, and the name of its length, after each step.
  pages() {
    const p = page({ lines: [{ id: 1, start: 100, end: 104 }] }), menu = value => { p.$('edwaveScale').value = value; p.$('edwaveScale').onchange(); return p.shown(); };
    const out = { begins: p.show(0), stays: p.show(40), turns: p.show(59.9), back: p.show(20) };
    p.selected = 1; p.waves.reframe();
    Object.assign(out, { line: p.show(20), heard: p.show(103), goesOn: p.show(106), again: menu('line'), shorter: menu('30'), end: p.show(599) });
    return out;
  },
  // A click on the strip: on one of three lines said at once, and beside them. The playhead is in the middle, a second is 10 pixels wide.
  strip() {
    const p = page({ lines: [{ id: 1, start: 10, end: 20 }, { id: 2, start: 12, end: 18 }, { id: 3, start: 14, end: 16 }] }), strip = p.$('edstrip');
    return [[300, 8], [300, 23], [300, 38], [260, 23]].map(([clientX, clientY]) => { p.at = 15; p.waves.strip(); strip.on.click({ clientX, clientY }); return p.asked()[0]; });
  },
  // A click on a waveform hears that channel from there, one on its name from where the sound is; the page stays.
  hear() {
    const p = page(), [first, second] = p.$('edwaveRows').children.map(row => ({ name: row.children[0], wave: row.children[1] })), out = { before: p.show(30) };
    second.wave.on.mousedown({ clientX: 300 }); second.wave.on.click({ clientX: 300 });
    out.wave = [p.asked(), p.shown()];
    first.name.onclick();
    return { ...out, name: [p.asked(), p.shown()] };
  },
};
console.log(JSON.stringify(cases[process.argv[2]]()));
