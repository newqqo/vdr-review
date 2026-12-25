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
function open(frames, { locale = 'zh-TW', size = [640, 220] } = {}) {
  const els = {}, $ = id => els[id] ||= new El(), bindings = new Map(), timers = [], resized = [], files = [];
  let now = T / 1000;
  I.setLocale(locale); document.activeElement = null;
  Object.assign($('radarGrid'), { clientWidth: size[0], clientHeight: size[1] }); $('radarClock').value = 'time';
  $('radarDialog').close = () => $('radarDialog').onclose();
  const given = { document, window: { addEventListener() {} }, VDRI18n: I, VDRMeasure: M, BUILD_INFO: { version: '0' }, VDRSecond: { show() {} }, VDR: { screenImage: async () => new Blob(['x']) }, setTimeout: (f, ms) => { timers.push([f, ms]); },
    VDRViewUtil: { ...U, patch: (el, html) => { el.innerHTML = html; }, download: name => { files.push(name); } }, ResizeObserver: class { constructor(f) { resized.push(f); } observe() {} } };
  const View = new Function(...Object.keys(given), fs.readFileSync(SRC + '/view_radar.js', 'utf8') + '\nreturn VDRRadarView;')(...Object.values(given));
  const seeks = [], view = View.create({ $, tr: (key, params) => I.t('appui.' + key, params), esc: s => String(s ?? ''), html: (id, draw) => { bindings.set(id, draw); $(id).innerHTML = draw(); }, errorText: String, uiError: String,
    fmtDT: ms => new Date(ms).toISOString().slice(0, ms % 1000 ? 23 : 19).replace('T', ' '), screenLabel: f => f.name, S: { extras: null, screens: { frames } }, NAME: 'case', tz: () => 0, tNow: () => now, saveExtra() {}, au: { paused: true }, htmlBindings: bindings,
    framesByMember: all => all.reduce((by, f) => by.set(f.member, [...by.get(f.member) || [], f]), new Map()), reviewStart: () => T, reviewEnd: () => T + 60000,
    seekReport: ms => { seeks.push((ms - T) / 1000); now = (Math.min(T + 60000, Math.max(T, ms)) + 0.0005) / 1000; } });
  // A picture is read in a few turns.
  const read = async () => { for (let i = 0; i < 9; i++) await null; await new Promise(setImmediate); }, at = async (second) => { now = T / 1000 + second; view.tick(now); await read(); };
  const plain = html => html.replace(/<br>/g, ' / ').replace(/<[^>]*>/g, '');
  resized.forEach(f => f());
  return { $, view, seeks, files, timers, at, read, unit: member => view.units.find(u => u.member === member),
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
const every = (member, step, more) => Array.from({ length: Math.floor(60 / step) }, (_, i) => picture(member, 2 + i * step, more));

const cases = {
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
};
cases[process.argv[2]]().then(r => process.stdout.write(JSON.stringify(r)));
