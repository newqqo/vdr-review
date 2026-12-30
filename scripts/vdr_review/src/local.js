// Folders and recording indexes remembered in this browser only (IndexedDB on this computer).
// Nothing here uses the network or copies recordings. A remembered folder is the browser's read permission
// for that folder: reopening asks the browser again, and the files are only read. The index keeps file
// paths, sizes, modified times, AAC header values and SHA-256 digests, so an unchanged folder need not be
// read in full again; playback and export still re-hash every record they use.
(function (root) {
'use strict';
// FORMAT goes up when an entry of the index comes to hold something else: builds between two releases share a version number.
const DB_NAME = 'vdrreview-local', DB_VERSION = 1, FORMAT = 1, MAX_FOLDERS = 5, MAX_INDEXES = 10;
const HEX64 = /^[0-9a-f]{64}$/;
const VDR = typeof module !== 'undefined' && module.exports ? require('./vdr.js') : root.VDR;
const PACKAGE = typeof module !== 'undefined' && module.exports ? require('./package.js') : root.VDRPackage;

function idbBackend() {
  let opening = null;
  const open = () => opening || (opening = new Promise((resolve, reject) => {
    const request = root.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('indexes')) db.createObjectStore('indexes', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error); };
  }));
  const run = async (store, mode, work) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode), request = work(tx.objectStore(store));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  };
  // prefix: only the records whose key begins with it.
  const within = prefix => prefix ? root.IDBKeyRange.bound(prefix, prefix + '\uffff') : undefined;
  return {
    all: (store, prefix) => run(store, 'readonly', s => s.getAll(within(prefix))),
    count: (store, prefix) => run(store, 'readonly', s => s.count(within(prefix))),
    get: (store, key) => run(store, 'readonly', s => s.get(key)),
    put: (store, value) => run(store, 'readwrite', s => s.put(value)),
    delete: (store, key) => run(store, 'readwrite', s => s.delete(key)),
    clear: store => run(store, 'readwrite', s => s.clear()),
  };
}
let idb = null;
// VDR_LOCAL_TEST_BACKEND is set only by the synthetic browser checks, which cannot obtain a real folder permission.
const backend = () => root.VDR_LOCAL_TEST_BACKEND || idb || (idb = idbBackend());
const available = () => !!(root.VDR_LOCAL_TEST_BACKEND || root.indexedDB);
const canRemember = () => available() && typeof root.showDirectoryPicker === 'function';
const byUse = (a, b) => (b.usedAt || 0) - (a.usedAt || 0);
const newId = () => (root.crypto && typeof root.crypto.randomUUID === 'function') ? root.crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2);

// Same recognized files with the same paths, sizes and modified times, read by the same tool version.
// Null when any of them lacks a size or time: such a folder is always read in full.
async function folderKey(entries, version, sha256, isRecognized) {
  const rows = [];
  const pause = root.VDRProject?.createYieldPoint?.();
  for (const e of entries) {
    const wait = pause?.(); if (wait) await wait;
    if (!isRecognized(e.path)) continue;
    const size = e.size ?? e.file?.size, modified = e.modified ?? e.file?.lastModified;
    if (!Number.isFinite(size) || !Number.isFinite(modified)) return null;
    const row = [e.path, size, modified];
    // A replacement checklist may have the same length and filesystem time.
    // Include its bytes in the key so an earlier verification cannot apply.
    if (/(?:^|[\\/])VdrCheckList\.dat$/i.test(e.path)) {
      if (!e.file?.arrayBuffer) return null;
      row.push(await sha256(await e.file.arrayBuffer()));
    }
    rows.push(row);
  }
  if (!rows.length) return null;
  const byName = (a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  if (root.VDRProject?.sortIndexRows) await root.VDRProject.sortIndexRows(rows, byName);
  else rows.sort(byName);
  if (rows.length > 4096 && root.VDRProject?.encodeIndex) {
    return sha256(await root.VDRProject.encodeIndex({ format: FORMAT, version: String(version) }, 'rows', rows));
  }
  return sha256(new TextEncoder().encode(JSON.stringify({ format: FORMAT, version: String(version), rows })));
}
// Every kept file entry holds its SHA-256, except a Danelec .vee download file, which is far too large to hash whole and
// keeps the SHA-256 of each 15-second period's sections in its own entry instead.
const keptEntry = (f) => !!f && (HEX64.test(f.sha256 || '') || (!('sha256' in f) && !!f.vee && typeof f.vee === 'object'));
async function validFiles(files) {
  const kept = Object.values(files), pause = root.VDRProject?.createYieldPoint?.();
  for (const f of kept) {
    if (!keptEntry(f)) return false;
    const wait = pause?.(); if (wait) await wait;
  }
  return kept.length > 0;
}
// An index is used as it was written, or not at all: beside it lies the SHA-256 of what it holds. The rows are hashed in groups, each with
// the hash of the group before it, so that the page goes on meanwhile. Every period of a .vee download is a row of its own.
function* rowsOf(kept) {
  for (const path of Object.keys(kept || {})) {
    const v = kept[path], periods = v?.vee?.periods;
    if (Array.isArray(periods)) { yield [path, { ...v, vee: { ...v.vee, periods: 0 } }]; yield* periods; }
    else yield [path, v];
  }
}
async function sealOf({ key, identity, computedAt, files, screens }) {
  let seal = JSON.stringify([key, identity, computedAt]), group = [];
  for (const kept of [files, screens]) {
    for (const row of rowsOf(kept)) if (group.push(row) === 512) { seal = await PACKAGE.sha256(seal + JSON.stringify(group)); group = []; }
    seal = await PACKAGE.sha256(seal + JSON.stringify(group)); group = [];
  }
  return seal;
}
async function intact(key) {
  const record = await backend().get('indexes', key);
  return record?.format === FORMAT && record.files && record.seal === await sealOf(record) ? record : null;
}
async function getIndex(key, now) {
  const record = key ? await intact(key) : null;
  if (!record) return null;
  const touched = { ...record, usedAt: now };
  // Without room for the new date the index is still good; without this, every file would be read again.
  try { await backend().put('indexes', touched); } catch (_) { /* the date stays the old one */ }
  return touched;
}
async function saveIndex(key, { identity, files, screens }, now) {
  if (!key || !files || !await validFiles(files)) return false;
  const previous = await intact(key), kept = screens || previous?.screens;
  // Screen details are optional; each entry is compared with the size and modified time of its file when reused.
  const record = { key, format: FORMAT, identity: identity || null, files, ...(kept ? { screens: kept } : {}), computedAt: previous?.computedAt || now, usedAt: now };
  await backend().put('indexes', { ...record, seal: await sealOf(record) });
  // An index can contain tens of thousands of file records. Read those
  // values back only when there are enough entries to require eviction.
  const db = backend();
  if (db.count && await db.count('indexes') - await db.count('indexes', CASE) <= MAX_INDEXES) return true;
  const extra = (await db.all('indexes')).filter(r => !r.handle).sort(byUse).slice(MAX_INDEXES);
  for (const record of extra) await backend().delete('indexes', record.key);
  return true;
}

// The case file last opened or saved into, so that the next visit goes on with it. It lies beside the index of its recording and
// is forgotten with it. mark: which contents of the file were on screen then.
const CASE = 'case:';
async function rememberCase(key, { identity, handle, mark }, now) {
  if (!key || !identity || !handle || !mark) return;
  await backend().put('indexes', { key: CASE + key, identity, handle, mark, usedAt: now });
  // Only the case files: an index of a long recording is megabytes.
  const old = (await backend().all('indexes', CASE)).filter(r => r.handle).sort(byUse).slice(MAX_INDEXES);
  for (const record of old) await backend().delete('indexes', record.key);
}
async function caseFile(key) {
  const record = available() ? await backend().get('indexes', CASE + key) : null;
  return record && record.handle && record.mark ? record : null;
}

async function listFolders() { return (await backend().all('folders')).filter(f => f && f.handle).sort(byUse); }
async function rememberFolder(handle, now) {
  let existing = null;
  for (const folder of await listFolders()) {
    try { if (await folder.handle.isSameEntry(handle)) { existing = folder; break; } } catch (_) { /* a stale handle is never a match */ }
  }
  const record = existing ? { ...existing, handle, name: handle.name, usedAt: now }
    : { id: newId(), handle, name: handle.name, savedAt: now, usedAt: now };
  await backend().put('folders', record);
  for (const folder of (await listFolders()).slice(MAX_FOLDERS)) await backend().delete('folders', folder.id);
  return record;
}
async function updateFolder(id, patch) {
  const record = id ? await backend().get('folders', id) : null;
  if (!record) return null;
  const next = { ...record, ...patch, id: record.id, handle: record.handle };
  await backend().put('folders', next);
  return next;
}
// Forgetting a folder also drops the index of the recording it held.
async function forgetFolder(id) {
  const record = await backend().get('folders', id);
  await backend().delete('folders', id);
  if (record && record.identity) await forgetIndexes(record.identity);
  if (await backend().get('folders', id)) throw new Error('folder-not-cleared');
}
async function forgetIndexes(identity) {
  for (const record of await backend().all('indexes')) if (record.identity === identity) await backend().delete('indexes', record.key);
  if ((await backend().all('indexes')).some(record => record.identity === identity)) throw new Error('indexes-not-cleared');
}
async function forgetRecording(identity) {
  if (!identity) return;
  for (const folder of await backend().all('folders')) if (folder.identity === identity) await backend().delete('folders', folder.id);
  await forgetIndexes(identity);
  if ((await backend().all('folders')).some(folder => folder.identity === identity)) throw new Error('folders-not-cleared');
}
async function counts() {
  if (!available()) return { folders: 0, indexes: 0 };
  const db = backend(), count = async store => db.count ? db.count(store) : (await db.all(store)).length;
  return { folders: await count('folders'), indexes: await count('indexes') };
}
async function clearAll() {
  const before = await counts();
  if (available()) {
    await backend().clear('folders'); await backend().clear('indexes');
    const after = await counts();
    if (after.folders || after.indexes) throw new Error('storage-not-cleared');
  }
  return before;
}

// Lists a remembered folder like the folder input does: paths start with the folder's own name. Only files
// the indexer reads are opened; the rest are listed by name, so photos and radar frames cost nothing.
// Some recorders make a folder for every minute, and a network drive answers each question late: the next folders are
// therefore listed, and their files opened, while earlier ones are still awaited. They are asked for in the depth-first
// order of the folders, and entries, progress and errors are handed on strictly in that order.
const LISTED_AHEAD = 8, OPENED_AHEAD = 64;
async function walkFolder(handle, isRecognized, onCount) {
  const entries = [], turns = [];
  let listing = 0, opening = 0, failed = false, delivered = Promise.resolve(), stop;
  const stopped = new Promise(done => { stop = () => { failed = true; done(); }; });
  async function list(dir) {
    const files = [], dirs = [];
    for await (const [name, child] of dir.entries()) (child.kind === 'directory' ? dirs : files).push([name, child]);
    return { files, dirs };
  }
  async function look(path, child) {
    const file = await child.getFile();
    return { path, file, size: file.size, modified: file.lastModified };
  }
  function open(batch, others, last) {
    const before = delivered, found = Promise.all(batch.map(([path, child]) => look(path, child)));
    opening += batch.length;
    delivered = (async () => {
      await before;
      const opened = await found;
      opening -= opened.length;
      for (const e of others) entries.push(e);
      for (const e of opened) entries.push(e);
      if (last && onCount) onCount(entries.length);
    })();
    found.catch(stop); delivered.catch(stop);
    turns.push(delivered);
  }
  async function walk({ files, dirs }, prefix, depth) {
    const others = [], wanted = [];
    for (const [name, child] of files) {
      const path = prefix + '/' + name;
      if (isRecognized(path)) wanted.push([path, child]);
      else others.push({ path, file: null, size: null });
    }
    // Even one folder can exceed the remaining slots. List the other names first and report once per folder, including empty ones.
    let start = 0;
    do {
      // A failed open or a stop in onCount ends the walk at the first error in delivery order.
      while (turns.length && (failed || opening >= OPENED_AHEAD)) await turns.shift();
      const end = Math.min(wanted.length, start + OPENED_AHEAD - opening);
      open(wanted.slice(start, end), start ? [] : others, end === wanted.length);
      start = end;
    } while (start < wanted.length);
    if (depth >= 12) return;
    // The parent consumes and releases one slot before descending,
    // so every level has room for at least its current child.
    const ready = [];
    let next = 0;
    for (const [name] of dirs) {
      while (next < dirs.length && listing < LISTED_AHEAD) {
        listing++;
        ready.push(list(dirs[next++][1]).catch(error => ({ error })));
      }
      // The reason of a stop is told at once, not when a list that is slow to come has come.
      const value = await Promise.race([ready.shift(), stopped]);
      listing--;
      if (failed || 'error' in value) { await delivered; throw value.error; }
      await walk(value, prefix + '/' + name, depth + 1);
    }
  }
  await walk(await list(handle), handle.name, 0);
  await delivered;
  return entries;
}

// A folder dropped in a browser without file system handles (#59): the File and Directory Entries API, shaped
// like a directory handle so walkFolder reads it the same way. Such a folder is read but cannot be remembered.
function entryHandle(entry) {
  if (!entry.isDirectory) return { kind: 'file', name: entry.name, getFile: () => new Promise((ok, fail) => entry.file(ok, fail)) };
  return {
    kind: 'directory', name: entry.name,
    async *entries() {
      // Each call returns the next batch; an empty batch ends the folder.
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) return;
        for (const child of batch) yield [child.name, entryHandle(child)];
      }
    },
  };
}

// A save and a subsequent clear each span several IndexedDB transactions.
// Finish queued writes (including the last-use touch) before confirming a clear.
let pending = Promise.resolve();
function ordered(work) {
  return (...args) => {
    const task = pending.then(() => work(...args));
    pending = task.catch(() => {});
    return task;
  };
}
// The index of every recording and log file, kept so an unchanged folder is not read in full again.
async function indexFiles(cls) {
  const files = {}, pause = root.VDRProject.createYieldPoint();
  for (const [channel, arr] of Object.entries(cls.audio)) for (const f of arr) {
    const wait = pause(); if (wait) await wait;
    files[f.path] = f.furunoBlock ? { sha256: f.sha256, furuno: f.furunoBlock }
      : f.codec === 'aac' ? { sha256: f.sha256, aac: { channel, start: f.start, rate: f.rate, duration: f.duration, frames: f.frames, recordedTimestamp: f.recordedTimestamp } } : { sha256: f.sha256 };
  }
  for (const l of cls.logs) {
    const wait = pause(); if (wait) await wait;
    files[l.path] = l.furunoBlock ? { sha256: l.sha256, furuno: l.furunoBlock } : { sha256: l.sha256 };
  }
  // FURUNO per-stream export: every content file (also configure, radar, sporadic, alarmblock) keeps its check result and hash.
  // HLD-B: every recording and NMEA file keeps its MD5 (checked against digest.txt) and, for audio, its rate and sample count.
  // NVR-9000-style export: every recording keeps its sample rate, sample count and where its last MPEG frame is.
  // Danelec .vee: one entry for the whole file, holding where each 15-second period's sections are and their SHA-256.
  for (const kind of ['furuno', 'hldb', 'dm100', 'vee', 'itu']) for (const f of cls[kind + 'Files'] || []) {
    const wait = pause(); if (wait) await wait;
    if (kind === 'vee') files[f.path] = { vee: f.info };
    else if (f.sha256) files[f.path] = { sha256: f.sha256, [kind]: f.info };
  }
  return files;
}
// Screen details kept in the folder index, at most.
const MAX_INDEXED_SCREENS = 50000;

async function recordingIdentity(cls, sha256, onProgress) {
  // Root folder names may change between computers. Every recognized audio/log file
  // is content-hashed, including records outside the loaded review window.
  // A FURUNO block file carries several channels and the NMEA, so it appears once, by its block time.
  const pause = root.VDRProject?.createYieldPoint?.();
  // Keep existing .vee projects addressable. Like charts and diagnostics, the additional
  // network slices have their own hashes but were never part of the recording id.
  const logs = cls.vee ? cls.logs.filter(l => l.member !== 'network') : cls.logs;
  const all = Object.values(cls.audio).flat().concat(logs);
  // With a digest on every record there is no disk read to schedule.
  // Sort once by the identity path, preserving the full-path ordering
  // for ties. Shared FURUNO blocks still need deduplication first.
  const known = all.every(f => !f.block && f.sha256);
  const seen = new Set(), files = known ? all : all.sort((a, b) => a.path.localeCompare(b.path))
    .filter(f => !f.block || (!seen.has(f.path) && seen.add(f.path)));
  function path(p) {
    // Last three components, also keeping an enclosing Internal_Storage.
    // One- and two-component inputs historically use just the file name.
    p = p.replace(/\\/g, '/');
    const end = p.lastIndexOf('/'), folder = end > 0 ? p.lastIndexOf('/', end - 1) : -1;
    if (folder < 0) return p.slice(end + 1);
    const kind = folder > 0 ? p.lastIndexOf('/', folder - 1) : -1;
    if (kind < 0) return p;
    const parent = kind > 0 ? p.lastIndexOf('/', kind - 1) : -1;
    return p.slice((p.slice(parent + 1, kind).toLowerCase() === 'internal_storage' ? parent : kind) + 1);
  }
  const inventory = [];
  const hashes = known ? null : await VDR.mapLimit(files, VDR.READ_CONCURRENCY,
    async f => f.sha256 || f.block?.sha256 || sha256(await f.file.arrayBuffer()), onProgress);
  for (let i = 0; i < files.length; i++) {
    const wait = pause?.(); if (wait) await wait;
    const f = files[i]; if (!known && !f.sha256) f.sha256 = hashes[i];
    if (f.block) { f.block.sha256 ||= f.sha256; inventory.push([f.rel, f.size ?? f.file.size, f.furunoBlock.time, 'furuno-block', f.sha256]); }
    else if (known) {
      inventory.push([path(f.path), f.size ?? f.file.size, f.start, f.codec || 'log', f.sha256, f.path]);
      onProgress?.(i + 1, files.length);
    } else inventory.push([path(f.path), f.size ?? f.file.size, f.start, f.codec || 'log', f.sha256]);
  }
  if (seen.size) for (const f of all) if (f.block && !f.sha256) f.sha256 = f.block.sha256;
  const byName = (a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : known ? a[5].localeCompare(b[5]) : 0;
  if (root.VDRProject?.sortIndexRows) await VDRProject.sortIndexRows(inventory, byName);
  else inventory.sort(byName);
  if (known) for (const row of inventory) row.pop();
  if (inventory.length > 4096 && root.VDRProject?.encodeIndex) {
    return sha256(await VDRProject.encodeIndex({ version: 2 }, 'inventory', inventory));
  }
  return sha256(new TextEncoder().encode(JSON.stringify({ version: 2, inventory })));
}

// A copy or a renamed folder keeps its lines. A different assignment of the same sound to the
// channels does not. Keep one row per logical record, including duplicates and the separate
// channels of a shared block. recordingIdentity has already read the files.
async function recordingContents(cls, sha256) {
  const rows = [], pause = root.VDRProject?.createYieldPoint?.();
  for (const [channel, files] of [...Object.entries(cls.audio), ['', cls.logs]]) for (const f of files) {
    if (!channel && cls.vee && f.member === 'network') continue;
    const wait = pause?.(); if (wait) await wait;
    // In a minute-folder export the name of a serial log specifies its port.
    const port = f.format === 'itu' ? f.name.toLowerCase() : null;
    rows.push(JSON.stringify([channel, f.codec || f.format, f.start, f.furunoBlock?.time,
      f.member, f.side, f.channelId, f.rate, port, f.sha256]));
  }
  return sha256(new TextEncoder().encode(rows.sort().join('\n')));
}
const api = { MAX_FOLDERS, MAX_INDEXES, MAX_INDEXED_SCREENS, indexFiles, recordingIdentity, recordingContents, idbBackend, available, canRemember, folderKey, walkFolder, entryHandle,
  getIndex: ordered(getIndex), saveIndex: ordered(saveIndex), rememberCase: ordered(rememberCase), caseFile: ordered(caseFile), listFolders: ordered(listFolders),
  rememberFolder: ordered(rememberFolder), updateFolder: ordered(updateFolder), forgetFolder: ordered(forgetFolder),
  forgetRecording: ordered(forgetRecording), counts: ordered(counts), clearAll: ordered(clearAll) };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VDRLocal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
