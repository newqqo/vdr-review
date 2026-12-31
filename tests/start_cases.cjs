// SPDX-License-Identifier: MIT
// Cases for test_vdr_start.py: the first page (src/start.js) by itself, with a made-up recording, page and browser.
'use strict';
process.env.TZ = 'Asia/Taipei'; // the page starts with the time zone of the computer
const path = require('node:path'), src = name => path.join(__dirname, '../scripts/vdr_review/src', name);
const Start = require(src('start.js')), I = require(src('i18n_app.js'));
const T = Date.UTC(2030, 0, 1), MIN = 60000;   // 08:00 on the page (UTC+8)
Object.assign(globalThis, { VDRI18n: I, ReviewState: require(src('review_state.js')), VDRMedia: require(src('media.js')), VDRProject: require(src('project.js')), VDRViewUtil: require(src('view_util.js')), BUILD_INFO: { version: '0.0.0' },
  document: { activeElement: null, addEventListener() {}, body: { classList: { remove() {} } } } });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { length: 0, key: () => null, getItem: () => null } });

/** `n` minutes of sound from `start` on, as the index gives them. */
const minutes = (n, start = T) => Array.from({ length: n }, (_, k) => ({ path: 'A1/' + k, start: start + k * MIN, duration: 60, rate: 8000, codec: 'pcm' }));
const INPUTS = ['fdirBtn', 'evtdate', 'evt', 'span', 'allRecording', 'wstart', 'wend', 'tz', 'cname', 'loadbtn', 'loadcancel'];
/** The first page for one recording. `calls` lists what it told the rest of the page; `folder` was opened on an earlier visit. */
function page(sound, folder = null) {
  const nodes = {}, calls = [], S = { cls: null }, more = { moved: null }; let zone = 0;
  const $ = id => nodes[id] ||= { id, value: '', textContent: '', hidden: false, disabled: false, on: {}, attributes: {}, dataset: {}, style: {}, classList: { toggle() {} },
    addEventListener(type, f) { (this.on[type] ||= []).push(f); }, setAttribute(k, v) { this.attributes[k] = v; }, removeAttribute(k) { delete this.attributes[k]; }, hasAttribute(k) { return k in this.attributes; } };
  const fire = (id, type, target) => Promise.all(($(id).on[type] || []).map(f => f({ target })));
  $('loadpane').querySelectorAll = () => INPUTS.map($); $('span').value = '30'; $('loadcancel').hidden = $('mainpane').hidden = true;
  globalThis.VDR = { findSources: async () => [], indexEntries: async () => ({ audio: { A1: sound }, logs: [], unsupportedLogs: [] }), listedPath: () => true, recognizedPath: () => true };
  globalThis.VDRLocal = { canRemember: () => !!folder, listFolders: async () => folder ? [folder] : [], available: () => false, folderKey: async () => 'key', updateFolder: async (id, x) => { calls.push(['folder', id, x]); },
    walkFolder: async () => [{ path: 'E/a', size: 1, modified: 1 }] };
  const tr = (key, p) => I.t('appui.' + key, p), shown = ms => new Date(ms + zone * 1000).toISOString().replace('T', ' ').replace(/(\.000)?Z$/, '');
  const start = Start.create({ $, tr, esc: String, text: (id, key, p) => { $(id).textContent = tr(key, p); }, html: (id, render) => { $(id).textContent = render().replace(/<br>/g, '\n').replace(/<[^>]*>/g, ''); },
    errorText: e => I.errorText(e), fileError: (file, e) => (file ? file + ': ' : '') + I.errorText(e), firstFiles: files => files.map(f => f.path).join(), fmtDT: shown, chLabel: ch => ch, tz: () => zone, S,
    parseDT: s => ReviewState.parseDateTime(s, zone), setTz: s => { zone = s; }, zoneChanged: hours => { calls.push(['zone', hours]); more.moved?.(hours); }, redrawTexts: () => calls.push(['redraw']), codecName: String,
    blockJobs: () => ({ run() {}, close() {} }), warmAudio: audio => calls.push(['warm', ...Object.keys(audio)]), knownAs: async () => ({ identity: 'i', recording: 'r' }), periodSet() {}, readShips: async () => {} });
  return { $, S, more, start, calls, zone: () => zone / 3600, fire,
    pick: () => $('fdir').onchange({ target: { files: [{ name: 'a', webkitRelativePath: 'E/a', size: 1, lastModified: 1 }] } }),
    open: () => fire('recentFolders', 'click', { closest: q => q === '[data-recent]' ? { dataset: { recent: '0' } } : null }),
    async type(id, value) { $(id).value = value; await fire(id, 'input'); await fire(id, 'change'); },
    /** What is handed over: the seconds from T and the name; without it the reason. */
    begin() { const r = start.begin(), s = ms => ms == null ? null : (ms - T) / 1000; return r ? [s(r.W0), s(r.W1), s(r.incident), r.name, !!S.loading] : [$('loadmsg').textContent, !!S.loading]; } };
}
const off = p => INPUTS.filter(id => p.$(id).disabled);

const cases = {
  async soundAlone() {
    const summary = async path => {
      const p = page([{ ...minutes(1)[0], path }]);
      await p.pick();
      return [p.$('dirsum').textContent, p.$('loadbtn').disabled];
    };
    return [await summary('Audio/203001010000/A1'), await summary('OTHER/Audio/sound')];
  },
  // The choice as it was typed, or the reason why it cannot be loaded; then the page is not locked either.
  async choice() {
    const run = async (typed = {}, work = () => {}, sound = minutes(12)) => { const p = page(sound); await p.pick(); for (const [id, value] of Object.entries(typed)) await p.type(id, value); work(p); const r = p.begin(); return typeof r[0] === 'string' ? [...r, off(p)] : r; };
    const all = p => p.$('allRecording').onclick();
    return { nothing: page(minutes(12)).begin(), whole: await run(), typed: await run({ wstart: '08:03', wend: '0807', cname: ' SYNTHETIC ' }), accident: await run({ evt: '0806', span: '2' }), all: await run({ evt: '08:06', span: '2' }, all),
      west: await run({ tz: '-3.5', wstart: '20:33', wend: '20:37' }), first: await run({ evt: '08:00:00', span: '2' }, () => {}, minutes(12, T + 123)),
      refused: [await run({ tz: '5.30' }), await run({ wend: '8.7' }), await run({ wstart: '08:07', wend: '08:03' }), await run({ wstart: '08:40', wend: '08:50' }), await run({ evt: '12:00' })],
      over: [await run({ wstart: '07:50', wend: '08:05' }), await run({ wstart: '08:03', wend: '08:40' }), await run({ wstart: '2029-12-31 08:00', wend: '2030-01-03 08:00' }), await run({ wstart: '07:50', wend: '07:58' })] };
  },
  // While it loads nothing but "Cancel" can be pressed and no other folder is opened. After a failure the page is as it was, and it can be tried again.
  async lock() {
    const run = async typed => {
      const p = page(minutes(12)); await p.pick(); for (const [id, value] of Object.entries(typed)) await p.type(id, value);
      const before = off(p), first = p.begin(), locked = [off(p), p.$('loadcancel').hidden], cls = p.S.cls;
      const { VDRLocal } = globalThis; VDRLocal.canRemember = () => true; VDRLocal.rememberFolder = async () => ({ id: 1 });
      globalThis.window = { showDirectoryPicker: async () => ({ name: 'OTHER' }) }; p.$('fdirBtn').onclick(); await new Promise(done => setTimeout(done, 5));
      const kept = p.S.cls === cls; p.$('loadpane').hidden = true; p.$('mainpane').hidden = false; p.start.failed(I.error('appui.sourceChanged', { path: 'E/a' }));
      return { before, first, locked, kept, after: [off(p), p.$('loadcancel').hidden, p.$('loadpane').hidden, p.$('mainpane').hidden, !!p.S.loading], reason: p.$('loadmsg').textContent, again: p.begin() };
    };
    return { plain: await run({}), accident: await run({ evt: '08:06' }) };
  },
  // The button waits for the AIS files being read beside the recording, and for a recording.
  async held() {
    const p = page(minutes(3)), seen = [], look = () => seen.push(p.$('loadbtn').disabled); p.start.hold(true); look(); await p.pick(); look(); p.start.hold(false); look(); p.start.hold(true); look(); p.start.hold(false); look();
    const none = page(minutes(3)); none.start.hold(true); none.start.hold(false); seen.push(none.$('loadbtn').disabled);
    return seen;
  },
  /** AIS files without a recording: all of them, the time around an accident, a time without a ship, another zone; then a folder, which they go with, and AIS files alone in its place. */
  async ships() {
    const track = (from, to) => { const out = []; for (let s = from; s <= to; s += 10) out.push([T + s * 1000, 1, 2, 5, 90, 90]); return out; };
    const read = (p, first, last, tracks = { 1: track(first, last) }) => { p.S.csv = { tracks }; p.start.ships([T + first * 1000, T + last * 1000]); };
    const look = p => [p.$('loadbtn').disabled, p.$('dirsum').textContent, p.$('winsum').textContent, p.$('evtdate').value, p.$('allRecording').textContent];
    const run = async work => { const p = page(minutes(12)); p.$('dirsum').hidden = true; p.S.csvReport = () => 'READ'; await work(p); return [look(p), p.begin()]; };
    return { none: await run(p => p.start.ships(null)), unread: await run(p => { p.start.shipsAlone(); p.start.ships(null); }), whole: await run(p => read(p, 5, 1805)),
      accident: await run(async p => { read(p, 5, 1805); await p.type('span', '2'); await p.type('evt', '08:10'); }),
      typed: await run(async p => { await p.type('evt', '08:10'); read(p, 5, 1805); }),
      gap: await run(async p => { read(p, 0, 1260, { 1: track(0, 60), 2: track(1200, 1260) }); await p.type('wstart', '08:05'); await p.type('wend', '08:10'); }),
      named: await run(async p => { read(p, 5, 1805); await p.type('tz', '9'); }), page: await run(async p => { read(p, 5, 1805); p.more.moved = () => read(p, 5 - 3600, 1805 - 3600); await p.type('tz', '9'); }),
      folder: await run(async p => { read(p, 5, 1805); await p.pick(); }), beside: await run(async p => { await p.pick(); read(p, 5, 1805); }), instead: await run(async p => { await p.pick(); await p.type('evt', '08:06'); p.start.shipsAlone(); read(p, 5, 1805); }) };
  },
  // A folder opened before brings back what was typed for it and its time zone; it is told the same when loading begins.
  async folder() {
    const inputs = { tz: '9', evtdate: '2030-01-01', evt: '09:06', span: '2', wstart: '2030-01-01 09:04:00', wend: '2030-01-01 09:08:00', cname: 'SYNTHETIC', all: false };
    const p = page(minutes(12), { id: 7, name: 'EXPORT', usedAt: T, inputs, handle: { kind: 'directory', name: 'EXPORT', queryPermission: async () => 'granted' } });
    const first = p.zone(); await new Promise(done => setTimeout(done, 5)); await p.open();
    const back = [p.zone(), p.$('evt').value, p.$('winsum').textContent, p.calls.some(c => c[0] === 'zone')], choice = p.begin();
    p.start.remember('id'); const told = p.calls.at(-1);
    return { first, back, choice, zone: [...new Set(p.calls.filter(c => c[0] === 'zone').map(c => c[1]))], told: [told[1], told[2].identity, JSON.stringify(told[2].inputs) === JSON.stringify({ ...inputs, source: null, cover: told[2].cover }), told[2].cover.map(t => (t - T) / 1000)], warm: p.calls.filter(c => c[0] === 'warm') };
  },
  // Where no channel has sound: a break in one channel that another one fills is none, and a second between two files is no news.
  silent() {
    const at = (...list) => list.map(([start, duration]) => ({ start: start * 1000, duration }));
    return [Start.silentSpans({ A1: at([0, 60], [60, 60]) }), Start.silentSpans({ A1: at([0, 60], [120, 60]), C1: at([50, 80]) }), Start.silentSpans({ A1: at([0, 60], [61, 60], [300, 60]), C1: at([0, 100], [500, 60]) }), Start.silentSpans({ A1: [] })];
  },
};
Promise.resolve(cases[process.argv[2]]()).then(r => process.stdout.write(JSON.stringify(r)));
