// @ts-check
// 交出成果：可列印核聽表、複製到 Word／Excel、核聽成果（ZIP）、交接檢查、表格 CSV、字幕與一句的錄音，以及說明做好了哪個檔。
// 句子、聽打與案件檔在 editor.js；表與字幕的內容由 report.js 與 export_text.js 寫，聲音由 export_wav.js 做。可在 Node 載入。
// What is handed in: the printable transcript, the table for Word and Excel, the results package (ZIP), the handover check, the review
// CSV, the subtitles and the sound of one line, and the messages that name the file made. The lines, typing and the case file are in
// editor.js; report.js and export_text.js write what stands in the files, export_wav.js makes the sound. Loads in Node.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && !!module.exports;
/** @type {typeof VDRI18n} */
const I18N = inNode ? (require('./i18n_editor.js'), require('./i18n.js')) : root.VDRI18n;
/** @type {typeof import('./project.js')} */
const PROJECT = inNode ? require('./project.js') : root.VDRProject;
/** @type {typeof import('./report.js')} */
const REPORT = inNode ? require('./report.js') : root.VDRReport;
/** @type {typeof import('./export_text.js')} */
const TEXTS = inNode ? require('./export_text.js') : root.VDRTextFiles;
const ui = I18N.t, tr = (/** @type {string} */ key, params = {}) => I18N.t('editor.' + key, params);
const editorError = (/** @type {string} */ key) => I18N.error('editor.' + key), errorText = (/** @type {any} */ error) => I18N.errorText(error);
/** Where people answer at once a line's start and end are estimated: enough room to hold all of it, in seconds. */
const CLIP_ROOM = 0.5;

/** @typedef {{ name: string, data: any }} Entry a file of the package */
/**
 * What is used of the recording as editor.js was given it, read at the time of use: the player, the menu of the channel, the channels, the
 * name of the files, the length of the period and the time of the accident (UTC ms, null when none was given); the ship's values, the notes
 * without a time and the events of the period, what is chosen in "Export"; and the sound files that export_wav.js makes, `exportClip` with the
 * name of its file. `later` gives a function that writes the events once the sound is ready.
 * @typedef {{
 *   au: { pause: () => void }, sel: { value: string }, channels: string[], NAME: string, dur: number, incident?: number | null,
 *   shipState?: any, unresolvedNotes?: () => number[], investigationEventsCsv: (later: boolean) => string | ((check: () => Promise<void>) => Promise<string>),
 *   exportRange: { channels: () => string[], seconds: () => number[] },
 *   exportClip: (ch: string, start: number, end: number, enhanced: boolean) => Promise<string>,
 *   bundleFits?: (channels: string[]) => boolean, downloadArchive?: (name: string, blob: Blob) => void,
 *   bundleEntries: (channels: string[], deliver: (entries: Entry[], check: () => Promise<void>, receipts: any[], missing: { channel: string, error: any }[]) => Promise<void>) => Promise<any>,
 * }} Recording
 */
/**
 * Wires the buttons that hand something in.
 * @param {object} deps
 * @param {(id: string) => any} deps.$
 * @param {Recording} deps.rec
 * @param {(node: any, text: string | (() => string)) => any} deps.write writes a text that follows the language
 * @param {(message: () => string, seconds?: number) => void} deps.say shows a message in the transcript panel
 * @param {(ch: string) => string} deps.named a channel for the reader, such as "M1 Bridge"
 * @param {{ gaps: (ch: string) => number[][], pending: (ch: string) => number }} deps.sound where a channel has none, and how much of it is still to be read
 * @param {{ elapsed: (s: number) => string, date: (s: number, offset?: number) => string, offset: () => number }} deps.time a second of the period as the
 *   page writes it, without and with its date, and the correction of the clock
 * @param {{ lines: () => Record<string, any[]>, name: () => string, now: () => any, handOver: () => any, composing: () => boolean, finish: (keep?: boolean) => void }} deps.work
 *   the case: the lines of every channel, the name of its file, what a file would hold now, and the same for one that goes out, so that what is
 *   in it counts as handed over; whether an input method is still putting a word together; and finishing the line being typed, `keep` with the
 *   copy in the browser
 */
function create({ $, rec, write, say, named, sound, time, work }) {
  const { au, sel, channels: CH } = rec, dialog = $('handoffDialog');
  /** In the page it is loaded after this file. @type {typeof import('./view_util.js')} */
  const UTIL = inNode ? require('./view_util.js') : root.VDRViewUtil;

  // ---- What became of it ----
  // It stands above the buttons of "Export" too, until the next one is pressed: a page shows nothing of a download by itself.
  function answer(/** @type {() => string} */ message) {
    const note = $('exportSaid'), body = note.nextElementSibling;
    // Keep the last row in view when a two-line answer leaves less room for the buttons.
    const atEnd = body && body.scrollTop > 0 && body.scrollHeight - body.clientHeight - body.scrollTop < 1;
    say(message, 12); write(note, message);
    if (atEnd) body.scrollTop = body.scrollHeight;
  }
  $('exportOptions').addEventListener('click', (/** @type {any} */ e) => { if (e.target.closest('button,#exportOptions>summary')) write($('exportSaid'), ''); }, true);
  const downloaded = (/** @type {string} */ name, key = 'editor.exported') => answer(() => ui(key, { name }));
  /** @param {string} name @param {string} text @param {string} type @param {string} [key] the message, when it is not the usual one */
  const save = (name, text, type, key) => { UTIL.download(name, new Blob(['\uFEFF' + text], { type })); downloaded(name, key); };

  // ---- The sheet, the table, the CSV and the subtitles ----
  const texts = TEXTS.create({ lines: work.lines, channels: CH, name: () => rec.NAME, duration: () => rec.dur, offset: time.offset, elapsed: time.elapsed, date: time.date,
    gaps: sound.gaps, pending: sound.pending, ship: () => rec.shipState });
  const reviewSheet = (/** @type {any} */ data, channels = CH) => REPORT.summarize(data, { channels, name: rec.NAME, named,
    duration: rec.dur, incident: rec.incident, unresolved: rec.unresolvedNotes?.() || [] });
  $('exReport').onclick = $('exSheet').onclick = () => {
    work.finish(); const sheet = reviewSheet(work.now());
    // An empty sheet would look as if the work were lost.
    if (!sheet.rows.some(REPORT.filled)) { answer(() => tr('copyNone')); return; }
    save(rec.NAME + '_' + sheet.text('sheet'), REPORT.printable(sheet), 'text/html;charset=utf-8', 'editor.sheetExported');
  };
  async function copyLines(/** @type {any} */ sheet) {
    const table = REPORT.table(sheet), count = table.count;
    if (!count) { answer(() => tr('copyNone')); return; }
    await UTIL.toClipboard(table, $('exCopy').ownerDocument); answer(() => tr('copied', { count }));
  }
  const copying = (/** @type {() => any} */ job) => async () => {
    work.finish();
    try { await copyLines(job()); } catch (e) { answer(() => tr('copyFailed', { message: errorText(e) })); }
  };
  $('exCopy').onclick = copying(() => reviewSheet(work.now()));
  // The lines of the channels ticked in "Export" that are spoken in the range chosen there, whole.
  $('exportCopy').onclick = copying(() => {
    const sheet = reviewSheet(work.now(), rec.exportRange.channels()), [from, to] = rec.exportRange.seconds();
    // The sheet has the lines of the loaded period only. As for a video, a range beyond it is refused: no line is left out without a word.
    if (from < -1 || to > rec.dur + 1) throw I18N.error('appui.videoRange');
    sheet.rows = sheet.rows.filter(({ c }) => c.end > from && c.start < to);
    return sheet;
  });
  $('exSrt').onclick = () => {
    work.finish();
    const srt = texts.srt(sel.value);
    if (srt) save(texts.srtName(sel.value), srt, 'text/plain'); else answer(() => tr('srtNone'));
  };
  $('exCsv').onclick = () => {
    work.finish();
    const name = rec.NAME + tr('csvSuffix'), file = texts.csv()(PROJECT.yieldTask), send = (/** @type {Blob} */ blob) => { UTIL.download(name, blob); downloaded(name); };
    if (file instanceof Blob) send(file);
    else return file.then(send);
  };

  // ---- The package and the check before it ----
  // The package has the subtitles and the sound of every channel with lines, whichever one is chosen; without any line, of the chosen one.
  // More sound than a ZIP holds: of one channel.
  function packed() {
    const said = CH.map(x => [x, texts.srt(x)]).filter(([, text]) => text), all = said.length ? said.map(([x]) => x) : [sel.value];
    return { said, sounds: rec.bundleFits?.(all) === false ? [all.includes(sel.value) ? sel.value : all[0]] : all };
  }
  function previewHandoff(sheet = reviewSheet(work.now()), scope = REPORT.zipScope(sheet)) {
    $('handoffPreview').innerHTML = REPORT.check(sheet, packed().sounds, scope);
    if (!dialog.open) { write($('handoffSaid'), ''); dialog.showModal(); dialog.scrollTop = 0; }
  }
  $('reviewHandoff').onclick = () => {
    if (work.composing()) return;
    au.pause(); work.finish(); previewHandoff();
  };
  // Saving and the steps back and forward work here too: the browser has other uses for these keys.
  dialog.onkeydown = (/** @type {any} */ e) => { const command = (e.ctrlKey || e.metaKey) && /^s$/i.test(e.key) || e.altKey && /^Arrow(Left|Right)$/.test(e.key); if (!command) e.stopPropagation(); };
  // Keep the export panel open behind the dialog so Close returns focus to the button, just like Esc.
  dialog.onclick = (/** @type {MouseEvent} */ e) => e.stopPropagation();
  dialog.onclose = () => { if (!dialog.open) $('handoffPreview').textContent = ''; };
  $('closeHandoff').onclick = () => dialog.close();
  $('packNow').onclick = () => { if (dialog.open && !$('exBundle').disabled) { dialog.close(); return bundle(true); } };
  $('exBundle').onclick = () => bundle(false);
  // Confirmation belongs only to the click inside the check. Closing it never approves a later export.
  async function bundle(/** @type {boolean} */ checked) {
    if (work.composing()) return;
    work.finish(true);
    if (!checked) {
      const sheet = reviewSheet(work.now()), scope = REPORT.zipScope(sheet);
      if (scope.length) { au.pause(); previewHandoff(sheet, scope); return; }
    }
    const button = $('exBundle'); button.disabled = true; answer(() => tr('bundleBusy'));
    try {
      const d = PROJECT.serializeProject(work.handOver()), csv = texts.csv(true), { said, sounds } = packed();
      // Use the serialized project as a frozen snapshot. Later edits, locale
      // changes and clock corrections must not leak into a long-running export.
      const sheet = reviewSheet(JSON.parse(d)), [title, notes, suffix] = ['bundleTitle', 'bundleNotes', 'bundleSuffix'].map(key => tr(key));
      const table = /** @type {any} */ ({ name: tr('bundleCsv') }), readme = /** @type {any} */ ({ name: tr('bundleReadme') }), filesToSend = /** @type {Entry[]} */ ([
        { name: work.name(), data: d },
        table,
        ...(said.length ? said : [[sel.value, '']]).map(([x, text]) => ({ name: texts.srtName(x), data: '\uFEFF' + text })),
        readme]);
      const events = rec.investigationEventsCsv(true);
      let name = '', wavs = /** @type {string[]} */ ([]), left = /** @type {{ channel: string, error: any }[]} */ ([]);
      await rec.bundleEntries(sounds, async (entries, check, receipts, missing) => {
        wavs = receipts.map(r => r.channel); left = missing;
        table.data = await csv(check);
        readme.data = '\uFEFF' + title + '\r\n\r\n' + REPORT.facts(sheet, wavs, missing) + '\r\n' + notes + '\r\n' + sheet.text('handoff') + '\r\n';
        filesToSend.push({ name: sheet.text('sheet'), data: REPORT.printable(sheet, receipts) },
          { name: sheet.text('events'), data: '\uFEFF' + (typeof events === 'function' ? await events(check) : events) });
        const checked = await PROJECT.withChecksums([...filesToSend, ...entries], check);
        const blob = await PROJECT.zipEntries(checked);
        await check(); (rec.downloadArchive || UTIL.download)(name = rec.NAME + '_' + wavs.join('-') + suffix, blob);
      });
      answer(() => [...left.map(x => ui('report.noWav', { ch: x.channel, reason: errorText(x.error) })), tr('exported', { name })].join(' '));
    } catch (e) { answer(() => e.uiKey === 'exportCancelled' ? errorText(e) : tr('bundleFailed', { message: errorText(e) })); } finally { button.disabled = false; }
  }

  // ---- The sound of one line ----
  /**
   * With the same list of sources, times and processing as the sound of a whole channel: no sound leaves without saying where it comes from.
   * @param {{ start: number, end: number }} c @param {string} ch its channel @param {boolean} enhanced
   */
  async function clip(c, ch, enhanced) {
    say(() => tr('clipBusy'));
    try {
      const start = Math.max(0, c.start - CLIP_ROOM), end = Math.min(rec.dur || Infinity, c.end + CLIP_ROOM);
      if (end <= start) throw editorError('clipOutside');
      const name = await rec.exportClip(ch, start, end, enhanced);
      say(() => tr('exported', { name }), 12);
    } catch (e) { say(() => e.uiKey === 'exportCancelled' ? errorText(e) : tr('clipFailed', { message: errorText(e) })); }
  }

  return { downloaded, clip,
    /** The subtitles of a channel for the sound of a part of the period, in seconds of it. @param {string} ch @param {number} from @param {number} to */
    subtitles(ch, from, to) { work.finish(); return texts.srt(ch, [from, to]); },
    refreshLanguage() { if (dialog.open) previewHandoff(); } };
}

const api = { create };
if (inNode) module.exports = api; else root.VDRHandIn = api;
})(typeof self !== 'undefined' ? self : this);
