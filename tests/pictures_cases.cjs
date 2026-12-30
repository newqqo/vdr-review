'use strict';
// Fixed Node entry point for test_vdr_pictures.py: the pictures of radar and ECDIS in the panel and in the enlarged view (view_radar.js), on a small stand-in for the page. Every recording here is invented.
const fs = require('node:fs'), path = require('node:path');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src');
const I = require(SRC + '/i18n_app.js'); require(SRC + '/i18n_ui.js');
const U = require(SRC + '/view_util.js'), M = require(SRC + '/measure.js');
const T = Date.UTC(2031, 3, 6, 7), document = { activeElement: null, createElement: tag => new El(tag) };
/** An element of that page: it keeps what the view sets. */
class El {
  constructor(tag = 'div') { Object.assign(this, { tagName: tag.toUpperCase(), id: '', dataset: {}, style: {}, children: [], attrs: {}, hidden: false, disabled: false, open: true, value: '', textContent: '', innerHTML: '', src: '', naturalWidth: 0, naturalHeight: 0,
    offsetLeft: 0, offsetTop: 0, offsetWidth: 1000, offsetHeight: 800, clientWidth: 0, clientHeight: 0, ownerDocument: document, classList: { toggle() {}, add() {}, remove() {} } }); }
  append(...kids) { for (const kid of kids) kid.parentElement = this; this.children.push(...kids); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  removeAttribute(name) { this[name] = ''; }
  toggleAttribute() {} addEventListener() {}
  focus() { document.activeElement = this; }
  click() { if (!this.disabled) this.onclick?.({ target: this }); }
  async decode() { this.naturalWidth = 1280; this.naturalHeight = 1024; this.onload?.(); }
  // The picture to be saved.
  getContext() { return { measureText: text => ({ width: 8 * text.length }), drawImage() {}, fillRect() {}, fillText() {} }; }
  toBlob(done) { done(new Blob(['png'])); }
}
const picture = (member, second, more = {}) => ({ vendor: 'jrc', member, name: member.replace('E', 'ECDIS ').replace('R', 'Radar '), path: 'x/' + member, time: T + second * 1000, recv: T + second * 1000 + 750, ...more });
/** The view with those pictures, in a review period of a minute, in a panel of that size. */
function open(frames, { locale = 'zh-TW', size = [640, 220], hldb = null, measure = M } = {}) {
  const els = {}, $ = id => els[id] ||= new El(), bindings = new Map(), timers = [], resized = [], files = [], asked = [], au = { paused: true }, looks = new Set();
  let now = T / 1000;
  I.setLocale(locale); document.activeElement = null;
  Object.assign($('radarGrid'), { clientWidth: size[0], clientHeight: size[1] }); $('radarClock').value = 'time';
  $('radarDialog').close = () => $('radarDialog').onclose();
  const given = { document, window: { addEventListener() {} }, VDRI18n: I, VDRMeasure: measure, VDRHldb: hldb, BUILD_INFO: { version: '0' }, VDRSecond: { show() {} }, VDR: { screenImage: async (f) => { asked.push((f.time - T) / 1000); return new Blob(['x']); } }, setTimeout: (f, ms) => { timers.push([f, ms]); },
    setInterval: f => { looks.add(f); return f; }, clearInterval: f => { looks.delete(f); },
    VDRViewUtil: { ...U, patch: (el, html) => { el.innerHTML = html; }, download: name => { files.push(name); } }, ResizeObserver: class { constructor(f) { resized.push(f); } observe() {} } };
  const View = new Function(...Object.keys(given), fs.readFileSync(SRC + '/view_radar.js', 'utf8') + '\nreturn VDRRadarView;')(...Object.values(given));
  const seeks = [], view = View.create({ $, tr: (key, params) => I.t('appui.' + key, params), esc: s => String(s ?? ''), html: (id, draw) => { bindings.set(id, draw); $(id).innerHTML = draw(); }, errorText: String, uiError: String,
    fmtDT: ms => new Date(ms).toISOString().slice(0, ms % 1000 ? 23 : 19).replace('T', ' '), screenLabel: f => f.name, S: { extras: null, screens: { frames } }, NAME: 'case', tz: () => 0, tNow: () => now, queryMs: U.queryMs, saveExtra() {}, warmDisplay() {}, hlvDecode() {}, sha256() {}, au, htmlBindings: bindings,
    framesByMember: all => all.reduce((by, f) => by.set(f.member, [...by.get(f.member) || [], f]), new Map()), reviewStart: () => T, reviewEnd: () => T + 60000,
    seekReport: ms => { seeks.push((ms - T) / 1000); now = (Math.min(T + 60000, Math.max(T, ms)) + 0.0005) / 1000; } });
  // A picture is read in a few turns.
  const read = async () => { for (let i = 0; i < 9; i++) await null; await new Promise(setImmediate); }, at = async (second) => { now = T / 1000 + second; view.tick(now); await read(); };
  const plain = html => html.replace(/<br>/g, ' / ').replace(/<[^>]*>/g, '');
  resized.forEach(f => f());
  return { $, view, seeks, files, timers, at, read, au, asked, looks, unit: member => view.units.find(u => u.member === member),
    async press(id) { $(id).click(); await read(); return !$(id).disabled; },
    async enlarge(member) { view.units.find(u => u.member === member).img.click(); await read(); },
    /** A button of the bar, or the choice in its menu. */
    async pick(k) { if ($('radarSwitch').innerHTML.startsWith('<select')) $('radarSwitch').onchange({ target: { value: String(k) } }); else $('radarSwitch').onclick({ target: { closest: () => ({ dataset: { k: String(k) } }) } }); await read(); },
    /** What the bar offers, the screen shown in brackets. */
    screens: () => [...$('radarSwitch').innerHTML.matchAll(/<(?:button|option)([^>]*)>([^<]*)/g)].map(([, about, name]) => / selected|pressed="true"/.test(about) ? '[' + name + ']' : name),
    /** What stands by the picture, in full and as a narrow one has it. */
    full: id => plain($(id).innerHTML.replace(/<span class="rs-short.*?<\/span>/g, '')), short: id => plain($(id).innerHTML.replace(/<span class="rs-full">.*?<\/span>/g, '')),
    panel: () => view.units.filter(u => !u.img.parentElement.hidden).map(u => u.member), size(w, h) { Object.assign($('radarGrid'), { clientWidth: w, clientHeight: h }); resized.forEach(f => f()); } };
}
/** A small HLD-B picture file: four pictures of a few bytes, no picture in them. */
function hlv(mark) {
  const stamp = s => '2031030607000' + s + '.0', head = Buffer.alloc(32), parts = [head]; head.write('HLDV'); head.writeUInt32LE(197121, 4); head.write(stamp(0), 12);
  [0x67, 0x68, 0x65, 0x41, 0x41, 0x41].forEach((type, j) => {
    if (j > 2) { const time = Buffer.alloc(20); time.write(stamp(j - 2)); parts.push(time); }
    const nal = Buffer.from([type, 0x80 | j, mark]), record = Buffer.alloc(20); record.writeUInt32LE(nal.length + 12); record.fill(255, 4, 8); record.writeUInt32LE(0x12345678, 16); parts.push(record, nal);
  });
  return new Uint8Array(Buffer.concat(parts));
}
const every = (member, step, more) => Array.from({ length: Math.floor(60 / step) }, (_, i) => picture(member, 2 + i * step, more));

const cases = {
  // Observe which image is still visible while the next is being read, both at normal size and enlarged.
  async jumpBack() {
    const run = async (from, to, paused = false, large = false) => {
      const frames = Array.from({ length: 40 }, (_, i) => picture('R1', i, { path: 'x/' + i, i }));
      const p = open(frames), u = p.unit('R1');
      await p.at(from);
      if (large) await p.enlarge('R1');
      p.au.paused = paused;
      const ready = p.at(to), visible = u.img.hidden ? null : u.shown.i;
      await ready;
      if (u.img.hidden || u.shown.i !== to) throw Error('wrong image after seek');
      return visible;
    };
    const large = [];
    for (const [from, to] of [[6, 7], [6, 5], [3, 30]]) for (const paused of [true, false]) large.push(await run(from, to, paused, true));
    return { next: await run(6, 7), few: await run(1, 8), back: await run(6, 2), first: await run(30, 0), far: await run(3, 30), paused: await run(6, 7, true), large };
  },
  /** Previous and next picture, to the end and back: some have one time, one says "no input", one is from before the period and one from after it. */
  async steps() {
    const frames = [picture('R1', -10), picture('R1', 5), picture('R1', 20), picture('R1', 20), picture('R1', 20), picture('R1', 35, { placeholder: true }), picture('R1', 50), picture('R1', 70)];
    const walk = async (list, clock) => {
      const p = open(list), out = {};
      if (clock) { p.$('radarClock').value = clock; p.$('radarClock').onchange(); }
      await p.at(0); await p.enlarge('R1');
      out.start = [!p.$('radarPrev').disabled, !p.$('radarNext').disabled];
      for (const [name, id] of [['next', 'radarNext'], ['back', 'radarPrev']]) {
        p.$(id).focus(); let n = 0;
        while (await p.press(id) && ++n < 20);
        out[name] = p.seeks.splice(0); (out.focus ||= []).push(document.activeElement === p.$('radarStage'));
      }
      return out;
    };
    const last = open(frames); await last.at(20.4); await last.enlarge('R1');
    return { all: await walk(frames), received: await walk(frames, 'recv'), first: await walk(frames.slice(1, 3)), same: last.unit('R1').shown === frames[4] };
  },
  /** Recorders that write their times to the microsecond: each press goes one picture on, and that picture is shown. */
  async fraction() {
    const p = open([2.000457, 17.000457, 32.000457].map(second => picture('R1', second))), shown = () => Math.round((p.unit('R1').shown.time - T) * 1000) / 1e6, out = [];
    await p.at(3); await p.enlarge('R1'); out.push(shown());
    for (const id of ['radarNext', 'radarNext', 'radarPrev']) { await p.press(id); out.push(shown()); }
    return out;
  },
  /** Zoom and place stay from picture to picture, and the picture on show until the next one is read; another screen begins anew. */
  async zoom() {
    const p = open([...every('R1', 15), ...every('E1', 15)]), big = p.$('radarBig'), seen = () => [p.$('radarZoomFit').textContent, big.style.transform, big.hidden];
    await p.at(3); await p.enlarge('R1'); await p.press('radarZoomIn'); const before = seen();
    p.$('radarNext').click(); const during = [...seen(), p.unit('R1').shown.time === T + 2000]; await p.read();
    const after = [...seen(), p.unit('R1').shown.time === T + 17000]; await p.press('radarPrev'); const back = seen();
    await p.pick(0);
    return { before, during, after, back, other: seen() };
  },
  /** The time of the picture and how far playback is past it. */
  async time() {
    const frames = [picture('R1', 8.25), picture('R1', 30, { placeholder: true })], ecdis = [picture('E1', 2, { noTime: true, charts: [{ id: 'XX1', edition: '3', update: '1' }] })], out = {};
    for (const locale of ['zh-TW', 'en', 'ja', 'zh-CN']) {
      const p = open(frames, { locale }); await p.at(24.25); await p.enlarge('R1');
      out[locale] = [p.full('radarBigCap'), p.short('radarState_R1')];
    }
    const p = open(frames), say = async (second) => { await p.at(second); return [p.full('radarState_R1'), p.short('radarState_R1')]; };
    out.on = await say(8.25); out.bold = /<b class="rs-time">07:00:08</.test(p.$('radarState_R1').innerHTML); out.tip = /^<span title="([^"]*)"/.exec(p.$('radarState_R1').innerHTML)[1];
    p.$('radarClock').value = 'recv'; p.$('radarClock').onchange(); out.received = await say(24);
    out.none = await say(45); const e = open(ecdis); await e.at(40); out.charts = [e.full('radarState_E1'), e.short('radarState_E1')];
    return out;
  },
  /** The screens in the bar: none to choose from one, buttons for up to three, a menu for more. */
  async screens() {
    const of = async (...names) => { const p = open(names.flatMap(n => every(n, 15))); await p.at(5); await p.enlarge(names[0]); return p; };
    const one = await of('R1'), three = await of('E1', 'R1', 'R2'), four = await of('E1', 'E2', 'R1', 'R2'), seen = [three.screens()];
    await three.pick(2); seen.push(three.screens(), three.full('radarBigCap').slice(0, 7)); await four.pick(3);
    return { hidden: [one, three, four].map(p => p.$('radarSwitch').hidden), seen, four: [four.screens(), four.full('radarBigCap').slice(0, 7)], moved: three.seeks.length };
  },
  /** Going through the screens in the enlarged view, and a tab opened below, leave the panel as it was. */
  async panel() {
    const p = open(['E1', 'E2', 'R1', 'R2'].flatMap(n => every(n, 15))); await p.at(5);
    const seen = [p.panel()]; await p.enlarge('E1');
    for (const k of [1, 2, 3, 0]) await p.pick(k);
    p.$('radarDialog').close(); await p.read(); seen.push(p.panel()); p.size(640, 90); await p.at(6); seen.push(p.panel());
    return { seen, read: p.view.units.map(u => !u.img.hidden) };
  },
  /** After saving, the name of the file stands on that picture for some seconds. */
  async saved() {
    const p = open([...every('R1', 15), ...every('E1', 15)]), said = () => [p.unit('R1').saved.textContent, p.unit('E1').saved.textContent, p.$('radarSaved').textContent];
    const save = async (member) => { p.$('radarGrid').onclick({ target: { closest: s => s === '[data-save]' ? { closest: () => ({ dataset: { member } }) } : null } }); await p.read(); };
    await p.at(3); await save('E1'); const panel = said(), later = p.timers.at(-1);
    await p.enlarge('R1'); await p.press('radarSave'); const large = said(); later[0](); const gone = said(); p.timers.at(-1)[0]();
    return { files: p.files, panel, large, gone, end: said(), seconds: later[1] / 1000, role: p.unit('E1').saved.attrs.role };
  },
  /** A picture the browser cannot decode, one that cannot be read, and the good one after them. */
  async damaged() {
    const p = open(every('R1', 15)), img = p.unit('R1').img, good = img.decode, seen = [];
    for (const [second, name, message] of [[3, 'EncodingError', 'The source image cannot be decoded.'], [18, 'NotFoundError', 'gone']]) {
      img.decode = async () => { throw Object.assign(new Error(message), { name }); };
      await p.at(second); seen.push([p.full('radarState_R1'), img.hidden]);
    }
    img.decode = good; await p.at(33);
    return [...seen, img.hidden];
  },
  /** Paused in the enlarged view, the next and the previous picture are read before a button is pressed; not in the panel, and while playing only the next. */
  async ahead() {
    const p = open(every('R1', 5).map((f, i) => ({ ...f, path: f.path + i }))), read = () => p.asked.splice(0);
    await p.at(23); const panel = read(); await p.enlarge('R1'); const enlarged = read();
    await p.press('radarNext'); const next = [p.unit('R1').shown.time === T + 27000, ...read()]; await p.press('radarPrev'); const back = read();
    p.$('radarDialog').close(); await p.read(); await p.at(3); const closed = read();
    p.au.paused = false; await p.at(43); const playing = read();
    return { panel, enlarged, next, back, closed, playing };
  },
  /** While nobody sees the page the browser decodes no picture: the pictures still go on with the recording. One that is seen waits for the decoding. */
  async unseen() {
    const p = open(every('R1', 5)), { img } = p.unit('R1'), out = {}, shown = () => (p.unit('R1').shown.time - T) / 1000;
    await p.at(3); p.au.paused = false; img.complete = true; img.decode = () => new Promise(() => {});
    for (const [name, hidden] of [['seen', false], ['unseen', true]]) {
      document.hidden = hidden; out[name] = [];
      for (const second of [8, 13, 18]) { await p.at(second); for (const f of [...p.looks]) f(); await p.read(); out[name].push(shown()); }
    }
    return { ...out, looks: p.looks.size };
  },
  /** A video waits for the pictures of 2 s and 7 s while the page goes on: what only the page wanted is given up, those two are not. */
  async forVideo() {
    const waiting = [], gone = [], second = f => (f.time - T) / 1000;
    const hldb = { screenImage: (f, hash, decode, signal) => new Promise((done, failed) => { waiting.push(done); signal.addEventListener('abort', () => { gone.push(second(f)); failed(signal.reason); }); }) };
    const p = open(every('R1', 5).map((f, i) => ({ ...f, vendor: 'hldb', picture: i })), { hldb });
    await p.at(3);
    const film = p.unit('R1').frames.slice(0, 2).map(f => p.view.blob(f).then(() => 'read', () => 'given up'));
    await p.at(13); await p.at(43);
    for (const done of waiting) done(new Blob(['x']));
    return { film: await Promise.all(film), gone };
  },
  /** Measuring in a picture that is zoomed in: clicks whose hand moves by so many pixels, the points they set, and whether the picture was dragged. */
  async handMoves() {
    let points = 0;
    const p = open(every('R1', 15), { measure: { ...M, onScreen: deps => ({ ...M.onScreen(deps), on: () => true, draw() {}, click() { points++; } }) } }), stage = p.$('radarStage'), big = p.$('radarBig');
    stage.setPointerCapture = () => {};
    await p.at(3); await p.enlarge('R1'); await p.press('radarZoomIn');
    return [0, 1, 2, 20].map(by => {
      const before = big.style.transform, at = x => ({ button: 0, pointerId: 1, clientX: 300 + x, clientY: 200, preventDefault() {} });
      points = 0; stage.onpointerdown(at(0)); stage.onpointermove(at(by)); stage.onlostpointercapture(); stage.onclick(at(by));
      return [by, points, big.style.transform !== before];
    });
  },
  /** The charts in use, in the tab of what was read (view_streams.js): a radar, an ECDIS on show, one whose screen is not recorded, and an input whose text was not understood. */
  chartsInUse() {
    const Streams = new Function('VDRViewUtil', fs.readFileSync(SRC + '/view_streams.js', 'utf8') + '\nreturn VDRStreamsView;')(U), els = {}, sought = [];
    const chart = (id, edition, update) => ({ id, edition, update }), a = chart('SY400001', '8', '4'), b = chart('SY400002', '3', ''), at = (input, second, ...charts) => ({ input, time: T + second * 1000, charts });
    // Every block has what was received last: the same again and again.
    // More than the period was read: of what lies outside it, the list says what was in use as the period began and no more.
    const charts = [at(0, 15), at(4, -900, b), at(4, -20, a), at(5, 10, a), at(0, 30), at(4, -20, a), at(5, 10, a), at(4, 30, a, b), at(5, 45), at(4, 59.999, a), at(5, 60, b), at(4, 200, b),
      at(6, -600, a), at(6, -300), at(6, 90, a)];
    const S = { cls: { furuno: { members: { attachedinfo0: 2, attachedinfo4: 4, attachedinfo5: 4, attachedinfo6: 4, attachedinfo7: 4, radar0_0: 4, radar1_4: 4 } } }, extras: { radar: [], alarms: [], errors: [], charts }, logSources: [],
      streams: { nmea: [], blocks: 4, scope: [T, T + 60000], config: { nmea: [], digital: [], analog: [], image: [], screens: [{ id: 5, name: 'E1', equipment: 'SYNTHETIC <A>' }] } } };
    const draw = locale => {
      I.setLocale(locale);
      Streams.create({ $: id => els[id] ||= new El(), tr: (key, params) => I.t('appui.' + key, params), esc: U.esc, html: (id, f) => { els[id].innerHTML = f(); }, fmtDT: ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' '), infoNote: () => '',
        S, CHS: {}, nav: {}, reviewStart: () => T, reviewEnd: () => T + 60000, seekReport: t => sought.push(t - T), screenFrameInfo: new Map() }).renderStreams();
      const html = els.streamList.innerHTML, from = html.indexOf('<h3>' + I.t('appui.streams.charts')), list = html.slice(from, html.indexOf('<h3>' + I.t('appui.streams.members')));
      return { list: from < 0 ? null : list.replace(/<button[^>]*data-jump="(\d+)">/g, (_, t) => '[' + (t - T) / 1000 + '] ').replace(/<\/(h3|p|summary|li)>/g, '\n').replace(/<[^>]*>/g, '').trim().split('\n'),
        members: [...html.matchAll(/<li>(attachedinfo\d.*?)<\/li>/g)].map(m => m[1].replace(/<[^>]*>/g, '')) };
    };
    const zh = draw('zh-TW'), en = draw('en');
    els.streamList.onclick({ target: { closest: () => ({ dataset: { jump: String(T + 45000) } }) } });
    S.extras.charts = [at(0, 15), at(0, 30)];
    return { zh, en, sought, none: draw('zh-TW') };
  },
  /** The pictures of one file: read and checked once, each decoder job with its own bytes, no more than four files kept, a failure not kept, and no hash for nobody. */
  async sameFile() {
    const H = require(SRC + '/hldb.js'), hash = async b => { hashed++; return digest(b); }, out = {};
    const { createHash } = require('node:crypto'), digest = b => createHash('sha256').update(new Uint8Array(b)).digest('hex');
    let hashed = 0;
    const make = (name) => {
      const bytes = hlv(name.charCodeAt(0)), file = { reads: 0, fail: 0, gate: null, async arrayBuffer() { this.reads++; if (this.fail-- > 0) throw new Error('unreadable'); await this.gate; return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length); } };
      return { file, frames: H.parseScreen(bytes, name, null).map(f => ({ ...f, file, path: name, sha256: digest(bytes) })), sum: digest(bytes) };
    };
    const decode = async job => { const own = structuredClone(job.buffer, { transfer: [job.buffer] }); return Buffer.from(digest(own) + job.picture); };
    const show = async (f, signal) => { try { return await (await H.screenImage(f, hash, decode, signal)).text(); } catch (e) { return e.i18nKey || e.message; } };
    const a = make('a'), seen = [];
    for (const f of a.frames) seen.push(await show(f) === a.sum + f.picture);
    out.once = [seen, a.file.reads, hashed];
    out.wrong = await show({ ...a.frames[0], sha256: '0'.repeat(64) });
    const many = ['b', 'c', 'd', 'e', 'f'].map(make); hashed = 0;
    for (const m of many) await show(m.frames[0]);
    for (const m of [...many].reverse()) await show(m.frames[1]);
    out.four = [many.map(m => m.file.reads), hashed];
    const g = make('g'); g.file.fail = 1; out.failure = [await show(g.frames[0]), await show(g.frames[0]) === g.sum + '0', g.file.reads];
    // Dragging: the reads for places passed are still under way. In the same file one of them serves the last place; in a file passed nothing is hashed.
    const open = {}, wait = new Promise(done => { open.now = done; }), h = make('h'), i = make('i'); h.file.gate = i.file.gate = wait; hashed = 0;
    const passed = [new AbortController(), new AbortController()], all = [show(i.frames[0], passed[0].signal), show(h.frames[0], passed[1].signal), show(h.frames[2])];
    passed.forEach(c => c.abort(new Error('passed'))); open.now();
    const got = await Promise.all(all);
    out.drag = [got[0], got[1], got[2] === h.sum + '2', h.file.reads, i.file.reads, hashed];
    return out;
  },
  /** Two large files of one display: the one in use has its restart points, the other gives up its own for them, and their room stays the same. */
  points() {
    const W = require(SRC + '/hlv_worker.js'), H264 = require(SRC + '/h264.js'), make = require(SRC + '/../bench/h264_fixture.cjs'), out = [];
    const files = [1, 2].map(unit => { const rows = make(1280, 1024, 12, unit), nals = []; let at = 0; for (const n of rows) { nals.push([at, n.length]); at += n.length; } return { key: 'file' + unit, sha256: String(unit), buffer: Uint8Array.from(Buffer.concat(rows)).buffer, nals, sessionLimit: 2 }; });
    let decoded = 0;
    const counting = { createWorkerDecoder() { const d = H264.createWorkerDecoder(); return { ...d, decodeNal(...args) { decoded++; return d.decodeNal(...args); } }; } };
    const sums = [];
    for (const k of [0, 1, 0]) {
      const show = picture => { const p = W.decodePicture({ ...files[k], picture }, counting, true); return require('node:crypto').createHash('md5').update(p.y).update(p.cb).update(p.cr).digest('hex'); };
      sums[k] ||= []; for (let i = 0; i < 12; i++) { const sum = show(i); sums[k][i] ??= sum; if (sums[k][i] !== sum) return 'other picture'; }
      decoded = 0; const same = show(8) === sums[k][8];
      out.push([files.map(f => [...W.sessions.get(f.key)?.points.keys() || []]), decoded, same, [...W.sessions.values()].reduce((s, x) => s + x.pointBytes, 0) <= 24 * 1024 ** 2]);
    }
    return out;
  },
};
Promise.resolve(cases[process.argv[2]]()).then(r => process.stdout.write(JSON.stringify(r)));
