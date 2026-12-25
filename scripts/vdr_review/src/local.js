// Folders and recording indexes remembered in this browser only (IndexedDB on this computer).
// Nothing here uses the network or copies recordings. A remembered folder is the browser's read permission
// for that folder: reopening asks the browser again, and the files are only read. The index keeps file
// paths, sizes, modified times, AAC header values and SHA-256 digests, so an unchanged folder need not be
// read in full again; playback and export still re-hash every record they use.
(function (root) {
'use strict';
const DB_NAME = 'vdrreview-local', DB_VERSION = 1, FORMAT = 1, MAX_FOLDERS = 5, MAX_INDEXES = 10;
const HEX64 = /^[0-9a-f]{64}$/;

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
async function validFiles(files, requireAny) {
  const keys = Object.keys(files);
  if (requireAny && !keys.length) return false;
  const pause = root.VDRProject?.createYieldPoint?.();
  for (const key of keys) {
    if (!keptEntry(files[key])) return false;
    const wait = pause?.(); if (wait) await wait;
  }
  return true;
}
async function getIndex(key, now) {
  if (!key) return null;
  const record = await backend().get('indexes', key);
  if (!record || record.format !== FORMAT || !record.files || typeof record.files !== 'object') return null;
  if (!await validFiles(record.files, false)) return null;
  const touched = { ...record, usedAt: now };
  // Without room for the new date the index is still good; without this, every file would be read again.
  try { await backend().put('indexes', touched); } catch (_) { /* the date stays the old one */ }
  return touched;
}
async function saveIndex(key, { identity, files, screens }, now) {
  if (!key || !files || !await validFiles(files, true)) return false;
  const previous = await backend().get('indexes', key);
  // Screen details are optional; each entry is checked against its own size and modified time when reused.
  const kept = screens && typeof screens === 'object' ? screens : previous && previous.screens || null;
  await backend().put('indexes', { key, format: FORMAT, identity: identity || null, files, ...(kept ? { screens: kept } : {}),
    computedAt: previous && previous.computedAt || now, usedAt: now });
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
  // The files of one folder together, whatever their number. They are handed on once those of the folders before are.
  function open(files, prefix) {
    const others = [], looks = [];
    for (const [name, child] of files) {
      const path = prefix + '/' + name;
      if (isRecognized(path)) looks.push(look(path, child));
      else others.push({ path, file: null, size: null });
    }
    const before = delivered, found = Promise.all(looks);
    opening += looks.length;
    delivered = (async () => {
      await before;
      const opened = await found;
      opening -= opened.length;
      for (const e of others) entries.push(e);
      for (const e of opened) entries.push(e);
      if (onCount) onCount(entries.length);
    })();
    found.catch(stop); delivered.catch(stop);
    turns.push(delivered);
  }
  async function walk({ files, dirs }, prefix, depth) {
    // After a file that cannot be opened, or a report that stops the walk, nothing further is asked for: the first
    // folder with an error ends it here.
    while (turns.length && (failed || opening >= OPENED_AHEAD)) await turns.shift();
    open(files, prefix);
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
const api = { MAX_FOLDERS, MAX_INDEXES, idbBackend, available, canRemember, folderKey, walkFolder, entryHandle,
  getIndex: ordered(getIndex), saveIndex: ordered(saveIndex), rememberCase: ordered(rememberCase), caseFile: ordered(caseFile), listFolders: ordered(listFolders),
  rememberFolder: ordered(rememberFolder), updateFolder: ordered(updateFolder), forgetFolder: ordered(forgetFolder),
  forgetRecording: ordered(forgetRecording), counts: ordered(counts), clearAll: ordered(clearAll) };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VDRLocal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
