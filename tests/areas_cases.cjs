'use strict';
// Fixed Node entry point for test_vdr_areas.py: how a layout is divided (areas.js). Pure functions, no page.
const path = require('node:path');
const A = require(path.resolve(__dirname, '../scripts/vdr_review/src/areas.js'));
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
  file() {
    const tree = A.BUILT.screens, text = A.write(tree, true), of = value => A.read(JSON.stringify({ type: 'vdr-review-layout', version: 1, ...value }));
    const bad = [S('row', [50, 50], 'map', 'radar'), S('row', [50, 50], 'text', 'text'), S('row', [50, 50], 'text', 'conning2'), S('row', [50], 'text'), S('row', [50, 0], 'text', 'map'),
      S('row', [50, null], 'text', 'map'), S('row', ['50', 50], 'text', 'map'), { dir: 'x', sizes: [1, 1], kids: ['text', 'map'] }, { dir: 'row', sizes: [1, 1, 1], kids: ['text', 'map'] },
      S('row', Array(9).fill(1), ...A.PANELS.slice(0, 9)), 'map', null, 7, []];
    return { text, back: A.read(text), bom: !!A.read('\uFEFF' + text), bad: bad.map(tree => of({ tree })), unlocked: of({ tree, lock: 1 }).lock,
      other: [A.read('{'), A.read('null'), A.read(JSON.stringify({ type: 'other', version: 1, tree })), A.read(JSON.stringify({ type: 'vdr-review-layout', version: 2, tree }))],
      extra: of({ tree: { ...simple, note: 'SYNTHETIC', sizes: [1, 999] } }).tree };
  }
};
console.log(JSON.stringify(cases[process.argv[2]]()));
