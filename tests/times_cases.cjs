'use strict';
// Fixed Node entry point for test_vdr_times.py: times and dates as they are typed, and the focus after a redraw. Everything here is invented.
const fs = require('node:fs'), path = require('node:path');
const src = name => path.resolve(__dirname, '../scripts/vdr_review/src', name), app = fs.readFileSync(src('app.js'), 'utf8').replace(/\r\n/g, '\n');
const R = require(src('review_state.js')), U = require(src('view_util.js'));
const cut = (from, to, text = app) => { const a = text.indexOf(from), b = text.indexOf(to, a); if (a < 0 || b < 0) throw Error('not found: ' + from); return text.slice(a, b); };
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
  // How long something lasted: rounded before it is split into minutes and seconds.
  lengths() {
    const tr = (key, p) => key === 'days' ? p.days + ' d' : (key === 'duration' ? p.minutes + ' min ' : '') + p.seconds + ' s';
    const { fmtDur, fmtOffset } = Function('tr', cut('const fmtDur = ', '// 句內日期是 GPS') + 'return { fmtDur, fmtOffset };')(tr);
    return { lasted: [0.25, 59.94, 59.96, 119.968, 239.97, 3600, 259230].map(fmtDur), off: [-0.5, 75, -86460.2].map(fmtOffset) };
  },
  digits() {
    return ['1159', ' 115930 ', '11:59', '0010', '123', '12345', '2030-01-01 1159', '+90', '', '１１５９', '１１：５９：３０'].map(R.withColons);
  },
  zone() {
    const first = fs.readFileSync(src('start.js'), 'utf8').replace(/\r\n/g, '\n'), typed = value => Function('$', cut('function typedZone(', '\n    }\n', first) + '\n    }\n' + 'return typedZone();')(() => ({ value }));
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
  // While playing, a jump back to one of the first pictures: the later one does not stay on show until that is read; the next one in turn does. Paused none stays, but in the enlarged view one near it, either way.
  jumpBack() {
    const view = fs.readFileSync(src('view_radar.js'), 'utf8'), a = view.indexOf('  const NEAR_PICTURES'), body = view.slice(a, view.indexOf('  function radarTick(t)', a));
    const run = (from, to, paused = false, large = false) => {
      const frames = Array.from({ length: 40 }, (_, i) => ({ i })), u = { frames, img: { hidden: false }, shown: frames[from], coming: null, token: 0 };
      Function('au', 'radarOpen', 'clearRadar', 'cancelStaleScreens', 'radarBlob', 'URL', 'radarFailed', 'uiError', 'radarTick', 'tNow', body + 'return showRadar;')({ paused }, large ? u : null, x => { x.img.hidden = true; x.coming = null; }, () => {}, () => new Promise(() => {}))(u, frames[to], to);
      return u.img.hidden ? null : u.shown.i;
    };
    return { next: run(6, 7), few: run(1, 8), back: run(6, 2), first: run(30, 0), far: run(3, 30), paused: run(6, 7, true), large: [[6, 7], [6, 5], [3, 30]].flatMap(([from, to]) => [run(from, to, true, true), run(from, to, false, true)]) };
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
