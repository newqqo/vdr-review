// @ts-check
// 錄音的時鐘：校正秒數與依據、錄音裡的位置與時間互相換算、校正的面板，以及「跳轉」欄。可在 Node 載入。
// 校正只移動聲音：句子、警報與畫面的時間是記錄器給的，不動。
// The clock of the recording: its correction and what that rests on, places in the recording as times and back, the panel for the correction
// and the field to go to a time. The correction moves the sound only: sentences, alarms and pictures keep the time the recorder gave them.
// Loads in Node.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  const { byKey } = inNode ? require('./view_util.js') : root.VDRViewUtil;
  const { withColons } = inNode ? require('./review_state.js') : root.ReviewState;

  const DAY = 86400000;
  /** Beyond this many seconds it is not a clock that is off but another recording. */
  const LIMIT = 3600;

  /** Seconds as they were typed: one decimal, more only where they say something. @param {number} v */
  const exact = v => v.toFixed(3).replace(/0{1,2}$/, '');
  /** The correction as people type it, null for what is none: "+62.5" as it stands on the button, and full-width characters, are numbers too. @param {any} typed */
  function seconds(typed) {
    const s = String(typed).normalize('NFKC').trim().replace(/[−–]/g, '-'), v = !s ? 0 : /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? +s : NaN;
    return Number.isFinite(v) && Math.abs(v) <= LIMIT ? v : null;
  }

  /**
   * @param {Pick<VDRViewContext, '$' | 'tr' | 'text' | 'rawText' | 'fmtDT' | 'W0' | 'W1'> & { parseDT: (s: string) => number | null, player: () => any, fields: string[],
   *   before: () => void, moved: (seconds: number, quiet: boolean) => void, arrived: () => void }} deps
   *   player: the player once it is made; fields: ids of time fields that keep their place in the recording when the clock is corrected;
   *   before: called just before the reviewer moves the clock; moved: after it moved, quiet when a case file did it; arrived: after a jump
   */
  function create({ $, tr, text, rawText, fmtDT, parseDT, W0, W1, player, fields, before, moved, arrived }) {
    const T0 = W0 / 1000, DUR = (W1 - W0) / 1000;
    let offset = 0, basis = '';   // the true time = the time by the names of the files + offset (s)

    const start = () => W0 + offset * 1000, end = () => W1 + offset * 1000;
    /** The corrected time (UTC s) at a place in the recording. @param {number} place seconds from its start */
    const at = place => T0 + place + offset;
    /** The place in the recording of a corrected time. @param {number} utc seconds */
    const place = utc => utc - T0 - offset;
    const now = () => at(player().currentTime || 0);
    // Chromium truncates a WAV seek to integer microseconds. Bias only event-driven
    // seeks by half a microsecond, never the lookup of sensor values or the export.
    /** @param {number} ms corrected time, UTC */
    function goTo(ms) {
      const position = (ms - W0) / 1000 - offset;
      player().currentTime = Math.max(0, Math.min(DUR, position + 0.0000005));
    }

    /** A time without its date belongs to the day on which it falls inside the period, or else comes closest to it. None when it falls inside on two days. @param {string} value */
    function read(value) {
      const whole = parseDT(value); if (whole != null) return whole;
      const from = start(), to = end(), first = parseDT(fmtDT(from).slice(0, 10) + ' ' + value.trim()), times = /** @type {number[]} */ ([]);
      if (first == null) return null;
      for (let t = first - DAY; t <= to + DAY; t += DAY) times.push(t);
      const away = (/** @type {number} */ t) => Math.max(from - t, t - to, 0), [best, second] = times.sort((a, b) => away(a) - away(b));
      return away(second) ? best : null;
    }

    // ---- The field to go to a time ----
    const go = $('go');
    go.addEventListener('input', () => go.setCustomValidity(''));
    // The first click selects the time asked for before, so that what is typed takes its place.
    let entered = false;
    go.addEventListener('focus', () => { entered = true; });
    go.addEventListener('click', () => { if (entered && go.selectionStart === go.selectionEnd) go.select(); entered = false; });
    go.addEventListener('keydown', (/** @type {any} */ e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('gobtn').click(); } });
    $('gobtn').onclick = () => {
      // "+1:20" counts from the start of the period.
      const value = withColons(go.value), elapsed = /^\+\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)$/.exec(value);
      const t = elapsed ? start() + elapsed[1].split(':').reduce((s, part) => s * 60 + Number(part), 0) * 1000 : read(value);
      // The reason shows beside the field as well as in the status line.
      const fail = (/** @type {string} */ key, params = {}) => { text('playstatus', key, params); go.setCustomValidity(tr(key, params)); go.reportValidity(); };
      if (t == null) return fail('gotoDate');
      if (t < start() || t > end()) return fail('gotoOutside', { start: fmtDT(start()), end: fmtDT(end() - 1) });
      go.setCustomValidity(''); rawText('playstatus', ''); goTo(t); arrived();
    };

    // ---- The correction ----
    /** What the button and the field say. Within one day the field asks for the time alone; a date is still accepted. */
    function labels() {
      const sameDay = fmtDT(start()).slice(0, 10) === fmtDT(end() - 1).slice(0, 10), button = $('tcbtn');
      go.dataset.i18nPlaceholder = sameDay ? 'ui.timeOnly' : 'ui.dateTime'; go.placeholder = VDRI18n.t(go.dataset.i18nPlaceholder); go.classList.toggle('time-only', sameDay);
      text('tcbtn', offset ? 'offsetCorrected' : 'offsetNone', { offset: (offset > 0 ? '+' : '') + exact(offset) });
      button.classList.toggle('ok', !!offset);
      button.title = offset ? tr('offsetBasis', { basis: basis || tr('notProvided'), sign: offset > 0 ? '−' : '+', seconds: exact(Math.abs(offset)) }) : tr('offsetUncorrected');
    }
    /** @param {number} v seconds @param {string} why @param {boolean} [quiet] from a case file, not by the reviewer */
    function set(v, why, quiet = false) {
      const was = offset, kept = fields.map(id => /** @type {[string, number | null]} */ ([id, read($(id).value)]));
      if (!quiet) before();
      offset = Number.isFinite(v) ? v : 0; basis = offset ? why : '';
      for (const [id, time] of kept) if (time != null) $(id).value = fmtDT(time + (offset - was) * 1000);
      labels();
      $('tcofs').value = offset || ''; $('tcbasis').value = basis;
      moved(offset - was, quiet);
    }
    /** The open panel shows both times of the moment. @param {number} t corrected time, UTC s */
    function tick(t) {
      if ($('tcpanel').hidden) return;
      $('sourceUtc').textContent = new Date(Math.round((t - offset) * 1000)).toISOString();
      $('correctedUtc').textContent = new Date(Math.round(t * 1000)).toISOString();
    }
    /** @param {boolean} open */
    function show(open) {
      $('tcpanel').hidden = !open;
      $('tcbtn').setAttribute('aria-expanded', String(open));
      tick(now());
    }
    /** The panel closes; with the keyboard the focus goes back to the button that opened it. @param {number} v @param {string} why */
    function apply(v, why) {
      const keyed = byKey(document.activeElement);
      set(v, why); show(false);
      if (keyed) $('tcbtn').focus();
    }
    $('tcbtn').onclick = () => show($('tcpanel').hidden);
    $('tcok').onclick = () => {
      // Anything that is no number leaves the correction as it is.
      const v = seconds($('tcofs').value), why = $('tcbasis').value.trim();
      if (v == null) { alert(tr('offsetInvalid')); return; }
      if (v && !why) { alert(tr('offsetBasisRequired')); return; }
      apply(v, why);
    };
    $('tcclr').onclick = () => apply(0, '');
    labels();
    return { offset: () => offset, basis: () => basis, start, end, at, place, now, goTo, read, set, tick, refreshLanguage: labels };
  }

  const api = { create, seconds, exact };
  if (inNode) module.exports = api;
  else root.VDRClock = api;
})(typeof self !== 'undefined' ? self : this);
