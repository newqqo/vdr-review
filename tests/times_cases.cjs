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
    return Object.fromEntries(['08:40 x', '2030/01/02 08:40:00 x', '2030/1/2 08:40 x', '2030-1-2 08:40 x', '08：40：05 x', '@2030/01/02 08:40 x', '2030/1/3 08:4 x', '08：4 x', 'only words',
      '08:40-08:55 x', '08:40–08:55', '2030-01-02 08:40 ~ 08:55:30 x', '2030-01-02T08:40:00.000+08:00 –08:55 x', '2030-01-01T19:40:00.000-05:00 x',
      '2030-01-01 19:40:00-05:00 x', '2030-01-02 08:40:00-08:55 x'].map(l => [l, read(l)]));
  },
  // A span marked on the recording, with the clock corrected: both ends move, over midnight too, and what was typed stays.
  spans() {
    const tz = 28800, start = R.parseDateTime('2030-01-02 00:00:00', tz) - 600000, read = (line, ms) => R.eventNotes(line, start + ms, start + 1200000 + ms, tz, ms);
    return [['@23:55-23:58 x', 90000], ['@23:55:10-23:58 x', 60000], ['@23:55-23:59 x', 120000], ['@00:01-00:02 x', -120000], ['23:55-23:58 x', 90000]].map(([line, ms]) => { const r = read(line, ms), x = r.rows[0]; return [shown(x.t, tz).slice(11), x.label, r.text]; });
  },
  // Notes of a case saved for another period: a time without its date outside that period is on the nearest day.
  nearest() {
    const tz = 28800, at = s => R.parseDateTime(s, tz), read = (line, from, to, near) => R.eventNotes(line, at(from), at(to), tz, 0, near).rows.map(x => shown(x.t, tz));
    const day = ['2030-01-02 08:00:00', '2030-01-02 08:06:00'], night = ['2030-01-01 23:50:00', '2030-01-02 00:10:00'];
    return [['09:32', ...day], ['07:10', ...day], ['21:00', ...day], ['19:00', ...day], ['23:00', ...night], ['01:00', ...night]].map(([line, from, to]) => [read(line, from, to, true)[0], read(line, from, to).length]);
  },
  // A time without its date, in review windows over one, two and three days.
  jump() {
    const run = (from, to, value, tz = 28800) => {
      const at = s => R.parseDateTime(s, tz), body = cut('  function timeHere(value) {', "  $('gobtn').onclick");
      const t = Function('reviewStart', 'reviewEnd', 'fmtDT', 'parseDT', body + 'return timeHere;')(() => at(from), () => at(to), ms => shown(ms, tz), at)(value);
      return t == null ? null : shown(t, tz);
    };
    const long = ['2030-01-01 18:00:00', '2030-01-03 06:00:00'], night = ['2030-01-01 18:00:00', '2030-01-02 17:00:00'];
    return { one: run('2030-01-01 08:00:00', '2030-01-01 09:00:00', '08:30'), night: [run(...night, '20:00'), run(...night, '03:00'), run(...night, '17:30')],
      long: [run(...long, '12:00'), run(...long, '20:00'), run(...long, '03:00'), run(...long, '2030-01-02 03:00')], west: run(...long, '12:00', -12600),
      near: [['2030-01-01 23:50:00', '2030-01-02 00:10:00', '00:12'], ['2030-01-01 20:00:00', '2030-01-02 00:00:00', '00:00'], ['2030-01-01 08:00:00', '2030-01-01 09:00:00', '09:30'], ['2030-01-01 08:00:00', '2030-01-01 09:00:00', '07:30'],
        ['2030-01-01 00:00:00', '2030-01-02 00:00:00', '00:00'], ['2030-01-01 08:00:00', '2030-01-01 09:00:00', 'soon']].map(x => run(...x)) };
  },
  // How long something lasted: rounded before it is split into minutes and seconds.
  lengths() {
    const tr = (key, p) => key === 'days' ? p.days + ' d' : (key === 'duration' ? p.minutes + ' min ' : '') + p.seconds + ' s';
    const { fmtDur, fmtOffset } = Function('tr', cut('const fmtDur = ', '// 句內日期是 GPS') + 'return { fmtDur, fmtOffset };')(tr);
    return { lasted: [0.25, 59.94, 59.96, 119.968, 239.97, 3600, 259230].map(fmtDur), off: [-0.5, 75, -86460.2].map(fmtOffset) };
  },
  // The correction as people type it: with the plus sign the button shows, in full width. What is no number leaves the correction there is.
  typed() {
    const done = [], box = { tcofs: { value: '' }, tcbasis: { value: 'synthetic' }, tcok: {} };
    Function('$', 'tr', 'alert', 'applied', cut("  $('tcok').onclick = () => {", "  $('tcclr').onclick"))(id => box[id], key => key, key => done.push(key), v => done.push(v));
    return ['60', '+62.5', '＋６２．５', '−1.5', ' -0.25 ', '.5', '', '1-2', '2,3', '4000', 7].map(value => { box.tcofs.value = value; box.tcok.onclick(); return done.pop(); });
  },
  // The fields of the export range keep their place in the recording when the clock is corrected, also those with a time alone.
  exportFields() {
    const tz = 28800, at = s => R.parseDateTime(s, tz), W0 = at('2030-01-01 08:00:00'), nodes = {};
    const own = { $: id => nodes[id] ||= { value: '' }, parseDT: at, fmtDT: ms => shown(ms, tz), S: {}, coverage: { render() {} }, OFS: 0, OFS_BASIS: '', reviewStart: () => W0 + own.OFS * 1000, reviewEnd: () => W0 + 600000 + own.OFS * 1000 };
    const page = new Proxy(own, { has: (_, k) => typeof k === 'string' && !(k in globalThis), get: (o, k) => k === Symbol.unscopables ? undefined : k in o ? o[k] : () => {} });
    const setOffset = Function('page', 'with (page) {' + cut('  function timeHere(value) {', "  $('gobtn').onclick") + cut('  function setOffset(', '  // Within one day the jump field') + ' return setOffset; }')(page);
    return [['08:05:00', '08:07:00', 60], ['2030-01-01 08:05:00', '08:07:00', 60], ['08:05:00', '', -30], ['not a time', '08:07', 2]].map(([start, end, offset]) => {
      own.OFS = 0; own.$('exportStart').value = start; own.$('exportEnd').value = end; setOffset(offset, 'synthetic', true);
      return [own.$('exportStart').value, own.$('exportEnd').value];
    });
  },
  // The marks on the overview bar: changes of the inputs are named like the events, and a click goes to the very moment.
  marks() {
    const W0 = Date.UTC(2030, 0, 1) + 456, went = [], node = { title: '', on: {}, getBoundingClientRect: () => ({ left: 0, width: 1016 }), addEventListener(type, f) { this.on[type] = f; } };
    const S = { eventMarks: [W0 + 100123, W0 + 500000, W0 + 599514], eventMarkText: k => 'event ' + k, digitalMarks: [W0 + 100000, W0 + 300077], digitalMarkText: k => 'input ' + k };
    const page = { S, $: id => id === 'seekmap' ? node : { addEventListener() {} }, T0: W0 / 1000, OFS: 0, DUR: 1000, SEEK_INSET: 8, seekReport: ms => went.push(ms - W0), seekAt: e => e.clientX, playerControls() {},
      au: { set currentTime(t) { went.push('at ' + t); } }, fmtClock: Function('pad', 'TZ', cut('function fmtClock(', '\n') + '\nreturn fmtClock;')(n => String(n).padStart(2, '0'), 0), VDRViewUtil: U, tr: key => key, VDRI18n: { t: key => key } };
    Function(...Object.keys(page), cut('  const SEEK_HIT_PX = 5', '  const seekResize'))(...Object.values(page));
    return [108, 308, 508, 608, 699.514].map(x => { node.on.mousemove({ clientX: x }); node.onclick({ clientX: x }); return [node.title.split('\n'), went.pop()]; });
  },
  digits() {
    const read = Function(cut('const withColons = ', "\n$('evt').addEventListener('change'") + '\nreturn withColons;')();
    return ['1159', ' 115930 ', '11:59', '0010', '123', '12345', '2030-01-01 1159', '+90', ''].map(read);
  },
  zone() {
    const typed = value => Function('$', cut('function typedZone(', '\n}\n') + '\n}\n' + 'return typedZone();')(() => ({ value }));
    return ['8', '-3.5', '0', '', ' ', '15', '-13', 'x', '5.5', '5.75', '5.30', '5:30'].map(typed);
  },
  // The picture of a screen whose own clock is right, ten minutes slow or in local time.
  pictures() {
    const body = cut("          const vendor = f.hldb ? 'hldb'", '\n        }\n'), recv = Date.UTC(2030, 0, 1);
    const one = (time, f = {}) => { const screens = { frames: [] }; Function('screens', 'f', 'r', 'x', body)(screens, { unit: 'E1', ...f }, { time, recv }, {}); const g = screens.frames[0]; return [g.time - recv, g.noTime, g.vendor, ...(g.ownTime != null ? [g.ownTime - recv] : [])]; };
    return { right: one(recv - 1500), slow: one(recv - 600000), local: one(recv + 28800000), none: one(null), other: one(recv - 600000, { dm100: true }) };
  },
  // A FURUNO radar whose own clock is off: beyond a minute the time of receipt counts; only one received outside the block is not used.
  radarClock() {
    const F = require(src('furuno.js')), jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 100, 0, 100, 1, 1, 0x11, 0, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]), T = Date.UTC(2030, 0, 15, 12);
    const picture = (received, own) => {
      const said = new Date(own).toUTCString().replace(' GMT', ''), body = Buffer.concat([Buffer.from([10]), Buffer.from('image/jpegVDRI/1.0\r\nTime: ' + said + '\r\nTime-ms: 0\r\nSource: SYN\r\n\0'), jpeg]), head = Buffer.alloc(20);
      head.writeUInt32LE(received / 1000, 0); head.writeUInt32LE(12 + body.length - jpeg.length, 8); head.writeUInt32LE(jpeg.length, 12);
      return new Uint8Array(Buffer.concat([head, body]));
    };
    const read = (off, late = 5000) => { try { const r = F.parseRadar(picture(T + late, T + late + off * 1000), 'x', T); return [(r.time - r.recv) / 1000, !!r.noTime, r.ownTime == null ? null : (r.ownTime - r.recv) / 1000, r.placeholder]; } catch (e) { return e.i18nKey; } };
    return { right: read(-2), minute: read(60), more: read(70), slow: read(-300), local: read(28800), received: read(0, 90000), both: read(-90, 90000) };
  },
  // While playing, a jump back to one of the first pictures: the later one does not stay on show until that is read; the next one in turn does.
  jumpBack() {
    const view = fs.readFileSync(src('view_radar.js'), 'utf8'), a = view.indexOf('  const NEAR_PICTURES'), body = view.slice(a, view.indexOf('  function radarTick(t)', a));
    const run = (from, to) => {
      const frames = Array.from({ length: 40 }, (_, i) => ({ i })), u = { frames, img: { hidden: false }, shown: frames[from], coming: null, token: 0 };
      Function('au', 'clearRadar', 'cancelStaleScreens', 'radarBlob', 'URL', 'radarFailed', 'uiError', 'radarTick', 'tNow', body + 'return showRadar;')({ paused: false }, x => { x.img.hidden = true; x.coming = null; }, () => {}, () => new Promise(() => {}))(u, frames[to], to);
      return u.img.hidden ? null : u.shown.i;
    };
    return { next: run(6, 7), few: run(1, 8), back: run(6, 2), first: run(30, 0), far: run(3, 30) };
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
