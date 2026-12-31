// @ts-check
// 版面：依 areas.js 的分割樹把各面板擺上工作區。所有版面走同一條路；只存介面偏好，不讀錄音、編輯狀態或案件。
// Layout owns only view preferences. It never reads the recording, editor state or project.
// Every layout is a tree of areas (areas.js). The panels are placed over the workbench by position: the map and the
// transcript are never moved in the page or rebuilt, so typing, input methods and the map go on through any change.
// A panel without an area of its own is a tab in the "tools" area, shown there over the room under the tabs. The tabs few people
// need wait behind "More".
// All but the transcript can be sent to a second window (second.js); the others then take their room.
const VDRLayout = (() => {
  'use strict';
  const MINE = 'mine';
  /** What the main screen of a recording has. Without one (ships.js) there are fewer panels in one layout, which is kept under a key of its own.
   * `built`: the layouts, the first is the default; `fixed`: the panel that is always there, beside an enlarged one too; `menus`: the areas can be given other panels. */
  const WHOLE = { key: 'vdrreview:layout', built: VDRAreas.BUILT, fixed: VDRAreas.FIXED, panels: VDRAreas.PANELS, menus: true };
  const firstOf = (/** @type {typeof WHOLE} */ has) => Object.keys(has.built)[0];
  /** What the equipment sent, and how the files were read: for whoever checks the recording itself. */
  const RARE = ['digital', 'raw', 'stream'];
  const GAP = 12, SIDES = /** @type {const} */ (['left', 'top', 'width', 'height']);
  /** The least size of an area in pixels, across and down, as far as the window has room for it. */
  const LEAST = { any: [180, 120], text: [340, 330] };
  const size = (/** @type {string} */ id, /** @type {boolean} */ row) => (LEAST[id] || LEAST.any)[row ? 0 : 1];
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  /** `trees`: layouts the user has changed, by name; `mine`: the layout saved as "my layout"; `full`: the enlarged panel; `more`: the rare tabs are shown; `second`: what the second window opens with; `shares`: the sizes there, by "columns x rows". */
  const usualOf = (/** @type {typeof WHOLE} */ has) => ({ name: firstOf(has), lock: false, mine: /** @type {any} */ (null), trees: /** @type {Record<string, any>} */ ({}), active: '', full: '', more: false, composer: 0, second: ['map', 'radar', 'conning'], shares: /** @type {Record<string, { x: number[], y: number[] }>} */ ({}) });

  /** The stored choice; a damaged or unknown part counts as not set. @param {string[]} tools @param {typeof WHOLE} has */
  function preferences(tools, has) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(has.key)); } catch { /* private or damaged storage */ }
    const state = usualOf(has);
    if (!stored || typeof stored !== 'object') return state;
    state.lock = stored.lock === true; state.more = stored.more === true;
    state.mine = VDRAreas.check(stored.mine);
    const names = [...Object.keys(has.built), ...(state.mine ? [MINE] : [])];
    for (const name of names) {
      const tree = VDRAreas.check(stored.trees?.[name], has.fixed);
      if (tree) state.trees[name] = tree;
    }
    if (names.includes(stored.name)) state.name = stored.name;
    if (tools.includes(stored.active)) state.active = stored.active;
    if (VDRAreas.PANELS.includes(stored.full)) state.full = stored.full;
    const second = Array.isArray(stored.second) ? stored.second.filter(p => VDRAreas.PANELS.includes(p) && p !== 'tools' && p !== VDRAreas.FIXED) : [];
    if (second.length) state.second = [...new Set(second)];
    const parts = (list, n) => Array.isArray(list) && list.length === n && list.every(v => Number.isFinite(v) && v > 0) && Math.abs(list.reduce((a, b) => a + b, 0) - 100) < 1;
    for (let cols = 1; cols <= 4; cols++) for (let rows = 1; rows <= 4; rows++) {
      const kept = stored.shares?.[cols + 'x' + rows];
      if (kept && parts(kept.x, cols) && parts(kept.y, rows)) state.shares[cols + 'x' + rows] = { x: kept.x, y: kept.y };
    }
    if (Number.isFinite(stored.composer)) state.composer = clamp(stored.composer, 0, 160);
    return state;
  }

  /**
   * @param {(id: string) => any} $ @param {() => void} onArrange after a new arrangement
   * @param {() => void} redraw draws the waveforms again @param {typeof WHOLE} [has]
   */
  function init($, onArrange, redraw, has = WHOLE) {
    const DEFAULT = firstOf(has), usual = () => usualOf(has);
    const work = $('workbench'), dock = $('toolDock'), board = $('areaTools'), compose = $('edcompose'), menu = $('layoutMenu'), undo = $('layoutUndo');
    const tools = /** @type {Record<string, HTMLDetailsElement>} */ ({ radar: $('radarDetails'), wave: $('waveDetails'), event: $('eventDetails'),
      conning: $('conningDetails'), targets: $('targetDetails'), navigation: $('navigationDetails'), digital: $('digitalDetails'), raw: $('rawDetails'),
      stream: $('streamDetails') });
    const panels = /** @type {Record<string, HTMLElement>} */ ({ map: $('mapPanel'), text: $('edpanel'), tools: dock, ...tools }), ids = Object.keys(tools);
    const popovers = /** @type {HTMLDetailsElement[]} */ ([]);
    // The menus open over the page: one at a time, closed by a click elsewhere.
    function addPopover(d) {
      popovers.push(d);
      d.addEventListener('toggle', () => { if (d.open) for (const o of popovers) if (o !== d) o.open = false; });
    }
    ['layoutMenu', 'sessionDetails', 'viewOptions', 'speakerOptions', 'seekLegend', 'soundBox', 'radarAbout'].map($).filter(Boolean).forEach(addPopover);
    const narrow = matchMedia('(max-width:900px)');
    let state = preferences(ids, has), before = /** @type {any} */ (null);
    // Blurring the typing box finishes a cue. Pure layout clicks must not
    // split a sentence or disturb a native text selection. Keep normal tab order.
    const writing = () => document.activeElement === compose || document.activeElement?.matches?.('#edlist .tx');
    const calm = el => el.addEventListener('pointerdown', e => { if (e.button === 0 && writing()) e.preventDefault(); });
    for (const el of [$('resetLayout'), undo, ...menu.querySelectorAll('button'), ...popovers.map(d => d.querySelector('summary')),
      ...ids.map(id => tools[id].querySelector('summary')).filter(Boolean)]) if (el) calm(el);
    const notices = $('layoutNotice');
    let timer;
    function notice(key, params = {}) {
      clearTimeout(timer);
      notices.dataset.i18n = 'layout.' + key; notices.dataset.i18nParams = JSON.stringify(params);
      notices.textContent = VDRI18n.t(notices.dataset.i18n, params);
      notices.hidden = false;
      timer = setTimeout(() => { notices.hidden = true; }, 3200);
    }
    /** The button that puts the layout back is there when something of it was changed. An open tab closes by itself, and the other layouts keep theirs. */
    const offerReset = () => {
      $('resetLayout').hidden = !state.trees[DEFAULT] && JSON.stringify({ ...state, mine: null, trees: {}, active: '', more: false }) === JSON.stringify(usual());
    };
    function save() {
      offerReset();
      try { localStorage.setItem(has.key, JSON.stringify(state)); }
      catch { notice('noStore'); }
    }
    const label = (node, key, ...names) => { for (const name of names) { node.setAttribute('data-i18n-' + name, key); node.setAttribute(name, VDRI18n.t(key)); } };
    const spread = (node, box) => { for (const side of SIDES) node.style[side] = box ? `calc(${box[side][0]}% + ${box[side][1]}px)` : ''; };

    // ---- What is where ----
    const base = (/** @type {string} */ name) => name === MINE ? state.mine : has.built[name];
    const tree = () => state.trees[state.name] || base(state.name);
    const owns = (/** @type {string} */ id) => VDRAreas.leaves(tree()).includes(id);
    const locked = () => state.lock && !narrow.matches;
    /** A tool without an area is a tab. The recording may have nothing for a tool: it is then hidden. */
    const away = VDRSecond.has, there = (/** @type {string} */ id) => has.panels.includes(id);
    const tabbed = (/** @type {string} */ id) => there(id) && !tools[id].hidden && !owns(id) && !away(id);
    const tabs = () => ids.filter(tabbed);
    /** The tabs of the row: without the rare ones until "More" is pressed or one is open. Alone they need no button. */
    const often = () => tabs().some(id => !RARE.includes(id));
    const inRow = (/** @type {string} */ id) => tabbed(id) && (state.more || state.active === id || !RARE.includes(id) || !often());
    const live = (/** @type {string} */ id) => there(id) && (id === 'tools' ? tabs().length > 0 : !tools[id]?.hidden && !away(id));
    /** The enlarged panel. Only the transcript stays beside it, so typing goes on. */
    const full = () => !narrow.matches && state.full && live(state.full) ? state.full : '';
    /** The tabs: the icon, name and count of each tool's heading. */
    const tabButtons = /** @type {Record<string, HTMLButtonElement>} */ ({});
    for (const id of ids) {
      const tab = document.createElement('button'), heading = tools[id].querySelector('summary');
      const copy = () => {
        tab.innerHTML = heading.innerHTML;
        for (const el of tab.querySelectorAll('[id]')) el.removeAttribute('id');
      };
      tab.type = 'button'; tab.dataset.tab = id; tab.setAttribute('aria-controls', tools[id].id);
      tab.onclick = () => choose(id, state.active !== id);
      heading.tabIndex = -1;                               // of an area: a title, not a control
      copy(); calm(tab); dock.append(tabButtons[id] = tab);
      new MutationObserver(() => { copy(); if (!dock.hidden && tabbed(id)) fitTabs(); }).observe(heading, { childList: true, characterData: true, subtree: true });
    }
    const moreTabs = document.createElement('button'), moreText = document.createElement('span');
    moreTabs.type = 'button'; moreTabs.id = 'moreTabs'; moreTabs.append(moreText); dock.append(moreTabs); calm(moreTabs);
    moreTabs.onclick = () => { state.more = !state.more; arrange(); save(); };
    let strip = 41, recent = '', itself = '';              // height of the row of tabs, measured; the tab last open; the one nobody opened
    let placed = VDRAreas.place('text', () => true, GAP);
    function locate() {
      const large = full();
      if (state.active !== itself) itself = '';
      const open = !itself && tabs().includes(state.active);
      let now = tree();
      if (large && !owns(large)) {                         // opened from an alert, in a layout without tabs
        const other = VDRAreas.leaves(now).find(id => id !== VDRAreas.FIXED);
        now = other ? VDRAreas.put(now, other, large) : VDRAreas.halve(now, VDRAreas.FIXED, 'row', large);
      }
      const shown = id => large ? id === large || id === has.fixed : live(id), still = open ? {} : { tools: strip };
      if (work.clientWidth && work.clientHeight) now = VDRAreas.fit(now, shown, GAP, [work.clientWidth, work.clientHeight], size, still);
      placed = VDRAreas.place(now, shown, GAP, still);
      if (typeof tree() === 'string') placed.bars = [];     // the transcript alone, and a panel opened beside it: nothing of the layout to divide
      // A row of tabs that cannot shrink to its own height always has one open, and closes it when it can.
      const at = placed.areas.find(a => a.id === 'tools');
      if (at && !open && (itself || !at.still)) state.active = itself = at.still ? '' : tabs().includes(recent) ? recent : tabs()[0];
      recent = state.active || recent;
    }

    /** Which tools are open; a toggle that differs from this came from the user. */
    const want = /** @type {Record<string, boolean>} */ ({});
    function paint() {
      locate();
      const spots = placed.areas.map(a => a.id), docked = spots.includes('tools');
      for (const id of ids) {
        const tool = tools[id], own = spots.includes(id), tab = docked && tabbed(id) && state.active === id;
        want[id] = own || tab || away(id);
        if (tool.open !== want[id]) tool.open = want[id];
        // A tab has no title row. Keep the same button beside the screen choices there.
        if (id === 'radar' && tab !== tool.classList.contains('tabbed')) {
          $(tab ? 'radarWindowTab' : 'radarWindowHome').append($('radarWindow'));
        }
        tool.classList.toggle('tabbed', tab);
        tabButtons[id].hidden = !inRow(id);
        tabButtons[id].setAttribute('aria-expanded', String(tab));
      }
      const rare = RARE.filter(tabbed);
      moreTabs.hidden = !rare.length || !often();
      moreTabs.setAttribute('aria-pressed', String(state.more));
      moreText.dataset.i18n = state.more ? 'layout.less' : 'layout.more'; moreText.textContent = VDRI18n.t(moreText.dataset.i18n);
      moreTabs.title = rare.map(tabTitle).join(' · ');
      for (const id of ['map', 'text', 'tools']) panels[id].hidden = !spots.includes(id) && !away(id);
      work.classList.toggle('stacked', narrow.matches); work.classList.toggle('locked', locked());
      board.hidden = narrow.matches;
      position();
      if (docked) {
        fitTabs();
        const height = tabsBottom();
        if (height !== strip) { strip = height; locate(); position(); }
      }
    }
    function tabsBottom() {
      const last = Math.max(...[...tabs().map(id => tabButtons[id]), moreTabs].map(el => el.offsetTop + el.offsetHeight));
      return Number.isFinite(last) && last > 0 ? last + 6 : strip;    // 4 px padding and the two borders
    }
    /** The transcript keeps its place while its width or height changes: the line being played, else the first in view. */
    const lines = $('edlist');
    function position() {
      const rows = lines.children, top = lines.getBoundingClientRect().top, at = row => row.getBoundingClientRect().top - lines.getBoundingClientRect().top;
      let first = 0, last = rows.length;                   // rows are in order down the list
      while (first < last) { const mid = (first + last) >> 1; if (rows[mid].getBoundingClientRect().bottom <= top) first = mid + 1; else last = mid; }
      let row = rows[first];
      for (let i = first; i < rows.length && at(rows[i]) < lines.clientHeight; i++) if (rows[i].getAttribute('aria-current') === 'true') { row = rows[i]; break; }
      const before = row && lines.clientHeight ? at(row) : null;
      place();
      if (before !== null && lines.clientHeight) {
        const move = at(row) - Math.max(Math.min(before, lines.clientHeight - row.offsetHeight), Math.min(before, 0));
        if (Math.abs(move) >= 1) lines.scrollTop += move;
      }
    }
    /** Areas, dividers and buttons at their places; all of it that a drag changes. */
    function place() {
      const boxes = new Map(placed.areas.map(a => [a.id, a]));
      for (const [id, el] of Object.entries(panels)) {
        const tab = el.classList.contains('tabbed'), at = boxes.get(tab ? 'tools' : id), under = at && tab;
        spread(el, !at || narrow.matches ? null : under ? { ...at.box, top: [at.box.top[0], at.box.top[1] + strip], height: [at.box.height[0], at.box.height[1] - strip] } : at.box);
        el.style.order = narrow.matches && at ? String(placed.areas.indexOf(at)) : '';
      }
      placed.bars.forEach((spot, i) => {
        const bar = areaDivider(i);
        bar.hidden = false; spread(bar, spot.box); describe(bar, spot);
      });
      dividers.slice(placed.bars.length).forEach(bar => { bar.hidden = true; });
      paintButtons();
    }

    // ---- Dividers between areas ----
    const dividers = /** @type {HTMLElement[]} */ ([]);
    /** The room the two areas share, in pixels. */
    const room = spot => (spot.row ? work.clientWidth : work.clientHeight) * spot.room[0] / 100 + spot.room[1];
    /** The least room of a part of the layout, in pixels. @returns {number} */
    function least(node, row) {
      if (typeof node === 'string') return size(node, row);
      const kids = node.kids.map(kid => least(kid, row));
      return (node.dir === 'row') === row ? kids.reduce((a, b) => a + b, GAP * (kids.length - 1)) : Math.max(...kids);
    }
    function limits(spot) {
      const { kids } = VDRAreas.nodeAt(tree(), spot.path), [a, b] = [spot.a, spot.b].map(i => least(kids[i], spot.row)), whole = Math.max(1, room(spot));
      const min = Math.max(spot.limits[0], Math.ceil(a * 100 / whole)), max = Math.min(spot.limits[1], Math.floor(100 - b * 100 / whole));
      return min <= max ? [min, max] : Array(2).fill(Math.round(a * 100 / (a + b)));
    }
    function describe(bar, spot) {
      const [min, max] = limits(spot);
      for (const [name, value] of Object.entries({ orientation: spot.row ? 'vertical' : 'horizontal', valuemin: min, valuemax: max, valuenow: Math.round(spot.value) })) {
        bar.setAttribute('aria-' + name, value);
      }
      bar.tabIndex = locked() ? -1 : 0;
      if (locked()) bar.setAttribute('aria-disabled', 'true'); else bar.removeAttribute('aria-disabled');
    }
    const setTree = next => { state.trees[state.name] = next; };
    function areaDivider(i) {
      if (dividers[i]) return dividers[i];
      const bar = document.createElement('div'), spot = () => placed.bars[i];
      bar.className = 'splitter';
      bar.setAttribute('role', 'separator');
      label(bar, 'layout.areaSplit', 'aria-label'); label(bar, 'layout.resizeHelp', 'title');
      let drag;
      const coordinate = e => spot().row ? e.clientX : e.clientY;
      const set = percent => {
        const { path, a, b } = spot(), [min, max] = limits(spot());
        setTree(VDRAreas.resize(tree(), path, a, b, clamp(percent, min, max)));
        locate(); position();
      };
      const settle = () => { arrange(); save(); };
      /** The size the layout comes with; halves where the user has divided it differently. */
      const standard = () => {
        const { path, a, b } = spot(), first = base(state.name);
        return VDRAreas.alike(first, tree()) ? VDRAreas.portion(VDRAreas.nodeAt(first, path), a, b) : 50;
      };
      bar.onpointerdown = e => {
        if (e.button !== 0 || !e.isPrimary || locked()) return;
        if (!writing()) bar.focus({ preventScroll: true });
        bar.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, start: coordinate(e), value: spot().value, saved: tree() };
        bar.classList.add('dragging');
        e.preventDefault();
      };
      bar.onpointermove = e => {
        if (drag?.id === e.pointerId && room(spot())) set(drag.value + (coordinate(e) - drag.start) * 100 / room(spot()));
      };
      bar.onlostpointercapture = e => {
        if (drag?.id !== e.pointerId) return;
        bar.classList.remove('dragging');
        if (tree() !== drag.saved) settle();
        drag = null;
      };
      bar.onpointercancel = e => {
        if (drag?.id === e.pointerId) { setTree(drag.saved); locate(); position(); }
      };
      bar.ondblclick = () => { if (!locked()) { set(standard()); settle(); } };
      bar.onkeydown = e => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || locked()) return;
        const [min, max] = limits(spot()), step = e.shiftKey ? 10 : 2;
        const delta = spot().row ? { ArrowLeft: -step, ArrowRight: step } : { ArrowUp: -step, ArrowDown: step };
        const actions = { Home: min, End: max, Enter: standard() };
        const value = Object.hasOwn(delta, e.key) ? spot().value + delta[e.key] : actions[e.key];
        if (!Number.isFinite(value)) return;
        e.preventDefault(); set(value); settle();
      };
      board.append(bar);
      return dividers[i] = bar;
    }

    // ---- The two buttons of an area: its menu, and larger or back ----
    const icon = path => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
    const GROW = icon('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'), SHRINK = icon('M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5');
    const DOTS = icon('M5 11v2M12 11v2M19 11v2');
    const TITLES = { map: 'layout.map', radar: 'ui.radarTitle', text: 'review.title' };
    const buttons = /** @type {Map<string, { id: string, menu: HTMLDetailsElement, grow: HTMLButtonElement }>} */ (new Map());
    /** An enlarged panel, or the layout again. @param {string} id */
    function enlarge(id) { state.full = full() === id ? '' : id; arrange(); save(); }
    function paintButtons() {
      const spots = narrow.matches ? [] : placed.areas, large = full();
      // Each area keeps its own two, so the button just pressed still has the focus when the areas change.
      spots.forEach(area => {
        const at = buttons.get(area.id) || areaButtons(area.id), on = large === area.id, key = on ? 'layout.shrink' : 'layout.enlarge';
        const { left, top, width } = area.box;
        at.menu.hidden = !!large || !has.menus;
        at.grow.hidden = area.still || (spots.length < 2 && !on);
        if (at.grow.dataset.i18nTitle !== key) {
          at.grow.innerHTML = on ? SHRINK : GROW; label(at.grow, key, 'aria-label', 'title');
          at.grow.setAttribute('aria-pressed', String(on));
        }
        [at.grow, at.menu].forEach((el, n) => {
          el.style.left = `calc(${left[0] + width[0]}% + ${left[1] + width[1] - (n || large || !has.menus ? 34 : 64)}px)`; el.style.top = `calc(${top[0]}% + ${top[1] + 5}px)`;
        });
      });
      buttons.forEach(at => { if (!spots.some(area => area.id === at.id)) { at.menu.open = false; at.menu.hidden = at.grow.hidden = true; } });
    }
    /** @param {string} id */
    function areaButtons(id) {
      const grow = document.createElement('button'), box = document.createElement('details'), heading = document.createElement('summary'), list = document.createElement('div');
      const at = { id, menu: box, grow };
      buttons.set(id, at); box.dataset.area = grow.dataset.area = id;
      grow.type = 'button'; grow.className = 'area-full'; calm(grow);
      grow.onclick = () => enlarge(at.id);
      box.className = 'area-menu'; heading.innerHTML = DOTS; label(heading, 'layout.areaMenu', 'aria-label', 'title'); calm(heading);
      list.className = 'layout-pop';
      box.append(heading, list); board.append(grow, box); addPopover(box);
      box.addEventListener('toggle', () => { if (box.open) fillMenu(at, list); else list.textContent = ''; });
      return at;
    }
    /** Against the window, under its button: an area may be smaller than its menu. */
    function placeMenu(box, list) {
      const at = box.getBoundingClientRect(), page = document.documentElement;
      list.style.left = clamp(at.right - list.offsetWidth, 6, page.clientWidth - list.offsetWidth - 6) + 'px';
      list.style.top = Math.max(6, Math.min(at.bottom + 4, page.clientHeight - list.offsetHeight - 6)) + 'px';
    }
    /** What an area keeps when a panel is put beside or under it, in percent; 0 when it has no room for two. @param {any} area @param {'row' | 'col'} dir */
    function share(area, dir) {
      const row = dir === 'row', [percent, pixels] = area.box[row ? 'width' : 'height'];
      const whole = (row ? work.clientWidth : work.clientHeight) * percent / 100 + pixels - GAP, own = least(area.id, row) * 100 / whole, other = least('', row) * 100 / whole;
      return own + other > 100 ? 0 : clamp(50, own, 100 - other);
    }
    /** What an area can show or become. @param {'row' | 'col'} [side] the panel for the new half is being chosen */
    function fillMenu(at, list, side) {
      const id = at.id, area = placed.areas.find(a => a.id === id), used = VDRAreas.leaves(tree()), there = VDRAreas.PANELS.filter(p => live(p) || p === 'tools');
      const free = there.filter(p => !used.includes(p)), held = list.contains(document.activeElement);
      const button = (key, act, on) => {
        const made = document.createElement('button');
        made.type = 'button'; made.dataset.i18n = key; made.textContent = VDRI18n.t(key); calm(made);
        if (on !== undefined) made.setAttribute('aria-pressed', String(on));
        made.onclick = act;
        return made;
      };
      const group = (key, ...kids) => { const made = document.createElement('div'); made.setAttribute('role', 'group'); label(made, key, 'aria-label'); made.append(...kids); return made; };
      // The focus stays in the area, whose panel may be another one now (`to`); of an area that is gone, it goes to the layout menu.
      const change = (next, to = id) => {
        const inside = list.contains(document.activeElement);
        at.menu.open = false;
        remember(); setTree(next); arrange(); save();
        const now = buttons.get(to)?.menu;
        if (inside) (now?.hidden === false ? now : menu).querySelector('summary').focus({ preventScroll: true });
      };
      const title = p => TITLES[p] || 'layout.' + p;
      list.textContent = '';
      if (side) list.append(group(side === 'row' ? 'layout.splitRow' : 'layout.splitCol', ...free.map(p => button(title(p), () => change(VDRAreas.halve(tree(), id, side, p, share(area, side)))))));
      else {
        // The transcript can move to another area but not leave the screen.
        list.append(group('layout.areaPick', ...(id === VDRAreas.FIXED ? there.filter(p => used.includes(p)) : there)
          .map(p => button(title(p), () => p === id ? at.menu.open = false : change(VDRAreas.put(tree(), id, p), p), p === id))));
        if (!state.lock) {
          const parts = !free.length || used.length >= VDRAreas.MAX ? [] : /** @type {const} */ (['row', 'col']).map(dir => {
            const made = button(dir === 'row' ? 'layout.splitRow' : 'layout.splitCol', () => fillMenu(at, list, dir));
            made.disabled = !share(area, dir);
            return made;
          });
          if (id !== VDRAreas.FIXED) parts.push(button('layout.removeArea', () => change(VDRAreas.remove(tree(), id))));
          if (parts.length) list.append(group('layout.areaMenu', ...parts));
        }
        // The transcript stays: moving it would interrupt typing. Of the tabs, the open one goes.
        const goes = id === 'tools' ? (tabs().includes(state.active) ? state.active : '') : id === VDRAreas.FIXED ? '' : id;
        if (goes) list.append(group('layout.toSecond', button('layout.toSecond', () => { at.menu.open = false; send([goes]); })));
      }
      if (held) /** @type {HTMLElement} */ (list.querySelector('button')).focus({ preventScroll: true });
      placeMenu(at.menu, list);
    }
    // Double-clicking the title of an area enlarges it, and back.
    for (const [id, heading] of [['map', $('mapTitle').parentElement], ['text', panels.text.querySelector('.edtitle')], ...ids.map(id => [id, tools[id].querySelector('summary')])]) {
      heading.addEventListener('dblclick', e => { if (!narrow.matches && !e.target.closest('button,input,select,label,details:not(.tool)')) enlarge(id); });
    }
    for (const id of ids) tabButtons[id].addEventListener('dblclick', () => { if (!narrow.matches) { state.active = id; enlarge('tools'); } });

    /** The chosen layout on the page: at start, after a choice, and when the window becomes narrow or stops being so. */
    function arrange() {
      paint();
      for (const b of $('layoutNames').children) { b.setAttribute('aria-pressed', String(b.dataset.layout === state.name)); b.disabled = b.dataset.layout === MINE && !state.mine; }
      $('layoutLock').setAttribute('aria-pressed', String(state.lock));
      undo.hidden = !before; offerReset();
      VDRSecond.arrange();
      onArrange();
    }
    /** Keep the arrangement as it is now, for one step back. */
    function remember() { before = structuredClone(state); }
    undo.onclick = () => {
      const keyed = VDRViewUtil.byKey(undo);
      state = { ...before, composer: state.composer, more: state.more }; before = null; arrange(); save();
      if (keyed) menu.querySelector('summary')?.focus();   // the button is gone
    };
    /** Only one layout is kept as "my layout"; ask before another takes its place. */
    const replaces = next => !state.mine || JSON.stringify(state.mine) === JSON.stringify(next) || confirm(VDRI18n.t('layout.replaceMine'));
    function keep(next, lock) {
      if (!replaces(next)) return false;
      remember();
      delete state.trees[MINE];
      Object.assign(state, { name: MINE, mine: next, lock, full: '' });
      arrange(); save();
      return true;
    }
    const shut = () => { menu.open = false; };
    /** Panels to the second window. @param {string[]} list */
    function send(list) { for (const id of list) if (!VDRSecond.send(id, panels[id])) { notice('popupBlocked'); return; } }
    calm($('radarWindow'));
    $('radarWindow').onclick = () => send(['radar']);
    // One button opens it with what was there last time, and closes it.
    $('layoutSecond').onclick = () => { shut(); if (VDRSecond.list().length) VDRSecond.close(); else { const last = state.second.filter(live); send(last.length ? last : usual().second.filter(live)); } };
    let given = '';                                        // the tab opened by the layout, closed with it
    /** The tab the chosen layout comes with, unless the user has one open. */
    const openFirst = () => {
      if (given && state.active === given) state.active = '';
      given = '';
      const first = VDRAreas.OPENS[state.name];
      if (first && (itself || !tabs().includes(state.active)) && tabs().includes(first)) { state.active = given = first; itself = ''; }
    };
    for (const b of $('layoutNames').children) b.onclick = () => { shut(); before = null; Object.assign(state, { name: b.dataset.layout, full: '' }); openFirst(); arrange(); save(); };
    $('layoutSave').onclick = () => { shut(); if (keep(tree(), state.lock)) notice('saved'); };
    $('layoutLock').onclick = () => { shut(); state.lock = !state.lock; arrange(); save(); };
    $('layoutExport').onclick = () => {
      const file = 'vdr-layout.json';
      shut(); VDRViewUtil.download(file, new Blob([VDRAreas.write(tree(), state.lock)], { type: 'application/json' })); notice('exported', { file });
    };
    const file = $('layoutFile');
    $('layoutImport').onclick = () => { shut(); file.click(); };
    file.onchange = async () => {
      const chosen = file.files[0], got = chosen && chosen.size < 1e5 ? VDRAreas.read(await chosen.text().catch(() => '')) : null;
      file.value = '';
      if (!chosen) return;
      if (!got) notice('badFile'); else if (keep(got.tree, got.lock)) notice('imported');
    };

    // ---- Tools ----
    /** Open or close a tool: the one open tab, or enlarged where the layout has no tabs. A tool with an area is always open. */
    function choose(id, open) {
      itself = given = '';
      if (state.full && !(open ? state.full === id || (state.full === 'tools' && tabbed(id)) : state.full !== id && state.full !== 'tools')) state.full = '';
      if (!owns(id)) {
        if (!owns('tools')) state.full = open ? id : '';
        else if (open) state.active = id;
        else if (state.active === id) state.active = '';
      }
      arrange(); save();
    }
    for (const [id, d] of Object.entries(tools)) {
      d.addEventListener('toggle', () => { if (!d.hidden && d.open !== want[id]) choose(id, d.open); });
      d.querySelector('summary').addEventListener('click', e => e.preventDefault());
    }
    // Tool tabs stay on one row where they can: first without icons, then with the short names ('layout.short.*'), then with
    // names cut off; only if that is still too narrow do they wrap (#78). The tooltip has the full name; the open tool is never cut.
    const nameOf = (/** @type {string} */ id) => /** @type {HTMLElement} */ (tabButtons[id].querySelector('[data-i18n]'));
    const tabTitle = (/** @type {string} */ id) => VDRI18n.t(String(nameOf(id).dataset.i18n));
    /** @param {string} id @param {boolean} short */
    function tabName(id, short) {
      const el = nameOf(id), full = tabTitle(id), key = 'layout.short.' + id;
      const name = short && VDRI18n.has(key) ? VDRI18n.t(key) : full;
      if (el.textContent !== name) el.textContent = name;
      return { el, cut: name !== full || el.scrollWidth > el.clientWidth + 1, full };
    }
    function fitTabs() {
      const all = [...tabs().map(id => tabButtons[id]), moreTabs].filter(t => !t.hidden), open = t => t.getAttribute('aria-expanded') === 'true';
      if (!all.length) return;
      // The padding at the right is kept for the two buttons of the area, which lie over the row: a tab that reaches into it does not fit.
      const end = () => dock.clientWidth - parseFloat(getComputedStyle(dock).paddingRight);
      const rows = () => new Set(all.map(el => el.offsetTop)).size, over = () => all.some(el => el.offsetLeft + el.offsetWidth > end() + 1);
      dock.classList.remove('compact-tabs', 'tight-tabs');
      for (const t of all) t.style.flexShrink = '';
      for (const id of tabs()) tabName(id, false);
      if (rows() > 1) dock.classList.add('compact-tabs');
      const short = rows() > 1;
      if (short) for (const id of tabs()) tabName(id, true);
      if (rows() > 1) {
        // Only names longer than about five characters give up room, each by how much longer it is, so short names
        // stay whole; if that is not enough every name may give, and if even that is not enough the tabs wrap.
        dock.classList.add('tight-tabs');
        for (const t of all) t.style.flexShrink = '0';
        const keep = 5 * parseFloat(getComputedStyle(all[0]).fontSize);
        for (const t of all) { const w = t.offsetWidth; t.style.flexShrink = open(t) || w <= keep ? '0' : String((w - keep) / w); }
        if (over()) for (const t of all) t.style.flexShrink = open(t) ? '0' : '';
        if (over()) { dock.classList.remove('tight-tabs'); for (const t of all) t.style.flexShrink = ''; }
      }
      for (const id of tabs()) {
        const name = tabName(id, short);
        if (name.cut) tabButtons[id].title = name.full; else tabButtons[id].removeAttribute('title');
      }
    }

    // In a narrow or short window the playback bar scrolls, so a list placed inside it would lengthen the bar and be cut off.
    // The legend, the sound settings and the field of "Mark" are placed against the window instead, under their buttons.
    const legend = $('seekLegend'), sound = $('soundBox'), field = $('markPop');
    function placeLegend() {
      const width = document.documentElement.clientWidth;
      for (const [d, side] of [[legend, 'right'], [sound, 'left']]) {
        if (!d?.open) continue;
        const at = d.getBoundingClientRect(), list = d.querySelector('.legend-pop');
        list.style.top = at.bottom + 'px';
        list.style[side] = Math.max(0, side === 'right' ? width - at.right : Math.min(at.left, width - list.offsetWidth)) + 'px';
      }
      if (!field || field.hidden) return;
      const at = $('mark').getBoundingClientRect();
      field.style.top = at.bottom + 'px'; field.style.left = Math.max(0, Math.min(at.left, width - Math.ceil(field.getBoundingClientRect().width))) + 'px';
    }
    for (const d of [legend, sound]) d?.addEventListener('toggle', placeLegend);
    // Its state is written on the button, which can grow and move to the next line of the bar.
    if (sound) new ResizeObserver(placeLegend).observe(sound);
    if (field) new ResizeObserver(placeLegend).observe(field);
    window.addEventListener('resize', placeLegend);
    window.addEventListener('resize', () => { for (const at of buttons.values()) at.menu.open = false; });
    document.addEventListener('scroll', placeLegend, true);
    document.addEventListener('pointerdown', e => {
      for (const d of popovers) if (d.open && !d.contains(/** @type {Node} */ (e.target))) d.open = false;
    }, true);
    // Native textarea resizing changes the inline height, not the draft.
    new MutationObserver(() => {
      const height = clamp(parseFloat(compose.style.height) || 0, 0, 160);
      if (height !== state.composer) { state.composer = height; save(); }
    }).observe(compose, { attributes: true, attributeFilter: ['style'] });

    function restore() {
      for (const d of popovers) d.open = false;
      compose.style.height = state.composer ? state.composer + 'px' : '';
      arrange();
    }
    /** All that a reset puts back, as text. */
    const shown = () => JSON.stringify([state, ...['edcompact', 'editmode', 'mapDraw'].flatMap(id => [$(id), ...$(id).querySelectorAll('input')].map(e => e.checked))]);
    // The chosen layout as it comes, or as it was saved. The others keep their changes. With nothing to put back, the layout the tool starts with.
    $('resetLayout').onclick = () => {
      // An enlarged area goes back first, and nothing else: what it covered is still as it was left. Pressed again, the rest.
      if (full()) { enlarge(state.full); notice('restored'); return; }
      const { name, mine, trees: { [state.name]: changed, ...trees } } = state, was = shown(), keyed = VDRViewUtil.byKey($('resetLayout'));
      if (changed) remember(); else before = null;
      state = { ...usual(), name, mine, trees }; openFirst();
      VDRSecond.close();
      for (const id of ['edcompact', 'editmode', 'mapDraw']) {
        if ($(id).resetDefault) $(id).resetDefault();
        else if ($(id).checked) { $(id).checked = false; $(id).onchange(); }
      }
      for (const d of /** @type {NodeListOf<HTMLDetailsElement>} */ (document.querySelectorAll('.edfoot details, #about'))) d.open = false;
      restore();
      const back = name !== DEFAULT && shown() === was;
      if (back) { before = null; state.name = DEFAULT; openFirst(); arrange(); }
      notice(back ? 'restoredFirst' : name === MINE ? 'restoredMine' : 'restored');
      try { if (JSON.stringify(state) === JSON.stringify(usual())) localStorage.removeItem(has.key); else save(); } catch { notice('noStore'); }
      if (keyed && $('resetLayout').hidden) menu.querySelector('summary')?.focus();   // the button is gone
    };
    restore();
    // The map title: the short word ("Tracks") when the full title would be cut, and only the icon when even that would
    // be; the full title is the tooltip and is still read out (#78). Measured against the title bar, whose width does
    // not depend on the title.
    const mapTitle = $('mapTitle');
    function fitMapTitle() {
      const cut = () => mapTitle.scrollWidth > mapTitle.clientWidth + 1;
      mapTitle.classList.remove('short', 'tiny');
      if (cut()) mapTitle.classList.add('short');
      if (cut()) mapTitle.classList.add('tiny');
    }
    new ResizeObserver(fitMapTitle).observe(mapTitle.parentElement);
    new MutationObserver(() => { paint(); fitMapTitle(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    new ResizeObserver(paint).observe(work);
    VDRSecond.use({ save, locked: () => state.lock, shares: () => state.shares, changed() {
      const now = VDRSecond.list();
      // What this recording has nothing for stays on the list for the next one.
      if (now.length) { state.second = [...now, ...state.second.filter(p => !now.includes(p) && !live(p))]; save(); }
      $('layoutSecond').setAttribute('aria-pressed', String(now.length > 0));
      arrange();
    } });
    narrow.addEventListener('change', arrange);
    // A tool is hidden while the recording has nothing for it.
    const news = new MutationObserver(arrange);
    for (const id of ids) news.observe(tools[id], { attributes: true, attributeFilter: ['hidden'] });
    const media = new ResizeObserver(entries => {
      if (entries.some(e => e.contentRect.width > 0)) redraw();
    });
    for (const el of [$('edwaves'), $('edwaves').closest('.tool-scroll'), $('edstrip')]) media.observe(el);
    return { reveal(elementId) {
      const d = $(elementId), id = ids.find(k => tools[k] === d);
      // A telegraph on the ship-state strip can be opened in the middle of a line.
      const keepWriting = id === 'conning' && writing();
      if (keepWriting && away(id)) return;
      if (id && away(id)) { d.ownerDocument.defaultView.focus(); d.querySelector('summary').focus(); return; }
      if (id && (!d.open || (full() && full() !== id && !(full() === 'tools' && tabbed(id))))) choose(id, true);
      if (!keepWriting) (id && tabbed(id) && !dock.hidden ? tabButtons[id] : d.querySelector('summary')).focus({ preventScroll: true });
      if (narrow.matches) d.scrollIntoView({ block: 'nearest' });
    }, /** Out of an enlarged area, so that the transcript is on screen. */ back() { if (state.full) { state.full = ''; arrange(); save(); } } };
  }
  return { init };
})();
