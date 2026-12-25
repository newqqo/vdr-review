// @ts-check
// 案件檔存到磁碟；案件檔的檢查（case_file.js）、合併（merge.js）與成果包（package.js）的函式也由 VDRProject 提供，其他部分只用這個名稱。
// The case file on disk. What the rest of the tool uses of the case file's checks (case_file.js), of the merge (merge.js) and of the
// package (package.js) is handed out here too, all under VDRProject. No network or runtime dependency.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && module.exports;
const I18N = inNode ? require('./i18n_core.js') : root.VDRI18n;
/** @type {typeof import('./case_file.js')} */
const CASE_FILE = inNode ? require('./case_file.js') : root.VDRCaseFile;
/** @type {typeof import('./merge.js')} */
const MERGE = inNode ? require('./merge.js') : root.VDRMerge;
/** @type {typeof import('./package.js')} */
const PACKAGE = inNode ? require('./package.js') : root.VDRPackage;
const { validateImport, createProject, migrateLegacyV2, checkRepetitions, serializeProject, createRecoveryWriter, MAX_PROJECT_BYTES, fail } = CASE_FILE;
const { mergeProjects, contents, goesOnFrom, replacedSince } = MERGE;
const { sha256, withChecksums, zipEntries, crc32, extendCrc32, Sha256, createChecksums, createWavBuilder, yieldTask, createYieldPoint, sortIndexRows, encodeIndex } = PACKAGE;
const ui = (key, params) => I18N.t('core.' + key, params);
function safeDownloadName(value) {
  const plain = ui('project.defaultName'), name = typeof value === 'string' && value ? value : plain;
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || plain;
}
/** What tells the contents of one case file from another; empty where the browser cannot work it out. @param {string} text */
async function fileMark(text) {
  try { return await sha256(text.replace(/^\uFEFF/, '')); } catch { return ''; }
}
/** What the file holds when it was never on screen here: somebody else saved into it. @param {any} handle @param {Set<string>} [seen] */
async function changedElsewhere(handle, seen) {
  if (!seen?.size || typeof handle.getFile !== 'function') return null;
  let text;
  // Moved or deleted: written anew, as before. A file that is there and cannot be read is not written over.
  try { text = await (await handle.getFile()).text(); } catch (e) { if (e?.name === 'NotFoundError') return null; throw e; }
  if (!text.trim()) return null;
  const mark = await fileMark(text);
  return mark && !seen.has(mark) ? { text, mark } : null;
}
async function saveProject(options) {
  const text = serializeProject(options.data), name = safeDownloadName(options.name);
  const superseded = () => options.isCurrent && !options.isCurrent();
  const interrupted = { saved: false, superseded: true, interrupted: true };
  // No awaits before the picker: browser activation belongs to the user's click.
  let handle = options.handle || null;
  if (!handle && typeof root.showSaveFilePicker === 'function') {
    try {
      handle = await root.showSaveFilePicker({ suggestedName: name, types: [{ description: ui('project.fileType'), accept: { 'application/json': ['.json'] } }] });
    } catch (e) {
      if (e?.name === 'AbortError') return { saved: false, cancelled: true };
      // Some browsers expose the picker but disallow its use. Only offer a separate
      // copy here, never after cancelling or failing to write an existing case file.
      if (e?.name !== 'NotAllowedError' || !options.askDownload) throw e;
      if (superseded()) return interrupted;
      if (!options.askDownload()) return { saved: false, cancelled: true };
    }
  }
  // A case can be replaced while the user chooses a file or a slow disk
  // stages the write. Only close() commits the staged contents to the file.
  if (superseded()) return interrupted;
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  if (handle) {
    if (typeof handle.createWritable !== 'function') fail('project.notWritable');
    let writer;
    // A file from an earlier visit: the browser asks once more before it lets the page write into it.
    if (options.handle && typeof handle.requestPermission === 'function' && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted')
      return { saved: false, refused: true, handle };
    try {
      writer = await handle.createWritable();
      // Only for the file saved into before: one just picked was confirmed in the browser's own window.
      const found = options.handle ? await changedElsewhere(handle, options.seen) : null;
      if (found) {
        if (typeof writer.abort === 'function') await writer.abort();
        return superseded() ? interrupted : { saved: false, changed: true, handle, ...found };
      }
      if (!superseded()) await writer.write(blob);
      if (superseded()) {
        if (typeof writer.abort === 'function') await writer.abort();
        return interrupted;
      }
      // Known before it is written: a disk may report an error after all of it arrived.
      const mark = await fileMark(text);
      options.writing?.(mark);
      await writer.close();
      return { saved: true, handle, mode: 'file', mark };
    } catch (e) {
      if (writer && typeof writer.abort === 'function') { try { await writer.abort(); } catch (_) { /* retain the original write error */ } }
      throw e;
    }
  }
  if (!root.document || !root.URL || typeof root.URL.createObjectURL !== 'function') fail('project.saveUnavailable');
  const a = root.document.createElement('a'), url = root.URL.createObjectURL(blob);
  a.href = url; a.download = name;
  try { a.click(); } finally { root.setTimeout(() => root.URL.revokeObjectURL(url), 10000); }
  return { saved: false, downloaded: true, mode: 'download', handle: null, name, mark: await fileMark(text) };
}
const api = { contentBinding: CASE_FILE.contentBinding, validateImport, createProject, migrateLegacyV2, mergeProjects, contents, goesOnFrom, replacedSince, saveProject, fileMark, serializeProject, createRecoveryWriter, checkRepetitions,
  MAX_PROJECT_BYTES, sha256, withChecksums, zipEntries, crc32, extendCrc32, Sha256, createChecksums, createWavBuilder, yieldTask, createYieldPoint, sortIndexRows, encodeIndex };
if (inNode) module.exports = api; else root.VDRProject = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
