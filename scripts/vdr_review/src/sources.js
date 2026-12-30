// @ts-check
// Read records and screen indexes for one review window. The page owns storage and progress reporting.
// The same readers run in Node with synthetic files, without creating a page.
(function (/** @type {any} */ root) {
'use strict';
const node = typeof module !== 'undefined' && module.exports;
/** @type {typeof import('./vdr.js')} */
const VDR = node ? require('./vdr.js') : root.VDR;
const VDRI18n = node ? require('./i18n.js') : root.VDRI18n;
const VDRFuruno = node ? require('./furuno.js') : root.VDRFuruno;
const VDRHldb = node ? require('./hldb.js') : root.VDRHldb;
const VDRDm100 = node ? require('./dm100.js') : root.VDRDm100;
const VDRVee = node ? require('./vee.js') : root.VDRVee;

/** Logs in source order. A pending read can hold a parsed record list and a previous section. */
function navigationFiles(sources, { sha256, blocks, uiError }) {
  // One run only. Even when the same recording is opened again its sections are verified afresh.
  const vee = {};
  // Equal sentences are held once, as a text of their own: a piece of the text of a file keeps the whole text in memory.
  const text = VDR.remembered(s => JSON.parse(JSON.stringify(s)), s => s), port = VDR.remembered(p => p);
  const readLog = async l => {
    // FURUNO per-stream export: the block's serial, sporadic, alarmblock and radar files are each checked against their SHA-256.
    if (l.split) {
      if (l.members.some(m => !m.sha256)) return null;
      const r = await VDRFuruno.readSplitBlock(l, sha256);
      const s = r.sources.find(x => x.member === 'serial');
      return { r, unread: r.unread, source: s && { ...s, skipped_lines: r.serialSkipped, skipped_by_source: r.serialSkippedBySource } };
    }
    if (l.format === 'vee') return VDRVee.readLog(l, sha256, vee);
    const sha = l.block ? l.block.sha256 : l.sha256;
    if (!sha) return null;
    if (l.block) {
      // FURUNO：NMEA is the "serial" member inside the 15-second block, one UTC receive time per line.
      const { hash, bytes, r } = await blocks.run('readCheckedBlock', { file: l.block.file, path: l.path, blockId: l.blockId, start: l.start, sha256: sha });
      if (!r) throw uiError('sourceChanged', { path: l.path });
      return { r, unread: r.unread, source: l.serial && { file: l.path, bytes, sha256: hash, member: 'serial', block_id: l.blockId,
        skipped_lines: r.serialSkipped, skipped_by_source: r.serialSkippedBySource } };
    } else {
      const buf = await l.file.arrayBuffer(), hash = await sha256(buf);
      if (hash !== sha) throw uiError('sourceChanged', { path: l.path });
      let r;
      try { r = VDR.parseLog(new Uint8Array(buf), l.start, { format: l.format, path: l.path }); }
      catch (error) { if (!error.i18nKey) throw error; return { r: [], unread: { path: l.path, start: l.start, until: l.start + 60000, error, sentences: true } }; } // cut short: named below, the sound is not affected
      return { r, source: { file: l.path, bytes: buf.byteLength, sha256: hash, ...(l.format === 'hldb' ? { md5: l.md5, skipped_lines: r.skipped } : l.format === 'dm100' ? { skipped_lines: r.skipped } : {}) } };
    }
  };
  const readSize = l => l.split ? l.members.reduce((sum, m) => sum + m.file?.size, 0)
    : (l.block ? l.block.file : l.file)?.size + (l.format === 'vee' && l.prev?.sha256 ? l.prev.file?.size : 0);
  return VDR.orderedReads(sources, async l => {
    const x = await readLog(l);
    if (x) {
      await root.VDRProject?.yieldTask();   // not in the same turn as the reading
      for (const r of x.r.records || x.r) { r.s = text(r.s); r.port = port(r.port); if (r.raw) r.raw = text(r.raw); }
    }
    return x;
  }, readSize);
}

function sections(files, sha256) {
  return VDR.orderedReads(files, f => VDRVee.verifiedBytes(f, sha256), f => f.file?.size);
}
async function diagnostics(files, sha256) {
  const rows = [];
  for await (const { item: f, result: bytes } of sections(files, sha256)) {
    for (const row of VDRVee.parseDiagnostics(bytes, f.start, f.path)) rows.push(row);
  }
  return rows;
}
async function screenTexts(files, sha256, errors) {
  const records = [];
  for await (const { item: f, result: bytes } of sections(files, sha256)) {
    try { records.push(VDRVee.parseText(bytes, f.path, f.start)); }
    catch (error) { errors.push({ kind: 'radar', error, path: f.path }); }
  }
  return records;
}

function framesByMember(frames) {
  const by = new Map();
  for (const frame of frames) {
    if (!by.has(frame.member)) by.set(frame.member, []);
    by.get(frame.member).push(frame);
  }
  return by;
}

async function readScreenFile(f, pool, sha256) {
  let buffer;
  if (f.hldb && pool) {
    // File objects are immutable snapshots. Send the handle to the worker
    // and retain a local retry path for unsupported workers or Web Crypto.
    if (!(f.file instanceof Blob)) buffer = await f.file.arrayBuffer();
    try {
      return await pool.run({ buffer: buffer || f.file, path: f.path, md5: f.md5, locale: VDRI18n.getLocale() });
    } catch (e) {
      if (e.i18nKey?.startsWith('core.hldb.')) throw e;
    }
  }
  if (f.vee) {
    // Read and checked when this opening made the index. Showing a frame verifies its digest again.
    if (f.frame) return { r: f.frame, hash: f.sha256 };
    const bytes = await VDRVee.verifiedBytes(f, sha256);
    return { r: VDRVee.parseScreen(bytes, f.path, f.start), hash: f.sha256 };
  }
  const buf = buffer || await f.file.arrayBuffer();
  const hash = await sha256(buf), bytes = new Uint8Array(buf);
  const r = f.hldb ? VDRHldb.parseScreen(bytes, f.path, f.md5) : f.dm100 ? VDRDm100.parseScreen(bytes, f.path) : f.legacy ? VDR.parseOldScreen(bytes, f.path, f.start) : VDR.parseScreen(bytes, f.path, f.unit);
  return { r, hash };
}

/**
 * Index screens once. Showing a frame will read its file again and verify its digest.
 * @param {{ files: any[], texts: any[], from: number, to: number, kept: VDRScreenIndex | null,
 *   sha256: (data: any) => Promise<string>, openPool: () => ReturnType<typeof VDRJobs.integrity>,
 *   progress: (done: number, total: number) => void, unread?: (error: any) => void }} options unread: hears why a picture is left out, and may throw instead
 */
async function screens({ files, texts, from, to, kept, sha256, openPool, progress, unread }) {
  // A five-minute HLD-B file is in scope if any of its pictures could be.
  const list = files.filter(f => f.start < to && f.start + (f.hldb ? VDRHldb.HLV_SPAN_MS : 60000) > from);
  /** @type {{ frames: any[], errors: any[], files: number, reused: number, veeText?: any[] }} */
  const screens = { frames: [], errors: [], files: list.length, reused: 0 };
  /** @type {VDRScreenIndex} */
  const read = {};
  // A few small HLD-B files verify faster locally. Bound the total so a folder of small files still yields.
  let screenBytes = 0;
  for (const f of list) if (f.hldb) screenBytes += f.size ?? f.file?.size ?? Infinity;
  const pool = screenBytes > 20 * 1024 * 1024 ? openPool() : null;
  let results;
  try {
    progress(0, list.length);
    results = await VDR.mapLimit(list, VDR.READ_CONCURRENCY, async f => {
      const size = f.size ?? f.file?.size, modified = f.file?.lastModified, hit = kept && Object.hasOwn(kept, f.path) ? kept[f.path] : null;
      if (!f.vee && hit && hit.size === size && hit.modified === modified) {
        screens.reused++;
        return { r: hit.frame, hash: hit.sha256, size, modified };
      }
      try { return { ...await readScreenFile(f, pool, sha256), size, modified }; }
      catch (error) {
        if (error.i18nKey === 'core.stream.hashMismatch') throw error;
        unread?.(error);
        return { error };
      }
    }, progress);
  } finally { pool?.close(); }
  const charts = new Map();
  for (let k = 0; k < list.length; k++) {
    const f = list[k], x = results[k];
    if (x.error) { screens.errors.push({ kind: 'radar', error: x.error, path: f.path }); continue; }
    // Most pictures of an ECDIS have the same charts in use: one list for all of them, in the kept index as well.
    if (x.r.charts?.length) { const text = JSON.stringify(x.r.charts); x.r.charts = charts.get(text) || charts.set(text, x.r.charts).get(text); }
    // An HLD-B file gives one frame per picture; those are not kept in the folder index.
    for (const r of Array.isArray(x.r) ? x.r : [x.r]) {
      const vendor = f.hldb ? 'hldb' : f.vee ? 'vee' : f.dm100 ? 'dm100' : 'jrc';
      // The clock of a radar or an ECDIS can be wrong by minutes or a zone: then the picture has the time of its receipt, as in the other formats.
      const time = vendor === 'jrc' && r.time != null && Math.abs(r.time - r.recv) > 60000 ? null : r.time;
      screens.frames.push({ ...r, vendor, member: f.unit, band: f.band, legacy: !!f.legacy, time: time ?? r.recv, noTime: time == null, ...(time !== r.time ? { ownTime: r.time } : {}), path: f.path, file: f.file, sha256: x.hash });
    }
    if (!f.vee && !Array.isArray(x.r) && Number.isFinite(x.size) && Number.isFinite(x.modified)) read[f.path] = { size: x.size, modified: x.modified, sha256: x.hash, frame: x.r };
  }
  // Include earlier VEE display settings. Never use later settings on earlier images.
  if (texts.length) {
    const records = await screenTexts(texts, sha256, screens.errors);
    screens.veeText = records.filter(r => r.charts);
    const chartsAt = VDRVee.chartsAt(screens.veeText);
    for (const fr of screens.frames) if (fr.vendor === 'vee' && fr.source) fr.charts = chartsAt(fr.source, fr.time);
  }
  return { screens, read };
}

const api = { navigationFiles, diagnostics, framesByMember, readScreenFile, screenTexts, screens };
if (node) module.exports = api;
else root.VDRSources = api;
})(globalThis);
