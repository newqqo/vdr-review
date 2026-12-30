// SPDX-License-Identifier: MIT
// Cases for test_vdr_handin.py: what is handed in (src/handin.js) with made-up lines and a page that keeps what was downloaded, copied and said.
'use strict';
const path = require('node:path'), src = name => path.join(__dirname, '../scripts/vdr_review/src', name);
const I18N = require(src('i18n_app.js')), PROJECT = require(src('project.js')), HandIn = require(src('handin.js'));
const T0 = Date.UTC(2030, 0, 1) / 1000, cancelled = () => Object.assign(I18N.error('appui.exportCancelled'), { uiKey: 'exportCancelled' });
const wait = globalThis.setTimeout;
globalThis.setTimeout = (f, ms) => ms < 1000 ? wait(f, ms) : 0;   // the address of a download is given back after a while
const line = (id, start, end, text) => ({ id, start, end, text, spk: 'Pilot', st: 1, orig: '', origNo: null, ovl: false });

/** A minute with three channels, lines on A1 and A2. `typing` is a line on A1 that is still being typed; what else is given takes the place of what the page does for the recording. */
function page({ A1 = [], A2 = [], typing = null, chosen = 'A1', extra = {}, ...host } = {}) {
  const nodes = {}, state = { A1: [...A1], A2: [...A2] }, p = { state, calls: [], said: [], files: [], pasted: null, composing: false };
  globalThis.document = { createElement: () => ({ click() { p.files.at(-1).name = this.download; } }) };
  URL.createObjectURL = blob => { p.files.push({ blob }); return 'blob:made-up'; }; URL.revokeObjectURL = () => {};
  let copy;
  const ownerDocument = { addEventListener(_, f) { copy = f; }, removeEventListener() {},
    execCommand() { p.pasted = {}; copy({ clipboardData: { setData(type, text) { p.pasted[type] = text; } }, preventDefault() {}, stopImmediatePropagation() {} }); } };
  const $ = p.$ = id => nodes[id] ??= { textContent: '', innerHTML: '', disabled: false, open: false, on: {}, ownerDocument, addEventListener(type, f) { this.on[type] = f; }, click() { p.calls.push('press ' + id); },
    showModal() { this.open = true; }, close() { this.open = false; this.onclose(); } };
  const rec = { au: { pause: () => p.calls.push('pause') }, sel: { value: chosen }, channels: ['A1', 'A2', 'A3'], NAME: 'SYNTHETIC', dur: 60, investigationEventsCsv: () => 'events',
    exportRange: { channels: () => ['A1'], seconds: () => [10, 20] }, exportClip: async (...asked) => { p.calls.push(asked); return asked[3] ? 'enhanced.zip' : 'original.zip'; },
    bundleEntries: async (channels, deliver) => { p.calls.push([...channels, $('exBundle').disabled]);
      await deliver(channels.map(ch => ({ name: ch + '.wav', data: new Uint8Array([1]) })), async () => {}, channels.map(channel => ({ channel, zero_filled_samples: 0, output_wav_sha256: 'c'.repeat(64) })), []); }, ...host };
  const now = () => ({ version: 4, recording_id: 'a'.repeat(64), t0_utc: '2030-01-01T00:00:00.000Z', tz_hours: 0, saved_at: '2030-01-01T01:00:00.000Z', state, spks: ['Pilot'], uid: 99, spkColor: {}, extra });
  p.handin = HandIn.create({ $, rec, named: ch => ch + ' made up', write: (node, text) => { node.textContent = typeof text === 'function' ? text() : text; }, say: (message, seconds) => p.said.push([message(), seconds ?? 6]),
    sound: { gaps: () => [], pending: () => 0 }, time: { elapsed: t => t.toFixed(2), date: (t, offset = 0) => new Date((T0 + t + offset) * 1000).toISOString().replace('T', ' ').slice(0, 23) + ' UTC+0', offset: () => 0 },
    work: { lines: () => state, name: () => 'SYNTHETIC.vdr.json', now, handOver() { p.calls.push('hand over'); return now(); }, composing: () => p.composing,
      finish(keep) { p.calls.push(keep ? 'finish, keep' : 'finish'); if (typing) { state.A1.push(typing); typing = null; } } } });
  /** What was done, and what was said last, since the last time. */
  p.since = () => [p.calls.splice(0), p.said.splice(0).at(-1)];
  return p;
}

const cases = {
  // Each file is made of the lines as they are at the press, the one being typed included.
  async files() {
    const out = {};
    for (const id of ['exSheet', 'exCsv', 'exSrt']) {
      const p = page({ A1: [line(1, 1, 2, 'Hard port')], typing: line(2, 3, 4, 'Hard port, sir') });
      await p.$(id).onclick();
      const [{ name, blob }] = p.files, bytes = Buffer.from(await blob.arrayBuffer()), text = bytes.toString('utf8');
      out[id] = { name, type: blob.type, mark: bytes.subarray(0, 3).toString('hex'), lines: text.split('Hard port').length - 1, shown: p.$('exportSaid').textContent === p.said[0][0], since: p.since() };
    }
    return out;
  },
  // The subtitles for the sound of a part of the period, with the line still being typed; those of the whole period stay as they are.
  async part() {
    const p = page({ A1: [line(1, 1, 2, 'before'), line(2, 9, 11, 'over the edge'), line(3, 12.5, 13, 'inside'), { ...line(4, 14, 15, ' '), spk: '' }, line(5, 19, 21, 'out at the end'), line(6, 19.9, 21, 'after')], typing: line(7, 16, 17, 'typed') });
    const part = p.handin.subtitles('A1', 10, 20), calls = p.since()[0], none = p.handin.subtitles('A2', 10, 20), edge = p.handin.subtitles('A1', 1, 2);
    await p.$('exSrt').onclick();
    return { part: part.split('\n\n').map(row => row.trim().split('\n')), calls, none, edge, whole: (await p.files[0].blob.text()).split('\n\n').map(row => row.trim().split('\n')) };
  },
  // With nothing typed there is no sheet, neither from "Export" nor from the check; a line without words is nothing. One that is still being typed is on it.
  async nothing() {
    const press = async (id, more) => { const p = page(more); await p.$(id).onclick(); return [p.files.length, ...p.since()]; }, blank = line(1, 1, 2, ' ');
    return { none: await press('exSheet'), check: await press('exReport'), srt: [await press('exSrt'), await press('exSrt', { typing: line(2, 3, 4, 'Hard port') })], blank: await press('exSheet', { A1: [blank] }), typing: await press('exSheet', { typing: line(2, 3, 4, 'Hard port') }), unclear: await press('exSheet', { A1: [{ ...blank, st: 2 }] }) };
  },
  // The time of the accident stands on the sheet, also on the one in the package, and in no other file of it.
  async accident() {
    const p = page({ A1: [line(1, 1, 2, 'Hard port')], incident: (T0 + 30) * 1000 }), zip = PROJECT.zipEntries; let inside;
    PROJECT.zipEntries = async list => { inside = list; return zip(list); };
    await p.$('exSheet').onclick(); await p.$('exBundle').onclick();
    const text = data => typeof data === 'string' ? data : '', single = await p.files[0].blob.text();
    return { head: /<p class="period">(.*?)<\/p>/.exec(single)[1], same: /<p class="period">(.*?)<\/p>/.exec(inside.find(e => e.name.endsWith('.html')).data)[1], named: inside.filter(e => /事故|incident|00:00:30/i.test(text(e.data))).map(e => e.name) };
  },
  // The table to paste: all lines, those of the channels and the range chosen in "Export", none, with no channel ticked, and a range that begins before the loaded minute or ends after it.
  async copying() {
    const lines = { A1: [line(1, 1, 2, 'before'), line(2, 9, 11, 'over the edge'), line(3, 12, 13, 'inside'), line(4, 20, 21, 'after')], A2: [line(5, 12, 13, 'other channel')] };
    const press = async (id, more) => { const p = page({ ...lines, ...more }); await p.$(id).onclick(); return [p.pasted?.['text/plain'].split('\r\n').slice(1, -1).map(row => row.split('\t')[1]) ?? null, ...p.since()]; };
    return { all: await press('exCopy'), range: await press('exportCopy'), none: await press('exCopy', { A1: [], A2: [] }),
      unticked: await press('exportCopy', { exportRange: { channels() { throw I18N.error('appui.exportNoChannel'); }, seconds: () => [0, 60] } }),
      beyond: await Promise.all([[-30, 20], [10, 90], [-0.5, 60.5]].map(range => press('exportCopy', { exportRange: { channels: () => ['A1'], seconds: () => range } }))) };
  },
  // The sound of one line has room on both sides, within the period.
  async clip() {
    const ask = async (start, end, enhanced = false, more = {}) => { const p = page(more); await p.handin.clip({ start, end }, 'A2', enhanced); return p.since(); };
    return { middle: await ask(10, 12), beginning: await ask(0.2, 2), end: await ask(58, 59.8, true), outside: await ask(70, 72),
      cancelled: await ask(10, 12, false, { exportClip: async () => { throw cancelled(); } }), failed: await ask(10, 12, true, { exportClip: async () => { throw Error('made up'); } }) };
  },
  // The handover check: when it opens, which keys it leaves to the page, and what it shows after a change of language and when it is closed.
  async check() {
    const p = page({ A1: [line(1, 1, 2, 'Hard port')], typing: line(2, 3, 4, 'Hard port, sir') }), dialog = p.$('handoffDialog'), shown = () => p.$('handoffPreview').innerHTML;
    const count = () => /<td>(\d+)<\/td>/.exec(shown())?.[1], key = (name, more = {}) => { let stopped = false; dialog.onkeydown({ key: name, ...more, stopPropagation() { stopped = true; } }); return stopped; };
    p.handin.refreshLanguage(); p.composing = true; p.$('reviewHandoff').onclick();
    const out = { composing: [dialog.open, shown(), p.since()[0]] };
    p.composing = false; dialog.scrollTop = 90; p.$('handoffSaid').textContent = 'from before'; p.$('reviewHandoff').onclick();
    Object.assign(out, { opened: [dialog.open, dialog.scrollTop, p.$('handoffSaid').textContent, count(), p.since()[0]],
      stopped: { space: key(' '), s: key('s'), save: key('s', { ctrlKey: true }), back: key('ArrowLeft', { altKey: true }), up: key('ArrowUp', { altKey: true }), left: key('ArrowLeft') } });
    const before = shown(); I18N.setLocale('en'); const kept = shown() === before; p.handin.refreshLanguage();
    out.language = [kept, shown().includes('A1 made up'), shown() !== before];
    // Its button to the package: closed first; while one is being made it does nothing.
    p.$('exBundle').disabled = true; p.$('packNow').onclick(); out.busy = [dialog.open, p.since()[0]];
    p.$('exBundle').disabled = false; await p.$('packNow').onclick(); out.pack = [dialog.open, p.$('handoffPreview').textContent, p.since()[0], p.files.length];
    return out;
  },
  // Closing a check is not consent to the next export. A click in either preview makes one package.
  async scope() {
    const done = line(1, 1, 2, 'inside');
    const run = async more => {
      const p = page({ A1: [done], ...more }), click = id => p.$(id).onclick(), dialog = p.$('handoffDialog');
      const shown = () => p.$('handoffPreview').innerHTML, status = () => [dialog.open, p.files.length, p.since()[0]];
      await click('exBundle');
      const first = status(), warning = shown();
      click('closeHandoff'); await click('packNow');
      const closed = status();
      await click('exBundle');
      const again = status();
      await click('packNow');
      const sent = status();
      click('reviewHandoff');
      const review = [shown() === warning, ...status()];
      await click('packNow');
      return { first, closed, again, sent, review, final: status() };
    };
    return { outside: await run({ A1: [done, line(2, 60, 65, 'later')] }), channel: await run({ A2: [line(2, 3, 4, 'unloaded')], channels: ['A1'] }),
      note: await run({ extra: { events: '2030-01-01T00:01:01Z later' } }) };
  },
  // The package: what is in it and in which order, what is said, and the button while it is made. With more sound than fits, one channel's: the one chosen when it has lines.
  async package() {
    let inside; const zip = PROJECT.zipEntries; PROJECT.zipEntries = async list => { inside = list.map(e => e.name); return zip(list); };
    const make = async more => { inside = null; const p = page({ A2: [line(1, 1, 2, 'Tug ready')], ...more }); await p.$('exBundle').onclick(); return { inside, files: p.files.map(f => f.name), free: !p.$('exBundle').disabled, since: p.since() }; };
    const saved = [], small = { bundleFits: channels => channels.length < 2 }, both = { A1: [line(2, 3, 4, 'Bridge aye')] };
    return { one: await make(), large: await make({ ...both, ...small, chosen: 'A2' }), first: await make({ ...both, ...small, chosen: 'A3' }),
      own: [await make({ downloadArchive: (name, blob) => saved.push([name, blob.size > 0]) }), saved],
      cancelled: await make({ bundleEntries: async () => { throw cancelled(); } }), failed: await make({ bundleEntries: async () => { throw Error('made up'); } }) };
  },
  // The answer stands above the buttons until one of them, or the panel itself, is pressed again; sound and video name their files with it as well.
  answer() {
    const p = page(), press = found => { p.$('exportOptions').on.click({ target: { closest: () => found } }); return p.$('exportSaid').textContent; };
    p.handin.downloaded('SYNTHETIC_A1.mp4');
    return { said: p.since()[1], beside: press(null), pressed: press({}) };
  },
};
Promise.resolve(cases[process.argv[2]]()).then(result => console.log(JSON.stringify(result)));
