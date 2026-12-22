// @ts-check
// Layout owns only view preferences. It never reads the recording, editor state or project.
const VDRLayout = (() => {
  'use strict';
  const KEY = 'vdrreview:layout';
  const defaults = { view: 'both', workSplit: 48, radarSplit: 54, traySplit: 56, pairSplit: 50,
    radar: true, pinned: '', active: '', composer: 0 };
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

  function preferences(tools) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(KEY)); } catch { /* private or damaged storage */ }
    const state = { ...defaults };
    if (!stored || typeof stored !== 'object') return state;
    for (const [key, value] of Object.entries(defaults)) {
      const next = stored[key];
      if (typeof value === 'boolean' && typeof next === 'boolean') state[key] = next;
      if (typeof value === 'number' && Number.isFinite(next)) {
        state[key] = key === 'composer' ? clamp(next, 0, 160) : clamp(next, 0, 100);
      }
    }
    if (['both', 'chart', 'editor'].includes(stored.view)) state.view = stored.view;
    for (const key of ['active', 'pinned']) if (tools.some(d => d.id === stored[key])) state[key] = stored[key];
    if (state.active === state.pinned) state.active = '';
    return state;
  }

  function init($, onViewChange, redraw) {
    const work = $('workbench'), nav = $('navigationPane'), dock = $('toolDock');
    const radar = $('radarDetails'), compose = $('edcompose');
    const popovers = ['viewOptions', 'speakerOptions', 'advancedOptions', 'seekLegend', 'soundBox'].map($).filter(Boolean);
    const tools = [...dock.querySelectorAll('.tool')], state = preferences(tools);
    const buttons = [...$('viewMode').querySelectorAll('button')];
    const notices = $('layoutNotice');
    // Blurring the typing box finishes a cue. Pure layout clicks must not
    // split a sentence or disturb a native text selection. Keep normal tab order.
    const writing = () => document.activeElement === compose || document.activeElement?.matches?.('#edlist .tx');
    for (const el of [$('resetLayout'), ...buttons, radar.querySelector('summary'), ...popovers.map(d => d.querySelector('summary')),
      ...dock.querySelectorAll('.tool > summary, .dock-actions button')]) {
      el?.addEventListener('pointerdown', e => { if (e.button === 0 && writing()) e.preventDefault(); });
    }
    let timer;
    function notice(key) {
      clearTimeout(timer);
      notices.dataset.i18n = 'layout.' + key;
      notices.textContent = VDRI18n.t(notices.dataset.i18n);
      notices.hidden = false;
      timer = setTimeout(() => { notices.hidden = true; }, 3200);
    }
    function save() {
      try { localStorage.setItem(KEY, JSON.stringify(state)); }
      catch { notice('noStore'); }
    }

    // Use the actual available space, even when warnings or translations wrap.
    // Resizing the window clamps the visual position, never the saved proportion.
    function splitter(key, box, limits, vertical = () => true) {
      const bar = $(key);
      const size = () => vertical() ? box.clientWidth : box.clientHeight;
      let drag;
      function fit() {
        const length = size();
        if (!length) return;
        const [min, max] = limits(length);
        const percent = clamp(key === 'traySplit' && state[key] === defaults[key] ? trayDefault(length) : state[key], min, max);
        box.style.setProperty('--' + key, percent + '%');
        if (key === 'traySplit') dock.style.setProperty('--tool-height', Math.round(length * (1 - percent / 100)) + 'px');
        bar.setAttribute('aria-orientation', vertical() ? 'vertical' : 'horizontal');
        bar.setAttribute('aria-valuemin', min);
        bar.setAttribute('aria-valuemax', max);
        bar.setAttribute('aria-valuenow', Math.round(percent));
      }
      const set = n => {
        state[key] = clamp(n, ...limits(size()));
        fit();
      };
      const coordinate = e => vertical() ? e.clientX : e.clientY;
      bar.onpointerdown = e => {
        if (e.button !== 0 || !e.isPrimary) return;
        if (!writing()) bar.focus({ preventScroll: true });
        bar.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, start: coordinate(e), value: +bar.getAttribute('aria-valuenow'), saved: state[key] };
        bar.classList.add('dragging');
        e.preventDefault();
      };
      bar.onpointermove = e => {
        if (drag?.id === e.pointerId && size()) set(drag.value + (coordinate(e) - drag.start) * 100 / size());
      };
      bar.onlostpointercapture = e => {
        if (drag?.id !== e.pointerId) return;
        bar.classList.remove('dragging');
        if (state[key] !== drag.saved) save();
        drag = null;
      };
      bar.onpointercancel = e => {
        if (drag?.id === e.pointerId) { state[key] = drag.saved; fit(); }
      };
      bar.ondblclick = () => { set(defaults[key]); save(); };
      bar.onkeydown = e => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
        const [min, max] = limits(size()), step = e.shiftKey ? 10 : 2;
        const delta = vertical() ? { ArrowLeft: -step, ArrowRight: step } : { ArrowUp: -step, ArrowDown: step };
        const actions = { Home: min, End: max, Enter: defaults[key] };
        const value = Object.hasOwn(delta, e.key) ? +bar.getAttribute('aria-valuenow') + delta[e.key] : actions[e.key];
        if (!Number.isFinite(value)) return;
        e.preventDefault(); set(value); save();
      };
      return fit;
    }
    // A tool takes 44% of the left column, but on a short window no more than leaves the map
    // about 300 px (title, tab row and gaps take 96 px), and never less than 180 px.
    function trayDefault(height) {
      const tool = clamp(height - 396, 180, Math.max(180, height * 0.44));
      return 100 - tool * 100 / height;
    }
    const radarColumns = () => nav.clientWidth >= 540 || window.innerWidth > 1000;
    const fitters = [
      splitter('workSplit', work, w => [Math.min(48, Math.ceil(38000 / w)), Math.max(48, 100 - Math.ceil(48000 / w))]),
      splitter('traySplit', nav, h => [Math.min(56, Math.ceil(25500 / h)), Math.max(56, 100 - Math.ceil(15000 / h))], () => false),
      splitter('radarSplit', $('mapRow'), n => {
        const bound = Math.min(46, Math.ceil((radarColumns() ? 24000 : 14000) / n));
        return [bound, 100 - bound];
      }, radarColumns),
      splitter('pairSplit', dock, w => {
        const bound = Math.min(50, Math.ceil(22000 / w));
        return [bound, 100 - bound];
      }),
    ];
    // When a language's tab names do not fit on one row, the tabs drop their icons instead of wrapping.
    // Tool tabs and the expand/pin/close buttons stay on one row where they can: first without icons, then with the
    // tab names shortened (full name in the tooltip, the open tool never shortened); only if that is still too
    // narrow do they wrap (#78).
    function fitTabs() {
      const summaries = [...dock.querySelectorAll(':scope > .tool:not([hidden]) > summary')], tabs = [...summaries, $('dockActions')];
      const tools = summaries.map(s => /** @type {HTMLDetailsElement} */ (s.parentElement));
      const rows = () => new Set(tabs.map(el => el.offsetTop)).size, over = () => dock.scrollWidth > dock.clientWidth + 1;
      dock.classList.remove('compact-tabs', 'tight-tabs');
      for (const t of tools) t.style.flexShrink = '';
      if (rows() > 1) dock.classList.add('compact-tabs');
      if (rows() > 1) {
        // Only names longer than about five characters give up room, each by how much longer it is, so short names
        // stay whole; if that is not enough every name may give, and if even that is not enough the tabs wrap.
        dock.classList.add('tight-tabs');
        for (const t of tools) t.style.flexShrink = '0';
        const keep = 5 * parseFloat(getComputedStyle(summaries[0]).fontSize);
        for (const t of tools) { const w = t.offsetWidth; t.style.flexShrink = t.open || w <= keep ? '0' : String((w - keep) / w); }
        if (over()) for (const t of tools) t.style.flexShrink = t.open ? '0' : '';
        if (over()) { dock.classList.remove('tight-tabs'); for (const t of tools) t.style.flexShrink = ''; }
      }
      for (const s of summaries) {
        const name = /** @type {HTMLElement} */ (s.querySelector('[data-i18n]'));
        if (name.scrollWidth > name.clientWidth + 1) s.title = name.textContent; else s.removeAttribute('title');
      }
    }
    // 「放大」 lets an open tool take the map's place until pressed again or every tool closes.
    const expand = $('dockExpand');
    function fitExpanded() {
      const on = nav.classList.contains('tools-expanded');
      expand.setAttribute('aria-pressed', String(on));
      if (!on) return;
      const tabs = Math.max(...[...dock.querySelectorAll(':scope > .tool:not([hidden]) > summary'), $('dockActions')]
        .map(el => el.offsetTop + el.offsetHeight));
      // Measured from the pane's bottom edge, not the dock's own height, so it cannot feed back.
      const room = nav.getBoundingClientRect().bottom - dock.getBoundingClientRect().top - tabs - 8;
      dock.style.setProperty('--tool-height', Math.max(180, Math.floor(room)) + 'px');
    }
    expand.onclick = () => { nav.classList.toggle('tools-expanded'); fit(); };
    const fit = () => { fitters.forEach(fn => fn()); fitTabs(); fitExpanded(); };

    function view(mode) {
      state.view = work.dataset.view = mode;
      nav.hidden = mode === 'editor';
      $('edpanel').hidden = mode === 'chart';
      buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === mode)));
      fit();
      onViewChange();
    }
    buttons.forEach(b => { b.onclick = () => { view(b.dataset.view); save(); }; });

    // One pinned instrument can stay next to a second, temporary selection.
    // The same details nodes remain mounted, including search, filters and scroll positions.
    // Pin and close sit at the end of the tab row. Close acts on the latest choice, then on the pinned tool.
    const pin = $('dockPin'), close = $('dockClose');
    const current = () => tools.find(d => d.open && d.id === state.active) || tools.find(d => d.open && d.id === state.pinned);
    function paintTools() {
      let count = 0;
      for (const d of tools) {
        const fixed = d.id === state.pinned;
        d.open = !d.hidden && (fixed || d.id === state.active);
        d.classList.toggle('pinned', fixed);
        if (d.open) count++;
      }
      pin.setAttribute('aria-pressed', String(tools.some(d => d.open && d.id === state.pinned)));
      dock.classList.toggle('paired', count === 2);
      if (!count) nav.classList.remove('tools-expanded');
      fit();
    }
    function select(d, open) {
      if (open) {
        if (state.view === 'editor') view('both');
        if (state.pinned !== d.id) state.active = d.id;
      } else {
        if (state.pinned === d.id) state.pinned = '';
        if (state.active === d.id) state.active = '';
      }
      paintTools(); save();
    }
    for (const d of tools) {
      d.addEventListener('toggle', () => {
        if (!d.hidden && d.open !== (d.id === state.active || d.id === state.pinned)) select(d, d.open);
      });
    }
    close.onclick = () => {
      const d = current();
      if (!d) return;
      select(d, false);
      if (!writing()) d.querySelector('summary').focus({ preventScroll: true });
    };
    // Pinning keeps the open tool when another is chosen. Unpinning a pair keeps the latest choice.
    pin.onclick = () => {
      const fixed = tools.find(d => d.open && d.id === state.pinned);
      if (fixed) {
        if (!tools.some(d => d.open && d.id === state.active)) state.active = fixed.id;
        state.pinned = '';
      } else {
        const d = current();
        if (!d) return;
        state.pinned = d.id;
        state.active = '';
      }
      paintTools(); save();
    };
    // The transcript options and the timeline legend open over the page: one at a time, closed by a click elsewhere.
    for (const d of popovers) {
      d.addEventListener('toggle', () => { if (d.open) for (const o of popovers) if (o !== d) o.open = false; });
    }
    // In a narrow or short window the playback bar scrolls, so a list placed inside it would lengthen the bar and be cut off.
    // The legend and the sound settings are placed against the window instead, under their buttons.
    const legend = $('seekLegend'), sound = $('soundBox');
    function placeLegend() {
      const width = document.documentElement.clientWidth;
      for (const [d, side] of [[legend, 'right'], [sound, 'left']]) {
        if (!d?.open) continue;
        const at = d.getBoundingClientRect(), list = d.querySelector('.legend-pop');
        list.style.top = at.bottom + 'px';
        list.style[side] = Math.max(0, side === 'right' ? width - at.right : Math.min(at.left, width - list.offsetWidth)) + 'px';
      }
    }
    for (const d of [legend, sound]) d?.addEventListener('toggle', placeLegend);
    // Its state is written on the button, which can grow and move to the next line of the bar.
    if (sound) new ResizeObserver(placeLegend).observe(sound);
    window.addEventListener('resize', placeLegend);
    document.addEventListener('scroll', placeLegend, true);
    document.addEventListener('pointerdown', e => {
      for (const d of popovers) if (d.open && !d.contains(e.target)) d.open = false;
    }, true);
    for (const [node, key] of [[radar, 'radar']]) {
      node.addEventListener('toggle', () => {
        if (!node.hidden && state[key] !== node.open) { state[key] = node.open; save(); }
      });
    }
    // Native textarea resizing changes the inline height, not the draft.
    new MutationObserver(() => {
      const height = clamp(parseFloat(compose.style.height) || 0, 0, 160);
      if (height !== state.composer) { state.composer = height; save(); }
    }).observe(compose, { attributes: true, attributeFilter: ['style'] });

    function restore() {
      radar.open = state.radar && !radar.hidden;
      for (const d of popovers) d.open = false;
      compose.style.height = state.composer ? state.composer + 'px' : '';
      paintTools(); view(state.view);
    }
    $('resetLayout').onclick = () => {
      Object.assign(state, defaults);
      for (const id of ['edcompact', 'editmode']) {
        if ($(id).resetDefault) $(id).resetDefault();
        else if ($(id).checked) { $(id).checked = false; $(id).onchange(); }
      }
      for (const d of /** @type {NodeListOf<HTMLDetailsElement>} */ (document.querySelectorAll('.edfoot details, #about'))) d.open = false;
      restore();
      try { localStorage.removeItem(KEY); notice('restored'); } catch { notice('noStore'); }
    };
    restore();
    const radarButton = radar.querySelector('summary');
    new ResizeObserver(() => {
      if (!radar.open && radarButton.offsetWidth) $('mapRow').style.setProperty('--radar-button', radarButton.offsetWidth + 'px');
    }).observe(radarButton);
    // The map title: the word the view switch uses ("Tracks") when the full title would be cut, and only the icon
    // when even that would be; the full title is the tooltip and is still read out (#78). Measured against the
    // title bar, whose width does not depend on the title.
    const mapTitle = $('mapTitle');
    function fitMapTitle() {
      const cut = () => mapTitle.scrollWidth > mapTitle.clientWidth + 1;
      mapTitle.classList.remove('short', 'tiny');
      if (cut()) mapTitle.classList.add('short');
      if (cut()) mapTitle.classList.add('tiny');
    }
    new ResizeObserver(fitMapTitle).observe(mapTitle.parentElement);
    new MutationObserver(() => { fitTabs(); fitMapTitle(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    const sizes = new ResizeObserver(fit);
    for (const el of [work, nav, $('mapRow'), dock]) sizes.observe(el);
    // Opening or closing a tool changes which tab may be shortened.
    for (const d of dock.querySelectorAll(':scope > .tool')) d.addEventListener('toggle', fitTabs);
    const media = new ResizeObserver(entries => {
      if (entries.some(e => e.contentRect.width > 0)) redraw();
    });
    for (const el of [$('edwaves'), $('edwaves').closest('.tool-scroll'), $('edstrip')]) media.observe(el);
    return { reveal(id) {
      const d = $(id);
      select(d, true);
      d.querySelector('summary').focus({ preventScroll: true });
      if (matchMedia('(max-width:1000px), (max-height:600px)').matches) d.scrollIntoView({ block: 'nearest' });
    } };
  }
  return { init };
})();
