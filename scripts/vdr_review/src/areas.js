// @ts-check
// 版面的排法：一棵分割樹，葉是面板代號，節點是左右分或上下分與各份的比例。只有純函式，不碰畫面。
// How a layout is arranged: a tree whose leaves name panels and whose nodes split their area into columns or rows.
// Pure functions that return new trees; layout.js applies them to the page. Adding a layout is adding a tree to BUILT.
(function (/** @type {any} */ root) {
  'use strict';
  /** @typedef {{ dir: 'row' | 'col', sizes: number[], kids: Tree[] }} Split */
  /** @typedef {string | Split} Tree */
  /** @typedef {[number, number]} Length percent of the whole workbench, and pixels to add */
  /** @typedef {{ left: Length, top: Length, width: Length, height: Length }} Box */

  /** Every panel an area can show, in the order the choices are listed. `tools` is the row of tabs with the panels that have no area. */
  const PANELS = ['map', 'radar', 'text', 'tools', 'wave', 'event', 'conning', 'targets', 'navigation', 'digital', 'raw', 'stream'];
  /** Panels of earlier versions, by the panel that shows their contents now. @type {Record<string, string>} */
  const FORMER = { data: 'stream' };
  /** The transcript is what the tool is for: every layout has it. */
  const FIXED = 'text';
  const MAX = 8, MIN = 8;                                  // areas in a layout; the least share (%) of a row or column
  const TYPE = 'vdr-review-layout', VERSION = 1;
  /** @param {'row' | 'col'} dir @param {number[]} sizes @param {Tree[]} kids @returns {Split} */
  const split = (dir, sizes, ...kids) => ({ dir, sizes, kids });
  /** Built-in layouts; the first is the default. @type {Record<string, Tree>} */
  const BUILT = {
    typing: split('row', [48, 52], split('col', [56, 44], split('row', [54, 46], 'map', 'radar'), 'tools'), 'text'),
    screens: split('row', [62, 38], split('col', [66, 34], 'radar', split('row', [44, 56], 'map', 'tools')), 'text'),
    conning: split('row', [62, 38], split('col', [52, 48], split('row', [50, 50], 'map', 'conning'), 'tools'), 'text'),
    overview: split('row', [72, 28], split('col', [52, 48], split('row', [36, 36, 28], 'map', 'radar', 'conning'), split('row', [40, 34, 26], 'navigation', 'wave', 'tools')), 'text')
  };
  /** The tab a layout opens when none is open: the curves belong with the conning panel. @type {Record<string, string>} */
  const OPENS = { conning: 'navigation' };

  /** @param {Tree} tree @returns {string[]} */
  const leaves = tree => typeof tree === 'string' ? [tree] : tree.kids.flatMap(leaves);
  /** Shares of 100, none below the least share. @param {number[]} sizes */
  function shares(sizes) {
    const hundred = (/** @type {number[]} */ list) => { const sum = list.reduce((a, b) => a + b, 0); return list.map(n => n * 100 / sum); };
    return hundred(hundred(sizes).map(n => Math.max(MIN, n))).map(n => Math.round(n * 100) / 100);
  }

  /** @param {Tree} node @param {string} was @param {string} now @returns {Tree} */
  const renamed = (node, was, now) => typeof node === 'string' ? node === was ? now : node : { ...node, kids: node.kids.map(kid => renamed(kid, was, now)) };

  /** A tree from storage or a file, tidied; null when it is not one this version can show. @param {any} value @param {string} [fixed] the panel it must have, '' for none @returns {Tree | null} */
  function check(value, fixed = FIXED) {
    const seen = new Set();
    /** @param {any} node @returns {Tree | null} */
    function read(node) {
      if (typeof node === 'string') {
        if (!PANELS.includes(node) && !FORMER[node] || seen.has(node) || seen.size >= MAX) return null;
        seen.add(node);
        return node;
      }
      if (!node || (node.dir !== 'row' && node.dir !== 'col') || !Array.isArray(node.kids) || !Array.isArray(node.sizes)
        || node.kids.length < 2 || node.kids.length > MAX || node.kids.length !== node.sizes.length
        || !node.sizes.every((/** @type {any} */ n) => typeof n === 'number' && n > 0 && n <= 1e6)) return null;
      const kids = [];
      for (const kid of node.kids) {
        const good = read(kid);
        if (!good) return null;
        kids.push(good);
      }
      return split(node.dir, shares(node.sizes), ...kids);
    }
    let tree = read(value);
    if (!tree || fixed && !seen.has(fixed)) return null;
    for (const [was, now] of Object.entries(FORMER)) if (seen.has(was)) tree = seen.has(now) ? remove(tree, was) : renamed(tree, was, now);
    return tree;
  }

  /** The same areas in the same places, whatever their sizes. @param {Tree} a @param {Tree} b @returns {boolean} */
  const alike = (a, b) => typeof a === 'string' || typeof b === 'string' ? a === b
    : a.dir === b.dir && a.kids.length === b.kids.length && a.kids.every((kid, i) => alike(kid, b.kids[i]));

  /** @param {Tree} tree @param {(leaf: string) => Tree} change @returns {Tree} */
  const each = (tree, change) => typeof tree === 'string' ? change(tree) : { ...tree, kids: tree.kids.map(kid => each(kid, change)) };

  /** Show `to` where `from` is; when `to` is already on screen the two change places. @param {Tree} tree @param {string} from @param {string} to */
  function put(tree, from, to) {
    const there = leaves(tree).includes(to);
    if (from === FIXED && !there) return tree;
    return each(tree, leaf => leaf === from ? to : leaf === to ? from : leaf);
  }

  /** Divide the area of `id`, which keeps `share` percent; the rest shows `add`. @param {Tree} tree @param {string} id @param {'row' | 'col'} dir @param {string} add */
  function halve(tree, id, dir, add, share = 50) {
    const used = leaves(tree);
    return used.length >= MAX || used.includes(add) ? tree : each(tree, leaf => leaf === id ? split(dir, shares([share, 100 - share]), leaf, add) : leaf);
  }

  /** Take an area away; its neighbours grow. @param {Tree} tree @param {string} id @returns {Tree} */
  function remove(tree, id) {
    if (id === FIXED || leaves(tree).length < 2) return tree;
    /** @param {Tree} node @returns {Tree | null} */
    function without(node) {
      if (typeof node === 'string') return node === id ? null : node;
      const kids = [], sizes = [];
      for (const [i, kid] of node.kids.entries()) {
        const left = without(kid);
        if (left) { kids.push(left); sizes.push(node.sizes[i]); }
      }
      return kids.length > 1 ? { ...node, kids, sizes: shares(sizes) } : kids[0] || null;
    }
    return without(tree) || tree;
  }

  /** @param {Tree} tree @param {number[]} path */
  function nodeAt(tree, path) {
    let node = tree;
    for (const i of path) node = /** @type {Split} */ (node).kids[i];
    return /** @type {Split} */ (node);
  }
  /** What `a` has of the room `a` and `b` share, in percent. @param {Split} node @param {number} a @param {number} b */
  const portion = (node, a, b) => node.sizes[a] * 100 / (node.sizes[a] + node.sizes[b]);

  /** Give `a` that percentage of the room it shares with `b`. @param {Tree} tree @param {number[]} path @param {number} a @param {number} b @param {number} percent @returns {Tree} */
  function resize(tree, path, a, b, percent) {
    if (path.length) {
      const [first, ...rest] = path, node = /** @type {Split} */ (tree);
      return { ...node, kids: node.kids.map((kid, i) => i === first ? resize(kid, rest, a, b, percent) : kid) };
    }
    const node = /** @type {Split} */ (tree), both = node.sizes[a] + node.sizes[b], one = Math.round(both * percent) / 100;
    return { ...node, sizes: node.sizes.map((n, i) => i === a ? one : i === b ? Math.round((both - one) * 100) / 100 : n) };
  }

  /**
   * The same layout with shares that give every area on screen at least its least size in a workbench of this many
   * pixels: a smaller window takes from the areas that have room to spare. Without room for all, each has a part of
   * what its least size asks for. The layout itself is not changed, so a larger window shows it as it was chosen.
   * @param {Tree} tree @param {(id: string) => boolean} shown @param {number} gap @param {[number, number]} size
   * @param {(id: string, row: boolean) => number} least @param {Record<string, number>} [still] @returns {Tree}
   */
  function fit(tree, shown, gap, size, least, still = {}) {
    /** @param {Tree} node @returns {boolean} */
    const any = node => typeof node === 'string' ? shown(node) : node.kids.some(any);
    /** @param {Tree} node @param {boolean} row @returns {number} */
    const needs = (node, row) => {
      if (typeof node === 'string') return least(node, row);
      const kids = node.kids.filter(any).map(kid => needs(kid, row));
      return (node.dir === 'row') === row ? kids.reduce((a, b) => a + b, gap * (kids.length - 1)) : Math.max(...kids);
    };
    /** @param {Tree} node @param {number} width @param {number} height @returns {Tree} */
    function within(node, width, height) {
      if (typeof node === 'string') return node;
      const row = node.dir === 'row', fixed = node.kids.map(kid => !row && typeof kid === 'string' && still[kid] || 0);
      const live = [...node.kids.keys()].filter(i => any(node.kids[i])), free = live.filter(i => !fixed[i]);
      if (!free.length) return node;
      const room = (row ? width : height) - gap * (live.length - 1) - live.reduce((n, i) => n + fixed[i], 0);
      const need = new Map(free.map(i => [i, needs(node.kids[i], row)])), all = free.reduce((n, i) => n + node.sizes[i], 0);
      const sum = [...need.values()].reduce((a, b) => a + b, 0), got = new Map(free.map(i => [i, node.sizes[i] * room / all]));
      const under = () => free.filter(i => (got.get(i) || 0) < (need.get(i) || 0) - 0.01);
      let sizes = node.sizes;
      if (room > 0 && under().length) {
        const held = new Set();
        for (let short = under(); short.length; short = sum < room ? under() : []) {
          for (const i of short) held.add(i);
          const rest = free.filter(i => !held.has(i)), left = room - [...held].reduce((n, i) => n + (need.get(i) || 0), 0), shares = rest.reduce((n, i) => n + node.sizes[i], 0);
          for (const i of free) got.set(i, sum >= room ? (need.get(i) || 0) * room / sum : held.has(i) ? need.get(i) || 0 : node.sizes[i] * left / shares);
        }
        sizes = node.sizes.map((n, i) => got.has(i) ? (got.get(i) || 0) * all / room : n);
      }
      return { ...node, sizes, kids: node.kids.map((kid, i) => {
        const along = got.get(i) ?? fixed[i];
        return any(kid) ? within(kid, row ? along : width, row ? height : along) : kid;
      }) };
    }
    return within(tree, size[0], size[1]);
  }

  /**
   * Where each area and each divider goes. Panels the recording has nothing for take no room, but stay in the tree.
   * Lengths are a percentage and pixels, so the browser follows a change of the window's size by itself.
   * `still` gives a panel a height in pixels instead of its share, where it stands in a column with others: a row of tabs
   * with none open.
   * @param {Tree} tree @param {(id: string) => boolean} shown @param {number} gap in pixels @param {Record<string, number>} [still]
   */
  function place(tree, shown, gap, still = {}) {
    /** @type {{ id: string, box: Box, still: boolean }[]} */ const areas = [];
    /** @type {{ path: number[], a: number, b: number, row: boolean, box: Box, room: Length, value: number, limits: [number, number] }[]} */ const bars = [];
    /** @param {Tree} node @returns {boolean} */
    const any = node => typeof node === 'string' ? shown(node) : node.kids.some(any);
    /** @param {Tree} node @param {Box} box @param {number[]} path */
    function lay(node, box, path, fixed = false) {
      if (typeof node === 'string') { areas.push({ id: node, box, still: fixed }); return; }
      const row = node.dir === 'row', side = row ? 'left' : 'top', along = row ? 'width' : 'height', [percent, pixels] = box[along];
      const live = [...node.kids.keys()].filter(i => any(node.kids[i]));
      let stays = live.map(i => { const kid = node.kids[i]; return !row && typeof kid === 'string' && still[kid] || 0; });
      if (stays.every(n => n)) stays = live.map(() => 0);
      const sum = live.reduce((n, i, k) => n + (stays[k] ? 0 : node.sizes[i]), 0), room = pixels - gap * (live.length - 1) - stays.reduce((x, y) => x + y, 0);
      let before = 0, taken = 0;                           // shares and pixels used so far
      live.forEach((i, n) => {
        const share = stays[n] ? 0 : node.sizes[i] / sum;
        /** @returns {Length} */
        const from = () => [box[side][0] + percent * before, box[side][1] + room * before + taken];
        lay(node.kids[i], { ...box, [side]: from(), [along]: [percent * share, room * share + stays[n]] }, [...path, i], stays[n] > 0);
        before += share; taken += stays[n];
        if (n === live.length - 1) return;
        if (!stays[n] && !stays[n + 1]) {
          const next = live[n + 1], both = node.sizes[i] + node.sizes[next], least = Math.min(50, Math.ceil(MIN * 100 / both));
          bars.push({ path, a: i, b: next, row, box: { ...box, [side]: from(), [along]: [0, gap] }, room: [percent * both / sum, room * both / sum],
            value: portion(node, i, next), limits: [least, 100 - least] });
        }
        taken += gap;
      });
    }
    if (any(tree)) lay(tree, { left: [0, 0], top: [0, 0], width: [100, 0], height: [100, 0] }, []);
    return { areas, bars };
  }

  /** The text of a layout file. @param {Tree} tree @param {boolean} lock */
  const write = (tree, lock) => JSON.stringify({ type: TYPE, version: VERSION, lock, tree }, null, 1) + '\n';
  /** @param {string} text @returns {{ tree: Tree, lock: boolean } | null} */
  function read(text) {
    let value;
    try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return null; }
    const tree = value?.type === TYPE && value.version === VERSION ? check(value.tree) : null;
    return tree && { tree, lock: value.lock === true };
  }

  const api = { PANELS, FIXED, MAX, BUILT, OPENS, split, leaves, check, alike, put, halve, remove, nodeAt, portion, resize, fit, place, write, read };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRAreas = api;
})(typeof self !== 'undefined' ? self : this);
