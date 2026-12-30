// @ts-check
// 各畫面共用的小工具：時間與長度的文字、依時間找最近一筆、長表分頁、下載檔案。不讀寫案件資料，可在 Node 測試。
// Small helpers shared by the views (view_*.js): times and lengths as text, time lookup, paging of long tables, file download.
(function (/** @type {any} */ root) {
  'use strict';
  /**
   * Index of the last item whose `field` is at or before `ms` in a list ordered by that field; -1 if none.
   * @param {ArrayLike<any>} list @param {number} ms @param {string} [field]
   */
  const lastAtOrBefore = (list, ms, field = 'time') => { let lo = 0, hi = list.length - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m][field] <= ms) { k = m; lo = m + 1; } else hi = m - 1; } return k; };
  /**
   * The same lookup on `t`, the receive time of instrument reports and events.
   * @param {ArrayLike<{ t: number }>} list @param {number} ms
   */
  const lastT = (list, ms) => { let lo = 0, hi = list.length - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].t <= ms) { k = m; lo = m + 1; } else hi = m - 1; } return k; };
  /** The age of a value is stated after 10 s, and that of a telegraph or a steering mode after 2 minutes: in the conning panel, its pictures, the curves and the exports. */
  const FRESH = 10000, HOLD = 120000;
  /**
   * The last report by then, or null once its instrument has said that it has no valid value (`lost`), and once it is older than `limit` ms.
   * @param {ArrayLike<any> | undefined} list @param {number} ms @param {number} [limit]
   */
  const standing = (list, ms, limit = Infinity) => { const x = list?.[lastT(list, ms)]; return x && !(x.lost <= ms) && ms - x.t <= limit ? x : null; };

  /** Text made safe for HTML. @param {any} v */
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  /** Date and time in a zone, with milliseconds only where there are any. @param {number} ms UTC @param {number} zone in seconds */
  function dateTime(ms, zone) { const d = new Date(ms + zone * 1000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + (d.getUTCMilliseconds() ? '.' + String(d.getUTCMilliseconds()).padStart(3, '0') : ''); }
  // 先取到 0.1 秒再拆時分秒，避免 59.96 秒顯示成「:60.0」。
  /** The clock in a zone, hh:mm:ss.s. @param {number} utcSec @param {number} zone in seconds */
  function clockTime(utcSec, zone) { let d = Math.round((utcSec + zone) * 10); d = ((d % 864000) + 864000) % 864000; const h = Math.floor(d / 36000), m = Math.floor(d % 36000 / 600), x = d % 600 / 10; return pad(h) + ':' + pad(m) + ':' + x.toFixed(1).padStart(4, '0'); }
  /** UTC ms of a UTC second, rounding only floating-point noise. @param {number} t */
  const queryMs = t => Math.round(t * 1e6) / 1000;
  /** How long something lasted, in words. Rounded first, so that 119.97 s is 2 minutes and not 1 minute 60 seconds. @param {number} s @param {(key: string, params?: object) => string} tr */
  const duration = (s, tr) => { const digits = s < 1 ? 3 : 1, whole = +s.toFixed(digits), days = Math.floor(whole / 86400), rest = whole - days * 86400;
    return (days ? tr('days', { days }) + ' ' : '') + tr(rest >= 60 ? 'duration' : 'seconds', { minutes: Math.floor(rest / 60), seconds: (rest % 60).toFixed(digits) }); };
  // 有正負號的秒差（VDR 時間 − 句內 UTC）；一分鐘以上用分秒。
  /** A difference in seconds with its sign. @param {number} s @param {(key: string, params?: object) => string} tr */
  const difference = (s, tr) => { const a = Math.abs(s), sign = s < 0 ? '−' : s > 0 ? '+' : '';
    return sign + (a >= 60 ? duration(a, tr) : tr('seconds', { seconds: a.toFixed(2) })); };
  /** The second a moment lies in, for a clock without fractions; rounding would name the next one. @param {number} utcSec */
  const wholeSecond = (utcSec) => Math.floor(Math.round(utcSec * 1000) / 1000);
  /** A length of time in words: 20 s, 2 min 5 s. @param {number} ms @param {(key: string, params?: object) => string} tr */
  const lasting = (ms, tr) => { const s = Math.round(ms / 1000); return s < 60 ? tr('moves.seconds', { seconds: s }) : tr('moves.minutes', { minutes: Math.floor(s / 60), seconds: s % 60 }); };
  /** How far a report or a picture is from the playback position, on the screen: 20 s, 32 min 50 s, 5 h 10 min. @param {number} ms @param {(key: string, params?: object) => string} tr */
  const apart = (ms, tr) => { const s = Math.round(ms / 1000); return s < 3600 ? lasting(ms, tr) : tr('hoursMinutes', { hours: Math.floor(s / 3600), minutes: Math.floor(s % 3600 / 60) }); };
  /** How old a value is, on the screen; the exports count the seconds (conn.age). @param {number} ms @param {(key: string, params?: object) => string} tr */
  const ago = (ms, tr) => tr('conn.ago', { time: apart(ms, tr) });
  /** The charts in use on an ECDIS, as the recording names them. @param {{ id: string, edition: string, update: string }[]} charts @param {(key: string, params?: any) => string} tr */
  const chartText = (charts, tr) => charts.map((c) => tr('screen.chart', { id: c.id, edition: c.edition || '—', update: c.update || '—' })).join(tr('sep.list'));
  /** Reports within 2 s (ms) are one: some equipment sends each twice. What changed between two further apart can have changed at any time in between. */
  const ONE_REPORT = 2000;
  /**
   * The usual time between two reports in ms where they come at a steady rate: ten gaps at least, three quarters of them between half and double
   * the middle one. Otherwise 0, as for a telegraph that reports only when it is moved. @param {ArrayLike<number>} times in time order
   */
  function steadyGap(times) {
    const gaps = /** @type {number[]} */ ([]);
    for (let i = 1, last = times[0]; i < times.length; i++) if (times[i] - last >= ONE_REPORT) { gaps.push(times[i] - last); last = times[i]; }
    const usual = gaps.sort((a, b) => a - b)[(gaps.length - 1) >> 1];
    return gaps.length >= 10 && gaps.filter(g => g >= usual / 2 && g <= usual * 2).length >= gaps.length * .75 ? usual : 0;
  }

  // Long tables (digital changes, event sequence) show PAGE_ROWS rows at a time.
  const PAGE_ROWS = 500;
  /**
   * Previous / next buttons and the shown range, or '' when everything fits on one page.
   * @param {number} offset @param {number} count
   * @param {(key: string, params?: object) => string} tr @param {(v: any) => string} esc
   */
  function pageControls(offset, count, tr, esc) {
    if (count <= PAGE_ROWS) return '';
    const step = (delta, label, disabled) => '<button type="button" class="chip ghost" data-step="' + delta + '"' +
      (disabled ? ' disabled' : '') + '>' + esc(tr(label)) + '</button>';
    return '<div class="page-steps">' + step(-1, 'page.prev', offset === 0)
      + esc(tr('page.range', { first: offset + 1, last: Math.min(offset + PAGE_ROWS, count), count }))
      + step(1, 'page.next', offset + PAGE_ROWS >= count) + '</div>';
  }
  /** First row of the page holding `index`. @param {number} index @param {number} count */
  const pageStart = (index, count) => PAGE_ROWS * Math.floor(Math.max(0, Math.min(index, count - 1)) / PAGE_ROWS);

  /** Save a Blob under `name` through a temporary link. @param {string} name @param {Blob} blob */
  const download = (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); };

  /**
   * Puts a table on the clipboard as HTML and as text. The older command needs no permission and also works from the second window.
   * @param {{ html: string, text: string }} table @param {any} page the document of the button that was pressed
   */
  async function toClipboard({ html, text }, page) {
    let done = false;
    const put = (/** @type {ClipboardEvent} */ e) => {
      e.clipboardData?.setData('text/html', html); e.clipboardData?.setData('text/plain', text);
      e.preventDefault(); e.stopImmediatePropagation(); done = true;
    };
    page.addEventListener('copy', put, true);
    try { page.execCommand('copy'); } finally { page.removeEventListener('copy', put, true); }
    if (done) return;
    const view = page.defaultView, part = (/** @type {string} */ type, /** @type {string} */ value) => new view.Blob([value], { type });
    await view.navigator.clipboard.write([new view.ClipboardItem({ 'text/html': part('text/html', html), 'text/plain': part('text/plain', text) })]);
  }

  /** A byte count as B, KB or MB (1024-based; KB and MB with one decimal under 10). @param {number} n */
  const sizeText = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB'
    : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';

  /** A number as it is written, never "-0.0". @param {number} v @param {number} [digits] */
  const written = (v, digits = 1) => (+v.toFixed(digits) || 0).toFixed(digits);
  /** A heading or a course as it is written: 359.97° is 0.0°, as 360° is. @param {number} v */
  const bearing = (v) => (+v.toFixed(1) % 360).toFixed(1);
  /** An angle, a speed or a rate to one side, with the side in words; what is written as 0.0 is on neither.
   *  @param {(key: string, params?: object) => string} tr @param {number} v @param {string} unit @param {number} [digits] */
  const toSide = (tr, v, unit, digits = 1) => { const n = Math.abs(v).toFixed(digits); return +n ? tr(v < 0 ? 'conn.portSide' : 'conn.stbdSide', { value: n + unit }) : n + unit; };
  /** A value with its sign, for readings whose sign names no side: +4.0°, −4.0°, 0.0°. @param {number} v @param {string} unit @param {number} [digits] */
  const signed = (v, unit, digits = 1) => { const n = Math.abs(v).toFixed(digits); return (+n ? v < 0 ? '−' : '+' : '') + n + unit; };

  /**
   * Rudder and order for one picture. Sentences name a side; an input (inputs.js) has only the sign set on board. Where a
   * recording has one of each, the input stays out of the picture, so that its sign is not read as a side.
   * @param {Record<string, any[]>} values
   */
  function helm(values) {
    const rudder = values.rudder || [], order = values.order || [], mixed = rudder.length && order.length && !rudder[0].signed !== !order[0].signed;
    return { rudder: mixed && rudder[0].signed ? [] : rudder, order: mixed && order[0].signed ? [] : order };
  }

  /** Whether the instrument of `x` gives two rudders: each keeps its name, also while only one of them is valid. @param {any[]} rows @param {any} x */
  const twoRudders = (rows, x) => rows.some(r => r.portSide != null && r.stbd != null && r.port === x.port && r.talker === x.talker);

  /** The instrument of a report: one input can carry two. @param {any} x */
  const instrument = x => x.port + '|' + x.talker;
  /**
   * The reports of each instrument (or of what `key` tells apart), in the order of their first ones: a quiet instrument would disappear behind thousands of reports from a busy one.
   * @param {any[] | undefined} list @param {(x: any) => any} [key] @returns {Map<any, any[]>}
   */
  function grouped(list, key = instrument) {
    const groups = new Map();
    for (const x of list || []) { const k = key(x), own = groups.get(k); if (own) own.push(x); else groups.set(k, [x]); }
    return groups;
  }
  /** Inputs in the order of their numbers: 2 before 10. @param {any} a @param {any} b */
  const byInput = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });

  /** Names the instrument a report came from: its input, and its talker too where that input has two. @param {any[] | undefined} rows @param {(port: any) => string} sourceLabel @returns {(x: any) => string} */
  function sourceNames(rows, sourceLabel) {
    const talkers = /** @type {Map<any, Set<any>>} */ (new Map());
    for (const x of rows || []) { const known = talkers.get(x.port); if (known) known.add(x.talker); else talkers.set(x.port, new Set([x.talker])); }
    return x => sourceLabel(x.port) + ((talkers.get(x.port)?.size || 0) > 1 ? ' ' + x.talker : '');
  }
  /**
   * Which reports stand in one row: an order and its answer often come from two devices and belong together by their number.
   * They are told apart by their source only where one of the two comes from more than one.
   * @param {any[] | undefined} rows @param {(x: any) => string} number @param {(x: any) => string} part order or answer @param {(x: any) => string} source @returns {(x: any) => string}
   */
  function paired(rows, number, part, source) {
    const first = new Map(), several = new Set();
    for (const x of rows || []) { const k = number(x) + '\n' + part(x), from = source(x); if (!first.has(k)) first.set(k, from); else if (first.get(k) !== from) several.add(number(x)); }
    return x => number(x) + (several.has(number(x)) ? '|' + source(x) : '');
  }
  // Places whose levers are sent in turn (`place`, conning.js) are telegraphs of their own: one row would jump between them.
  const telegraphKey = (/** @type {any[] | undefined} */ rows) => paired(rows, x => x.port + '|' + x.engine + (x.place == null ? '' : '|' + x.place), x => x.order, x => x.talker);
  // One engine or shaft (RPM), one propulsion order (PRC).
  const rpmKey = (/** @type {any[] | undefined} */ rows) => paired(rows, x => x.port + '|' + x.source + '|' + x.n, () => '', x => x.talker);
  const prcKey = (/** @type {any[] | undefined} */ rows) => paired(rows, x => x.port + '|' + x.n, () => '', x => x.talker);

  /**
   * Keeps a row at the greatest height its text has needed, so text that wraps now and then
   * does not move everything below it. Reset when the width or the language changes.
   * @param {HTMLElement} el
   */
  function steadyHeight(el) {
    let least = 0;
    return {
      // The exact height: a rounded one would make the row a fraction taller or lower a moment later.
      grow() { const now = el.getBoundingClientRect().height; if (now > least) { least = now; el.style.minHeight = least + 'px'; } },
      reset() { least = 0; el.style.minHeight = ''; }
    };
  }

  /**
   * Shows `html` in `el` by changing only what differs. What is redrawn while playing keeps its elements: a button
   * pressed during a change still gets its click, the focus stays, and a tooltip being read stays up.
   * @param {any} el @param {string} html
   */
  function patch(el, html) {
    if (!el.firstChild) { el.innerHTML = html; return; }
    const next = el.cloneNode(false); next.innerHTML = html;
    const same = (/** @type {any} */ a, /** @type {any} */ b) => {
      for (let i = 0; i < b.childNodes.length; i++) {
        const now = a.childNodes[i], then = b.childNodes[i];
        if (!now) { a.append(...[...b.childNodes].slice(i)); return; }   // the rest is new, and has left b
        if (now.nodeName !== then.nodeName) now.replaceWith(then.cloneNode(true));
        else if (now.nodeType !== 1) { if (now.data !== then.data) now.data = then.data; }
        else {
          for (const { name } of [...now.attributes]) if (!then.hasAttribute(name)) now.removeAttribute(name);
          for (const { name, value } of then.attributes) if (now.getAttribute(name) !== value && !(name === 'title' && now.matches(':hover'))) now.setAttribute(name, value);
          same(now, then);
        }
      }
      while (a.childNodes.length > b.childNodes.length) a.lastChild.remove();
    };
    same(el, next);
  }

  /** How many of these points, [UTC ms, …] in order of time, there are up to a moment: also the place of the first one after it. @param {any[][]} points @param {number} ms */
  function upTo(points, ms) {
    let lo = 0, hi = points.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid][0] <= ms) lo = mid + 1; else hi = mid; }
    return lo;
  }
  /**
   * Saves a table as a CSV file when its button is pressed: one file at a time, and beside the button its name and how many rows it has, or why there is none.
   * @param {any} button @param {any} note @param {Pick<VDRViewContext, 'tr' | 'errorText'>} page @param {() => Promise<{ name: string, parts: BlobPart[], rows: number }>} write
   */
  async function saveTable(button, note, { tr, errorText }, write) {
    button.disabled = true; note.textContent = '';
    try {
      const { name, parts, rows } = await write();
      api.download(name, new Blob(parts, { type: 'text/csv' }));
      note.textContent = tr('values.done', { file: name, count: rows });
    } catch (e) { note.textContent = tr('values.failed', { message: errorText(e) }); }
    finally { button.disabled = false; }
  }
  /** The control was reached with the keyboard, or is typed in. @param {any} el */
  const byKey = el => !!el?.matches?.(':focus-visible');
  /**
   * Draws the contents of `node` anew. A control in it that was reached with the keyboard has the focus again afterwards:
   * otherwise the next Space would go to playback. After a click with the mouse Space is playback, and nothing is done.
   * @param {any} node @param {() => void} draw
   */
  function keepFocus(node, draw) {
    const page = node.ownerDocument, held = page?.activeElement;
    if (!held || held === node || !node.contains(held) || !byKey(held)) { draw(); return; }
    const controls = () => /** @type {any[]} */ ([...node.querySelectorAll('button,input,select,textarea,summary,a[href],[tabindex]')]);
    const name = (/** @type {any} */ el) => el.tagName + '#' + el.id + JSON.stringify({ ...el.dataset });
    const place = controls().indexOf(held), mark = name(held);
    draw();
    const now = controls(), like = now.filter(el => name(el) === mark && !el.disabled), same = like.includes(now[place]) ? now[place] : like[0];
    // Gone or no longer possible (the last page): the nearest one before it.
    (same || now.slice(0, place + 1).reverse().find(el => !el.disabled) || now[0])?.focus({ preventScroll: true });
  }

  // What uses Space itself, and of that what a click with the mouse leaves the focus on.
  const TAKES_SPACE = 'input,textarea,select,button,summary,a[href],[contenteditable],[role=menu],[role=menuitem],[role=menuitemradio],[role=slider],[role=button],[role=tab],[role=checkbox]';
  const PRESSED = 'button,summary,input[type=checkbox],input[type=radio],[role=button]';
  /** The windows in which the mouse was used last, not Tab. @type {WeakSet<object>} */
  const byMouse = new WeakSet();
  /** Watches a window for spacePlays. @param {Document} page */
  function watchSpace(page) {
    page.addEventListener('pointerdown', () => { byMouse.add(page); }, true);
    page.addEventListener('keydown', e => { if (e.key === 'Tab') byMouse.delete(page); }, true);
  }
  /**
   * Whether Space plays or pauses here instead of going to the control that has the focus. After a click with the mouse it does on every
   * button and tick box, also where the click has moved the focus to another one; a control reached with Tab gets its Space.
   * @param {any} el @param {Document} [page] @param {Element | null} [dialog] the open dialog that asks
   */
  function spacePlays(el, page = el?.ownerDocument, dialog = null) {
    if (typeof el?.closest !== 'function' || el.type === 'range') return true;
    const inside = el.closest('dialog') || null;
    if (inside !== dialog) return false;
    return !el.closest(TAKES_SPACE) || byMouse.has(page) && !!el.closest(PRESSED) && !el.closest('[role=menu]');
  }

  /** From this speed (kn) a vessel is under way; below it the course reported is that of the errors of the position. */
  const UNDER_WAY = 0.5;

  const api = { esc, pad, dateTime, clockTime, queryMs, duration, difference, patch, instrument, grouped, byInput, sourceNames, paired, telegraphKey, rpmKey, prcKey, lastAtOrBefore, lastT, FRESH, HOLD, standing, wholeSecond, lasting, apart, ago, chartText, ONE_REPORT, steadyGap, PAGE_ROWS, pageControls, pageStart, upTo, download, saveTable, toClipboard, sizeText, written, bearing, toSide, signed, helm, twoRudders, steadyHeight, byKey, keepFocus, watchSpace, spacePlays, UNDER_WAY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRViewUtil = api;
})(typeof self !== 'undefined' ? self : this);
