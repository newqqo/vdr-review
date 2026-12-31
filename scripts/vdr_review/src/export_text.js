// @ts-check
// 逐字稿匯出成文字檔：核聽表 CSV（每句一列，附當時的船況）與字幕 SRT。句子由 editor.js 提供。可在 Node 載入。
// The transcript as text files: the review CSV, a row for each line with the ship's values at that moment, and the subtitles
// of a channel. The lines come from editor.js. Loads in Node.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && !!module.exports;
/** @type {typeof VDRI18n} */
const I18N = inNode ? (require('./i18n_editor.js'), require('./i18n.js')) : root.VDRI18n;
/** @type {typeof import('./report.js')} */
const REPORT = inNode ? require('./report.js') : root.VDRReport;
/** @type {typeof import('./review_state.js')} */
const STATE = inNode ? require('./review_state.js') : root.ReviewState;
const tr = (/** @type {string} */ key, params = {}) => I18N.t('editor.' + key, params);
/** A case with this many lines is written in parts of the second size, with a pause between them. */
const MANY = 512, PART = 128;

/** Seconds as a subtitle file writes them: it has no time before its start. @param {number} s */
function srtTime(s) {
  const ms = Math.max(0, Math.round(s * 1000));
  return [Math.floor(ms / 3600000), Math.floor(ms % 3600000 / 60000), Math.floor(ms % 60000 / 1000)].map(n => String(n).padStart(2, '0')).join(':')
    + ',' + String(ms % 1000).padStart(3, '0');
}
/** Who said what, and what is still open about it: subtitles are read without the case. @param {any} c */
function subtitle(c) {
  const text = (c.text || '').replace(/^\s*\n|\n\s*(?=\n|$)/g, '');
  return (c.spk ? I18N.t('report.said', { speaker: c.spk, text }) : text) + REPORT.marks(c);
}
/** A row of the CSV: every cell is text. @param {any[]} values */
const row = values => values.map(v => REPORT.csvCell(String(v ?? ''))).join(',');
/** What somebody typed stays as it was typed: a spreadsheet makes a number, a date or a formula of some of it. @param {any} v */
const typed = v => REPORT.changes(v || '') ? "'" + v : v;

/**
 * @param {{
 *   lines: () => Record<string, any[]>, channels: string[],
 *   name: () => string, duration: () => number | undefined, offset: () => number,
 *   elapsed: (s: number) => string, date: (s: number, offset?: number) => string,
 *   gaps: (ch: string) => number[][], pending: (ch: string) => any, ship: () => any,
 * }} page the lines of every channel of the case and the channels that are loaded; the name of the files, the seconds of the period and the
 *   correction of the recorder's clock; a second of the period as the page writes it; what is known of the sound; the ship's values
 */
function create({ lines, channels, name, duration, offset, elapsed, date, gaps, pending, ship }) {
  /**
   * The subtitles of a channel within the period, or those heard in a part of it, whose start is then 0. A line of which some lies outside the part says so.
   * @param {string} ch @param {number[]} [part] its start and end in seconds of the period
   */
  function srt(ch, part) {
    const [from, to] = part || [0, duration() || Infinity], all = lines()[ch] || [], cut = I18N.t('report.mark', { mark: I18N.t('report.outside') });
    const cues = part ? all.map(c => ({ ...c, start: c.start - from, end: c.end - from, ...STATE.inPiece(c, from, to) })).filter(c => c.heard) : all;
    return STATE.clipCues(cues, to - from).filter(c => subtitle(c).trim())
      .map((c, i) => i + 1 + '\n' + srtTime(c.start) + ' --> ' + srtTime(c.end) + '\n' + subtitle(c) + (c.cut ? cut : '') + '\n').join('\n');
  }
  /** Named as the sound file of the same channel and period (clipName in export_wav.js): players and the import find one by the other. @param {string} ch */
  function srtName(ch) {
    const at = (/** @type {number} */ s) => date(s, offset()).slice(0, 23).replace(/\.000$/, '').replace(/[-: .]/g, '');
    return name() + '_' + ch + '_' + at(0) + '-' + at(duration() || 0) + '.srt';
  }
  /**
   * The review CSV of every channel. Lines, marks and the state of the sound are taken at the call: what is decoded, edited or corrected
   * while the ship's columns are still being written, or another language, must not get into the file.
   * @param {boolean} [asText] one text for the package, otherwise a Blob
   * @returns {(rest: () => Promise<any>) => any} makes the file: at once, or for a long case a promise
   */
  function csv(asText = false) {
    const shift = offset(), values = ship(), length = duration() || Infinity, locale = I18N.getLocale(), all = lines(), places = REPORT.numbered(all);
    const heads = tr('csvHeaders').split('|');
    heads.splice(5, 0, shift ? tr('correctedHeader', { offset: (shift > 0 ? '+' : '') + shift }) : tr('uncorrectedHeader'));
    const head = '\uFEFF' + row(values ? heads.concat(values.headers()) : heads), rows = /** @type {any[]} */ ([]);
    for (const ch of Object.keys(all).sort()) {
      const loaded = channels.includes(ch), open = pending(ch), touches = REPORT.gapTest(REPORT.realGaps(gaps(ch), length));
      const gap = open ? tr('qaIndexGap') + tr('qaPending') : tr('qaGap'), clear = open ? tr('qaIndexClear') + tr('qaPending') : tr('qaClear');
      (all[ch] || []).forEach((c, i) => {
        const qa = c.end <= 0 || c.start >= length || !loaded ? tr('qaNotLoaded') : (touches(c) ? gap : clear) + (STATE.leavesRecording(c.start, c.end, length) ? tr('qaOutside') : '');
        rows.push({ ch, number: i + 1, start: c.start, end: c.end, spk: c.spk, text: c.text, orig: c.orig, overlap: c.ovl ? tr('yes') : '',
          status: REPORT.flags(c, REPORT.readbackOf(c, ch, places)).join(locale === 'en' ? ', ' : '、'),
          qa: qa + (c.timing_review ? tr(c.timing_review.reason === 'srt_join' ? 'qaTimingJoin' : c.timing_review.reason === 'srt_zero_duration' ? 'qaTimingSrt' : 'qaTiming') : '') });
      });
    }
    /** From one hour on: a spreadsheet takes 65:03.50 for a time of day and shows 05:03.5. @param {number} s */
    const played = s => { const t = elapsed(s); return parseInt(t, 10) > 59 ? "'" + t : t; };
    /** @param {number} from @param {number} to */
    const part = (from, to) => rows.slice(from, to).map(c => {
      const cells = [c.ch, c.number, played(c.start), played(c.end), date(c.start), shift ? date(c.start, shift) : '', typed(c.spk), typed(c.text), c.status, c.overlap, c.qa, typed(c.orig)];
      return '\r\n' + row(values ? cells.concat(values.atOffset ? values.atOffset(c.start, shift) : values.at(c.start)) : cells);
    }).join('');
    // At once for a small case, and for a host that has the ship's values only as they are corrected now.
    if (rows.length < MANY || values && !values.atOffset) {
      const text = head + part(0, rows.length), file = asText ? text : new Blob([text], { type: 'text/csv' });
      return () => file;
    }
    return async rest => {
      const parts = /** @type {any[]} */ ([head]);
      let due = performance.now() + 7;
      for (let from = 0; from < rows.length; from += PART) {
        const text = I18N.withMessageLocale(locale, () => part(from, Math.min(rows.length, from + PART)));
        parts.push(asText ? text : new Blob([text]));
        if (from + PART < rows.length && performance.now() >= due) { await rest(); due = performance.now() + 7; }
      }
      return asText ? parts.join('') : new Blob(parts, { type: 'text/csv' });
    };
  }
  return { csv, srt, srtName };
}

const api = { create };
if (inNode) module.exports = api; else root.VDRTextFiles = api;
})(typeof self !== 'undefined' ? self : this);
