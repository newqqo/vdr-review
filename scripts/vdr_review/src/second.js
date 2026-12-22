// @ts-check
// 第二個視窗：把面板搬到另一個瀏覽器視窗，可拉到另一個螢幕看。搬的是同一個面板，不是複本，所以播放、語言與設定都照舊。
// A second window for a second screen. The panel itself moves there, not a copy, so playback, language, night colours
// and every handler go on. Nothing is stored and nothing is sent; closing the window brings the panels back.
const VDRSecond = (() => {
  'use strict';
  let other = /** @type {Window | null} */ (null), stage = /** @type {HTMLElement | null} */ (null);
  const moved = /** @type {Map<string, { el: HTMLElement, place: Comment, button: HTMLElement }>} */ (new Map());
  let changed = () => {};
  /** What to undo when the window closes. */
  const ends = /** @type {(() => void)[]} */ ([]);

  /** Styles, night colours, language and title of the page, on the second window. */
  function dress() {
    if (!other) return;
    const doc = other.document;
    doc.title = VDRI18n.t('layout.second') + '｜' + document.title;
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
  /** Side by side in a wide window, one above the other in a high one. */
  function arrange() {
    if (!other || !stage) return;
    const n = moved.size, wide = other.innerWidth >= other.innerHeight, long = Math.ceil(Math.sqrt(n)), short = Math.ceil(n / long);
    stage.style.gridTemplateColumns = `repeat(${wide ? long : short},minmax(0,1fr))`;
    stage.style.gridAutoRows = 'minmax(0,1fr)';
    // The last panel takes what is left of its row.
    const across = wide ? long : short, panels = [...moved.values()].map(at => at.el);
    panels.forEach((el, i) => { el.style.gridColumn = i === n - 1 ? 'span ' + (across - i % across) : ''; });
  }
  const onControl = (/** @type {any} */ target) => !!target?.closest?.('button,input,select,textarea,summary,a,[contenteditable]');

  /** @returns {boolean} false when the browser did not allow the window */
  function open() {
    if (other) return true;
    const made = window.open('', '', 'popup,width=1100,height=800');
    if (!made) return false;
    const doc = made.document;
    // An empty window follows the rules of very old pages unless it is given a document type.
    doc.open(); doc.write('<!doctype html><html><head></head><body><div class="workbench second"></div></body></html>'); doc.close();
    other = made; stage = /** @type {HTMLElement} */ (doc.querySelector('.second'));
    paint(); dress();
    const on = (/** @type {Node} */ node, /** @type {() => void} */ act, /** @type {MutationObserverInit} */ what) => {
      const observer = new MutationObserver(act); observer.observe(node, what); ends.push(() => observer.disconnect());
    };
    on(document.head, () => { paint(); dress(); }, { childList: true, subtree: true, characterData: true });
    on(document.body, dress, { attributes: true, attributeFilter: ['class'] });
    ends.push(VDRI18n.onChange(() => { VDRI18n.apply(doc); dress(); }));
    const leave = () => made.close();                      // it goes with the page
    window.addEventListener('pagehide', leave); ends.push(() => window.removeEventListener('pagehide', leave));
    // Also when it is reloaded: it would only show the start of the tool.
    made.addEventListener('pagehide', () => { if (other === made) { closed(); made.close(); } });
    made.addEventListener('resize', () => { arrange(); changed(); });
    // The keys of playback, saving and undo work here as well.
    doc.addEventListener('keydown', e => {
      const command = e.ctrlKey || e.metaKey, wanted = e.key === 'Escape' || (e.key === ' ' && !onControl(e.target)) || (e.altKey && /^Arrow(Left|Right)$/.test(e.key)) || (command && /^[sz]$/i.test(e.key));
      if (!wanted) return;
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
    for (const el of [...other.document.body.children]) if (el !== stage) { /** @type {any} */ (el).close?.(); document.body.append(el); }
    for (const end of ends.splice(0)) end();
    other = stage = null;
    changed();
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
    button.onclick = () => bring(id);
    el.before(place);
    moved.set(id, { el, place, button });
    el.append(button);
    stage.append(el);
    arrange(); changed(); other.focus();
    return true;
  }
  /** @param {string} id */
  function bring(id) {
    if (!moved.has(id)) return;
    const window = other;
    if (moved.size === 1 && window) { closed(); window.close(); } else { home(id); arrange(); changed(); }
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
    /** @param {() => void} act after a panel has moved or come back */
    onChange(act) { changed = act; }
  };
})();
