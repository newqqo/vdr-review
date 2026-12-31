'use strict';
process.env.TZ = 'Asia/Taipei'; // the page shows times in the zone of the computer until another is chosen
// From choosing a folder to the main screen: every module of the page, app.js included, on a stand-in page without a
// browser. node load_cases.cjs <case> [folder]. All recordings are synthetic.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src');
const G726 = require(SRC + '/g726.js'), DSP = require(SRC + '/dsp.js');
const MODULES = /MAIN_MODULES = \(([\s\S]*?"app\.js")\)/.exec(fs.readFileSync(SRC + '/../build.py', 'utf8'))[1].match(/(?<=")\w+\.js(?=")/g);
const wait = ms => new Promise(done => setTimeout(done, ms));

// ---------- the stand-in page ----------
/** Accepts any call and any property: the map library, a canvas context and the like. */
function anything() {
  const own = {};
  return new Proxy(function () {}, {
    get: (_, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : k === Symbol.iterator ? function* () {} : k in own ? own[k] : k === 'length' ? 0 : own[k] = anything(),
    set: (_, k, v) => { own[k] = v; return true; }, apply: () => anything(), construct: () => anything(),
  });
}
/** Stands in for the map library as anything() does and keeps each text it is given to show, with the line of the source that gave it. To the library such a text is markup. */
function mapLibrary(given) {
  const shows = { bindTooltip: a => a[0], setTooltipContent: a => a[0], bindPopup: a => a[0], setPopupContent: a => a[0], setContent: a => a[0], addOverlay: a => a[1], addBaseLayer: a => a[1], addAttribution: a => a[0], setPrefix: a => a[0],
    divIcon: a => a[0].html, tileLayer: a => a[1].attribution, layers: a => a.slice(0, 2).flatMap(o => Object.keys(o)) };
  const make = name => {
    const own = {};
    return new Proxy(function () {}, {
      get: (_, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : k === Symbol.iterator ? function* () {} : k in own ? own[k] : k === 'length' ? 0 : own[k] = make(k),
      set: (_, k, v) => { own[k] = v; return true; }, construct: () => make(''),
      apply: (_, self, args) => {
        if (Object.hasOwn(shows, name)) given.push({ line: +(/view_map\.js:(\d+)/.exec(new Error().stack)?.[1] ?? 0), name, text: shows[name](args) });
        if (name === 'on' && typeof args[1] === 'function') (given.on ||= []).push(args);
        return name === 'getTooltip' ? { getElement: () => null, getContent: () => '' } : make('');
      },
    });
  };
  const library = make(''), box = { getNorth: () => 2, getSouth: () => 0, getEast: () => 3, getWest: () => 1, pad: () => box, contains: () => true };
  library.map = () => { const map = Object.assign(make('map'), { getBounds: () => box, getSize: () => ({ x: 800, y: 600 }), latLngToContainerPoint: () => ({ x: 400, y: 300 }), latLngToLayerPoint: () => ({ x: 400, y: 300, equals: () => false }), getZoom: () => 12, getCenter: () => ({ lat: 1, lng: 2 }), setView: () => map }); return map; };
  return library;
}
const plain = html => String(html).replace(/<br>/g, '\n').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function node(tag) {
  const listeners = {}, found = {}, classes = new Set(), attrs = {}, own = [];
  let html = '';
  const n = {
    tag, value: '', textContent: '', hidden: false, disabled: false, checked: false, title: '', dataset: {}, files: [], own, attrs, isConnected: true,
    clientWidth: 0, clientHeight: 0, offsetHeight: 0, scrollTop: 0, style: { setProperty() {} },
    classList: { add: (...c) => c.forEach(x => classes.add(x)), remove: (...c) => c.forEach(x => classes.delete(x)), contains: c => classes.has(c),
      toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; } },
    get innerHTML() { return html; }, set innerHTML(v) { html = String(v); n.textContent = plain(v); own.length = 0; },
    get children() { return own; }, get childNodes() { return own; }, get parentElement() { return found['..'] ||= node('parent'); }, get parentNode() { return n.parentElement; },
    get firstElementChild() { return own[0] || (found.first ||= node('first')); }, get lastElementChild() { return own.at(-1) || (found.last ||= node('last')); }, get nextElementSibling() { return found.next ||= node('next'); },
    get options() { return new Proxy(own, { get: (t, k) => typeof k === 'string' && /^\d+$/.test(k) ? t[k] ||= node('option') : t[k] }); },
    get selectedOptions() { return own.filter(x => x.value === n.value).slice(0, 1); },
    setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; }, getAttribute: k => attrs[k] ?? null, hasAttribute: k => k in attrs,
    addEventListener: (type, f) => (listeners[type] ||= []).push(f), dispatchEvent: e => { for (const f of listeners[e.type] || []) f(e); return true; },
    querySelector: q => found[q] ||= node(q), querySelectorAll: () => [], closest: q => found['^' + q] ||= node(q), contains: () => false, matches: () => false, getContext: anything,
    appendChild: c => { own.push(c); if (own.length === 1 && !n.value) n.value = c.value; return c; }, append: (...c) => c.forEach(n.appendChild), add: c => n.appendChild(c),
    replaceChildren: (...c) => { own.length = 0; own.push(...c); }, cloneNode: () => node(tag), getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }), getClientRects: () => [],
    load: () => { if (n.src) setTimeout(() => n.dispatchEvent({ type: 'loadedmetadata' }), 0); }, play: async () => {}, addTextTrack: () => ({}), reportValidity: () => true, canPlayType: () => '',
  };
  for (const name of 'removeEventListener,prepend,insertBefore,remove,focus,blur,insertAdjacentHTML,insertAdjacentElement,setCustomValidity,pause,select,setSelectionRange,scrollIntoView,showModal,close,removeChild,after,before,replaceWith,toggleAttribute'.split(',')) n[name] = () => {};
  return n;
}
/** The audio worker: decodes G.726 as the real one does. */
class AudioWorker {
  postMessage(job) {
    queueMicrotask(() => {
      if (!job.parts || job.codec) { this.onerror?.({ message: 'no worker here', preventDefault() {} }); return; }
      const pcm = G726.decode(new Uint8Array(job.parts[0].payload), 3);
      this.onmessage({ data: { type: 'done', id: job.id, pcm: pcm.buffer, env: DSP.envelope(pcm, job.rate).buffer } });
    });
  }
  terminate() {}
}
/** The folders and indexes a browser remembers between visits, in memory. */
function remembered() {
  const stores = { folders: new Map(), indexes: new Map() }, copy = (s, v) => s === 'indexes' ? structuredClone(v) : v;   // as the browser's database does; only that can copy the handle of a folder
  return { all: async s => [...stores[s].values()].map(v => copy(s, v)), get: async (s, k) => copy(s, stores[s].get(k)), put: async (s, v) => { stores[s].set(v.id ?? v.key, copy(s, v)); }, delete: async (s, k) => { stores[s].delete(k); }, clear: async s => { stores[s].clear(); } };
}
/** A folder as the browser hands it over, with the permission to read it. @param {MemFile[]} files */
function folder(files) {
  const dir = name => ({ kind: 'directory', name, inside: new Map(), queryPermission: async () => 'granted', async *entries() { yield* this.inside; } }), top = dir('EXPORT');
  for (const file of files) {
    let at = top; for (const part of file.webkitRelativePath.split('/').slice(1, -1)) { if (!at.inside.has(part)) at.inside.set(part, dir(part)); at = at.inside.get(part); }
    at.inside.set(file.name, { kind: 'file', name: file.name, getFile: async () => file });
  }
  return top;
}
/** Opens the page. With `blocked`, the browser refuses its storage, as it does when site data is blocked; `saved` and `local` are what earlier visits left in it. */
function open({ blocked = false, saved = new Map(), local = null, library = anything() } = {}) {
  const nodes = {}, hook = { on: {} }, $ = id => nodes[id] ||= node(id);
  const observer = class { observe() {} unobserve() {} disconnect() {} };
  const page = {
    console: { log() {}, warn() {}, info() {}, error: e => { hook.logged = e; } }, performance, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, queueMicrotask, structuredClone, crypto: globalThis.crypto,
    Blob, File, Response, TextDecoder, TextEncoder, DecompressionStream, CompressionStream, ReadableStream, WritableStream, AbortController, MessageChannel, Intl, atob, btoa,
    ArrayBuffer, Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, BigInt64Array, BigUint64Array, DataView,
    URL: Object.assign(function (...a) { return new URL(...a); }, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }), Worker: AudioWorker, MutationObserver: observer, ResizeObserver: observer, IntersectionObserver: observer,
    HTMLElement: class {}, Element: class {}, Node: class {}, Image: class {}, Path2D: class {}, FileReader: class {}, Event: class { constructor(type) { this.type = type; } }, CustomEvent: class { constructor(type) { this.type = type; } },
    EventTarget: class { on = {}; addEventListener(type, f) { (this.on[type] ||= []).push(f); } removeEventListener() {} dispatchEvent(e) { for (const f of this.on[e.type] || []) f(e); } },
    Option: function (text, value) { return Object.assign(node('option'), { textContent: text, value }); },
    document: { title: '', activeElement: null, body: node('body'), head: node('head'), documentElement: node('html'), getElementById: $,
      createElement: tag => tag === 'tr' ? Object.assign(node(tag), { cells: Array.from({ length: 20 }, () => Object.assign(node('td'), { firstChild: node('button') })) }) : node(tag), createElementNS: (_, t) => node(t), createTextNode: t => ({ textContent: t }), createDocumentFragment: () => node('fragment'),
      querySelector: q => $('?' + q), querySelectorAll: () => [], addEventListener(type, f) { if (type === 'drop') hook.drop = f; }, removeEventListener() {} },
    localStorage: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => { if (!hook.gone) saved.set(k, String(v)); }, removeItem: k => { if (!hook.gone) saved.delete(k); }, key: i => [...saved.keys()][i] ?? null, get length() { return saved.size; } },
    navigator: { languages: ['zh-TW'], language: 'zh-TW', hardwareConcurrency: 4 }, location: { reload() {}, href: 'file:///x', protocol: 'file:', search: '', hash: '' }, history: { replaceState() {} }, screen: {}, devicePixelRatio: 1, innerWidth: 1200, innerHeight: 900,
    confirm: () => true, alert() {}, open: () => null, requestAnimationFrame: f => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, requestIdleCallback: f => setTimeout(f, 0), scheduler: { yield: async () => {} }, addEventListener: (type, f) => (hook.on[type] ||= []).push(f), removeEventListener() {}, dispatchEvent: () => true,
    matchMedia: () => ({ matches: false, addEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => '' }), getSelection: () => null, CSS: { escape: String, supports: () => false }, L: library,
    MANUAL: { zh: '', en: '' }, BUILD_INFO: { version: '0.0.0', commit: 'test', built_at: '2030-01-01T00:00:00Z' }, UPDATE_MANIFEST: null, WORKER_SRC: '', HLV_WORKER_SRC: '', INTEGRITY_WORKER_SRC: '', hook,
  };
  page.window = page.self = page.globalThis = page.top = page.parent = page;
  $('targetList').ownerDocument = page.document;
  if (local) Object.assign(page, { VDR_LOCAL_TEST_BACKEND: local, showDirectoryPicker: async () => null });
  if (blocked) Object.defineProperty(page, 'localStorage', { get() { throw Object.assign(new Error('Access is denied for this document.'), { name: 'SecurityError' }); } });
  $('tz').value = '8'; $('span').value = '30'; $('basemap').value = 'blank'; $('loadpane').hidden = false; $('mainpane').hidden = true; $('loadcancel').hidden = true;
  vm.createContext(page);
  for (const name of MODULES) {
    let source = fs.readFileSync(SRC + '/' + name, 'utf8');
    if (name === 'app.js') source = source.replace('const S = {', 'const S = hook.S = {');
    vm.runInContext(source, page, { filename: name });
  }
  const summary = $('dirsum'), stored = () => local && page.VDRLocal.listFolders().catch(() => {});   // the page keeps one thing after the other: once this is answered, all it was told before is kept
  return {
    $, page, saved, hook, S: hook.S,
    said: id => $(id).hidden || $(id).parentHidden ? '' : $(id).textContent,
    async pick(files) {
      summary.attrs['aria-busy'] = 'true';
      $('fdir').onchange({ target: { files } });
      while ('aria-busy' in summary.attrs) await wait(2);
      await stored();
      return summary.textContent;
    },
    /** Chooses a folder in the window of the browser or, without one, opens the folder used last by its button. */
    async choose(handle) {
      summary.attrs['aria-busy'] = 'true'; page.showDirectoryPicker = async () => handle;
      if (handle) $('fdirBtn').onclick(); else $('recentFolders').dispatchEvent({ type: 'click', target: { closest: q => q === '[data-recent]' ? { dataset: { recent: '0' } } : null } });
      while ('aria-busy' in summary.attrs) await wait(2);
      await stored();
      return summary.textContent;
    },
    async load(from, to) {
      if (from) { $('evt').value = ''; $('wstart').value = '2030-01-01 ' + from; $('wend').value = '2030-01-01 ' + to; }
      await $('loadbtn').onclick(); await stored();
      return $('loadmsg').textContent;
    },
  };
}

/** The video export on this page, with ten seconds of an invented recording and encoders that only count. `on` hears of every stage; the rest stands in for what the page hands in. */
function studio(p, { on = () => {}, ...more } = {}) {
  const g = p.page, nodes = {}, $ = id => nodes[id] ||= { disabled: false, hidden: id === 'exportCancel', value: 'vdr' }, frames = [], held = { encoders: 0, sounds: 0, frames: 0, pictures: 0 }, out = { $, frames, held, osel: { value: 'VESSEL-A' }, sources: /** @type {any[]} */ ([]), sound: /** @type {any} */ (null) };
  let now = [];
  const counted = (name, begun = () => {}) => class { constructor() { held[name]++; begun(); } close() { held[name]--; } };
  const encoder = end => class { constructor() { this.encodeQueueSize = 0; this.state = 'configured'; held.encoders++; } configure() {} addEventListener() {} async flush() { on(end); } encode() {} close() { this.state = 'closed'; held.encoders--; } static async isConfigSupported() { return { supported: true }; } };
  Object.assign(g, { AudioEncoder: encoder('soundEnd'), VideoEncoder: encoder('pictureEnd'), AudioData: counted('sounds', () => on('sound')), VideoFrame: counted('frames', () => { frames.push(now); on('picture'); }),
    createImageBitmap: async () => Object.assign(new (counted('pictures'))(), { width: 640, height: 512 }),
    OfflineAudioContext: class { async decodeAudioData() { on('decoding'); const sound = { numberOfChannels: 1, length: 48000, getChannelData: () => new Float32Array(48000) }; out.sound = new WeakRef(sound); return sound; } } });
  const ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? s => ({ width: String(s).length * 8 }) : k === 'fillText' ? s => now.push([String(s), o.fillStyle]) : k === 'fillRect' ? (x, y, w, h) => { if (!x && !y && h > 200) now = []; } : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  const make = g.document.createElement; g.document.createElement = tag => tag === 'canvas' ? { getContext: () => ctx } : make(tag);
  vm.runInContext('VDRMp4', g).write = () => [new Uint8Array(1)]; vm.runInContext('VDR', g).navSampleAt = () => null; vm.runInContext('VDRProject', g).yieldTask = () => wait(0);
  const at = T / 1000, I = g.VDRI18n, tr = (k, v) => I.t('appui.' + k, v), row = (mmsi, bearing) => ({ mmsi, name: mmsi, range: 1, bearing, cog: 0, sog: 5 });
  vm.runInContext('VDRExportVideo', g).create({ $, tr, esc: String, html() {}, text() {}, errorText: String, uiError: k => Object.assign(new Error(k), { uiKey: k }), fmtDT: ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' '), chLabel: c => c, screenLabel: () => '', DUR: 60, NAME: 'SYNTHETIC',
    timeAt: x => at + x, tz: () => 0, editor: () => ({ state: () => ({}) }), queryMs: t => t * 1000, au: { mix: { sides: {}, extra: [] }, pause() {} }, store: { readRange: async () => { on('reading'); return { pcm: new Int16Array(8000), rate: 8000, unread: [], qa: { bad: [] } }; } },
    radar: { units: [], clock: { value: 'time' } }, nav: {}, ownReports: [...Array(70).keys()].map(k => ({ t: T + k * 1000, lat: 10, lon: 120, sog: 5, cog: 0 })), ownAge: 60000, osel: out.osel, targetRows: (t, source) => { out.sources.push(source); return [row('VESSEL-A', 40), row('VESSEL-B', 220)]; },
    shipItems: t => [['x', tr('exportReady'), String(Math.floor(t))]], range: { seconds: () => [0, 10], channels: () => ['A1'] }, downloadArchive() {}, downloaded() {}, ...more });
  return out;
}

/** The page is left. What it still has under way reaches the browser no more, as when a tab is closed. */
function leave(p) { for (const f of p.hook.on.pagehide) f({}); p.hook.gone = true; }

// ---------- synthetic recordings ----------
const T = Date.UTC(2030, 0, 1), MIN = 60000;   // 08:00 on the page (UTC+8)
class MemFile {
  constructor(rel, bytes) { this.webkitRelativePath = rel; this.name = rel.split('/').pop(); this.bytes = bytes; this.size = bytes.length; this.lastModified = T; }
  async arrayBuffer() {
    await this.delay?.();
    if (this.size && this.lost?.()) throw Object.assign(new Error('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.'), { name: 'NotReadableError' });
    return this.bytes.buffer.slice(this.bytes.byteOffset, this.bytes.byteOffset + this.bytes.length);
  }
  slice(from, to) { const part = new MemFile(this.webkitRelativePath, this.bytes.subarray(from, to)); part.delay = this.delay; part.lost = this.lost; return part; }
}
const cut = (file, bytes) => new MemFile(file.webkitRelativePath, file.bytes.slice(0, bytes));
const digits = ms => new Date(ms).toISOString().replace(/\D/g, ''), stamp = ms => digits(ms).slice(0, 14);
/** JCY-1800: one G.726 file a minute, Audio/YYYYMMDDhh00/A1mmss00.dat. */
function g726(ch, ms) {
  const rate = ch[0] === 'A' ? 14000 : 8000, n = rate * 60 * 3 / 8 + 34, b = Buffer.alloc(n), t = stamp(ms);
  for (let i = 32; i < n - 2; i++) b[i] = i * 37 + ms / 1000;
  b.write('VoyageDtRec ', 'latin1'); b.writeUInt32BE(n - 32, 26); b.write('\r\n', 30); b.write('\r\n', n - 2);
  return new MemFile('EXPORT/Audio/' + t.slice(0, 10) + '00/' + ch + t.slice(10) + '00.dat', new Uint8Array(b));
}
const nmea = body => (body.startsWith('AIVD') ? '!' : '$') + body + '*' + [...body].reduce((a, c) => a ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0') + '\r\n';
/** An AIS message in one sentence, from its bits: `bits(value, width)` and `six(text, characters)`. */
const bits = (value, width) => (BigInt(value) & ((1n << BigInt(width)) - 1n)).toString(2).padStart(width, '0');
const six = (text, n) => [...text.padEnd(n, '@')].map(c => bits(c.charCodeAt(0) % 64, 6)).join('');
const heard = (body, kind = 'VDM') => 'AI' + kind + ',1,1,,A,' + (body + '0'.repeat((6 - body.length % 6) % 6)).match(/.{6}/g).map(b => String.fromCharCode(parseInt(b, 2) + (parseInt(b, 2) < 40 ? 48 : 56))).join('') + ',' + (6 - body.length % 6) % 6;
const voyage = (mmsi, name) => heard(bits(5, 6) + '00' + bits(mmsi, 30) + bits(0, 74) + six(name, 20) + bits(0, 192));
const place = (lat, lon) => bits(Math.round(lon * 600000), 28) + bits(Math.round(lat * 600000), 27);
const sails = (mmsi, lat, lon, kind) => heard(bits(1, 6) + '00' + bits(mmsi, 30) + bits(0, 12) + bits(50, 10) + '1' + place(lat, lon) + bits(900, 12) + bits(90, 9) + bits(0, 6) + bits(0, 25), kind);
function g726log(ms, bodies = ['GPZDA,000000.00,01,01,2030,00,00']) {
  const parts = bodies.flatMap((body, k) => [Buffer.from([255, 255, k % 60, 0, 0, 1]), Buffer.from(nmea(body), 'latin1')]), t = stamp(ms);
  return new MemFile('EXPORT/Log/' + t.slice(0, 10) + '00/L0' + t.slice(10) + '00.log', new Uint8Array(Buffer.concat(parts)));
}
/** JCY-1900: one AAC record a minute, Internal_Storage/audio/YYYYMMDDhhmm/A1_mmss.dat, its time to the hundredth. The frames are valid, their payload is no sound. */
function aac(ch, ms) {
  const rate = ch[0] === 'A' ? 16000 : 8000, size = 40, frame = Buffer.alloc(size, 0x21), t = digits(ms).slice(0, 16);
  Buffer.from([0xff, 0xf1, 1 << 6 | (rate === 16000 ? 8 : 11) << 2, 1 << 6 | size >> 11, size >> 3 & 255, (size & 7) << 5 | 31, 0xfc]).copy(frame);
  const payload = Buffer.concat(Array(Math.ceil(rate * 60 / 1024) + 1).fill(frame)), n = payload.length + 80, b = Buffer.alloc(n);
  b.write('VoyageDtRec ' + t, 'latin1'); b.writeUInt32BE(0x0d0affff, 42); b[46] = ch[0] === 'A' ? 1 : 2; b.writeUInt32BE(n - 80, 48); b.write(t + ch, 52, 'latin1');
  payload.copy(b, 72); b.write('\r\n', n - 6); b.write('\r\n', n - 2);
  return new MemFile('EXPORT/Internal_Storage/audio/' + t.slice(0, 12) + '/' + ch + '_' + t.slice(10, 14) + '.dat', new Uint8Array(b));
}
/** JCY-1900: one stamped log a minute, Internal_Storage/log/YYYYMMDDhhmm/L_mmss00.log. */
function stampedLog(ms, bodies) {
  const parts = bodies.flatMap((body, k) => { const s = Buffer.from(nmea(body), 'latin1'), head = Buffer.alloc(32); head.writeUInt32BE(0xffff0100, 0); head.writeUInt32BE(s.length, 4); head.write(stamp(ms + k * 1000) + '00', 8, 'latin1'); head[25] = 1; return [head, s, Buffer.from([0, 0, 13, 10])]; });
  const body = Buffer.concat(parts), head = Buffer.alloc(44), t = stamp(ms);
  head.write('VoyageDtRec ' + t + '00', 'latin1'); head[28] = 1; head.writeUInt32BE(body.length, 32); head.write('\r\n', 42);
  return new MemFile('EXPORT/Internal_Storage/log/' + t.slice(0, 12) + '/L_' + t.slice(10) + '00.log', new Uint8Array(Buffer.concat([head, body, Buffer.from([0, 0, 13, 10])])));
}
/** JCY-1900: the picture of an ECDIS with the charts in use, Internal_Storage/visual/YYYYMMDDhhmm/E1_mmss00_E.dat. */
function ecdis(ms) {
  const be = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, end = Buffer.from([0, 0, 13, 10]), t = digits(ms), png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), be(8), be(6), be(ms / 1000 >>> 0), Buffer.alloc(8)]);
  const texts = ['image/png\0VDRI/1.0\r\nSource: SYN\r\nLocation: BRIDGE\r\n', 'identifier=VDRI\r\nchart.chart1=SY400001\r\nchart.chart1.edition=3\r\nchart.chart1.update=2\r\n'].map(s => Buffer.from(s, 'latin1'));
  const parts = [png, Buffer.concat([be(0), be(png.length), texts[0]]), texts[1]].flatMap((body, k) => [Buffer.from([255, 255, k + 1, 0]), be(body.length), Buffer.from(t.slice(0, 16) + 'E1\0\0', 'latin1'), body, end]);
  const head = Buffer.alloc(44); head.write('VoyageDtRec ' + t.slice(0, 16), 'latin1'); head[28] = 2; head[31] = 3; head.writeUInt32BE(Buffer.concat(parts).length, 32); head.write('\r\n', 42);
  return new MemFile('EXPORT/Internal_Storage/visual/' + t.slice(0, 12) + '/E1_' + t.slice(10, 14) + '00_E.dat', new Uint8Array(Buffer.concat([head, ...parts, end])));
}
/** One folder a minute with a .itu file (G.722.1 frames of invented bits); the blocks from `lost[0]` up to `lost[1]` are none. */
function itu(ms, lost = [0, 0]) {
  const n = 3000, b = Buffer.alloc(44 + n * 86, 0x5a), t = new Date(ms).toISOString().slice(0, 16).replace(/[T:]/g, '-');
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(0x7221, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(4000, 28); b.writeUInt16LE(86, 32); b.write('data', 36); b.writeUInt32LE(n * 86, 40);
  for (let k = 0; k < n; k++) if (k < lost[0] || k >= lost[1]) Buffer.from([0, 0x7d, 0, 0, 0, 0x50]).copy(b, 44 + k * 86);
  return new MemFile('EXPORT/' + t + '/1.itu', new Uint8Array(b));
}
const PCM_RATE = 15625;
/** One sentence as FURUNO writes it, with the time it was received. */
const furunoLine = (ms, body) => { const t = new Date(ms).toISOString(); return '1/1/1/0/0/0/0/1:<c9,100041,1>:|' + [t.slice(8, 10), t.slice(5, 7), t.slice(0, 4)].join('/') + ' ' + t.slice(11, 23) + ' ' + nmea(body); };
/** FURUNO with one file per item: blocks of 15 s with two sound inputs, the settings and the sentences. `change(k, members, ms)` alters what a block holds; `place(k)` gives [track, number, time]. */
function furuno(count, change = () => {}, place = k => [1, 5000 + k, T + k * 15000]) {
  const input = (id, name) => '<channel id="' + id + '" validity="true">' + Object.entries({ Active: 'true', Codec: '1', 'Sampling Data Bit': '16bit', 'Sampling Frequency': PCM_RATE + 'Hz', 'Input Type': name }).map(([k, v]) => '<parameter name="' + k + '" value="' + v + '"/>').join('') + '</channel>';
  const configure = Buffer.from('<configuration><category id="Audio">' + input(1, 'V1') + input(2, 'M1/M2') + '</category></configuration>'), sound = Buffer.from(Int16Array.from({ length: 15 * PCM_RATE }, (_, i) => i * 97 % 9000).buffer);
  const files = [], rows = [];
  for (let k = 0; k < count; k++) {
    const [track, id, ms] = place(k), members = { audio0: sound, audio1: sound, configure, serial: Array.from({ length: 15 }, (_, s) => furunoLine(ms + s * 1000 + 100, 'HEHDT,' + (90 + s % 5) + '.0,T')).join('') };
    change(k, members, ms);
    for (const [name, content] of Object.entries(members)) files.push(new MemFile('EXPORT/' + name + '.' + track + '.' + String(id).padStart(9, '0'), Buffer.from(content, 'latin1')));
    rows.push([String(id).padStart(9, '0'), track, ms / 1000].join(','));
  }
  return [...files, new MemFile('EXPORT/Track.txt', Buffer.from(rows.join('\r\n') + '\r\n'))];
}
/** An hour folder of an HLD-B export with its MD5 list: groups of 5 minutes with one sound file (pages of an Ogg stream, no sound in them), the sentences and, with `settings(g)`, an .ini file. `change` alters the files after the list was made. */
function hourFolder(ms, groups, top = 'EXPORT/', { settings, change = () => {} } = {}) {
  const md5 = b => require('node:crypto').createHash('md5').update(b).digest('hex'), folder = stamp(ms).slice(0, 10), made = {};
  const crc = b => { let r = 0; for (const x of b) { r ^= x << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? r << 1 ^ 0x04c11db7 : r << 1; } return r >>> 0; };
  const page = (type, gran, seq, packets) => { const h = Buffer.alloc(27 + packets.length); h.write('OggS'); h[5] = type; h.writeUInt32LE(gran, 6); h.writeUInt32LE(7, 14); h.writeUInt32LE(seq, 18); h[26] = packets.length; packets.forEach((p, k) => { h[27 + k] = p.length; }); const b = Buffer.concat([h, ...packets]); b.writeUInt32LE(crc(b), 22); return b; };
  const id = Buffer.alloc(30); id[0] = 1; id.write('vorbis', 1); id[11] = 1; id.writeUInt32LE(22050, 12); id[28] = 0xb8; id[29] = 1;
  const ogg = Buffer.concat([page(2, 0, 0, [id]), page(0, 0, 1, [Buffer.from('\x03vorbis'), Buffer.from('\x05vorbis')]), page(4, 300 * 22050, 2, [Buffer.alloc(40)])]);
  for (let g = 0; g < groups; g++) {
    const at = ms + g * 300000, name = stamp(at);
    made[name + '_1.ogg'] = ogg;
    made[name + '.dat'] = Buffer.from(Array.from({ length: 300 }, (_, s) => stamp(at + s * 1000).slice(10, 12) + ':' + String(s % 60).padStart(2, '0') + '.10;S1;' + nmea('HEHDT,90.0,T')).join(''));
    if (settings) made[name + '.ini'] = settings(g);
  }
  made['digest.txt'] = Buffer.from(Object.entries(made).filter(([name]) => !name.endsWith('.ini')).map(([name, b]) => md5(b) + '  ' + name + '\n').join(''));
  change(made);
  return Object.entries(made).map(([name, b]) => new MemFile(top + folder + '/' + name, b));
}
// ---------- files chosen besides the recording ----------
const little = (...parts) => Buffer.concat(parts.map(([n, size]) => { const b = Buffer.alloc(size); if (size === 8) b.writeDoubleLE(n); else b.writeUIntLE(n, 0, size); return b; }));
/** Text in Big5, looked up in the decoder's own table. */
const BIG5 = new Map();
function big5(text) {
  if (!BIG5.size) for (let a = 0xa4; a < 0xfa; a++) for (let b = 0x40; b < 0xff; b++) { const t = new TextDecoder('big5').decode(Uint8Array.of(a, b)); if (t.length === 1 && !BIG5.has(t)) BIG5.set(t, Buffer.from([a, b])); }
  return Buffer.concat([...text].map(c => c < '\x80' ? Buffer.from(c) : BIG5.get(c)));
}
/** A ZIP of [name, content] pairs, deflated; a third member is the checksum to write instead of the right one. */
function zip(...files) {
  const { crc32 } = require(SRC + '/project.js'), body = [], list = []; let at = 0;
  for (const [title, content, wrong] of files) {
    const name = Buffer.from(title), data = Buffer.from(content), packed = require('node:zlib').deflateRawSync(data), sizes = [[wrong ?? crc32(data), 4], [packed.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    list.push(little([0x02014b50, 4], [20, 2], [20, 2], [0, 2], [8, 2], [0, 4], ...sizes, [0, 6], [0, 4], [at, 4]), name);
    const one = Buffer.concat([little([0x04034b50, 4], [20, 2], [0, 2], [8, 2], [0, 4], ...sizes), name, packed]);
    body.push(one); at += one.length;
  }
  const names = Buffer.concat(list);
  return Buffer.concat([...body, names, little([0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [names.length, 4], [at, 4], [0, 2])]);
}
const chosen = (name, content) => new MemFile(name, new Uint8Array(Buffer.from(content)));
/** A shapefile of points [lon, lat]; null is a multipoint record without points. */
function points(...all) {
  const records = all.map((p, i) => { const body = p ? little([1, 4], [p[0], 8], [p[1], 8]) : Buffer.concat([little([8, 4]), Buffer.alloc(36)]), head = Buffer.alloc(8); head.writeInt32BE(i + 1, 0); head.writeInt32BE(body.length / 2, 4); return Buffer.concat([head, body]); });
  const head = Buffer.alloc(100); head.writeInt32BE(9994, 0); head.writeInt32LE(1000, 28); head.writeInt32LE(all[0] ? 1 : 8, 32);
  return Buffer.concat([head, ...records]);
}
/** One line through points [lon, lat], as a shapefile; `type` is the one its header names. */
function route(all, type = 3) {
  const body = Buffer.concat([little([3, 4]), Buffer.alloc(32), little([1, 4], [all.length, 4], [0, 4], ...all.flatMap(p => [[p[0], 8], [p[1], 8]]))]), head = Buffer.alloc(108);
  head.writeInt32BE(9994, 0); head.writeInt32LE(1000, 28); head.writeInt32LE(type, 32); head.writeInt32BE(1, 100); head.writeInt32BE(body.length / 2, 104);
  return Buffer.concat([head, body]);
}
/** Its table with one text field, NOBJNM. */
function names(width, ...rows) {
  const field = Buffer.alloc(32); field.write('NOBJNM'); field[11] = 67; field[16] = width;
  return Buffer.concat([little([3, 1], [0, 3], [rows.length, 4], [65, 2], [width + 1, 2]), Buffer.alloc(20), field, Buffer.from([13]), ...rows.map(r => Buffer.concat([Buffer.from(' '), Buffer.from(r).subarray(0, width), Buffer.alloc(Math.max(0, width - Buffer.from(r).length), 32)]))]);
}
const geographic = (name, axis, kind = 'SPHEROID') => `GEOGCS["${name}",DATUM["${name}",${kind}["${name}",${axis},298.25]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]`;

const minutes = (n, make) => Array.from({ length: n }, (_, k) => make(T + k * MIN, k)).flat();
/** `n` minutes of sound and sentences from `start` on. */
const recorded = (n, start = T) => Array.from({ length: n }, (_, k) => start + k * MIN).flatMap(ms => [g726('A1', ms), g726log(ms)]);
/** Types into a field and leaves it. */
const type = (p, id, value) => { p.$(id).value = value; for (const kind of ['input', 'change']) p.$(id).dispatchEvent({ type: kind }); };
/** The copy of a transcript that an earlier visit left in the browser: its key and its text. */
const line = id => ({ id, start: id * 10, end: id * 10 + 5, text: 'synthetic ' + id, spk: '', st: 1, ovl: false });
const copy = (recording, at, more = {}) => ['vdrreview4:' + recording + ':2030-01-01', JSON.stringify({ version: 4, recording_id: recording, t0_utc: new Date(T).toISOString(), tz_hours: 8, saved_at: at,
  state: { A1: [line(1), line(2)], C1: [line(3)] }, spks: [], uid: 9, spkColor: {}, extra: {}, migration: null, import_history: [], ...more })];

const cases = {
  // AIS files from ashore: each stands alone, those that cannot be read are named, and what was loaded stays when none can.
  async aisFiles() {
    const p = open(), seen = [], head = 'timestamp,mmsi,name,latitude,longitude,sog\n', row = (minute, mmsi, name = 'SYNTHETIC') => new Date(T + minute * MIN).toISOString() + ',' + mmsi + ',' + name + ',1,' + (2 + minute / 1000) + ',5\n';
    const choose = async (...files) => {
      const target = { files, value: 'C:\\fakepath\\x' }; await p.$('fcsv').onchange({ target });
      seen.push({ said: p.$('csvsum').textContent.split('\n'), ships: Object.fromEntries(Object.entries(p.S.csv?.tracks || {}).map(([m, t]) => [m, t.length])), sources: p.S.csvSources.map(s => s.file), value: target.value });
    };
    await choose(chosen('plan.csv', 'nothing,here\n1,2\n'));
    await choose(chosen('one.csv', head + row(0, 200000101) + row(90, 200000101)), chosen('empty.csv', ''), chosen('plan.csv', 'nothing,here\n1,2\n'), chosen('later.csv', head + 'x,200000109,,1,2,3\n'),
      chosen('all.zip', zip(['ais.csv', head + row(5, 200000102)], ['__MACOSX/._ais.csv', '\0\x05\x16'], ['._ais.csv', 'x'], ['cut.csv', head + row(5, 200000103), 1], ['voyage.csv', 'mmsi,port\n1,SYN\n'])));
    await choose(chosen('plan.csv', 'nothing,here\n1,2\n'), chosen('no.zip', zip(['readme.txt', 'x'])));
    p.page.VDRI18n.setLocale('en'); const english = p.$('csvsum').textContent.split('\n')[0]; p.page.VDRI18n.setLocale('zh-TW');
    const taiwan = head.replace('timestamp', '時間').replace('name', '船名').replace('latitude', '緯度').replace('longitude', '經度') + row(1400, 200000104, '合成船') + row(1450, 200000104, '合成船');
    await choose(chosen('taiwan.csv', big5(taiwan)));
    // The map has a field of its own.
    const name = p.S.csv?.names[200000104], target = { files: [chosen('one.csv', head + row(0, 200000101))], value: 'x' }; await p.$('fcsvAdd').onchange({ target });
    return { seen, english, name, map: [Object.keys(p.S.csv.tracks), target.value] };
  },
  // The rows of AIS files are the same in whatever order the files, the zones and the language were chosen; `again` counts the tables read for it after the first time.
  async aisZones() {
    const N = 3000, at = (minute, zone = '') => new Date(T + 480 * MIN + minute * MIN).toISOString().slice(0, 19).replace('T', ' ') + zone, row = (time, mmsi, lat = 1) => [time, mmsi, 'SYN ' + mmsi, lat, 2, 5].join(',');
    const table = (name, ...rows) => chosen(name, 'timestamp,mmsi,name,latitude,longitude,sog\n' + rows.join('\n')), many = zone => Array.from({ length: N }, (_, i) => row(at(i / 60, zone(i)), 200000100 + i % 7, 1 + i / 1e5));
    // At UTC+9 the time without a zone is the same moment as the one of UTC+8 an hour before: one report, not two.
    const twice = [row(at(0, ' +08:00'), 200000201), row(at(60), 200000201)];
    const kinds = { own: [table('own.csv', ...many(() => ' UTC'))], page: [table('page.csv', ...many(() => ''))], both: [table('both.csv', ...many(i => i % 2 ? ' CST' : ''), ...twice)],
      files: [table('own.csv', ...many(() => ' CST'), twice[0]), table('page.csv', ...many(() => '').slice(0, 9), twice[1])], odd: [table('odd.csv', ...many(() => ''), row(at(1) + ' PM', 200000202))] }, out = {};
    const p = open(), A = p.page.AISCSV, real = A.csvSteps, idle = async () => { while (p.$('loadbtn').disabled) await wait(1); };
    let reads = 0; A.csvSteps = (...given) => { reads++; return real(...given); }; await p.pick(recorded(2));
    for (const [kind, files] of Object.entries(kinds)) {
      const run = async (...steps) => {
        const seen = []; let job = null; type(p, 'tz', '8'); await idle(); reads = 0;
        for (const step of steps) {
          if (step === 'files') job = p.$('fcsv').onchange({ target: { files, value: 'x' } });
          else if (step === 'none') job = p.$('fcsv').onchange({ target: { files: [chosen('none.csv', '')], value: 'x' } });
          else if (step === 'wait') { await job; await idle(); }
          else if (/^[a-z]/.test(step)) p.page.VDRI18n.setLocale(step);
          else { type(p, 'tz', step); seen.push([p.$('loadbtn').disabled, p.$('csvsum').textContent.startsWith('讀取中')]); }
        }
        await job; await idle();
        const { tracks, names, rows, skipped, first, last, missing } = p.S.csv, content = require('node:crypto').createHash('sha256').update(JSON.stringify([Object.entries(tracks), Object.entries(names), rows, skipped, first, last, missing])).digest('hex');
        return { content, rows, first: (first - T) / MIN, said: p.$('csvsum').textContent.split('\n')[0], reads, seen, kept: !!p.S.csvTexts };
      };
      const nine = await run('9', 'files'), others = { after: await run('files', 'wait', '9'), during: await run('files', '9'), twice: await run('files', 'wait', '5.5', '9'), back: await run('9', 'files', 'wait', '-3.5', '9'),
        language: await run('files', 'wait', '5.5', 'en', '9', 'zh-TW'), between: await run('files', 'wait', '5.5', 'wait', 'ja', '9', 'wait', 'zh-TW'), unreadable: await run('files', 'wait', '9', 'none') };
      out[kind] = { rows: nine.rows, first: nine.first, eight: (await run('files')).rows, same: Object.entries(others).filter(([, r]) => r.content === nine.content && r.said === nine.said).map(([name]) => name),
        again: others.after.reads - files.length, seen: others.after.seen[0], kept: nine.kept };
    }
    return out;
  },
  // The zone that comes back with a folder opened before counts as one that was typed.
  async aisZoneOfFolder() {
    const local = remembered(), files = recorded(2), zones = { tz: '9', evtdate: '2030-01-01', evt: '', span: '30', wstart: '2030-01-01 09:00:00', wend: '2030-01-01 09:02:00', cname: '', all: false }, out = [];
    { const p = open({ local }); await p.choose(folder(files)); const [f] = await local.all('folders'); await local.put('folders', { ...f, inputs: zones }); }
    for (const first of ['files', 'folder']) {
      const p = open({ local }); await wait(5);
      const ais = () => p.$('fcsv').onchange({ target: { files: [chosen('page.csv', 'timestamp,mmsi,latitude,longitude\n2030-01-01 09:00:00,200000101,1,2\n')], value: 'x' } });
      if (first === 'files') await ais(); await p.choose(null); if (first !== 'files') await ais();
      out.push([p.$('tz').value, p.$('csvsum').textContent, (p.S.csv.first - T) / MIN]);
    }
    return out;
  },
  // Chart layers: one that cannot be read does not take the others with it, and names and texts in Big5 are read.
  // Units, zones and letters of files that other programs write; reports in two files; a ZIP in a ZIP.
  async aisKinds() {
    const p = open(), choose = async (...files) => { await p.$('fcsv').onchange({ target: { files, value: 'x' } }); return { said: p.$('csvsum').textContent.split('\n'), tracks: p.S.csv?.tracks, names: p.S.csv?.names }; };
    const file = (name, sog, ...rows) => chosen(name, 'timestamp,mmsi,name,latitude (°),longitude [deg],' + sog + ',cog (deg),heading (度)\n' + rows.map(([at, mmsi, title, lat, value]) => [at, mmsi, title, lat, 2, value, 90, 91].join(',')).join('\n'));
    const at = minute => new Date(T + minute * MIN).toISOString(), row = (minute, mmsi = 200000101, title = 'ONE') => [at(minute), mmsi, title, 1 + minute / 1000, 5], speeds = {};
    for (const unit of ['sog', 'sog (kn)', 'speed over ground [m/s]', 'speed (km/h)', 'sog (mph)']) speeds[unit] = Object.values((await choose(file('a.csv', unit, row(0)))).tracks)[0][0].slice(3);
    const zones = await choose(file('z.csv', 'sog', ...['2030-01-01 08:00:00 +08:00', '2030-01-01 00:01:00 UTC', '2030-01-01T00:02:00Z', '01 Jan 2030 08:03:00 +0800', '2030-01-01 08:04:00', '2030-01-01 08:05:00 PM'].map((time, i) => [time, 200000101, 'ONE', 1 + i / 1000, 5])));
    const odd = Buffer.from('timestamp,mmsi,name,latitude,longitude,heading\n' + at(0) + ',200000101,合成船,1,2,3\n' + at(1) + ',200000102,SYNTHETIC ?,1,2,3\n'); odd[odd.indexOf('?')] = 0xff;
    const same = chosen('one.csv', 'timestamp,mmsi,name,latitude,longitude\n' + [0, 1].map(m => at(m) + ',200000101,ONE,1,2').join('\n')), again = chosen('two.csv', 'timestamp,mmsi,name,latitude,longitude\n' + [1, 2].map(m => at(m) + ',200000101, ,1,2').join('\n'));
    const table = 'timestamp,mmsi,latitude,longitude,sog,cog,heading\n' + at(0) + ',200000101,1,2,3,4,5\n';
    const nested = await choose(chosen('all.zip', zip(['a.csv', table], ['report.xlsx', 'x'], ['picture.png', 'x'], ['inner.zip', zip(['b.csv', table.replace('200000101', '200000102')], ['deeper.zip', zip(['c.csv', table])], ['notes.txt', 'x'])])));
    return { speeds, zones: [zones.said[0], zones.tracks[200000101].map(r => (r[0] - T) / MIN)], odd: (await choose(chosen('odd.csv', odd))).names[200000101], overlap: await choose(same, again).then(r => [r.said[0], r.names[200000101]]), nested: [nested.said, Object.keys(nested.tracks)] };
  },
  async chartFiles() {
    const p = open(), light = points([120.3, 22.5], [120.4, 22.6]), wgs = geographic('GCS_WGS_1984', '6378137.0');
    const choose = async (...files) => { await p.$('fchart').onchange({ target: { files, value: 'x' } }); return { said: p.$('chartsum').textContent.split('\n'), layers: p.S.charts.map(l => [l.name, l.features.length, ...l.features.slice(0, 1).map(f => f.p.NOBJNM ?? null)]) }; };
    const datum = async prj => (p.S.charts = [], await choose(chosen('c.zip', zip(['light_P_1.shp', light], ['light_P_1.prj', prj])))).layers.length;
    const rows = Array.from({ length: 60 }, (_, i) => i === 55 ? big5('合成燈塔') : 'SYNTHETIC ' + i), all = points(...rows.map((_, i) => [120 + i / 100, 22]));
    const late = await p.page.VDRCharts.parseChartZip(zip(['light_P_1.shp', all], ['light_P_1.dbf', names(20, ...rows)]));
    const short = await p.page.VDRCharts.parseChartZip(zip(['light_P_1.shp', light], ['light_P_1.dbf', names(8, '合成燈塔', '沉船')]));
    const big = await choose(chosen('b.zip', zip([big5('燈塔_P_1.shp'), light], [big5('沉船_P_1.shp'), light], [big5('航道_P_1.shp'), points([120, 22])])));
    return { some: await choose(chosen('a.zip', zip(['light_P_1.shp', light], ['light_P_1.prj', wgs], ['__MACOSX/._light_P_1.shp', 'x'], ['._light_P_1.shp', 'x'], ['wrecks_P_1.shp', light.subarray(0, 120)], ['channel_P_1.shp', light, 7]))),
      kept: await choose(chosen('w.zip', zip(['wrecks_P_1.shp', light.subarray(0, 120)]))), big: big.layers.map(l => l[0]).sort(), late: late[0].features[55].p.NOBJNM, short: short[0].features.map(f => f.p.NOBJNM), empty: (await choose(chosen('e.zip', zip(['rocks_P_1.shp', points(null)])))).layers,
      other: [await datum(geographic('GCS_TWD_1967', 6378160)), await datum(geographic('GCS_Tokyo', 6377397.155)), await datum(geographic('GCS_Beijing_1954', 6378245)), await datum(geographic('GCS_Xian_1980', 6378140)), await datum(geographic('TWD67', '6378160', 'ELLIPSOID').replace('GEOGCS', 'GEOGCRS'))],
      same: [await datum(wgs), await datum(geographic('GCS_TWD_1997', 6378137)), await datum(geographic('GCS_China_Geodetic_Coordinate_System_2000', 6378137)), await datum(geographic('GCS_ETRS_1989', 6378137)), await datum(geographic('GCS_North_American_1983', 6378137)), await datum(geographic('unknown', '6.378137E6')), await datum('')] };
  },
  // The same chart file chosen again is drawn once; a corrected one of the same name takes its place on the map and in the list.
  // A file that was cut off, tables that are short, missing or written with small letters, a ZIP in a ZIP, other files beside the layers.
  async chartKinds() {
    const p = open(), at = [[120.3, 22.5], [120.4, 22.6], [120.5, 22.7]], shp = points(...at), whole = shp.length; shp.writeInt32BE(whole / 2, 24);
    const table = names(10, 'ONE', 'TWO', 'THREE'), small = Buffer.from(table); small.write('nobjnm', 32);
    const choose = async (...files) => { p.S.charts = []; await p.$('fchart').onchange({ target: { files: [chosen('c.zip', zip(...files))], value: 'x' } }); return { said: p.$('chartsum').textContent.split('\n').slice(1), layers: p.S.charts.map(l => [l.name, ...l.features.map(f => f.p.NOBJNM ?? null)]) }; };
    return { right: await choose(['light_P_1.shp', shp], ['light_P_1.dbf', table]), cut: await choose(['light_P_1.shp', shp.subarray(0, whole - 28)], ['light_P_1.dbf', table]), small: await choose(['light_P_1.shp', shp], ['light_P_1.dbf', small]),
      short: await choose(['light_P_1.shp', shp], ['light_P_1.dbf', table.subarray(0, table.length - 5)]), none: await choose(['light_P_1.shp', shp]),
      beside: await choose(['light_P_1.shp', shp], ['light_P_1.dbf', table], ['light_P_1.shx', 'x'], ['light_P_1.shp.xml', 'x'], ['wrecks.kml', 'x']),
      nested: await choose(['inner.zip', zip(['light_P_1.shp', shp], ['light_P_1.dbf', table])], ['area.gpkg', 'x']), kml: await choose(['wrecks.kml', 'x']) };
  },
  // To the map library a text is markup: a name from a file must reach it with its special characters written out, wherever view_map.js hands one on.
  // The places are taken from the source, so that a new one is missing here until this case goes through it.
  async mapTexts() {
    const odd = '<B>SYN & "1"', given = [], p = open({ library: mapLibrary(given) }), source = fs.readFileSync(SRC + '/view_map.js', 'utf8').split('\n');
    const file = 'timestamp,mmsi,name,latitude,longitude,sog,cog\n' + [200000100, 200000102].flatMap((mmsi, i) => [0, 1, 2].map(m => [new Date(T + m * MIN).toISOString(), mmsi, '"' + odd.replace(/"/g, '""') + '"', 1 + i / 100 + m / 1000, 2, 5, 0].join(','))).join('\n');
    await p.$('fcsv').onchange({ target: { files: [chosen('a.csv', file)], value: 'x' } });
    await p.$('fchart').onchange({ target: { files: [chosen('c.zip', zip([odd.replace(/"/g, '') + '_P_1.shp', points([2, 1])], [odd.replace(/"/g, '') + '_P_1.dbf', names(20, odd)], ['light_P_1.shp', points([2, 1])], ['depth_L_1.shp', route([[2, 1], [2.1, 1.1]])]))], value: 'x' } });
    await p.pick(minutes(3, (ms, k) => [g726('A1', ms), g726log(ms, ['GPZDA,000000.00,01,01,2030,00,00', sails(200000100, 1 + k / 1000, 2, 'VDO'), sails(200000101, 1.01 + k / 1000, 2),
      heard(bits(24, 6) + '00' + bits(200000101, 30) + '00' + six(odd, 20)), heard(bits(21, 6) + '00' + bits(992000001, 30) + bits(30, 5) + six(odd, 20) + '1' + place(1, 2) + bits(0, 53)),
      heard(bits(4, 6) + '00' + bits(2000001, 30) + bits(0, 40) + '1' + place(1, 2) + bits(0, 35))])]));
    const said = await p.load();
    p.$('other').value = '200000102'; p.$('other').onchange();
    // The same file without a recording: the ships stand on the map in another way.
    const q = open({ library: mapLibrary(given) });
    await q.$('aisAlone').onchange({ target: { files: [chosen('a.csv', file)], value: 'x' } });
    const alone = await q.load();
    for (const [types, f] of given.on.slice()) if (/moveend/.test(types)) f({});
    p.page.VDRI18n.setLocale('en');
    const texts = given.flatMap(g => [typeof g.text === 'function' ? g.text(anything()) : g.text].flat().map(text => ({ ...g, text: String(text ?? '') })));
    const places = source.flatMap((text, i) => [...text.matchAll(/\b(bindTooltip|setTooltipContent|bindPopup|setPopupContent|setContent|addOverlay|addBaseLayer|addAttribution|setPrefix|divIcon|tileLayer|layers)\(/g)].map(m => [i + 1, m[1]]));
    return { said, alone, places: places.length, missed: places.filter(([line, name]) => !given.some(g => g.line === line && g.name === name)).map(([line, name]) => name + ': ' + source[line - 1].trim().slice(0, 100)),
      raw: [...new Set(texts.filter(g => /<b>|& "/i.test(g.text)).map(g => g.name + ' ' + g.text))], named: [...new Set(texts.filter(g => /&lt;B&gt;SYN &amp;/.test(g.text)).map(g => g.name))].sort() };
  },
  // Two files whose dates lie years apart: a period of 180 days at most is laid out second by second.
  async longPeriod() {
    const far = T + 180 * 1440 * MIN, out = [];
    for (const start of [far - 2 * MIN, far, Date.UTC(2080, 0, 1)]) {
      const p = open(); await p.pick([...recorded(1), ...recorded(1, start)]);
      p.$('wstart').value = '2030-01-01 08:00'; p.$('wend').value = p.page.VDRFormat ? '' : new Date(start + MIN + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
      out.push(start === far - 2 * MIN ? p.S.cover[1] - p.S.cover[0] : await p.load());
    }
    return out;
  },
  // Records of another kind than the header names, or too short for their own numbers, stop the reading; an empty one has nothing to draw.
  async oddShapes() {
    const C = require(SRC + '/charts.js'), read = u8 => { try { return C.readShp(new Uint8Array(u8), 'a.shp').shapes; } catch (e) { return e.i18nKey; } };
    const cut = (type, header, length) => { const b = points([2, 1]); b.writeInt32LE(header, 32); b.writeInt32LE(type, 108); b.writeInt32BE(length / 2, 104); return b.subarray(0, 108 + length); };
    return { line: read(route([[2, 1], [3, 1]])), other: read(route([[2, 1], [3, 1]], 1)), point: read(cut(1, 3, 20)), short: [8, 3, 5].map(type => read(cut(type, type, 4))), empty: read(cut(0, 3, 4)), kinds: read(points([2, 1], [3, 1])), unnamed: read(route([[2, 1], [3, 1]], 0)) };
  },
  // A file in a ZIP is unpacked no further than the size written for it, and all of them together no further than the limit.
  async unpacking() {
    const G = require(SRC + '/gatehouse.js'), body = 'timestamp,mmsi\n'.repeat(100), said = async work => { try { return await work(); } catch (e) { return e.i18nKey; } };
    const sized = (n, ...files) => { const z = zip(...files), at = z.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); z.writeUInt32LE(n, at + 24); return z; }, lengths = r => (r.files || r).map(e => [e.name, e.bytes.length]);
    const two = [['a.csv', body], ['b.csv', body]], failed = [], inside = [], all = () => true;
    let pieces = 0; const Real = globalThis.DecompressionStream;
    globalThis.DecompressionStream = class { constructor(kind) { const real = new Real(kind), count = new TransformStream({ transform(part, to) { pieces++; to.enqueue(part); } }, undefined, { highWaterMark: 0 }); real.readable.pipeTo(count.writable).catch(() => {}); this.writable = real.writable; this.readable = count.readable; } };
    const large = await said(() => G.unzipEntries(sized(100, ['a.csv', Buffer.alloc(2e7)])));
    globalThis.DecompressionStream = Real;
    return { whole: lengths(await G.unzipEntries(zip(...two))), less: await said(() => G.unzipEntries(sized(100, ...two))), large, pieces, more: lengths(await G.unzipEntries(sized(9999, ...two))),
      full: await said(() => G.unzipEntries(zip(...two), all, null, { left: 2000 })), listed: [lengths(await G.unzipEntries(zip(...two, ['c.csv', 'x']), all, failed, { left: 2000 })), failed.map(f => [f.name, f.err.i18nKey])],
      nested: [lengths(await G.unzipNested(zip(['one.zip', zip(...two)], ['c.csv', body]), n => n.endsWith('.csv'), inside, { left: 3600 })), inside.map(f => [f.name, f.err.i18nKey])] };
  },
  // Long runs of blanks take no longer than other text.
  async longBlanks() {
    const took = work => { const t = performance.now(); let r; try { r = work(); } catch (e) { r = e.i18nKey; } return [r, performance.now() - t < 1000]; };
    const S = require(SRC + '/srt.js'), G = require(SRC + '/gatehouse.js'), one = text => '1\n00:00:01,000 --> 00:00:02,000\n' + text, read = text => S.parseSrt(one(text)).map(c => c.text.length);
    const table = head => G.parseCsvText('timestamp,mmsi,latitude,longitude,' + head + '\n2030-01-01T00:00:00Z,200000101,1,2,10', 0).tracks['200000101'];
    return { text: took(() => read('a' + '\u2028'.repeat(40000) + 'b')), next: ['a\n\u2028 00:00:03,000 --> 00:00:04,000', 'a\n\t00:00:03 -->', '270 --> 280'].map(t => took(() => read(t))[0]),
      heading: took(() => table('sog (' + ' '.repeat(2000) + 'x')), units: ['sog (km/h)', 'sog' + ' '.repeat(40) + '( m/s )'].map(h => table(h)[0][3]) };
  },
  // The number for the next line stays where numbers can still be counted.
  async lastNumber() {
    const C = require(SRC + '/case_file.js'), id = 'a'.repeat(64), body = (uid, n) => ({ ...JSON.parse(copy(id, '2030-01-01T01:00:00.000Z', { uid })[1]), state: { A1: [{ ...line(1), id: n }] } });
    const read = (uid, n) => { try { return C.validateImport(body(uid, n), id).uid; } catch (e) { return e.i18nKey; } };
    return [read(9, 1), read(Number.MAX_SAFE_INTEGER, 1), read(2 ** 52, 7), read(2 ** 52 - 1, 1) === 2 ** 52 - 1, read(9, 2 ** 52), read(9, Number.MAX_SAFE_INTEGER), read(9, 2 ** 52 - 1) === 2 ** 52];
  },
  // On both sides of 180°: every point, line and area stands at the longitude nearest to the ship.
  async chartSides() {
    const view = fs.readFileSync(SRC + '/view_map.js', 'utf8'), part = (from, to) => view.slice(view.indexOf(from), view.indexOf(to, view.indexOf(from)));
    const seen = [], shape = at => ({ bindTooltip() { return this; }, addTo() { seen.push(at); return this; }, bringToBack() {} }), L = { CircleMarker: class {}, Polygon: class {}, circleMarker: shape, polyline: shape, polygon: shape, layerGroup: () => ({ items: [], addTo() { return this; }, getLayers: () => [] }) };
    const draw = east => { seen.length = 0; const S = { charts: [{ kind: 'lights', geometry: 'point', features: [{ g: [10, -179.9], p: {} }, { g: [10, 179.8], p: {} }] }, { kind: 'depth', geometry: 'line', features: [{ g: [[[10, -179.9], [10, -179.8]], [[10, 179.9], [10, 180]]], p: {} }] }] };
      Function('L', 'S', 'map', 'layerControl', 'overlayLabels', 'tr', 'esc', 'chartName', 'chartFrames', 'DSP', 'ownMid', 'const near = (lat, lon) => [lat, DSP.lonNear(lon, ownMid[2])];' + part('  const CHART_COLOR = ', '  S.addCharts(S.charts);') + 'S.addCharts(S.charts);')(L, S, { on() {}, hasLayer: () => true, removeLayer() {} }, { removeLayer() {}, addOverlay() {} }, [], String, String, l => l.kind, () => false, DSP, [0, 10, east]);
      return seen.map(at => typeof at[0] === 'number' ? +at[1].toFixed(6) : at.map(line => line.map(q => +q[1].toFixed(6)))); };
    return { west: draw(179.99), east: draw(-179.99) };
  },
  // What stands still under the ships is drawn for a view and when it changes, not at every step of a ship. The points of a line are placed when it comes into view.
  async chartOnce() {
    const view = fs.readFileSync(SRC + '/view_map.js', 'utf8'), part = (from, to) => view.slice(view.indexOf(from), view.indexOf(to, view.indexOf(from)));
    const drawn = [], ctx = new Proxy({}, { get: (_, k) => k === 'drawImage' ? () => drawn.push('picture') : () => {} }), took = work => { drawn.length = 0; work(); return drawn.join(' '); };
    class Canvas {
      constructor() { this._container = { width: 100, height: 80 }; this._bounds = { min: { x: 0, y: 0 } }; this._ctx = ctx; }
      _updatePaths() { this._draw(); } _requestRedraw() { this._draw(); }
      _draw() { for (let at = this._drawFirst; at; at = at.next) at.layer._updatePath(); }
    }
    const L = { Browser: {}, Canvas, bounds: (a, b) => ({ min: a, max: b }) }; Canvas.extend = own => { const C = class extends Canvas {}; Object.assign(C.prototype, own); return C; };
    const canvas = Function('L', 'document', part('function stillCanvas() {', '/**\n * Builds the map') + 'return stillCanvas();')(L, { createElement: () => ({ getContext: () => ctx }) });
    const [area, line, ship, name] = ['area', 'line', 'ship', 'name'].map((word, i) => ({ options: { still: i < 2 }, _updatePath: () => drawn.push(word) })), order = [area, line, ship, name].map(layer => ({ layer }));
    order.forEach((o, i) => { o.next = order[i + 1]; }); canvas._drawFirst = order[0];
    const out = { first: took(() => canvas._draw()), step: took(() => canvas._requestRedraw(ship)), view: took(() => canvas._updatePaths()), changed: took(() => canvas._requestRedraw(line)), again: took(() => canvas._requestRedraw(name)) };
    canvas._container.width = 0; out.closed = took(() => canvas._requestRedraw(ship)); canvas._drawFirst = order[2]; out.none = took(() => canvas._requestRedraw(ship));
    let placed = 0, from = 200;
    const late = Function('L', 'map', part('  const late = ', '  function drawChart(') + 'return late;')(L, { latLngToLayerPoint: at => ({ x: from + at, y: at }) }), usual = { _project() { placed++; this._rings = []; }, _clipPoints() { this._parts = ['cut']; } };
    const one = Object.assign(Object.create(usual), late, { options: { weight: 1 }, _bounds: { getSouthWest: () => 0, getNorthEast: () => 10 }, _renderer: { _bounds: { min: { x: 0, y: 0 }, max: { x: 100, y: 80 } } }, _updateBounds() { this._pxBounds = this._rawPxBounds; } });
    const seen = (zoomed, x) => { if (zoomed) { from = x; one._project(); } else one._renderer._bounds = { min: { x, y: 0 }, max: { x: x + 100, y: 80 } }; one._clipPoints(); return [placed, one._parts.length]; };
    return { ...out, places: [seen(true, 200), seen(false, 150), seen(false, 160), seen(false, 0), seen(true, 101), seen(true, 102)] };
  },
  async chartAgain() {
    const p = open(), view = fs.readFileSync(SRC + '/view_map.js', 'utf8'), app = fs.readFileSync(SRC + '/app.js', 'utf8'), part = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));
    class CircleMarker { constructor(at) { this.at = at; } bindTooltip() { return this; } addTo(g) { g.items.push(this); return this; } bringToBack() {} }
    const listed = new Map(), L = { CircleMarker, Polygon: class {}, circleMarker: at => new CircleMarker(at), layerGroup: () => ({ items: [], addTo() { return this; }, getLayers() { return this.items.slice(); }, removeLayer(x) { this.items.splice(this.items.indexOf(x), 1); } }) };
    Function('L', 'S', 'map', 'layerControl', 'overlayLabels', 'tr', 'esc', 'near', part(app, 'const chartFrames = (layer)', 'async function readCharts') + part(view, '  const CHART_COLOR = ', '  S.addCharts(S.charts);'))(
      L, p.S, { on() {}, hasLayer: () => true, removeLayer() {} }, { removeLayer: g => listed.delete(g), addOverlay: (g, name) => listed.set(g, name) }, [], (key, params) => key + (params?.kind ?? ''), String, (lat, lon) => [lat, lon < 0 ? lon + 360 : lon]);
    const drawn = () => [...listed].map(([g, name]) => [name, g.items.length]), add = async (name, ...files) => { await p.$('fchartAdd').onchange({ target: { files: [chosen(name, zip(...files))], value: 'x' } }); return drawn(); };
    const one = ['light_P_1.shp', points([120.3, 22.5])], three = ['light_P_1.shp', points([120.3, 22.5], [120.4, 22.6], [120.5, 22.7])], wreck = ['wrecks_P_1.shp', points([120.1, 22.1])];
    return { first: await add('a.zip', one, wreck), again: await add('a.zip', one, wreck), corrected: await add('a.zip', three, wreck), beside: await add('b.zip', one), held: p.S.charts.map(l => l.features.length),
      // The names inside carry the date of the data: a later file has other ones, or fewer.
      later: await add('a.zip', ['light_P_2.shp', points([120.3, 22.5], [120.4, 22.6])]), unread: await add('a.zip', ['light_P_3.shp', 'x']), names: p.S.charts.map(l => l.id).sort() };
  },
  // Browser storage refused by a setting or a policy: the main screen opens and the sound plays, nothing is kept.
  async storage() {
    const p = open({ blocked: true });
    await p.pick(minutes(3, ms => [g726('A1', ms), g726log(ms)]));
    return { message: await p.load(), main: !p.$('mainpane').hidden, play: typeof p.$('playbtn').onclick, coverage: p.$('coverage').textContent, copy: p.$('edsave').textContent };
  },
  // A setting kept in the browser that is no longer what this page wrote.
  async settings() {
    const said = [];
    for (const value of ['null', '{}', '5', '"x"', '[1,"alert"]', '[']) { const p = open(); p.saved.set('vdrreview:seqOff', value); await p.pick(minutes(3, ms => [g726('A1', ms), g726log(ms)])); said.push(await p.load()); }
    return said;
  },
  // Another time zone after the folder was chosen: every time on the page is in it, also with an accident time and the date filled in for it.
  async zones() {
    const type = (p, id, value) => { p.$(id).value = value; for (const t of ['input', 'change']) p.$(id).dispatchEvent({ type: t }); };
    const fields = p => ['evtdate', 'evt', 'wstart', 'wend'].map(id => p.$(id).value), day = /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ～ \d{4}-\d\d-\d\d \d\d:\d\d:\d\d/;
    const chosen = async from => { const p = open(); await p.pick(Array.from({ length: 20 }, (_, k) => T + from + k * MIN).flatMap(ms => [g726('A1', ms), g726log(ms)])); return p; };
    const a = await chosen(890 * MIN), before = day.exec(a.$('dirsum').textContent)[0]; type(a, 'tz', '9');
    const plain = [before, day.exec(a.$('dirsum').textContent)[0], fields(a)];
    const b = await chosen(910 * MIN), own = fields(b); type(b, 'evt', '00:20'); type(b, 'tz', '9');
    const c = await chosen(910 * MIN); type(c, 'evt', '00:20'); type(c, 'evtdate', '2030-01-02'); type(c, 'tz', '9');
    const incident = [own, fields(b), await b.load(), fields(c)];
    const d = await chosen(0), odd = []; for (const zone of ['5.30', '-3.30', '15', '5.5']) { type(d, 'tz', zone); odd.push([d.$('winsum').textContent, fields(d)[2]]); }
    type(d, 'tz', '9.3'); return { plain, incident, odd, refused: await d.load() };
  },
  // Start and end typed without their date, also as they are noted by hand: what will be loaded is said at once and the date is added when the
  // field is left. What would be refused is named there too, before the button is pressed.
  async typedTimes() {
    const run = async (from, to, files = recorded(12)) => {
      const p = open(); await p.pick(files); for (const [id, value] of [['wstart', from], ['wend', to]]) { p.$(id).value = value; p.$(id).dispatchEvent({ type: 'input' }); }
      const line = p.$('winsum').textContent; type(p, 'wstart', from); type(p, 'wend', to);
      const said = await p.load(), view = p.page.__vdrReview; return [line, p.$('wstart').value, p.$('wend').value, said, ...(view ? [(view.W0 - T) / 1000, (view.W1 - T) / 1000] : [])];
    };
    return { read: [await run('08:03', '08:07'), await run('0803', '080700'), await run('８：０３', '08:07:00'), await run('2030-01-01 08:03:00', '2030-01-01 08:07:00')], night: await run('23:55', '0005', recorded(20, T + 950 * MIN)),
      refused: [await run('08:03', '8.7'), await run('08:07', '08:03'), await run('08:30', '08:40')], over: [await run('08:03', '08:40'), await run('07:59', '0807'), await run('07:59', '08:13')] };
  },
  // A recording that begins and ends between two seconds: whole seconds are shown and all of it is loaded, also when its folder is opened again,
  // until somebody types a time of his own.
  async fractions() {
    const local = remembered(), run = async (work = () => {}, handle = null) => {
      const p = open({ local }); await wait(5); await p.choose(handle); work(p);
      const shown = [p.$('wstart').value, p.$('wend').value, p.$('winsum').textContent], said = await p.load(), view = p.page.__vdrReview; await wait(5);
      return [...shown, said, view.W0 - T, view.W1 - T - 6 * MIN];
    };
    const first = await run(() => {}, folder(Array.from({ length: 6 }, (_, k) => aac('A1', T + 910 + k * MIN)))), [{ inputs }] = await local.all('folders');
    return { first, inputs: [inputs.wstart, inputs.wend], again: await run(), zone: await run(p => { type(p, 'tz', '9'); type(p, 'tz', '8'); }), whole: await run(p => p.$('allRecording').onclick()), typed: await run(p => type(p, 'wstart', '08:00:01')) };
  },
  // The time of the accident is where the playing begins, however it was typed and also with all of the recording; only the place where an earlier
  // visit of this period stopped comes before it.
  async accident() {
    const begin = async (work, files = recorded(12), left = {}) => {
      const p = open(left); await p.pick(files); work(p); const line = p.$('winsum').textContent, said = await p.load(), { player } = p.page.__vdrReview;
      return { p, seen: [line, p.$('evt').value, p.$('span').disabled, said, +player.currentTime.toFixed(3), p.$('clock').textContent] };
    };
    const all = p => p.$('allRecording').onclick(), seen = async (...a) => (await begin(...a)).seen, night = recorded(20, T + 950 * MIN);
    // All of the recording with an accident time: both come back with the folder. The minutes around the time count again once it is typed anew.
    const local = remembered(), p1 = open({ local }); await p1.choose(folder(recorded(12))); type(p1, 'span', '1'); type(p1, 'evt', '08:06'); all(p1); await p1.load(); await wait(5);
    const p2 = open({ local }); await wait(5); await p2.choose(); const state = () => [p2.$('winsum').textContent, p2.$('evt').value, p2.$('span').disabled], again = [state()]; type(p2, 'evt', '08:07'); again.push(state());
    const out = { typed: [await seen(p => type(p, 'evt', '08:06')), await seen(p => type(p, 'evt', '0806')), await seen(p => type(p, 'evt', '０８：０６'))], whole: await seen(p => { type(p, 'evt', '08:06:30'); all(p); }),
      again, outside: await seen(p => { type(p, 'evt', '12:00'); all(p); }), none: await seen(() => {}), night: [await seen(p => type(p, 'evt', '00:02'), night), await seen(p => { type(p, 'evt', '2355'); all(p); }, night)] };
    // The first visit left a clock corrected by a minute: the same moment lies a minute earlier in the sound. The second one stopped at 100 s.
    const left = { saved: new Map() }, { p } = await begin(p => type(p, 'evt', '08:06'), recorded(12), left);
    left.saved.set(...copy(p.S.keptAs, '2030-01-02T03:04:05.000Z', { state: {}, extra: { time_offset_s: 60, time_offset_basis: 'made up' } }));
    const second = await begin(p => type(p, 'evt', '08:06'), recorded(12), left), { player } = second.p.page.__vdrReview;
    player.currentTime = 100; leave(second.p);
    return { ...out, corrected: second.seen, stopped: await seen(p => type(p, 'evt', '08:06'), recorded(12), left) };
  },
  // A folder opened before, chosen in the window of the browser or dropped on the page instead of continued with its button: it gets back what was
  // chosen for it, and playing goes on where the last visit stopped. What was typed on the page before comes first, and another recording that lies in
  // the folder by now gets nothing. The same where the browser remembers no folder, as long as the lines are not cleared.
  async chosenAgain() {
    const FIELDS = ['tz', 'evt', 'span', 'wstart', 'wend', 'cname'], files = recorded(12), state = p => [...FIELDS.map(id => p.$(id).value), p.$('dirsum').textContent.includes('已帶入上次的時段與時區')];
    const one = Object.assign(folder(files), { isSameEntry: async other => other.isSameEntry === one.isSameEntry }), saved = new Map(), local = remembered();
    const visit = async (choose, work = () => {}, early = {}, store = { saved, local }) => {
      const p = open(store); await wait(5); for (const [id, value] of Object.entries(early)) type(p, id, value);
      await choose(p); const seen = state(p); work(p); const said = await p.load(), view = p.page.__vdrReview; await wait(5);
      if (!view) return [seen, said];
      const at = [(view.W0 - T) / MIN, (view.W1 - T) / MIN, +view.player.currentTime.toFixed(3)], clock = p.$('clock').textContent;
      view.player.currentTime = 50; leave(p);
      return [seen, said, at, clock];
    };
    const drop = h => async p => {
      const summary = p.$('dirsum'); summary.attrs['aria-busy'] = 'true';
      p.hook.drop({ preventDefault() {}, dataTransfer: { types: ['Files'], items: [{ kind: 'file', getAsFileSystemHandle: async () => h, getAsFile: () => null }] } });
      while ('aria-busy' in summary.attrs) await wait(2);
    };
    const day = p => { type(p, 'tz', '9'); type(p, 'span', '2'); type(p, 'evt', '09:06'); type(p, 'cname', 'SYNTHETIC'); }, pick = p => p.choose(one);
    const first = await visit(pick, day), again = await visit(pick), dropped = await visit(drop(one)), typed = await visit(pick, () => {}, { evt: '09:04' });
    const replaced = await visit(p => p.choose(Object.assign(folder(recorded(12, T + 90 * MIN)), { isSameEntry: one.isSameEntry })));
    // By its files alone: the browser keeps the index, but no folder.
    const plain = { saved: new Map(), local: remembered() }, byFiles = p => p.pick(files), kept = [await visit(byFiles, day, {}, plain)];
    plain.saved.set(...copy(/([0-9a-f]{64}):2030-01-01_at/.exec([...plain.saved.keys()].join())[1], '2030-01-02T03:04:05.000Z')); kept.push(await visit(byFiles, () => {}, {}, plain));
    const p = open(plain); await wait(5); await p.$('clearCaches').onclick();
    return { first, again, dropped, typed, replaced, kept, cleared: [p.$('cachemsg').textContent, plain.saved.size], anew: (await visit(byFiles, () => {}, {}, plain))[0] };
  },
  // Leave during a seek. Its read finishes only after the next page has cleared the saved place.
  async leaveSeeking() {
    const visit = async (persisted, fail) => {
      const p = open(); await p.pick(recorded(3)); await p.load();
      const { store, player } = p.page.__vdrReview, read = store.readRange, events = [];
      const part = await read('A1', 60, 120);
      let finish;
      store.readRange = () => new Promise((resolve, reject) => { finish = () => fail ? reject(new Error('read failed')) : resolve(part); });
      for (const type of ['seeked', 'pause', 'error']) player.addEventListener(type, () => events.push(type));
      const pending = player.prepare(70);
      store.readRange = read;
      for (const f of p.hook.on.pagehide) f({ persisted });
      const place = [...p.saved.keys()].find(k => k.endsWith('_at')), left = JSON.parse(p.saved.get(place)).t;
      if (!persisted) await open({ saved: p.saved }).$('clearCaches').onclick();
      finish(); await pending.catch(() => {});
      if (persisted) {
        const back = () => { for (const f of p.hook.on.pageshow || []) f({ persisted: true }); };
        back(); await player.play(); const resumed = [left, player.currentTime, player.paused];
        player.pause();
        for (const f of p.hook.on.pagehide) f({ persisted });
        await open({ saved: p.saved }).$('clearCaches').onclick();
        back(); await player.play(); player.pause();
        for (const f of p.hook.on.pagehide) f({ persisted });
        return [...resumed, p.saved.has(place)];
      }
      return [left, p.saved.has(place), events];
    };
    return { failed: await visit(false, true), done: await visit(false, false), back: await visit(true, false) };
  },
  // The menu of channels: with more than one, its last row says where several are heard together. It is no channel, and it follows the language.
  async channelMenu() {
    const open2 = async files => { const p = open(); await p.pick(files); await p.load(); return p; }, rows = p => p.$('ch').own.map(o => [o.tag, o.value, o.label]);
    const two = await open2(minutes(2, ms => [g726('A1', ms), g726('C1', ms), g726log(ms)])), seen = [rows(two)]; two.page.VDRI18n.setLocale('en'); seen.push(rows(two));
    return { two: seen, one: rows(await open2(recorded(2))) };
  },
  // More entries than can be passed as arguments in one call. The only recording comes after all the unrelated files.
  async largeFolder() {
    const p = open({ local: remembered() }), root = folder([g726('A1', T)]);
    root.entries = async function* () {
      for (let i = 0; i < 150000; i++) yield ['note' + i + '.txt', { kind: 'file' }];
      yield* this.inside;
    };
    await p.choose(root);
    return [!!p.$('loadbtn').disabled, p.S.cls?.audio.A1?.length, await p.load()];
  },
  // The folders of earlier visits are in view on arrival and fold away once one with a recording is chosen, also on the very first visit.
  async otherFolders() {
    const local = remembered(), out = [], seen = async p => { await wait(5); out.push(p.$('recentFolders').hidden ? null : !!p.$('recentFolders').open); };
    const first = open({ local }); await seen(first); await first.choose(folder(recorded(2))); await seen(first);
    const next = open({ local }); await seen(next); await next.choose(folder([new MemFile('EXPORT/notes.txt', new Uint8Array(3))])); await seen(next); await next.choose(folder(recorded(2))); await seen(next);
    return out;
  },
  // What was typed belongs to the recording it was typed for: not to the folder chosen next, not to another recording of the same folder or place.
  async whoseInputs() {
    const under = (name, files) => files.map(f => new MemFile(f.webkitRelativePath.replace('EXPORT', 'EXPORT/' + name), f.bytes)), fields = p => ['cname', 'evt', 'wstart', 'wend'].map(id => p.$(id).value);
    const press = async (p, source, id = '') => { p.$('dirsum').dispatchEvent({ type: 'click', target: { id, closest: () => source == null ? null : { dataset: { source } } } }); await wait(5); while (p.$('dirsum').hasAttribute('aria-busy')) await wait(2); };
    const named = p => [p.$('dirsum').textContent.split('\n')[0].replace(/^.*：/, ''), ...fields(p)], buttons = p => ['sourceSwitch', 'indexFresh'].map(id => p.$('dirsum').innerHTML.includes('id="' + id + '"'));
    // One after the other on the same page, the second by either way of choosing.
    const next = async (...ways) => { const p = open({ local: remembered() }); await wait(5); for (const [k, way] of ways.entries()) { const files = recorded(6 + k * 3, T + k * 60 * MIN); await (way === 'folder' ? p.choose(folder(files)) : p.pick(files)); if (!k) { type(p, 'cname', 'ALPHA'); type(p, 'wstart', '08:02'); } } return [fields(p), await p.load(), p.$('sessioninfo').textContent.includes('ALPHA')]; };
    // Two recordings of the same hour. X is loaded; on the second visit Y is only looked at; the third one goes on with the folder.
    const saved = new Map(), local = remembered(), files = [...under('X', recorded(6)), ...under('Y', minutes(6, ms => [g726('A1', ms), g726('A2', ms), g726log(ms)]))], both = folder(files), visit = async () => { const p = open({ saved, local }); await wait(5); return p; };
    const one = await visit(); await one.choose(both); const list = one.$('dirsum').innerHTML.match(/data-source/g).length; await press(one, '0'); type(one, 'cname', 'SHIP X'); type(one, 'evt', '08:03'); await one.load(); await wait(10); saved.set(...copy(one.S.keptAs, '2030-01-02T03:04:05.000Z'));
    const two = await visit(), kept = p => p.$('keptLines').textContent, before = kept(two); await two.choose(); const x = named(two); await press(two, null, 'sourceSwitch'); await press(two, '1'); const y = named(two); await press(two, null, 'sourceSwitch'); await press(two, '0'); const back = named(two); await press(two, null, 'sourceSwitch'); await press(two, '1'); await wait(10);
    const three = await visit(), after = kept(three); await three.choose(); const goesOn = named(three), again = [buttons(three)]; type(three, 'cname', 'SHIP Y'); await press(three, null, 'indexFresh'); again.push(buttons(three), named(three));
    // The same place holds another recording of the same time.
    const place = folder(recorded(6)), four = await visit(); await four.choose(place); type(four, 'cname', 'SHIP X'); type(four, 'evt', '08:03'); await four.load(); await wait(10);
    const five = await visit(); await five.choose(Object.assign(folder(recorded(9)), { isSameEntry: place.isSameEntry })); const other = fields(five);
    // The day of the accident chosen first, then the zone, then the time.
    const six = open(); await six.pick([0, 1, 2].flatMap(d => recorded(3, T + d * 1440 * MIN))); type(six, 'evtdate', '2030-01-02'); type(six, 'tz', '9'); const day = six.$('evtdate').value; type(six, 'evt', '09:01');
    return { next: [await next('files', 'files'), await next('folder', 'folder')], list, before, x, y, back, after, goesOn, again, other, day: [day, await six.load()] };
  },
  // Lines typed on an earlier visit are announced on the first page: of the recording worked on last, and of the one chosen once it is known.
  // Copies that are damaged, older, empty or of a later format are passed over, and nothing is written before loading.
  async keptLines() {
    const saved = new Map(), local = remembered();
    const message = p => p.$('keptLines').hidden ? null : p.$('keptLines').textContent;
    const said = async p => { await wait(0); return message(p); };
    // The folder summary can be ready before the saved transcript is matched. For the two
    // indexed recordings below, wait for identification, independently of the message we expect.
    async function indexedMessage(p, handle) {
      await p.choose(handle);
      const deadline = performance.now() + 5000;
      while (!p.S.identity) {
        if (performance.now() >= deadline) throw new Error('Recording was not identified');
        await wait(2);
      }
      return message(p);
    }
    const first = open({ saved, local }), none = [await said(first)]; await first.choose(folder(recorded(3))); none.push(await said(first)); await first.load(); await wait(5);
    const own = first.S.keptAs, other = c => c.repeat(64), later = '2031-01-01T00:00:00.000Z', keep = (...a) => saved.set(...copy(...a));
    keep(own, '2030-01-02T03:04:05.000Z');
    keep(other('1'), later, { version: 9 }); keep(other('2'), later, { state: {} }); keep(other('3'), 'x'); keep(other('4'), later, { version: 2 }); keep(other('5'), later, { state: { A1: [{ ...line(1), end: 0 }] } });
    for (const [c, text] of [['6', '{'], ['7', 'null'], ['8', '5'], ['9', '[]']]) saved.set('vdrreview4:' + other(c) + ':2030-01-01', text);
    saved.set('vdrreview4:' + own + ':2030-01-01_at', '{}');
    // The next day: before and after the folder is opened again, and in another language. Then another folder is chosen, and the first one by its files.
    const next = open({ saved, local }), day = [await said(next)], before = [...saved].join();
    // Previewing the saved period, finding earlier lines and loading should share one pair of ids per selection.
    const index = vm.runInContext('VDRLocal', next.page), computed = new Map(), steps = ['recordingIdentity', 'recordingContents'];
    for (const step of steps) {
      const run = index[step];
      index[step] = (cls, ...args) => {
        if (!computed.has(cls)) computed.set(cls, []);
        computed.get(cls).push(step);
        return run(cls, ...args);
      };
    }
    day.push(await indexedMessage(next)); const continued = next.S.cls;
    const same = before === [...saved].join(); next.page.VDRI18n.setLocale('en'); day.push(await said(next)); next.page.VDRI18n.setLocale('zh-TW');
    await next.pick(recorded(2, T + 90 * MIN)); day.push(await said(next)); await next.pick(recorded(3)); const back = [await next.load(), next.$('edsave').textContent];
    const assert = require('node:assert/strict');
    assert.deepEqual(computed.get(continued), steps);
    assert.deepEqual(computed.get(next.S.cls), steps);
    assert.equal(next.S.contents, first.S.contents);
    // Another folder, loaded before without typing: once it is known, there is nothing to say of it.
    const quiet = folder(recorded(2, T + 90 * MIN)), once = open({ saved, local }); await once.choose(quiet); await once.load(); await wait(5);
    const again = open({ saved, local }), elsewhere = [await said(again), await indexedMessage(again, quiet)];
    // A second recording, typed later, whose folder is not remembered.
    keep(other('b'), '2030-02-03T00:00:00.000Z', { t0_utc: new Date(T + 90 * MIN).toISOString(), state: { A1: [line(1)] } });
    const third = open({ saved, local }), both = await said(third); third.$('clearCaches').onclick(); await wait(20); const cleared = [await said(third), saved.size];
    const refused = open({ blocked: true }); await refused.pick(recorded(3));
    return { none, day, same, back, elsewhere, both, cleared, refused: [await said(refused), await refused.load()] };
  },
  // Pictures of radar or electronic chart that the index names are said before loading, and not opened for it.
  async pictures() {
    const run = async name => { let read = 0; const p = open(), picture = new MemFile('EXPORT/Internal_Storage/visual/203001010000/' + name, new Uint8Array(100)); picture.delay = () => { read++; }; return [(await p.pick([...minutes(2, ms => aac('A1', ms)), picture])).split('\n').filter(l => l.includes('畫面')), read]; };
    return [await run('E1_000000_A.dat'), await run('notes.txt')];
  },
  // A folder the browser does not let us read takes the place of the one chosen before, as any new choice does.
  async refused() {
    const p = open(); await p.pick(minutes(3, ms => [g726('A1', ms), g726log(ms)])); const before = p.$('loadbtn').disabled;
    p.page.showDirectoryPicker = async () => { throw Object.assign(new Error('not here'), { name: 'SecurityError' }); };
    vm.runInContext('VDRLocal', p.page).canRemember = () => true; p.$('fdirBtn').onclick(); await wait(5);
    return [before, p.$('loadbtn').disabled, p.$('dirsum').textContent, await p.load(), p.$('mainpane').hidden];
  },
  // Dates and times typed while the folder is still being read, and charts that are still being read when loading starts.
  async early() {
    const fields = p => ['evtdate', 'evt', 'wstart', 'wend'].map(id => p.$(id).value);
    const typed = async values => {
      const p = open(), files = minutes(6, ms => [g726('A1', ms), g726log(ms)]); for (const f of files) f.delay = () => wait(5);
      const done = p.pick(files); await wait(1);
      for (const [id, value] of Object.entries(values)) { p.$(id).value = value; p.$(id).dispatchEvent({ type: 'input' }); }
      await done; const first = fields(p);
      p.$('fdir').onchange({ target: { files: minutes(6, ms => [g726('A1', ms), g726log(ms)]) } });   // typed for the folder before
      while (p.$('dirsum').hasAttribute('aria-busy')) await wait(2);
      return [first, fields(p)];
    };
    // A folder opened before gets back what was kept with it, except for what is typed meanwhile; so does one of several recordings in a folder.
    const all = ['tz', 'evtdate', 'evt', 'span', 'wstart', 'wend', 'cname'], kept = { tz: '9', evtdate: '2030-01-01', evt: '09:03', span: '1', wstart: '2030-01-01 09:02:00', wend: '2030-01-01 09:04:00', cname: 'SYNTHETIC' };
    const again = async values => {
      const p = open(), files = minutes(6, ms => [g726('A1', ms), g726log(ms)]); await p.pick(files); for (const f of files) f.delay = () => wait(5);
      for (const id of all) p.$(id).value = kept[id];
      p.$('dirsum').dispatchEvent({ type: 'click', target: { id: 'indexFresh', closest: () => null } });
      for (const id of all) p.$(id).value = { tz: '9', span: '30' }[id] || ''; await wait(1);
      for (const [id, value] of Object.entries(values)) { p.$(id).value = value; for (const type of ['input', 'change']) p.$(id).dispatchEvent({ type }); }
      while (p.$('dirsum').hasAttribute('aria-busy')) await wait(2);
      return all.map(id => p.$(id).value);
    };
    const several = async () => {
      const p = open(), part = name => minutes(6, ms => [g726('A1', ms), g726log(ms)]).map(f => new MemFile(f.webkitRelativePath.replace('EXPORT', 'EXPORT/' + name), f.bytes));
      const done = p.pick([...part('A'), ...part('B')]); p.$('wstart').value = '2030-01-01 08:02:00'; p.$('wstart').dispatchEvent({ type: 'input' }); await done;
      p.$('wend').value = '2030-01-01 08:04:00'; p.$('wend').dispatchEvent({ type: 'input' });
      const choose = async (source, id = '') => { p.$('dirsum').dispatchEvent({ type: 'click', target: { id, closest: () => source == null ? null : { dataset: { source } } } }); await wait(1); while (p.$('dirsum').hasAttribute('aria-busy')) await wait(2); return fields(p); };
      const first = await choose('0'); await choose(null, 'sourceSwitch'); return [first, await choose('1')];
    };
    const p = open(), chart = chosen('a.zip', zip(['light_P_1.shp', points([120.3, 22.5])])); let read;
    chart.delay = () => new Promise(done => { read = done; });
    await p.pick([...minutes(3, ms => [g726('A1', ms), g726log(ms)]), new MemFile('EXPORT/Log/203001010000/L0030000.log', new Uint8Array(0))]);
    const charts = p.$('fchart').onchange({ target: { files: [chart], value: 'x' } }), message = await p.load(), drawn = [], draw = p.S.addCharts;
    p.S.addCharts = (layers, before) => { drawn.push(layers.map(l => l.name)); draw(layers, before); };
    read(); await charts;
    return { again: [await again({}), await again({ evt: '09:04' }), await again({ wend: '2030-01-01 09:05:00' }), await again({ tz: '8', cname: 'OTHER' })], several: await several(),
      none: await typed({}), time: await typed({ wstart: '08:01' }), incident: await typed({ evtdate: '2030-01-01', evt: '08:03' }), start: await typed({ wstart: '2030-01-01 08:01:00' }), message, drawn, summary: p.$('dirsum').textContent };
  },
  // The file of the sentences found follows the box, also right after typing.
  async rawFile() {
    const p = open(), files = [], names = ['GPZDA,000000.00,01,01,2030,00,00', 'HEHDT,045.0,T', 'HEHDT,046.0,T'];
    await p.pick(minutes(3, ms => [g726('A1', ms), g726log(ms, names)])); await p.load();
    vm.runInContext('VDRViewUtil', p.page).download = (name, blob) => files.push(blob);
    const csv = async words => { p.$('rawFilter').value = words; p.$('rawFilter').oninput(); await p.$('rawCsv').onclick(); return (await files.pop().text()).trim().split('\r\n').length - 1; };
    const found = [await csv('HDT'), await csv('ZDA'), await csv('')], note = p.$('rawCsvNote').textContent;
    await p.$('valuesCsv').onclick();
    return { found, notes: [note, p.$('valuesNote').textContent] };
  },
  // The ninth file cannot be read while seven others are still on their way: the reason stays, no progress is written over it.
  async progress() {
    const slow = (files, lost) => { files.forEach((f, k) => { f.delay = () => wait(k < 8 ? 1 : k === 8 ? 20 : 60); f.lost = () => lost && k === 8; }); return files; };
    const reading = open(), first = await reading.pick(slow(minutes(30, ms => aac('A1', ms)), true));
    await wait(150);
    const hashing = open(), files = slow(minutes(20, ms => g726('A1', ms)));
    await hashing.pick(files); files[8].lost = () => true;
    const second = await hashing.load();
    await wait(150);
    return { reading: first, later: reading.$('dirsum').textContent, bar: !reading.$('dirprog').hidden, hashing: second, still: hashing.$('loadmsg').textContent };
  },
  // The first minute cannot be read at the moment the main screen opens (a disk that woke up late), and can be a moment later.
  async firstMinute() {
    const p = open(), files = minutes(3, ms => [g726('A1', ms), g726log(ms)]);
    let away = true;
    for (const f of files) f.lost = () => away && !p.$('mainpane').hidden;
    await p.pick(files);
    const message = await p.load(), status = p.$('playstatus').textContent, shown = !p.$('mainpane').hidden;
    away = false; await p.$('playbtn').onclick();
    for (let i = 0; i < 1000 && p.$('playstatus').textContent; i++) await wait(10);
    p.page.VDRI18n.setLocale('en');
    return { message, shown, status, after: p.$('playstatus').textContent, playing: !p.page.__vdrReview.player.paused, identity: p.S.identity, language: p.$('datast').textContent };
  },
  // An error in the map, which is drawn first: the clock and the other panels go on, the sound too, and the page says so.
  async brokenPanel() {
    const p = open(), told = [];
    process.on('uncaughtException', error => { told.push(error.message); for (const f of p.hook.on.error) f({ error }); });
    await p.pick(minutes(3, (ms, k) => [g726('A1', ms), g726log(ms, ['HEHDT,' + (100 + 10 * k) + '.0,T'])]));
    const message = await p.load(), { player } = p.page.__vdrReview, before = p.$('playstatus').textContent;
    p.hook.on.error.forEach(f => f({ message: 'ResizeObserver loop completed with undelivered notifications.' }));
    const quiet = p.$('playstatus').textContent;
    Object.defineProperty(p.$('mapInterp'), 'hidden', { get: () => true, set() { throw new Error('invented fault'); } });
    await p.$('playbtn').onclick(); player.currentTime = 125; await wait(30);
    return { message, before, quiet, told: [...new Set(told)], said: p.$('playstatus').textContent, clock: p.$('clock').textContent, heading: p.$('shipNow').textContent.includes('120.0'), at: player.currentTime, playing: !player.paused };
  },
  // The main screen itself fails: the start page is shown again with the reason.
  async mainScreen() {
    const p = open();
    await p.pick(minutes(2, ms => g726('A1', ms)));
    p.page.L.map = () => { throw new Error('invented fault'); };
    const message = await p.load();
    return { message, start: !p.$('loadpane').hidden, main: !p.$('mainpane').hidden, stop: !p.$('loadcancel').hidden };
  },
  // The VHF channel and the heading had stopped before the chosen period: both are named, not left out.
  async silent() {
    const p = open(), turn = Array.from({ length: 60 }, () => 'HEHDT,45.0,T');
    await p.pick(minutes(12, (ms, k) => [g726('A1', ms), ...(k < 5 ? [g726('C1', ms)] : []), g726log(ms, k < 5 ? turn : undefined)]));
    const message = await p.load('08:08:00', '08:12:00'), rows = p.$('coverage').innerHTML.split('class="cov-row"').slice(1).map(r => [/title="([^"]*)"/.exec(r)[1], /cov-share">([^<]*)/.exec(r)[1]]);
    return { message, channels: Object.keys(p.page.__vdrReview.channels), omitted: p.S.skippedChannels, status: p.$('datast').textContent, alert: p.said('dataalert'), rows };
  },
  // Interrupted copies: the last minute of a channel cut short and an empty file in the middle, both G.726.
  async damaged() {
    const p = open(), files = minutes(6, ms => [g726('A1', ms), g726('C1', ms), g726log(ms)]);
    files[15] = cut(files[15], 200000); files[7] = cut(files[7], 0);
    const summary = await p.pick(files), message = await p.load(), player = p.page.__vdrReview;
    const gaps = Object.fromEntries(Object.entries(player.channels).map(([ch, c]) => [ch, c.qa.gaps]));
    return { summary, message, gaps, status: p.$('datast').textContent, alert: p.said('dataalert') };
  },
  // JCY-1900: one sound file cut short, one empty log and one log cut short; all the rest is whole.
  async damagedStamped() {
    const p = open(), turn = Array.from({ length: 60 }, () => 'HEHDT,45.0,T'), files = minutes(6, ms => [aac('A1', ms), stampedLog(ms, turn)]);
    files[4] = cut(files[4], 1000); files[5] = cut(files[5], 0); files[9] = cut(files[9], 999);
    const summary = await p.pick(files), message = await p.load();
    return { summary, message, unread: p.S.unreadWithin(-Infinity, Infinity, 0).map(f => [f.path, f.error.i18nKey]), logs: p.S.logSources.length, alert: p.said('dataalert'), status: p.$('datast').textContent, coverage: p.$('coverage').textContent };
  },
  // Twelve minutes, three of them read; the sentences of minutes 3, 5 and 8 and the sound of minute 6 are cut short. Which are named, without a correction of the clock and with two.
  async damagedCorrected() {
    const p = open(), turn = Array.from({ length: 60 }, () => 'HEHDT,45.0,T');
    await p.pick(minutes(12, (ms, k) => [k === 6 ? cut(aac('A1', ms), 1000) : aac('A1', ms), [3, 5, 8].includes(k) ? cut(stampedLog(ms, turn), 999) : stampedLog(ms, turn)]));
    const message = await p.load('08:05:00', '08:08:00'), named = () => [...p.$('datast').textContent.matchAll(/(A1|L)_0(\d)00/g)].map(m => m[1] + m[2]);
    const correct = seconds => { p.$('tcofs').value = String(seconds); p.$('tcbasis').value = 'made up'; p.$('tcok').onclick(); return named(); };
    return { message, none: named(), later: correct(60.5), earlier: correct(-120), back: correct(0) };
  },
  // FURUNO: an empty sound file, a sentence far from the time of its block, and a clock put right by 90 s inside a block. The rest is read.
  async damagedFuruno() {
    const run = async (count, change, place) => {
      const p = open(), summary = await p.pick(furuno(count, change, place)), message = await p.load(), { channels } = p.page.__vdrReview || {};
      return { summary: summary.split('\n').filter(line => /讀不出|空的/.test(line)), message, coverage: p.$('coverage').textContent, gaps: channels && Object.fromEntries(Object.entries(channels).map(([ch, c]) => [ch, c.qa.gaps.map(g => g.map(Math.round))])),
        unread: p.S.unreadWithin?.(-Infinity, Infinity, 0).map(f => [f.path, f.error.i18nKey, f.sentences || false]), status: p.$('datast').textContent.split('\n').filter(line => line.includes('讀不出')) };
    };
    const one = (k, m, ms) => { if (k === 3) m.serial = m.serial.replace(new Date(ms + 4100).toISOString().slice(11, 23), new Date(ms + 4100 + 50 * MIN).toISOString().slice(11, 23)); };
    const jump = (k, m, ms) => { if (k === 3) m.serial = Array.from({ length: 15 }, (_, s) => furunoLine(ms + s * 1000 + (s > 7 ? 90000 : 0), 'HEHDT,90.0,T')).join(''); };
    return { none: await run(8), sound: await run(8, (k, m) => { if (k === 2) m.audio1 = ''; }), far: await run(8, one), set: await run(8, jump, k => [1, 5000 + k, T + k * 15000 + (k > 3 ? 90000 : 0)]), all: (await run(3, (k, m) => { m.audio0 = m.audio1 = ''; })).summary };
  },
  // Two tracks, the lower number with the later blocks: read in the order of time.
  async tracksOutOfOrder() {
    const p = open(), says = k => k < 3 ? 'EARLIER' : 'LATER';
    await p.pick(furuno(6, (k, m, ms) => { m.serial += [voyage(200000001, says(k)), sails(200000001, 10, 120), sails(200000002, 10.002, 120, 'VDO')].map((body, i) => furunoLine(ms + 5000 + i * 100, body)).join(''); }, k => [k < 3 ? 2 : 1, 5000 + k, T + k * 15000]));
    const message = await p.load();
    return { message, blocks: p.S.cls.furunoBlocks.map(b => (b.start - T) / 1000), ships: [...p.$('other').options].map(o => o.textContent) };
  },
  // HLD-B: the export, one hour folder itself, and two at once: the list of each hour is found and the changed file named. A first settings file that is empty, one that is cut, and an empty one in a folder without sound.
  async hourFolders() {
    const changed = made => { const name = Object.keys(made).find(n => n.endsWith('.dat')); made[name] = Buffer.from(made[name].toString().replace('HEHDT,90.0', 'HEHDT,91.0')); };
    const run = async files => { const p = open(), summary = await p.pick(files), { digest, config } = p.S.cls.hldb; return { digest: [digest.files, digest.unchecked_files, digest.mismatched], logs: p.S.cls.logs.length, lines: config?.lines.map(l => l.name) ?? null, unread: (p.S.cls.unread || []).map(f => [f.path, f.error.i18nKey]), said: summary.split('\n').filter(line => line.includes('⚠')) }; };
    const ini = Buffer.from('[Audio]\r\nLine1=INVENTED BRIDGE,1\r\n');
    return { export: await run(hourFolder(T, 3, 'EXPORT/', { change: changed })), hour: await run(hourFolder(T, 3, '', { change: changed })), two: await run([...hourFolder(T, 3, '', { change: changed }), ...hourFolder(T + 60 * MIN, 3, '')]),
      settings: await run(hourFolder(T, 3, 'EXPORT/', { settings: g => g ? ini : Buffer.alloc(0) })), cutSettings: await run(hourFolder(T, 3, 'EXPORT/', { settings: g => g ? ini : ini.subarray(0, 9) })),
      silent: await open().pick(hourFolder(T, 3, 'EXPORT/', { settings: g => g ? ini : Buffer.alloc(0) }).filter(f => !f.name.endsWith('.ogg'))) };
  },
  // A text file with a name of FURUNO's beside the recording of another maker is no second recording.
  async trackText() {
    const beside = (name, bytes = 'saved by somebody') => new MemFile('EXPORT/' + name, Buffer.from(bytes)), run = async (...files) => { const p = open(); await p.pick(files); return [!p.$('loadbtn').disabled, Object.keys(p.S.cls?.audio || {})]; };
    return { itu: await run(itu(T), beside('Track.txt')), hldb: await run(...hourFolder(T, 1), beside('Track.txt'), beside('viewerConfig.dat')), both: await run(...hourFolder(T, 1), ...furuno(2)) };
  },
  // Nothing but damaged files: refused with the reason and the name of the first one.
  async allDamaged() {
    const p = open(), q = open();
    return [await p.pick([cut(aac('A1', T), 1000)]), await q.pick([cut(g726('A1', T), 1000)]), p.$('loadbtn').disabled];
  },
  // 40 s of the second minute of an .itu export are no sound, and two blocks of the third: the first is a gap, zero-filled.
  async lostBlocks() {
    const p = open(), summary = await p.pick([itu(T), itu(T + MIN, [500, 2500]), itu(T + 2 * MIN, [100, 102])]), message = await p.load();
    const { store, channels } = p.page.__vdrReview, r = await store.readRange('A1', 60, 120), whole = await store.readRange('A1', 120, 180);
    const peak = (pcm, from, to) => pcm.subarray(from * 16000, to * 16000).reduce((most, x) => Math.max(most, Math.abs(x)), 0);
    return { summary, message, gaps: channels.A1.qa.gaps, alert: p.said('dataalert'), coverage: p.$('coverage').textContent, read: r.qa.gaps, peaks: [peak(r.pcm, 0, 10), peak(r.pcm, 10, 50), peak(r.pcm, 50, 60)], sound: peak(whole.pcm, 0, 60) > 0, complete: whole.qa.gaps };
  },
  // Two voyages a month apart in one export: the break is named before loading, and a period inside it is refused before a file is read.
  async silentPeriod() {
    const p = open(), day = 1440 * MIN, files = minutes(3, ms => [g726('A1', ms), g726('A1', ms + 30 * day), g726log(ms)]);
    const summary = await p.pick(files), set = (id, value) => { p.$(id).value = value; p.$(id).dispatchEvent({ type: 'input' }); };
    let reads = 0; for (const f of files) f.delay = () => { reads++; };
    p.$('wstart').value = '2030-01-10 08:00:00'; p.$('wend').value = '2030-01-10 09:00:00';
    const chosen = await p.load();
    set('evtdate', '2030-01-12'); set('evt', '12:00:00');
    const incident = await p.load(), before = reads;
    set('evtdate', '2030-01-31'); set('evt', '08:01:00');
    return { summary, chosen, incident, before, after: await p.load(), start: p.page.__vdrReview.W0 - T };
  },
  // Many breaks: how many, and the three longest in order of time. A file one second short is none.
  async silentMany() {
    const p = open(), gaps = [0, 5, 6, 9, 10, 30, 32, 33, 34, 35, 36, 60];
    return p.pick(gaps.map(k => g726('A1', T + k * MIN)));
  },
  // A line far from the playback position, whose sound nobody has read yet: "Trim silence" reads the minutes it is in, no more.
  async unheard() {
    const p = open(), { init } = p.page.Editor; let ctx, editor;
    p.page.Editor = { ...p.page.Editor, init: given => { ctx = given; return editor = init(given); } };
    await p.pick(minutes(8, ms => [g726('A1', ms)])); await p.load();
    const minutesRead = () => { const known = ctx.envKnown('A1'), per = ctx.ENVR * 60; return Array.from({ length: 8 }, (_, k) => known.slice(k * per, (k + 1) * per).every(Boolean)); };
    editor.state().A1.push({ id: 7, start: 295, end: 305, text: 'x', spk: '', st: 1, ovl: false }); editor.render();
    const press = (id, target) => p.$(id).dispatchEvent({ type: 'click', target: { closest: target, classList: { contains: () => false } }, preventDefault() {} });
    const row = Object.assign(p.$('row'), { dataset: { id: '7', ch: 'A1' } }), before = minutesRead();
    press('edlist', q => q === '.er' ? row : null); press('edtool', () => ({ dataset: { a: 'trim' } }));
    const says = [p.$('edsave').textContent]; while (p.$('edsave').textContent === says[0]) await wait(2);
    return { before, after: minutesRead(), says: [...says, p.$('edsave').textContent] };
  },
  // A file changed after it was opened: the reason stands beside the failure, not behind a fold.
  async changed() {
    const p = open(), files = minutes(2, ms => [g726('A1', ms), g726log(ms)]);
    await p.pick(files);
    let reads = 0; const log = files[1], bytes = log.bytes;
    log.delay = () => { if (++reads > 1) log.bytes = Uint8Array.from(bytes, (b, i) => i === 10 ? b ^ 1 : b); };
    return { message: await p.load(), html: p.$('loadmsg').innerHTML };
  },
  // What the main screen needs is read while the period is still on the form. Pressing "Load" takes it over when it is of this very period, and nothing is read twice.
  async ahead() {
    const make = (name = 'EXPORT') => minutes(8, (ms, k) => [g726('A1', ms), g726log(ms, ['GPZDA,000000.00,01,01,2030,00,00', 'HEHDT,' + (90 + k) + '.0,T'])]).map(f => new MemFile(f.webkitRelativePath.replace('EXPORT', name), f.bytes));
    const shown = p => JSON.stringify([p.S.logSources, p.S.conning, p.S.raw, p.S.streams, p.S.inputs, p.S.aisTexts, p.S.fixChanges]);
    const run = async (files, then) => {
      let reads = 0; for (const f of files) if (/\.log$/.test(f.name)) f.delay = () => { reads++; };
      const p = open(); await p.pick(files);
      const calm = async () => { for (let n = -1; n !== reads;) { n = reads; await wait(450); } return reads; };
      return { p, said: await then(p, calm, () => reads), reads, shown: shown(p) };
    };
    const only = ({ said, reads, shown: s }) => ({ said, reads, shown: s }), part = ['08:02:00', '08:05:00'];
    const until = async (count, enough) => { for (let n = 0; n < 1000 && count() < enough; n++) await wait(5); return count(); };   // without reading ahead it never comes to that
    const direct = only(await run(make(), p => p.load())), early = await run(make(), async (p, calm) => [await calm(), await p.load()]);
    const cut = only(await run(make(), p => p.load(...part))), later = only(await run(make(), async (p, calm) => { const before = await calm(); type(p, 'wstart', '2030-01-01 ' + part[0]); type(p, 'wend', '2030-01-01 ' + part[1]); return [before, await calm(), await p.load()]; }));
    const unseen = only(await run(make(), async (p, calm) => [await calm(), await p.load(...part)]));   // changed without a word to the page
    const words = only(await run(make(), async (p, calm) => { const before = await calm(); p.page.VDRI18n.setLocale('en'); return [before, await p.load()]; }));
    // A file that cannot be read is told when "Load" is pressed, not before; once it is back, the next press reads it.
    const files = make(); let gone = true; files.at(-1).lost = () => gone;
    const lost = only(await run(files, async (p, calm) => { await calm(); const quiet = [p.$('loadmsg').textContent, p.$('loadbtn').disabled], first = await p.load(); gone = false; return [quiet, first, await p.load()]; }));
    // The disk is away for a moment while it is read, and back before "Load" is pressed: no picture is missing.
    const shots = minutes(12, (ms, k) => [aac('A1', ms), stampedLog(ms, ['HEHDT,' + (90 + k) + '.0,T']), ecdis(ms)]); let away = false, shot = 0;
    for (const f of shots) { f.lost = () => away; if (/visual/.test(f.webkitRelativePath)) f.delay = async () => { if (++shot === 5) { away = true; setTimeout(() => { away = false; }, 25); } }; }
    const q = open(); await q.pick(shots); await until(() => shot, 5); await wait(100);
    const moment = { said: await q.load(), frames: q.S.screens.frames.length, errors: q.S.screens.errors.length };
    // It is away when "Load" is pressed, though everything was read before.
    const all = make(); let out = false; for (const f of all) f.lost = () => out;
    const pulled = only(await run(all, async (p, calm) => { await calm(); out = true; const first = await p.load(), opened = !!p.$('loadpane').hidden; out = false; return [first, opened, await p.load()]; }));
    // Each format has its files in its own way: FURUNO with one file per item, the first block with sound only.
    const items = furuno(6, (k, members) => { if (!k) delete members.serial; }), b = open(); let none = false; for (const f of items) f.lost = () => none;
    await b.pick(items); await wait(900); none = true; const noDisk = await b.load(); none = false; const c = open(); await c.pick(items); await wait(900);
    const soundFirst = [noDisk, await c.load(), c.S.logSources.length];
    // The first file by name is empty: there is nothing in it that could not be read.
    const silent = furuno(6, (k, members) => { members.alarmblock = ''; }).sort((x, y) => x.name < y.name ? -1 : 1), d = open(); let unplugged = false; for (const f of silent) f.lost = () => unplugged;
    await d.pick(silent); await wait(900); unplugged = true; const emptyFirst = [await d.load(), !!d.$('loadpane').hidden];
    // The period is changed while pictures are read for it: none is read after those under way.
    const many = minutes(100, ms => [aac('A1', ms), stampedLog(ms, ['HEHDT,90.0,T']), ecdis(ms)]); let looked = 0; for (const f of many) if (/visual/.test(f.webkitRelativePath)) f.delay = async () => { looked++; await wait(5); };
    const e = open(); await e.pick(many); const begun = await until(() => looked, 30); type(e, 'wstart', ''); await wait(500); const calledOff = [begun, looked - begun];
    // Another recording is chosen while this one is being read: it is read no further.
    const slow = make('OLD'); let seen = 0; for (const f of slow) if (/\.log$/.test(f.name)) f.delay = async () => { seen++; await wait(400); };
    const p = open(); await p.pick(slow); await until(() => seen, 1); await p.pick(make()); const at = seen; await wait(900);
    return { direct, early: only(early), cut, later, unseen, words, lost, moment, pulled, soundFirst, emptyFirst, calledOff, other: { later: seen - at, all: slow.length / 2, said: await p.load(), of: [...new Set(p.S.logSources.map(x => x.file.split('/')[0]))] } };
  },
  // While a recording is loading, the buttons of the summary do nothing and stay off, also when the page is written anew in another language.
  async whileLoading() {
    const part = (name, heading) => minutes(6, ms => [g726('A1', ms), g726log(ms, ['GPZDA,000000.00,01,01,2030,00,00', 'HEHDT,' + heading + '.0,T'])]).map(f => new MemFile(f.webkitRelativePath.replace('EXPORT', 'EXPORT/' + name), f.bytes));
    const run = async (lost, listed = false) => {
      const p = open(), A = part('A', 45), B = part('B', 90), box = p.$('dirsum'), press = async (id, source) => { box.dispatchEvent({ type: 'click', target: { id, closest: () => source == null ? null : { dataset: { source } } } }); await wait(1); while (box.hasAttribute('aria-busy')) await wait(2); };
      let html = box.innerHTML, made = null;   // the buttons of the summary: new ones, and not off, each time it is written
      Object.defineProperty(box, 'innerHTML', { get: () => html, set: v => { html = v; made = null; box.textContent = plain(v); } });
      p.$('loadpane').querySelectorAll = () => made ||= html.match(/<button[^>]*>/g)?.map(tag => Object.assign(node('button'), { id: /id="(\w+)"/.exec(tag)?.[1] || '', disabled: / disabled/.test(tag) })) || [];
      const off = () => p.$('loadpane').querySelectorAll().map(b => [b.id, b.disabled]);
      await p.pick([...A, ...B]); await press('', '0'); const before = off();
      let go; const gate = new Promise(done => { go = done; });   // the logs of A are held back until everything was pressed
      for (const f of A) if (/\.log$/.test(f.name)) f.delay = () => p.$('loadmsg').textContent.startsWith('讀取航行') ? gate : wait(1);
      const done = p.load(); while (!p.$('loadmsg').textContent.startsWith('讀取航行')) await wait(1);
      const loading = off(); p.page.VDRI18n.setLocale('en'); const redrawn = off(); for (const f of A) f.lost = () => lost;
      const late = { files: B, value: 'B' };   // the browser's own window for a folder: it was still listing this one when loading began
      if (listed) p.$('fdir').onchange({ target: late }); else { await press('sourceSwitch'); await press('', '1'); await press('indexFresh'); }
      while (box.hasAttribute('aria-busy')) await wait(2);
      go();
      const said = await done, of = paths => [...new Set(paths.map(x => x.split('/')[0]))];
      return { before, loading, redrawn, said, sound: of(Object.values(p.S.cls.audio).flat().map(f => f.path)), sentences: of((p.S.logSources || []).map(x => x.file)), after: off(), window: late.value };
    };
    return { loaded: await run(false), failed: await run(true), listed: await run(false, true) };
  },
  // Another folder is chosen while one is still being read, whatever its format, or listed: that one is left where it is.
  async overtaken() {
    const count = 60, second = minutes(3, ms => aac('A1', ms)), each = make => [...Array(count).keys()].flatMap(k => make(T + k * MIN, k)), bad = name => new MemFile('Case/' + name, Buffer.from('not a recording'));
    const at = (ms, ...cuts) => cuts.map(([a, b]) => stamp(ms).slice(a, b)), track = new MemFile('Case/Track.txt', Buffer.from(each((ms, k) => 5000 + k + ',1,' + ms / 1000 + '\r\n').join('')));
    let seen = 0; const slow = async () => { seen++; await wait(4); };
    const layouts = {
      aac: () => each(ms => [aac('A1', ms)]),
      itu: () => each(ms => { const [y, m, d, h, n] = at(ms, [0, 4], [4, 6], [6, 8], [8, 10], [10, 12]); return [bad([y, m, d, h, n].join('-') + '/1.itu')]; }),
      hldb: () => each(ms => [bad(stamp(ms).slice(0, 10) + '/' + stamp(ms) + '_1.ogg')]),
      dm100: () => each((ms, k) => { const [day, hour, y, time] = at(ms, [0, 8], [8, 10], [2, 8], [8, 14]); return [bad(day + '/' + hour + '/AUD/' + y + ',' + time + ',A1,' + (k + 1) + '.spx')]; }),
      split: () => [track, ...each((ms, k) => [bad('serial.1.' + (5000 + k))])],
      // One large file, read a part at a time; it holds nothing but zeros.
      vee: () => { const all = 24 << 24, f = new MemFile('Case/EXPORT.vee', Buffer.alloc(0)); f.size = all; f.slice = (a, b) => ({ size: b - a, arrayBuffer: async () => { await f.delay?.(); return new ArrayBuffer(b - a); } }); return [f]; },
    };
    const run = async start => { seen = 0; const p = open({ local: remembered() }); start(p); for (let k = 0; seen < 6 && k < 200; k++) await wait(1); const summary = await p.pick(second), now = seen; await wait(100); return { seen, later: seen - now, own: /3 個錄音檔，AAC/.test(summary), ready: !p.$('loadbtn').disabled }; };
    const read = {}; for (const [name, make] of Object.entries(layouts)) read[name] = await run(p => { const files = make(); for (const f of files) f.delay = slow; p.$('fdir').onchange({ target: { files } }); });
    const listed = at => { for (const x of at.inside.values()) if (x.kind === 'file') { const get = x.getFile; x.getFile = async () => { await slow(); return get(); }; } else listed(x); return at; };
    return { read, listed: await run(p => { p.choose(listed(folder(layouts.aac()))); }) };
  },
  // Two chart files chosen 5 ms apart: [how long each takes to read, null for one that is no ZIP]. The later one counts; when it cannot be read, the earlier one stays.
  async chartsInARow() {
    const good = (name, ...at) => chosen(name, zip(['light_P_1.shp', points(...at)])), bad = name => chosen(name, 'not a ZIP'), layers = p => p.S.charts.map(l => [l.file, l.features.length]);
    const run = async (first, second) => {
      const p = open(), files = [first < 0 ? bad('first.zip') : good('first.zip', [120.3, 22.5]), second < 0 ? bad('second.zip') : good('second.zip', [120.4, 22.6], [120.5, 22.6])], said = [];
      [first, second].forEach((ms, k) => { files[k].delay = () => wait(Math.abs(ms)); });
      const choose = f => p.$('fchart').onchange({ target: { files: [f], value: 'x' } }), one = choose(files[0]); await wait(5); const two = choose(files[1]);
      await Promise.race([one, two]); said.push(p.$('chartsum').textContent); await Promise.all([one, two]); said.push(p.$('chartsum').textContent);
      return { layers: layers(p), said, busy: p.$('chartsum').hasAttribute('aria-busy') };
    };
    // Loading went ahead while the file chosen before was still being read; charts are added on the map in the meantime.
    const added = async name => {
      const p = open(), late = good('first.zip', [120.3, 22.5]), drawn = []; let go; late.delay = () => new Promise(done => { go = done; });
      await p.pick(recorded(2)); const done = p.$('fchart').onchange({ target: { files: [late], value: 'x' } }); await p.load();
      const draw = p.S.addCharts; p.S.addCharts = (on, off) => { drawn.push([on.map(l => l.file), off.map(l => l.file)]); draw(on, off); };
      await p.$('fchartAdd').onchange({ target: { files: [good(name, [120.4, 22.6], [120.5, 22.6])], value: 'x' } }); go(); await done;
      return { layers: layers(p), drawn };
    };
    return { slowFirst: await run(60, 1), slowSecond: await run(20, 60), unreadableSecond: await run(60, -1), unreadableFirst: await run(-60, 1), onTheMap: await added('added.zip'), sameOnTheMap: await added('first.zip') };
  },
  // The drive is pulled out while a remembered folder is loading, and the folder is opened again from the list: with what was typed last.
  async afterFailure() {
    const local = remembered(), files = recorded(12), ids = ['evtdate', 'evt', 'span', 'cname'], fields = p => ids.map(id => p.$(id).value), fill = (p, ...values) => values.forEach((v, k) => type(p, ids[k], v));
    const first = open({ local }); await first.choose(folder(files)); fill(first, '2030-01-01', '08:03', '5', 'BEFORE'); await first.load(); await wait(10);
    const p = open({ local }); await wait(10); await p.choose(); const kept = fields(p); fill(p, '2030-01-01', '08:06', '10', 'AFTER');
    for (const f of files) f.lost = () => true; const said = await p.load(); for (const f of files) f.lost = null;
    await wait(10); await p.choose();
    return { kept, said, back: fields(p) };
  },
  // "Cancel" while the files are being checked: the folder still brings back what was typed for it.
  async cancelled() {
    const local = remembered(), files = minutes(12, ms => [g726('A1', ms), g726log(ms)]), p = open({ local }), typed = { evtdate: '2030-01-01', evt: '08:06', span: '10', cname: 'SYNTHETIC' };
    await p.choose(folder(files)); for (const [id, value] of Object.entries(typed)) type(p, id, value);
    for (const f of files) f.delay = () => wait(15);
    p.$('loadbtn').onclick(); while (!/\d／24/.test(p.$('loadmsg').textContent)) await wait(1);
    const said = p.$('loadmsg').textContent; p.$('loadcancel').onclick(); for (const f of files) f.lost = () => true;   // the page is loaded anew
    await wait(60); for (const f of files) { f.lost = null; f.delay = null; }
    const again = open({ local }); await wait(10); await again.choose(null);
    return { said, typed, back: Object.fromEntries(Object.keys(typed).map(id => [id, again.$(id).value])) };
  },
  // A name copied from a table holds a tab, which the names of files may not.
  async tabInName() {
    const p = open(), names = [], made = p.page.document.createElement; p.$('exportCancel').hidden = true;
    p.page.document.createElement = tag => Object.assign(made(tag), { click() { names.push(this.download); } });
    await p.pick(minutes(6, ms => [g726('A1', ms), g726log(ms)])); type(p, 'cname', 'SHIP\tX'); await p.load();
    p.$('exportWhole').onclick(); await wait(5); for (let k = 0; k < 1000 && !p.$('exportCancel').hidden; k++) await wait(5);
    return { names, said: p.$('exportstatus').textContent };
  },
  // Closing the page or changing the source while an export runs, with nothing unsaved; and once it is done.
  async leaving() {
    const p = open(); p.$('exportCancel').hidden = true; const files = minutes(6, ms => [g726('A1', ms), g726log(ms)]);
    await p.pick(files); await p.load();
    const asked = []; let reloads = 0; p.page.location.reload = () => { reloads++; }; p.page.confirm = message => { asked.push(message); return false; };
    const made = p.page.document.createElement; p.page.document.createElement = tag => Object.assign(made(tag), { click() {} });   // the link of a download
    const leave = () => { let held = false; for (const f of [].concat(p.hook.on.beforeunload || [])) f({ preventDefault() { held = true; } }); p.$('changeSource').onclick(); return [held, asked.splice(0), reloads]; };
    for (const f of files) f.delay = () => wait(15);
    p.$('exportWhole').onclick(); await wait(30); const running = leave();
    for (let k = 0; k < 1000 && !p.$('exportCancel').hidden; k++) await wait(5);
    return { running, said: p.$('exportstatus').textContent, done: leave() };
  },
  // The other vessel, the AIS record and the language are changed while a video is being made, during its pictures or already while its sound is read: the film keeps those it began with.
  async film() {
   const run = async early => {
    const p = open(), g = p.page, I = g.VDRI18n, { $, frames, osel, sources } = studio(p, { on: stage => { if (early && stage === 'reading') change(); }, editor: () => ({ state: () => ({ A1: [{ id: 1, start: 0, end: 10, text: 'LINE', timing_review: true }] }) }) });
    const change = () => { osel.value = 'VESSEL-B'; $('aisSource').value = 'other'; I.setLocale('en'); };
    let turns = 0; vm.runInContext('VDRProject', g).yieldTask = async () => { if (++turns === 5 && !early) change(); await wait(1); };
    await $('exportVideo').onclick();
    const look = f => ({ color: Object.fromEntries(f.filter(([s]) => /^VESSEL/.test(s))), words: f.map(([s]) => s).filter(s => !/^VESSEL|^[\d.]+/.test(s)) });
    return { frames: frames.length, turns, first: look(frames[0]), last: look(frames.at(-1)), sources: [...new Set(sources)], page: I.getLocale() };
   };
   return { pictures: await run(false), sound: await run(true) };
  },
  // More lines than there is room for below the pictures: what stands there at the end, with who said it. `long` is as many rows.
  async filmLines() {
    const show = async lines => {
      const p = open(), { $, frames } = studio(p, { editor: () => ({ state: () => ({ A1: lines.map(([start, end, text], i) => ({ id: i + 1, start, end, text, spk: 'P' + (i + 1) })) }) }) });
      await $('exportVideo').onclick();
      return frames.at(-1).map(([s]) => s).filter(s => /^P\d$|^[a-z]\d(?:-|$)/.test(s)).map(s => s.slice(0, 2) + (s.endsWith('…') ? '…' : ''));
    };
    const long = (name, rows) => Array.from({ length: rows }, (_, i) => name + i + '-'.repeat(180)).join(' ');   // a row holds 184 letters
    return { over: await show([[0, 2, long('a', 2)], [3, 4, long('b', 2)], [5, 6, 'c0']]), still: await show([[0, 10, long('a', 2)], [3, 4, long('b', 2)], [5, 6, 'c0']]), one: await show([[0, 10, long('a', 6)]]) };
  },
  // A video stopped at each stage, and one that is finished: nothing stays open, only the finished one is saved, and the decoded sound is let go before the pictures are done.
  async filmStopped() {
    require('node:v8').setFlagsFromString('--expose-gc');
    const p = open(), gc = vm.runInNewContext('gc'), out = {};
    const frames = [0, 2, 4, 6, 8].map(s => ({ time: T + s * 1000 })), radar = { units: [{ img: { parentElement: { hidden: false } }, frames }], clock: { value: 'time' }, blob: async f => f };
    for (const stage of ['reading', 'decoding', 'sound', 'soundEnd', 'picture', 'pictureEnd', 'never']) {
      const said = [], saved = []; let seen = 0, gone = null;
      const s = studio(p, { radar, text: (_, key) => said.push(key), html: (_, f) => said.push(f()), downloadArchive: name => saved.push(name),
        on: name => { if (name === 'picture' && ++seen === 40) { gc(); gone = !s.sound.deref(); } if (name === stage && (name !== 'picture' || seen === 7)) s.$('exportCancel').onclick(); } });
      await s.$('exportVideo').onclick();
      out[stage] = [said.at(-1), saved.length, s.held, gone, s.$('exportCancel').hidden && !s.$('exportVideo').disabled];
    }
    return out;
  },
  // How many files are read of a new folder, of one opened before, of that again when the browser has no room left (the index of an earlier visit saves reading them), and once a digit of that index has changed.
  async noRoom() {
    const out = {};
    for (const [maker, files] of Object.entries({ jrc: minutes(20, ms => [aac('A1', ms)]), hldb: hourFolder(T, 2), itu: minutes(2, ms => [itu(ms)]), furuno: furuno(2) })) {
      const local = remembered();
      // Every page has files of its own: the one before may still be reading sound ahead.
      const visit = async (backend, load) => {
        let reads = 0; const dir = folder(files.map(f => Object.assign(new MemFile(f.webkitRelativePath, f.bytes), { delay: () => { reads++; } })));
        const p = open({ local: backend }); await p.choose(dir); const n = p.$('loadbtn').disabled ? null : reads; if (load) await p.load(); return n;
      };
      const full = { ...local, put: async () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); } };
      out[maker] = [await visit(local, true), await visit(local, false), await visit(full, false)];
      const [record] = await local.all('indexes'), file = Object.values(record.files)[0]; file.sha256 = file.sha256.replace(/^./, digit => digit === '0' ? '1' : '0'); await local.put('indexes', record);
      out[maker].push(await visit(local, false));
    }
    return out;
  },
};
/** The kept index of a recording with pictures of an ECDIS is written again only with something new in it: pictures of a period three hours later. The charts in use, the same on every picture, are one list. */
cases.keptIndex = async () => {
  const local = remembered(), put = local.put, files = [0, 1, 180, 181].flatMap(m => [aac('A1', T + m * MIN), stampedLog(T + m * MIN, ['HEHDT,90.0,T']), ecdis(T + m * MIN)]), writes = [];
  local.put = async (store, value) => { if (store === 'indexes') writes.push([Object.keys(value.files).length, Object.keys(value.screens || {}).length]); return put(store, value); };
  const visit = async (...period) => {
    const p = open({ local }); await p.choose(folder(files)); const before = writes.splice(0), message = await p.load(...period); await wait(20);
    const { frames, reused } = p.S.screens; return { message, before, writes: writes.splice(0), frames: frames.length, reused, lists: new Set(frames.map(f => f.charts)).size, charts: frames[0].charts.map(c => c.id) };
  };
  const out = [await visit('08:00:00', '08:02:00'), await visit('08:00:00', '08:02:00'), await visit('11:00:00', '11:02:00'), await visit('08:00:00', '11:02:00')];
  const [record] = await local.all('indexes'); delete record.files[files[1].webkitRelativePath];   // a file that could not be read on the visit before
  await open({ local }).page.VDRLocal.saveIndex(record.key, record, 1); writes.length = 0;
  return [...out, await visit('08:00:00', '08:02:00')];
};
/** Chart records of a .vee recording lie by the hundred in small pieces: they are read as many at a time as the pictures, and those that cannot be understood are named in their order. */
cases.chartRecords = async () => {
  const p = open(), bytes = Buffer.from('MADE UP'), sha256 = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  await p.pick(minutes(3, ms => [g726('A1', ms), g726log(ms)]));
  let live = 0, peak = 0;
  p.S.cls.screenTexts = Array.from({ length: 30 }, (_, i) => ({ path: 'made up #' + i, start: T, sha256, file: { size: bytes.length, arrayBuffer: async () => { peak = Math.max(peak, ++live); await wait(1 + i * 7 % 4); live--; return Uint8Array.from(bytes).buffer; } } }));
  const message = await p.load();
  return { message, peak, limit: p.page.VDR.READ_CONCURRENCY, errors: p.S.screens.errors.map(e => +e.path.split('#')[1]), kinds: [...new Set(p.S.screens.errors.map(e => e.error.i18nKey))] };
};
/** With the main screen open, what only the loading needed is gone: the sentences as they were read (a day has millions), the lists of the whole folder and the text of the AIS files. What is on screen goes on working. */
cases.letGo = async () => {
  require('node:v8').setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc'), local = remembered(), made = () => minutes(3, ms => [g726('A1', ms), g726log(ms, ['GPZDA,000000.00,01,01,2030,00,00', 'WIMWV,045.0,R,10.0,N,A', 'IIXDR,C,20.0,C,AIR', 'HEHDT,90.0,T'])]);
  // Of the times one names a zone and one does not: only such a text is kept until then.
  const head = 'time,mmsi,name,lat,lon\n', file = (name, mmsi) => ({ name, arrayBuffer: async () => new TextEncoder().encode(head + ['08:01:00', '08:02:00 +08:00'].map(t => '2030-01-01 ' + t + ',' + mmsi + ',MADE UP,24,121\n').join('')).buffer });
  const visit = async () => {
    const p = open({ local }), VDR = p.page.VDR, index = VDR.sourceIndex; let refs = [];
    VDR.sourceIndex = (recs, ...more) => { refs = recs.map(x => new WeakRef(x)); return index(recs, ...more); };
    try {
      await p.choose(folder(made())); await p.$('fcsv').onchange({ target: { files: [file('one.csv', 200000101)], value: 'x' } });
      const before = [!!p.S.csvTexts, p.$('dirsum').textContent.length > 0], message = await p.load();
      for (let i = 0; i < 5; i++) { await wait(5); gc(); }
      const alive = refs.filter(r => r.deref()).length;
      await p.$('fcsvAdd').onchange({ target: { files: [file('two.csv', 200000102)], value: 'x' } });
      const ships = Object.keys(p.S.csv.tracks), texts = p.S.csvTexts; p.page.VDRI18n.setLocale('en'); const english = /[\u4e00-\u9fff]/.test(p.$('dirsum').textContent), said = p.$('csvsum').textContent.split('\n')[0]; p.page.VDRI18n.setLocale('zh-TW');
      return { message, before, sentences: refs.length, alive, lists: [p.S.indexScreens, texts], reused: !!p.S.indexReuse, ships, english, said, unread: p.S.unreadWithin(T, T + MIN, 0).length };
    } finally { VDR.sourceIndex = index; }
  };
  return [await visit(), await visit()];
};
/** The table of the pictures as they were read, once it is stored. */
cases.letGoPictures = async () => {
  require('node:v8').setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc'), p = open({ local: remembered() }), { VDRSources } = p.page, read = VDRSources.screens; let table = null;
  VDRSources.screens = async what => { const x = await read(what); table = new WeakRef(x.read); return x; };
  try {
    await p.choose(folder(minutes(3, ms => [aac('A1', ms), stampedLog(ms, ['HEHDT,90.0,T']), ecdis(ms)]))); const message = await p.load();
    for (let i = 0; i < 100 && table.deref(); i++) { await wait(5); gc(); }
    return { message, pictures: p.S.screens.frames.length, gone: !table.deref() };
  } finally { VDRSources.screens = read; }
};
/** What `read` gives, and the megabytes that it keeps in memory. `again` reads a short text: a page keeps the text it matched last. */
function kept(read, again) {
  require('node:v8').setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc'), heap = () => { gc(); return process.memoryUsage().heapUsed / 1e6; }, before = heap(), result = read(); again();
  return [result, heap() - before];
}
/** The names of an AIS table, whose text is let go. */
cases.letGoTable = async () => {
  const { AISCSV } = open().page, read = (name, more = '') => AISCSV.parseCsvText('time,mmsi,name,lat,lon\n2030-01-01T08:00:00Z,200000101,' + name + ',1,2\n' + more, 8);
  const [{ names, rows }, megabytes] = kept(() => read('MADE UP VESSEL ONE', ('x'.repeat(99) + '\n').repeat(80000)), () => read('TWO'));
  return { names, rows, megabytes };
};
/** FURUNO: the readings of the inputs as they were read (thirty for each analogue input in every 15 s), once the panel has them, and the text of a block, of which only the sentences are used. */
cases.letGoFuruno = async () => {
  const p = open(), F = p.page.VDRFuruno, lists = [], reading = { id: 1, time: T, blockStart: T, state: 1, volts: 1, order: 0 };
  for (const [module, name] of [[F, 'digitalTimeline'], [p.page.VDRInputs, 'voltages']]) { const own = module[name]; module[name] = (list, ...more) => { lists.push(list); list.push(reading); return own(list, ...more); }; }
  await p.pick(furuno(2)); const message = await p.load();
  const [{ records }, megabytes] = kept(() => F.parseSerialText(furunoLine(T, 'HEHDT,90.0,T') + ('x'.repeat(99) + '\n').repeat(80000) + furunoLine(T, 'WIMWV,045.0,R,10.0,N,A'), T, 'x'), () => F.parseSerialText(furunoLine(T, 'HEHDT,90.0,T'), T, 'x'));
  return { message, lists: lists.map(l => l.length), shown: p.$('digitalList').textContent.includes('1'), megabytes, sentences: records.map(r => r.s) };
};
module.exports = { open, remembered, folder, MemFile, g726, g726log, aac, stampedLog, itu, minutes, cut, T, MIN };
if (require.main === module) cases[process.argv[2]](process.argv[3]).then(r => { process.stdout.write(JSON.stringify(r)); process.exit(0); }, e => { console.error(e); process.exit(1); });
