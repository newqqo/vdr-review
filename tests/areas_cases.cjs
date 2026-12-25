'use strict';
// Fixed Node entry point for test_vdr_areas.py: how a layout is divided (areas.js), and the few steps of layout.js that need no real page.
const path = require('node:path'), fs = require('node:fs');
const SRC = path.resolve(__dirname, '../scripts/vdr_review/src'), A = require(SRC + '/areas.js');
const all = () => true;
/** A box in pixels in a workbench of that size. */
const px = (box, w, h) => ['left', 'top', 'width', 'height'].map((side, i) => Math.round((box[side][0] / 100 * (i % 2 ? h : w) + box[side][1]) * 100) / 100);
const boxes = (tree, shown = all, still = {}, w = 1012, h = 612) => {
  const got = A.place(tree, shown, 12, still);
  return { areas: Object.fromEntries(got.areas.map(a => [a.id, px(a.box, w, h)])), bars: got.bars.map(b => ({ box: px(b.box, w, h), row: b.row, value: b.value, limits: b.limits, path: b.path, a: b.a, b: b.b })), still: got.areas.filter(a => a.still).map(a => a.id) };
};
/** Pixels of the workbench under no area, under two, and the gaps between them. */
function cover(tree, shown = all, still = {}, w = 640, h = 420) {
  const at = Object.values(boxes(tree, shown, still, w, h).areas), n = { none: 0, one: 0, more: 0 };
  let outside = 0;
  for (const [x, y, bw, bh] of at) if (x < -0.01 || y < -0.01 || x + bw > w + 0.01 || y + bh > h + 0.01) outside++;
  for (let y = 0.5; y < h; y += 3) for (let x = 0.5; x < w; x += 3) {
    const hits = at.filter(([l, t, bw, bh]) => x > l && x < l + bw && y > t && y < t + bh).length;
    n[hits ? hits > 1 ? 'more' : 'one' : 'none']++;
  }
  return { outside, more: n.more, filled: n.one / (n.none + n.one + n.more) };
}
/** An element of the stand-in page: it keeps what layout.js sets and calls its listeners. */
class El {
  constructor(tag = 'div', id = '') { Object.assign(this, { tagName: tag.toUpperCase(), id, dataset: {}, style: {}, kids: [], on: {}, attrs: {}, hidden: false, isOpen: false, textContent: '', innerHTML: '', className: '',
    offsetTop: 4, offsetHeight: 30, offsetWidth: 90, clientWidth: 1500, clientHeight: 850, scrollWidth: 0, scrollTop: 0, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }); }
  get open() { return this.isOpen; }
  set open(value) { if (this.isOpen === !!value) return; this.isOpen = !!value; for (const f of this.on.toggle || []) f({ target: this }); this.ontoggle?.({ target: this }); }
  get children() { return this.kids; }
  get firstElementChild() { return this.kids[0] ||= new El('i'); }
  append(...kids) { for (const kid of kids) if (kid instanceof El) kid.parentElement = this; this.kids.push(...kids); }
  addEventListener(type, f) { (this.on[type] ||= []).push(f); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  removeAttribute(name) { delete this.attrs[name]; }
  querySelector() { return this.found ||= Object.assign(new El('summary'), { dataset: { i18n: 'layout.x' } }); }
  querySelectorAll() { return []; }
  closest() { return this; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 90, bottom: 30, width: 90, height: 30 }; }
  matches() { return false; } contains() { return false; } focus() {} scrollIntoView() {} remove() {}
}
/** layout.js as a page with these stored choices runs it. */
function page(stored, hidden = []) {
  const els = {}, resized = [], away = new Set(), $ = id => els[id] ||= new El('div', id);
  let kept = JSON.stringify(stored), host = { changed() {} };
  $('mapHead').append($('mapTitle'));
  for (const id of ['radar', 'wave', 'event', 'conning', 'navigation', 'digital', 'raw', 'stream', 'target']) { $(id + 'Details').append(new El('summary')); $(id + 'Details').hidden = hidden.includes(id); }
  $('layoutNames').kids = [...Object.keys(A.BUILT), 'mine'].map(name => Object.assign(new El('button'), { dataset: { layout: name } }));
  const second = { has: id => away.has(id), list: () => [...away], arrange() {}, use(h) { host = h; }, send(id) { away.add(id); host.changed(); return true; }, bring(id) { away.delete(id); host.changed(); }, close() { away.clear(); host.changed(); } };
  const given = { VDRAreas: A, VDRSecond: second, VDRI18n: { t: key => key, has: () => false }, VDRViewUtil: { byKey: () => false, download() {} }, window: { addEventListener() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: { activeElement: null, documentElement: new El('html'), createElement: tag => new El(tag), addEventListener() {}, querySelectorAll: () => [] }, confirm: () => true, getComputedStyle: () => ({ fontSize: '13px' }), setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: () => kept, setItem: (_, value) => { kept = value; }, removeItem: () => { kept = null; } }, MutationObserver: class { observe() {} }, ResizeObserver: class { constructor(f) { resized.push(f); } observe() {} } };
  const layout = new Function(...Object.keys(given), fs.readFileSync(SRC + '/layout.js', 'utf8') + '\nreturn VDRLayout;')(...Object.values(given)).init($, () => {}, () => {});
  return { $, layout, away, kept: () => JSON.parse(kept), resize: () => resized.forEach(f => f([])), bars: () => $('areaTools').kids.filter(e => e.className === 'splitter' && !e.hidden).length };
}
const S = A.split, simple = S('row', [50, 50], 'map', 'text');

const cases = {
  built() {
    return { names: Object.keys(A.BUILT), opens: A.OPENS, panels: A.PANELS, max: A.MAX,
      each: Object.entries(A.BUILT).map(([name, tree]) => ({ name, leaves: A.leaves(tree), checked: JSON.stringify(A.check(tree)) === JSON.stringify(tree), cover: cover(tree) })) };
  },
  place() {
    const typing = A.BUILT.typing;
    return { simple: boxes(simple), all: boxes(typing), noRadar: boxes(typing, id => id !== 'radar'), onlyText: boxes(typing, id => id === 'text'), none: boxes(typing, () => false),
      still: boxes(typing, all, { tools: 41 }), covers: [cover(typing, id => id !== 'radar'), cover(typing, all, { tools: 41 })],
      // A row of tabs beside another area, or on its own, keeps its share.
      beside: boxes(S('row', [30, 70], 'tools', 'text'), all, { tools: 41 }).areas, alone: boxes('tools', all, { tools: 41 }).areas };
  },
  /** Every area keeps its least size when the window gets smaller; the layout itself stays as it was chosen. */
  fit() {
    const least = (id, row) => id === 'text' ? row ? 340 : 330 : row ? 180 : 120, wide = S('row', [80, 20], S('row', [50, 50], 'map', 'radar'), 'text');
    const show = (tree, w, h, shown = all, still = {}) => boxes(A.fit(tree, shown, 12, [w, h], least, still), shown, still, w, h).areas;
    const typing = A.BUILT.typing, chosen = JSON.stringify(wide), three = S('row', [10, 10, 80], 'map', 'radar', 'text');
    const out = { roomy: A.fit(typing, all, 12, [1600, 900], least).sizes, same: JSON.stringify(show(typing, 1600, 900)) === JSON.stringify(boxes(typing, all, {}, 1600, 900).areas),
      wide: show(wide, 2012, 800), narrower: show(wide, 1000, 500), tight: show(wide, 500, 500), three: show(three, 1024, 500),
      hidden: show(wide, 1000, 500, id => id !== 'radar'), column: show(S('col', [85, 15], 'text', 'tools'), 500, 512),
      still: show(S('col', [85, 15], 'text', 'tools'), 500, 400, all, { tools: 41 }), none: A.fit(typing, () => false, 12, [100, 100], least).sizes };
    return { ...out, chosen: JSON.stringify(wide) === chosen };
  },
  change() {
    const typing = A.BUILT.typing, copy = JSON.stringify(typing), split = A.halve(typing, 'map', 'col', 'wave'), kept = A.halve(simple, 'text', 'col', 'wave', 70);
    const out = { swap: A.leaves(A.put(typing, 'map', 'radar')), swapText: A.leaves(A.put(typing, 'text', 'map')), other: A.leaves(A.put(typing, 'map', 'event')),
      textStays: A.put(typing, 'text', 'event') === typing, split: A.leaves(split), half: A.nodeAt(split, [0, 0, 0]), share: A.nodeAt(kept, [1]).sizes, twice: A.halve(typing, 'map', 'row', 'radar') === typing,
      removed: A.remove(split, 'map'), textKept: A.remove(typing, 'text') === typing, last: A.remove('text', 'text'), pair: A.remove(simple, 'map'),
      alike: [A.alike(typing, A.resize(typing, [], 0, 1, 30)), A.alike(typing, split)] };
    let full = simple;
    for (const id of A.PANELS) full = A.halve(full, 'text', 'row', id);
    out.most = A.leaves(full).length; out.fullCover = cover(full, all, {}, 2400, 600);
    out.kept = JSON.stringify(typing) === copy;
    return out;
  },
  resize() {
    const three = S('row', [20, 30, 50], 'map', 'radar', 'text'), made = A.resize(three, [], 0, 1, 75), deep = A.resize(A.BUILT.typing, [0, 0], 0, 1, 25);
    return { sizes: made.sizes, portion: A.portion(made, 0, 1), deep: A.nodeAt(deep, [0, 0]).sizes, rest: A.nodeAt(deep, [0]).sizes, bars: boxes(three).bars.map(b => [b.value, b.limits]) };
  },
  /** The transcript alone, everything else on a second screen, and an alert that opens its panel: it is shown beside the transcript, and the window can still be resized. */
  alone() {
    const p = page({ name: 'typing', trees: { typing: 'text' } }), before = p.bars();
    p.layout.reveal('eventDetails'); p.resize();
    const beside = page({ name: 'typing', trees: { typing: simple } }); beside.layout.reveal('eventDetails'); beside.resize();
    return { before, open: p.$('eventDetails').open, bars: p.bars(), others: page({ name: 'typing', trees: { typing: simple } }).bars(), width: p.$('edpanel').style.width };
  },
  /** Which of four screens are shown at first, with room for two, after clicks on their names, and in a panel of another size; there with the number of columns. */
  screens() {
    const view = fs.readFileSync(SRC + '/view_radar.js', 'utf8').replace(/\r\n/g, '\n'), a = view.indexOf('    if (radarUnits.length > 1) {'), part = view.slice(a, view.indexOf('\n    }\n', a) + 7);
    const units = ['Radar 1', 'Radar 2', 'ECDIS 1', 'ECDIS 2'].map(name => ({ name, img: { naturalWidth: 1280, naturalHeight: 1024 } })), { columnsFor } = new Function(view + '\nreturn VDRRadarView;')();
    const open = (width, height) => {
      const grid = { clientWidth: width, clientHeight: height, style: {}, children: units.map(() => ({})), classList: { toggle() {} } }, tabs = {}, shown = () => units.filter((_, i) => !grid.children[i].hidden).map(u => u.name);
      const arrange = new Function('radarUnits', 'grid', '$', 'html', 'esc', 'tr', 'nameOf', 'columnsFor', 'radarTick', 'tNow', 'let arrange;' + part + 'arrange(); return arrange;')(units, grid, () => tabs, () => {}, String, k => k, u => u.name, columnsFor, () => {}, () => 0);
      return { shown, click(k) { tabs.onclick({ target: { closest: () => ({ dataset: { k: String(k) } }) } }); return shown(); },
        size(w, h) { Object.assign(grid, { clientWidth: w, clientHeight: h }); arrange(); return [shown().join(), +/\d+/.exec(grid.style.gridTemplateColumns)[0]]; } };
    };
    const after = (...clicks) => { const p = open(640, 220); return [p.shown(), ...clicks.map(p.click)]; };
    // Made larger, low by a tab, narrow; closed at first; and with the choice of the user.
    const panel = open(640, 220), closed = open(0, 0), chosen = open(640, 220); chosen.click(3);
    return { one: after(0, 3, 0, 3), hidden: after(1), all: after('all', 2), sizes: [[1300, 800], [640, 90], [420, 900], [640, 220]].map(s => panel.size(...s)), closed: closed.size(640, 220), chosen: [chosen.size(1300, 800), chosen.click(0), chosen.size(1300, 800), chosen.click('all').length, chosen.size(1300, 800)[1], chosen.size(1300, 240)[1]] };
  },
  /** Which menu has the focus after a choice with the keyboard in the menu of an area. */
  focus() {
    const p = page({ name: 'typing', trees: { typing: S('row', [50, 50], S('col', [50, 50], 'map', 'radar'), 'text') } }), seen = [], was = El.prototype.focus;
    El.prototype.focus = function () { seen.push(this); };
    const menus = () => p.$('areaTools').kids.filter(e => e.className === 'area-menu');
    const choose = (id, key) => {
      const menu = menus().find(m => m.dataset.area === id), list = menu.kids[1];
      list.kids = []; list.contains = () => true; menu.open = true;
      list.kids.flatMap(group => group.kids).find(b => b.dataset.i18n === key).onclick();
      const at = seen.pop();
      return p.$('layoutMenu').found === at ? 'the layout menu' : menus().find(m => m.found === at)?.dataset.area;
    };
    const out = { another: choose('map', 'layout.wave'), places: choose('wave', 'ui.radarTitle'), text: choose('text', 'layout.wave'), removed: choose('radar', 'layout.removeArea') };
    El.prototype.focus = was;
    return out;
  },
  /** Whom the space bar belongs to: the playing, or the control that has the focus. */
  space() {
    const { watchSpace, spacePlays } = require(SRC + '/view_util.js');
    const page = () => { const on = {}; return { addEventListener: (type, f) => { (on[type] ||= []).push(f); }, send: (type, e) => on[type].forEach(f => f(e)) }; };
    /** An element of that kind, inside those. */
    const el = (doc, kind, type, ...inside) => ({ type, ownerDocument: doc, closest: s => { const all = s.split(',').map(x => x.trim()); return [kind, ...inside].find(k => all.includes(k) || type && k === kind && all.includes(k + '[type=' + type + ']')) || null; } });
    const main = page(), second = page(), out = {}; watchSpace(main); watchSpace(second);
    const kinds = doc => ({ body: el(doc, 'body'), button: el(doc, 'button'), tick: el(doc, 'input', 'checkbox'), radio: el(doc, 'input', 'radio'), text: el(doc, 'input', 'text'), note: el(doc, 'textarea'), list: el(doc, 'select'),
      menu: el(doc, 'button', undefined, '[role=menu]'), range: el(doc, 'input', 'range'), dialog: el(doc, 'button', undefined, 'dialog'), none: null });
    const said = doc => Object.entries(kinds(doc)).filter(([, e]) => spacePlays(e, doc)).map(([name]) => name);
    out.keys = said(main);
    main.send('pointerdown', {}); out.mouse = said(main); out.other = said(second);
    main.send('keydown', { key: 'a' }); out.letter = said(main);
    main.send('keydown', { key: 'Tab' }); out.tab = said(main);
    // Inside the enlarged picture: its own buttons, and what lies behind it.
    main.send('pointerdown', {}); const asks = 'dialog'; out.dialog = [spacePlays(kinds(main).dialog, main, asks), spacePlays(kinds(main).button, main, asks)];
    return out;
  },
  /** The row of tabs: at first; after "More"; with a rare one opened from elsewhere and then another; in a recording with some of them; and with nothing but rare ones left. */
  more() {
    const row = p => p.$('toolDock').kids.filter(b => !b.hidden).map(b => b.dataset.tab || b.kids[0].dataset.i18n), press = p => p.$('toolDock').kids.find(b => b.id === 'moreTabs').onclick();
    const p = page(null), first = row(p); press(p);
    const all = row(p), kept = p.kept().more, again = row(page({ name: 'typing', more: true })); press(p);
    const back = row(p); p.layout.reveal('rawDetails');
    const opened = [row(p), p.$('rawDetails').open]; p.layout.reveal('eventDetails');
    return { first, all, kept, again, back, opened, next: row(p), some: row(page(null, ['digital', 'raw'])), none: row(page(null, ['digital', 'raw', 'stream'])),
      only: row(page(null, ['wave', 'event', 'conning', 'target', 'navigation'])) };
  },
  /** Whether the button that puts the layout back is there: at first, with an open tab, after a change and after the reset; in another layout, which it leaves; and with a change of a layout that is not on screen. */
  reset() {
    const p = page(null), there = () => !p.$('resetLayout').hidden, choose = name => p.$('layoutNames').kids.find(b => b.dataset.layout === name).onclick(), press = () => p.$('resetLayout').onclick();
    const out = [there()], also = step => { step(); out.push(there()); };
    also(() => p.layout.reveal('eventDetails')); also(() => p.$('layoutLock').onclick()); also(press); also(() => choose('conning')); also(press);
    return { out, name: p.$('layoutNames').kids.find(b => b.attrs['aria-pressed'] === 'true').dataset.layout, changed: !page({ name: 'typing', trees: { typing: simple } }).$('resetLayout').hidden,
      other: !page({ name: 'typing', trees: { screens: simple }, mine: simple }).$('resetLayout').hidden };
  },
  /** With an area enlarged the button puts only that back: the rarely used tabs stay as they were left, and so does the layout. Pressed again, the rest. */
  enlarged() {
    const p = page(null); p.$('toolDock').kids.find(b => b.id === 'moreTabs').onclick(); p.$('layoutLock').onclick();
    const was = p.kept(), list = []; (function all(e) { list.push(e); e.kids.forEach(k => k instanceof El && all(k)); })(p.$('areaTools')); list.find(e => e.className === 'area-full').onclick();
    const large = p.kept().full, press = () => { p.$('resetLayout').onclick(); return p.kept(); }, once = press(), twice = press();
    return { large: !!large, once: JSON.stringify({ ...once, full: '' }) === JSON.stringify({ ...was, full: '' }) && !once.full, was: [was.lock, was.more], twice };
  },
  /** The button of the second window: what was there last, and the usual panels when this recording has none of those. */
  second() {
    const press = (second, hidden) => { const p = page({ name: 'typing', second }, hidden); p.$('layoutSecond').onclick(); return [...p.away]; };
    return { last: press(['event', 'radar'], ['radar']), usual: press(['radar'], ['radar']), none: press([], []) };
  },
  file() {
    // The page names the file it made.
    const p = page({ name: 'typing' }), notice = p.$('layoutNotice'); p.$('layoutExport').onclick();
    const tree = A.BUILT.screens, text = A.write(tree, true), of = value => A.read(JSON.stringify({ type: 'vdr-review-layout', version: 1, ...value }));
    const bad = [S('row', [50, 50], 'map', 'radar'), S('row', [50, 50], 'text', 'text'), S('row', [50, 50], 'text', 'conning2'), S('row', [50], 'text'), S('row', [50, 0], 'text', 'map'),
      S('row', [50, null], 'text', 'map'), S('row', ['50', 50], 'text', 'map'), { dir: 'x', sizes: [1, 1], kids: ['text', 'map'] }, { dir: 'row', sizes: [1, 1, 1], kids: ['text', 'map'] },
      S('row', Array(9).fill(1), ...A.PANELS.slice(0, 9)), 'map', null, 7, [], S('row', [1e308, 1e308], 'text', 'map'), S('col', [1e7, 50], 'text', 'map')];
    return { said: [notice.hidden, notice.dataset], text, back: A.read(text), bom: !!A.read('\uFEFF' + text), bad: bad.map(tree => of({ tree })), unlocked: of({ tree, lock: 1 }).lock,
      other: [A.read('{'), A.read('null'), A.read(JSON.stringify({ type: 'other', version: 1, tree })), A.read(JSON.stringify({ type: 'vdr-review-layout', version: 2, tree }))],
      extra: of({ tree: { ...simple, note: 'SYNTHETIC', sizes: [1, 999] } }).tree,
      former: [of({ tree: S('row', [50, 50], 'text', 'data') }).tree, of({ tree: S('row', [40, 30, 30], 'text', 'data', 'stream') }).tree] };
  }
};
console.log(JSON.stringify(cases[process.argv[2]]()));
