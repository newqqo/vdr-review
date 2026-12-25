// SPDX-License-Identifier: MIT
// Cases for test_vdr_seek.py: the seek bar and the overview under it (src/view_seek.js) on a made-up player, bars and canvas.
'use strict';
const path = require('node:path'), Seek = require(path.join(__dirname, '../scripts/vdr_review/src/view_seek.js'));
globalThis.window = { devicePixelRatio: 1 };
globalThis.VDRI18n = { t: key => key };

/** The page around the bars. `W0` ms and `DUR` s are the period, `width` the pixels of both bars, `left` where they begin, `incident` ms the time of the accident. */
function page({ W0 = 0, DUR = 600, width = 816, left = 0, S = {}, cues = [], gaps = [], incident = null } = {}) {
  const p = { offset: 0, zone: 0, frame: [], paints: 0, asked: [], S, cues, CHS: { A1: { qa: { gaps } } } };
  const element = more => { const on = {}; return { on, title: '', addEventListener(type, f) { on[type] = f; }, getBoundingClientRect: () => ({ left, top: 50, width, height: 24 }), ...more }; };
  const g = { clearRect() { p.paints++; p.frame = []; }, setTransform() {}, fillText(...a) { p.frame.push(a); }, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, measureText: () => ({ width: 30 }),
    fillRect(...a) { p.frame.push([this.fillStyle, ...a]); }, strokeRect(...a) { p.frame.push(['stroke', this.strokeStyle, ...a]); }, save() {}, restore() {}, rect() {}, clip() {}, closePath() {}, fill() { p.frame.push(['fill', this.fillStyle]); } };
  p.bar = element({}); p.map = element({ clientWidth: width, clientHeight: 24, getContext: () => g });
  // Reaching the end stops the player, as in the browser.
  p.au = { paused: true, at: 0, get currentTime() { return this.at; }, set currentTime(t) { this.at = t; p.asked.push('at ' + t); if (t >= DUR) this.paused = true; } };
  p.seek = Seek.create({ $: id => id === 'seek' ? p.bar : p.map, tr: key => key, S, CHS: p.CHS, DUR, incident, timeAt: place => W0 / 1000 + place + p.offset, placeOf: utc => utc - W0 / 1000 - p.offset, tz: () => p.zone, editor: () => ({ listed: () => p.cues }), sel: { value: 'A1' },
    fmtClock: utc => new Date((utc + p.zone) * 1000).toISOString().slice(11, 21), seekReport: ms => { p.asked.push(ms - W0); p.au.at = ms / 1000 - W0 / 1000 - p.offset; }, au: p.au, play: () => { p.au.paused = false; }, moved() {} });
  return p;
}

const cases = {
  ticks() {
    const { ticks } = Seek, six = ticks(21600, 1300, 8 * 3600 + 7 * 60), short = ticks(5400, 1300, 0), narrow = ticks(5400, 500, 0);
    // Longer than a day, from 21:00 local on 30 December: labels every 70 px at least, and the date at midnight.
    const since = Date.UTC(2029, 11, 30, 21) / 1000, long = [48, 168, 720, 8760].map(h => { const x = ticks(h * 3600, 1200, since); return [x.step / 3600, Math.floor((x.times[1] - x.times[0]) / (h * 3600) * 1184), x.times.slice(0, 4).map(x.label)]; });
    return { six: { step: six.step, first: six.times[0], count: six.times.length, label: six.label(six.times[0]) }, short: { step: short.step, first: short.times[0], label: short.label(0) }, narrow: narrow.step, long };
  },
  drag() {
    const { au, bar } = page(), to = value => bar.oninput({ target: { value: String(value) } });
    const drag = (playing, ...places) => { au.at = 5; au.paused = !playing; bar.on.pointerdown(); places.forEach(to); bar.onchange(); return [au.at, !au.paused]; };
    const out = { back: drag(true, 500, 600, 300), end: drag(true, 500, 600), inside: drag(true, 500, 300), paused: drag(false, 500, 600, 300) };
    // Let go where it was, so that the browser reports no change; then stopped, and moved with a key.
    au.paused = false; bar.on.pointerdown(); to(600); to(5); au.paused = true; bar.on.pointerdown(); to(50); bar.onchange();
    return { ...out, later: [au.at, !au.paused] };
  },
  keys() {
    const { au, bar } = page(), press = (key, more) => { let taken = false; au.at = 100; bar.on.keydown({ key, ...more, preventDefault() { taken = true; } }); return [au.at, taken]; };
    return { step: ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].map(key => press(key)), other: [press('Tab'), press('ArrowLeft', { altKey: true })], max: bar.max };
  },
  // What is drawn again: every change of the picture once, and nothing else.
  repaint() {
    const p = page({ DUR: 4000, width: 830, S: { digitalMarks: [1010], eventMarks: [2020] }, cues: [{ start: 0, end: 3, st: 0 }, { start: 2, end: 4, st: 2 }], gaps: [[4, 8]] }), { S, cues, map } = p, gaps = p.CHS.A1.qa.gaps;
    p.seek.draw(); cues[0].text = 'text'; p.CHS.A1.qa.pending_records = 100; p.seek.draw();
    const still = p.paints;
    const changes = [() => cues[0].start++, () => cues[0].end++, () => cues[0].st = 3, () => cues.reverse(), () => cues.pop(), () => gaps[0][1]++, () => S.digitalMarks[0]++, () => S.eventMarks[0]++,
      () => p.zone += 60, () => p.offset += 1, () => map.clientWidth++, () => map.clientHeight++, () => window.devicePixelRatio = 2, () => map.width = 0, () => map.on.contextlost()];
    return { still, each: changes.map(change => {
      const before = p.paints; change(); p.seek.draw(); p.seek.draw();
      const times = p.paints - before, seen = JSON.stringify(p.frame); map.on.contextlost(); p.seek.draw();
      return [times, seen === JSON.stringify(p.frame)];
    }) };
  },
  clicks() {
    const p = page({ W0: 1000000000, DUR: 120, width: 1216, left: 100, S: { eventMarks: [1000034700, 1000045050, 1000010000, 1000200000, 1000035000], eventMarkText: k => 'event ' + k } });
    const at = x => ({ clientX: 108 + x }), click = x => { p.map.onclick(at(x)); return Math.round(p.au.currentTime * 1000) / 1000; };
    p.map.on.mousemove(at(348));
    return { clicks: [347, 349, 352, 451, 446, 100, 440, 200, 1200].map(click), names: p.map.title.split('\n').map(line => line.split('  ')[1]) };
  },
  // Changes of the inputs are named like the events, and a click goes to the very moment.
  marks() {
    const W0 = Date.UTC(2030, 0, 1) + 456, p = page({ W0, DUR: 1000, width: 1016, S: { eventMarks: [W0 + 100123, W0 + 500000, W0 + 599514], eventMarkText: k => 'event ' + k, digitalMarks: [W0 + 100000, W0 + 300077], digitalMarkText: k => 'input ' + k } });
    return [108, 308, 508, 608, 707.514].map(x => { p.asked.length = 0; p.map.on.mousemove({ clientX: x }); p.map.onclick({ clientX: x }); return [p.map.title.split('\n'), p.asked[0]]; });
  },
  // An hour and a half in 1316 pixels: where each time is written, and what a click on it, above it and between two of them does.
  labels() {
    const p = page({ DUR: 5400, width: 1316, left: 100 }); p.seek.draw();
    const at = (x, y) => { const e = { clientX: 100 + x, clientY: 50 + y }; p.asked.length = 0; p.map.on.mousemove(e); p.map.onclick(e); return [p.map.title, p.asked[0]]; };
    return { written: p.frame.filter(a => a.length === 3), first: at(1, 20), left: at(212, 20), right: at(238, 20), above: at(238, 12), between: at(260, 20), last: at(1315, 20) };
  },
  // The time of the accident: a line from top to bottom with its word, named and reached like a mark. It stays the same moment when the clock is corrected.
  accident() {
    const W0 = Date.UTC(2030, 0, 1), of = p => p.frame.filter(a => a[0] === '#1864ab' || a[0] === 'incidentMark');
    const draw = (second, DUR = 3600) => { const p = page({ W0, DUR, width: 1316, incident: second == null ? second : W0 + second * 1000 }); p.seek.draw(); return p; };
    const p = draw(1000), at = (x, y) => { const e = { clientX: x, clientY: 50 + y }; p.asked.length = 0; p.map.on.mousemove(e); p.map.onclick(e); return [p.map.title, p.asked[0]]; };
    const seen = of(p), hits = [at(370, 3), at(390, 20), at(340, 20)]; p.offset = 60; p.seek.draw();
    // At a tick its time stands beside the line. No time lies on the line or on another one, wherever the accident is.
    const rows = p => p.frame.filter(a => a.length === 3 && a[0] !== 'incidentMark').map(a => [a[1], a[1] + 30]), onTick = draw(900);
    const clean = second => { const p = draw(second, 5400), x = of(p)[0][1]; return rows(p).every(([from, to], k, all) => from >= 0 && to <= 1316 && (to <= x || from >= x + 2) && (!k || from > all[k - 1][1])); };
    return { seen, hits, corrected: [of(p), at(348, 3)], onTick: [of(onTick), rows(onTick)[3]], full: of(draw(1000, 5400)), clean: Array.from({ length: 1081 }, (_, k) => k * 5).filter(s => !clean(s)),
      outside: [-1, 3601].map(s => of(draw(s))), none: [null, undefined].map(s => of(draw(s))) };
  },
};
process.stdout.write(JSON.stringify(cases[process.argv[2]]()));
