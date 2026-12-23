// @ts-check
// 第二個視窗：把面板搬到另一個瀏覽器視窗，可拉到另一個螢幕看。搬的是同一個面板，不是複本，所以播放、語言與設定都照舊。
// A second window for a second screen. The panel itself moves there, not a copy, so playback, language, night colours
// and every handler go on. Nothing is sent, and layout.js stores only what was here and in what sizes; closing the
// window brings the panels back.
const VDRSecond = (() => {
  'use strict';
  let other = /** @type {Window | null} */ (null), stage = /** @type {HTMLElement | null} */ (null), clock = /** @type {HTMLElement | null} */ (null);
  const moved = /** @type {Map<string, { el: HTMLElement, place: Comment, button: HTMLElement }>} */ (new Map());
  /** Of the layout: what to do after a panel has moved or come back, the sizes chosen before by "columns x rows", and the lock.
   * @type {{ changed: () => void, save: () => void, locked: () => boolean, shares: () => Record<string, { x: number[], y: number[] }> }} */
  let host = { changed() {}, save() {}, locked: () => false, shares: () => ({}) };
  const EDGE = 10, GAP = 10, LEAST = { x: 200, y: 120 };
  /** What to undo when the window closes. */
  const ends = /** @type {(() => void)[]} */ ([]);

  /** Styles, night colours, language and title of the page, on the second window. */
  function dress() {
    if (!other) return;
    const doc = other.document;
    doc.title = VDRI18n.t('layout.second') + ' | ' + document.title;
    doc.documentElement.lang = document.documentElement.lang;
    doc.body.className = document.body.className;
  }
  function paint() {
    if (!other) return;
    const doc = other.document;
    doc.head.querySelectorAll('style').forEach(s => s.remove());
    for (const sheet of document.head.querySelectorAll('style')) {
      const copy = doc.createElement('style');
      copy.textContent = sheet.textContent;
      doc.head.append(copy);
    }
  }
  /** The playback time, whether the clock was corrected and the channels heard, as the main window shows them. Only told here: the controls stay in one place. */
  function tell() {
    if (!clock) return;
    const at = (/** @type {string} */ id) => document.getElementById(id), fixed = at('tcbtn'), channel = /** @type {HTMLSelectElement | null} */ (at('ch'));
    const more = [...document.querySelectorAll('#soundChannels .sound-row:not(.main) input:checked')].map(x => '＋' + /** @type {HTMLElement} */ (x.closest('.sound-row'))?.dataset.ch).join('');
    const words = [at('clock')?.textContent, at('clockDate')?.textContent, fixed?.textContent, (channel?.selectedOptions[0]?.textContent || '') + more];
    words.forEach((text, i) => { const part = clock?.children[i]; if (part && part.textContent !== (text || '')) part.textContent = text || ''; });
    clock.children[2].className = fixed?.className || 'tc';
  }
  const even = (/** @type {number} */ n) => /** @type {number[]} */ (Array(n).fill(100 / n));
  /** Side by side in a wide window, one above the other in a high one; the sizes in percent of the room without gaps. */
  function grid() {
    const n = moved.size, wide = !!other && other.innerWidth >= other.innerHeight, long = Math.ceil(Math.sqrt(n)), cols = wide ? long : Math.ceil(n / long);
    const rows = Math.ceil(n / cols), key = cols + 'x' + rows, kept = host.shares()[key];
    return { cols, rows, key, last: (n - 1) % cols, sizes: kept || { x: even(cols), y: even(rows) } };
  }
  const room = (/** @type {'x' | 'y'} */ way, /** @type {number} */ tracks) => Math.max(1, (stage ? stage[way === 'x' ? 'clientWidth' : 'clientHeight'] : 0) - 2 * EDGE - (tracks - 1) * GAP);
  function arrange() {
    if (!other || !stage || !moved.size) return;
    const { cols, rows, last, sizes } = grid();
    const list = (/** @type {number[]} */ sizes) => sizes.map(v => `minmax(0,${v}fr)`).join(' ');
    stage.style.gridTemplateColumns = list(sizes.x); stage.style.gridTemplateRows = list(sizes.y);
    // The last panel takes what is left of its row.
    [...moved.values()].forEach(({ el }, i, all) => { el.style.gridColumn = i === all.length - 1 ? 'span ' + (cols - last) : ''; });
    const want = /** @type {{ way: 'x' | 'y', k: number }[]} */ ([...even(cols - 1).map((_, k) => ({ way: 'x', k })), ...even(rows - 1).map((_, k) => ({ way: 'y', k }))]);
    while (bars.length > want.length) bars.pop()?.el.remove();
    want.forEach(({ way, k }, i) => {
      const at = bars[i] || (bars[i] = divider()), share = sizes[way], full = room(way, share.length), before = share.slice(0, k + 1).reduce((a, b) => a + b, 0);
      at.way = way; at.k = k;
      const start = EDGE + full * before / 100 + k * GAP, s = at.el.style;
      // Between columns it ends above a last panel that is as wide as both.
      const down = room('y', rows), low = way === 'x' && k >= last && rows > 1 ? down * sizes.y[rows - 1] / 100 + GAP : 0;
      if (way === 'x') Object.assign(s, { left: start + 'px', width: GAP + 'px', top: EDGE + 'px', height: down + (rows - 1) * GAP - low + 'px' });
      else Object.assign(s, { top: start + 'px', height: GAP + 'px', left: EDGE + 'px', width: room('x', 1) + 'px' });
      const [min, max] = limits(at), fixed = host.locked();
      for (const [name, value] of Object.entries({ orientation: way === 'x' ? 'vertical' : 'horizontal', valuemin: Math.round(min), valuemax: Math.round(max), valuenow: Math.round(share[k]) })) at.el.setAttribute('aria-' + name, String(value));
      at.el.tabIndex = fixed ? -1 : 0;
      if (fixed) at.el.setAttribute('aria-disabled', 'true'); else at.el.removeAttribute('aria-disabled');
    });
    stage.classList.toggle('locked', host.locked());
  }

  // ---- Dividers, as in the main window: drag, arrow keys, double-click or Enter for even sizes ----
  /** @typedef {{ el: HTMLElement, way: 'x' | 'y', k: number }} Bar */
  const bars = /** @type {Bar[]} */ ([]);
  /** The least and the largest share of the track before a divider. @param {Bar} bar */
  function limits({ way, k }) {
    const share = grid().sizes[way], pair = share[k] + share[k + 1], least = Math.min(LEAST[way] * 100 / room(way, share.length), pair / 2);
    return [least, pair - least];
  }
  /** @param {Bar} bar @param {number} value */
  function size(bar, value) {
    const { key, sizes } = grid(), [min, max] = limits(bar), next = { x: [...sizes.x], y: [...sizes.y] }, pair = next[bar.way][bar.k] + next[bar.way][bar.k + 1];
    next[bar.way][bar.k] = Math.max(min, Math.min(max, value)); next[bar.way][bar.k + 1] = pair - next[bar.way][bar.k];
    host.shares()[key] = next;
    arrange();
  }
  /** @returns {Bar} */
  function divider() {
    const page = /** @type {HTMLElement} */ (stage).ownerDocument, el = page.createElement('div'), bar = /** @type {Bar} */ ({ el, way: 'x', k: 0 });
    const now = () => grid().sizes[bar.way], settle = () => { host.save(); host.changed(); };
    let drag = /** @type {{ id: number, start: number, value: number } | null} */ (null);
    const at = (/** @type {PointerEvent} */ e) => bar.way === 'x' ? e.clientX : e.clientY;
    el.className = 'splitter'; el.setAttribute('role', 'separator');
    for (const [name, key] of [['aria-label', 'layout.areaSplit'], ['title', 'layout.resizeHelp']]) { el.setAttribute('data-i18n-' + name, key); el.setAttribute(name, VDRI18n.t(key)); }
    el.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary || host.locked()) return;
      el.setPointerCapture(e.pointerId); el.classList.add('dragging');
      drag = { id: e.pointerId, start: at(e), value: now()[bar.k] };
      e.preventDefault();
    };
    el.onpointermove = e => { if (drag?.id === e.pointerId) size(bar, drag.value + (at(e) - drag.start) * 100 / room(bar.way, now().length)); };
    el.onlostpointercapture = e => { if (drag?.id !== e.pointerId) return; drag = null; el.classList.remove('dragging'); settle(); };
    const middle = () => { const share = now(); return (share[bar.k] + share[bar.k + 1]) / 2; };
    el.ondblclick = () => { if (!host.locked()) { size(bar, middle()); settle(); } };
    el.onkeydown = e => {
      if (e.altKey || e.ctrlKey || e.metaKey || host.locked()) return;
      const [min, max] = limits(bar), step = e.shiftKey ? 10 : 2, value = now()[bar.k];
      const keys = /** @type {Record<string, number>} */ ({ [bar.way === 'x' ? 'ArrowLeft' : 'ArrowUp']: value - step, [bar.way === 'x' ? 'ArrowRight' : 'ArrowDown']: value + step, Home: min, End: max, Enter: middle() });
      if (!Object.hasOwn(keys, e.key)) return;
      e.preventDefault(); size(bar, keys[e.key]); settle();
    };
    /** @type {HTMLElement} */ (stage).append(el);
    return bar;
  }
  const onControl = (/** @type {any} */ target) => !!target?.closest?.('button,input,select,textarea,summary,a,[contenteditable],[role=button]');
  /** The button last clicked with the mouse: Space is playback there, as in the main window. @type {Element | null} */
  let clicked = null;
  const spacePlays = (/** @type {any} */ target) => !onControl(target) || !!clicked && clicked === target.closest('button,summary');

  /** @returns {boolean} false when the browser did not allow the window */
  function open() {
    if (other) return true;
    const made = window.open('', '', 'popup,width=1100,height=800');
    if (!made) return false;
    const doc = made.document;
    // An empty window follows the rules of very old pages unless it is given a document type.
    doc.open(); doc.write('<!doctype html><html><head></head><body><div class="second-clock"><b class="clock"></b><small></small><span class="tc"></span><span></span></div><div class="workbench second"></div></body></html>'); doc.close();
    other = made; stage = /** @type {HTMLElement} */ (doc.querySelector('.second')); clock = /** @type {HTMLElement} */ (doc.querySelector('.second-clock'));
    paint(); dress(); tell();
    const on = (/** @type {Node} */ node, /** @type {() => void} */ act, /** @type {MutationObserverInit} */ what) => {
      const observer = new MutationObserver(act); observer.observe(node, what); ends.push(() => observer.disconnect());
    };
    on(document.head, () => { paint(); dress(); }, { childList: true, subtree: true, characterData: true });
    on(document.body, dress, { attributes: true, attributeFilter: ['class'] });
    ends.push(VDRI18n.onChange(() => { VDRI18n.apply(doc); dress(); tell(); }));
    const channel = document.getElementById('ch');
    for (const id of ['clock', 'clockDate', 'tcbtn', 'ch', 'soundState']) { const el = document.getElementById(id); if (el) on(el, tell, { childList: true, characterData: true, subtree: true }); }
    channel?.addEventListener('change', tell); ends.push(() => channel?.removeEventListener('change', tell));
    const leave = () => made.close();                      // it goes with the page
    window.addEventListener('pagehide', leave); ends.push(() => window.removeEventListener('pagehide', leave));
    // Also when it is reloaded: it would only show the start of the tool.
    made.addEventListener('pagehide', () => { if (other === made) { closed(); made.close(); } });
    made.addEventListener('resize', () => { arrange(); host.changed(); });
    // The keys of playback, saving and undo work here as well.
    doc.addEventListener('pointerdown', e => { clicked = /** @type {any} */ (e.target)?.closest?.('button,summary') || null; }, true);
    doc.addEventListener('keydown', e => {
      if (e.key === 'Tab') clicked = null;
      if (e.defaultPrevented) return;
      // As in the main window, Esc closes what is open before it stops playback.
      const notes = e.key === 'Escape' ? /** @type {HTMLDetailsElement[]} */ ([...doc.querySelectorAll('details.popover[open],.area-menu[open],#radarAbout[open]')]) : [];
      if (notes.length) {
        e.preventDefault();
        for (const d of notes) { if (d.contains(doc.activeElement)) d.querySelector('summary')?.focus(); d.open = false; }
        return;
      }
      const command = e.ctrlKey || e.metaKey, wanted = e.key === 'Escape' || (e.key === ' ' && spacePlays(e.target)) || (e.altKey && /^Arrow(Left|Right)$/.test(e.key)) || (command && /^[sz]$/i.test(e.key));
      // Ctrl+Z in a text field is the browser's own undo, except in the empty typing box.
      const field = /** @type {any} */ (e.target)?.closest?.('textarea,[contenteditable],input:not([type=range],[type=checkbox],[type=radio],[type=button])');
      if (!wanted || /^z$/i.test(e.key) && field && !(field.id === 'edcompose' && !field.value)) return;
      const { key, code, altKey, ctrlKey, metaKey, shiftKey, repeat } = e;
      if (!document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, altKey, ctrlKey, metaKey, shiftKey, repeat, bubbles: true, cancelable: true }))) e.preventDefault();
    });
    // The map follows a drag on the document of the page it was made in.
    for (const type of /** @type {const} */ (['mousemove', 'mouseup'])) doc.addEventListener(type, e => {
      const { clientX, clientY, screenX, screenY, button, buttons, shiftKey, ctrlKey } = e;
      document.body.dispatchEvent(new MouseEvent(type, { clientX, clientY, screenX, screenY, button, buttons, shiftKey, ctrlKey, bubbles: true, cancelable: true }));
    });
    // A file dropped here would replace the window's contents.
    for (const type of ['dragover', 'drop']) doc.addEventListener(type, e => e.preventDefault());
    return true;
  }
  /** @param {string} id */
  function home(id) {
    const at = moved.get(id);
    if (!at) return;
    moved.delete(id);
    at.button.remove();
    at.el.style.gridColumn = '';
    at.place.replaceWith(at.el);
  }
  /** The window was closed, or is about to be: every panel goes back to its place first. */
  function closed() {
    if (!other) return;
    for (const id of [...moved.keys()]) home(id);
    for (const el of [...other.document.body.children]) if (el !== stage && el !== clock) { /** @type {any} */ (el).close?.(); document.body.append(el); }
    for (const end of ends.splice(0)) end();
    other = stage = clock = null; bars.length = 0;
    host.changed();
  }
  const ARROW = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 7 4 12l5 5M4 12h16"/></svg>';
  /** Move a panel to the second window. @param {string} id @param {HTMLElement} el @returns {boolean} */
  function send(id, el) {
    if (moved.has(id)) return true;
    if (!open() || !stage || !other) return false;
    const place = document.createComment(id), button = document.createElement('button'), words = document.createElement('span');
    button.type = 'button'; button.className = 'second-back'; button.innerHTML = ARROW;
    words.dataset.i18n = 'layout.fromSecond'; words.textContent = VDRI18n.t('layout.fromSecond');
    button.append(words);
    button.onclick = () => {
      const keyed = VDRViewUtil.byKey(button);
      bring(id);
      if (!keyed) return;
      // The button is gone: on to the next panel here or, with the window closed, to the panel in the page.
      const next = /** @type {HTMLElement | null | undefined} */ (stage?.querySelector('.second-back'));
      if (next) next.focus();
      else for (const at of /** @type {NodeListOf<HTMLElement>} */ (el.querySelectorAll('summary,button,select,input'))) { at.focus(); if (document.activeElement === at) break; }
    };
    el.before(place);
    moved.set(id, { el, place, button });
    el.append(button);
    stage.append(el);
    arrange(); host.changed(); other.focus();
    return true;
  }
  /** @param {string} id */
  function bring(id) {
    if (!moved.has(id)) return;
    const window = other;
    if (moved.size === 1 && window) { closed(); window.close(); } else { home(id); arrange(); host.changed(); }
  }
  return {
    send, bring, has: (/** @type {string} */ id) => moved.has(id),
    /** A panel's element, wherever the panel is. @param {string} id */
    find: id => other ? other.document.getElementById(id) : null,
    /** Every panel back in the page, and the window gone. */
    close() { const window = other; closed(); window?.close(); },
    /** @returns {string[]} the panels in the second window */
    list: () => [...moved.keys()],
    /** A dialog opens in the window it is opened from. @param {HTMLDialogElement} dialog @param {Element} from */
    show(dialog, from) {
      const page = from.ownerDocument;
      if (dialog.ownerDocument !== page) page.body.append(dialog);
      dialog.showModal();
    },
    arrange,
    /** @param {typeof host} layout */
    use(layout) { host = layout; }
  };
})();
