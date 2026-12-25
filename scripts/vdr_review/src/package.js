// @ts-check
// 成果包：裡面有哪些檔、怎麼核對（SHA-256、CRC-32、SHA256SUMS.txt），以及寫出 WAV 與 ZIP。錄音檔與檔案清單的雜湊也在這裡算；
// 工作很長時讓出時間給畫面。
// The results package: its files and what they are checked by (SHA-256, CRC-32, SHA256SUMS.txt), and writing WAV files and the ZIP.
// The hashes of the recording's files and of its list of files are worked out here too, with pauses that keep the page alive.
(function (/** @type {any} */ root) {
'use strict';
const inNode = typeof module !== 'undefined' && module.exports;
/** @type {typeof import('./case_file.js')} */
const CASE_FILE = inNode ? require('./case_file.js') : root.VDRCaseFile;
const { fail, label, record, string } = CASE_FILE;
const STREAM_THRESHOLD = 16 * 1024 * 1024;
// Yield a whole task (not just a microtask) for input and cancellation.
// Repeated zero-delay timers can otherwise add a timer tick per record.
function yieldTask() {
  if (root.scheduler?.yield) return root.scheduler.yield();
  if (typeof MessageChannel === 'undefined') return new Promise(resolve => setTimeout(resolve, 0));
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); port2.close(); resolve(); };
    port2.postMessage(null);
  });
}
// A group of concurrent index readers can otherwise keep restarting from
// resolved cache promises without ever allowing a paint. Share one pending
// yield between the readers and sample the clock only every few hundred rows.
function createYieldPoint() {
  let remaining = 512, due = performance.now() + 8, waiting;
  return () => {
    if (waiting) return waiting;
    if (--remaining > 0) return;
    remaining = 512;
    if (performance.now() < due) return;
    waiting = yieldTask().then(() => { waiting = null; due = performance.now() + 8; });
    return waiting;
  };
}
async function readBlobChunks(blob, onBlock, check) {
  const reader = blob.stream().getReader();
  let pending = 0, total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      onBlock(value);
      pending += value.byteLength;
      if (pending >= 1024 * 1024) {
        pending = 0;
        if (check) await check();
        else await yieldTask();
      }
    }
  } catch (error) {
    try { await reader.cancel(); } catch (_) { /* preserve the original error */ }
    throw error;
  } finally { reader.releaseLock(); }
  if (total !== blob.size) fail('project.fileData');
}
// The primary comparison for both index keys is UTF-16 string order
// on column zero. A common prefix length (in code units) partitions this
// order exactly, even for nested paths, shorter names and unpaired
// surrogates. Ties stay in the same group for the original stable sort.
async function sortIndexRows(rows, compare) {
  if (rows.length < 16384 || typeof rows[0][0] !== 'string') return rows.sort(compare);
  const first = rows[0][0], cut = Math.max(first.lastIndexOf('/'), first.lastIndexOf('\\')) + 1;
  // Native sort already handles long ordered runs well. Sampling chooses
  // the algorithm only. Both paths always sort every row.
  let ordered = true;
  for (let i = 64; i < rows.length; i += 64) {
    if (rows[i][0] < rows[i-64][0]) { ordered = false; break; }
  }
  if (!cut || ordered) return rows.sort(compare);
  let due = performance.now() + 8;
  const groups = new Map();
  let last, group;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (typeof row[0] !== 'string') return rows.sort(compare);
    const key = row[0].slice(0, cut);
    if (key !== last) {
      group = groups.get(key);
      if (!group) groups.set(key, group = []);
      last = key;
    }
    group.push(row);
    // Flat directories and nearly unique prefixes do not benefit.
    if (group.length > 8192 || groups.size > 8192) return rows.sort(compare);
    if (!(i & 2047) && performance.now() >= due) { await yieldTask(); due = performance.now() + 8; }
  }
  let pos = 0;
  for (const key of [...groups.keys()].sort()) {
    const block = groups.get(key);
    if (block.length > 1) block.sort(compare);
    for (const row of block) rows[pos++] = row;
    if (performance.now() >= due) { await yieldTask(); due = performance.now() + 8; }
  }
  return rows;
}

// The folder key and recording identity end with a large array of
// primitive rows. Encode complete rows at a time, keeping the exact JSON
// separators, number rendering, escaping and UTF-8 of the one-shot form.
async function encodeIndex(header, key, rows) {
  const encoder = new TextEncoder();
  const prefix = JSON.stringify({ ...header, [key]: [] }).slice(0, -2);
  const parts = [encoder.encode(prefix)];
  let due = performance.now() + 8;
  for (let i = 0; i < rows.length; i += 2048) {
    const group = JSON.stringify(rows.slice(i, i + 2048));
    parts.push(encoder.encode((i ? ',' : '') + group.slice(1, -1)));
    if (performance.now() >= due) {
      await yieldTask();
      due = performance.now() + 8;
    }
  }
  parts.push(encoder.encode(']}'));
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let pos = 0;
  for (const part of parts) { bytes.set(part, pos); pos += part.length; }
  return bytes;
}
const HEX_BYTES = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, '0'));
/** In hexadecimal. @param {string | Uint8Array | ArrayBuffer | Blob} data @returns {Promise<string>} */
async function sha256(data) {
  if (!root.crypto || !root.crypto.subtle || typeof root.crypto.subtle.digest !== 'function') fail('project.shaUnavailable');
  // Large WAVs are hashed incrementally: never materialise a 4-hour Blob as one ArrayBuffer.
  if (typeof Blob !== 'undefined' && data instanceof Blob && data.size > STREAM_THRESHOLD) {
    const hash = new Sha256();
    await readBlobChunks(data, block => hash.update(block));
    return hash.hex();
  }
  const bytes = await bytesOf(data);
  const result = new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes));
  if (result.length !== 32) fail('project.shaFailed');
  if (typeof result.toHex === 'function') return result.toHex();
  const value = new Array(result.length);
  for (let i = 0; i < result.length; i++) value[i] = HEX_BYTES[result[i]];
  return value.join('');
}
async function bytesOf(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const bytes = new Uint8Array(await data.arrayBuffer());
    if (bytes.byteLength !== data.size) fail('project.fileData');
    return bytes;
  }
  fail('project.fileData');
}
// Self-contained so that one copy of the very same implementation can run
// in a private Blob worker as well as on the page.
function makeChecksums() {
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let i = 0; i < 8; i++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
// Lazy, fixed-size scratch space for streaming checksums. A synchronous
// update copies the chaining words in and out, so interleaved streams are
// independent. Small inputs and partial blocks keep the scalar path.
let bulk;
function checksumKernel() {
  if (bulk !== undefined) return bulk;
  try {
    const encoded = /* wasm:base64 */ 'AGFzbQEAAAABDQJgAn9/AGADf39/AX8DAwIAAQUEAQEBAQcbAwZtZW1vcnkCAAZzaGEyNTYAAAVjcmMzMgABCvVBAu4/GQF/AX8BfwF/AX8BfwF/AX8BfwF/AX8BfwF/AX8BfwF/AX8BfwF/AX8BfwF/AX8BfwF7QQAoAgAhAkEAKAIEIQNBACgCCCEEQQAoAgwhBUEAKAIQIQZBACgCFCEHQQAoAhghCEEAKAIcIQkDQCAA/QAEACEaIBogGv0NAwIBAAcGBQQLCgkIDw4NDCEaIBr9GwAhCiAa/RsBIQsgGv0bAiEMIBr9GwMhDSAA/QAEECEaIBogGv0NAwIBAAcGBQQLCgkIDw4NDCEaIBr9GwAhDiAa/RsBIQ8gGv0bAiEQIBr9GwMhESAA/QAEICEaIBogGv0NAwIBAAcGBQQLCgkIDw4NDCEaIBr9GwAhEiAa/RsBIRMgGv0bAiEUIBr9GwMhFSAA/QAEMCEaIBogGv0NAwIBAAcGBQQLCgkIDw4NDCEaIBr9GwAhFiAa/RsBIRcgGv0bAiEYIBr9GwMhGSAJIApBACgCIGpqIAZBBnggBkELeHMgBkEZeHMgCCAGIAcgCHNxc2pqIQkgBSAJaiEFIAkgAkECeCACQQ14cyACQRZ4cyACIANxIAQgAiADc3FzamohCSAIIAtBACgCJGpqIAVBBnggBUELeHMgBUEZeHMgByAFIAYgB3Nxc2pqIQggBCAIaiEEIAggCUECeCAJQQ14cyAJQRZ4cyAJIAJxIAMgCSACc3FzamohCCAHIAxBACgCKGpqIARBBnggBEELeHMgBEEZeHMgBiAEIAUgBnNxc2pqIQcgAyAHaiEDIAcgCEECeCAIQQ14cyAIQRZ4cyAIIAlxIAIgCCAJc3FzamohByAGIA1BACgCLGpqIANBBnggA0ELeHMgA0EZeHMgBSADIAQgBXNxc2pqIQYgAiAGaiECIAYgB0ECeCAHQQ14cyAHQRZ4cyAHIAhxIAkgByAIc3FzamohBiAFIA5BACgCMGpqIAJBBnggAkELeHMgAkEZeHMgBCACIAMgBHNxc2pqIQUgCSAFaiEJIAUgBkECeCAGQQ14cyAGQRZ4cyAGIAdxIAggBiAHc3FzamohBSAEIA9BACgCNGpqIAlBBnggCUELeHMgCUEZeHMgAyAJIAIgA3Nxc2pqIQQgCCAEaiEIIAQgBUECeCAFQQ14cyAFQRZ4cyAFIAZxIAcgBSAGc3FzamohBCADIBBBACgCOGpqIAhBBnggCEELeHMgCEEZeHMgAiAIIAkgAnNxc2pqIQMgByADaiEHIAMgBEECeCAEQQ14cyAEQRZ4cyAEIAVxIAYgBCAFc3FzamohAyACIBFBACgCPGpqIAdBBnggB0ELeHMgB0EZeHMgCSAHIAggCXNxc2pqIQIgBiACaiEGIAIgA0ECeCADQQ14cyADQRZ4cyADIARxIAUgAyAEc3FzamohAiAJIBJBACgCQGpqIAZBBnggBkELeHMgBkEZeHMgCCAGIAcgCHNxc2pqIQkgBSAJaiEFIAkgAkECeCACQQ14cyACQRZ4cyACIANxIAQgAiADc3FzamohCSAIIBNBACgCRGpqIAVBBnggBUELeHMgBUEZeHMgByAFIAYgB3Nxc2pqIQggBCAIaiEEIAggCUECeCAJQQ14cyAJQRZ4cyAJIAJxIAMgCSACc3FzamohCCAHIBRBACgCSGpqIARBBnggBEELeHMgBEEZeHMgBiAEIAUgBnNxc2pqIQcgAyAHaiEDIAcgCEECeCAIQQ14cyAIQRZ4cyAIIAlxIAIgCCAJc3FzamohByAGIBVBACgCTGpqIANBBnggA0ELeHMgA0EZeHMgBSADIAQgBXNxc2pqIQYgAiAGaiECIAYgB0ECeCAHQQ14cyAHQRZ4cyAHIAhxIAkgByAIc3FzamohBiAFIBZBACgCUGpqIAJBBnggAkELeHMgAkEZeHMgBCACIAMgBHNxc2pqIQUgCSAFaiEJIAUgBkECeCAGQQ14cyAGQRZ4cyAGIAdxIAggBiAHc3FzamohBSAEIBdBACgCVGpqIAlBBnggCUELeHMgCUEZeHMgAyAJIAIgA3Nxc2pqIQQgCCAEaiEIIAQgBUECeCAFQQ14cyAFQRZ4cyAFIAZxIAcgBSAGc3FzamohBCADIBhBACgCWGpqIAhBBnggCEELeHMgCEEZeHMgAiAIIAkgAnNxc2pqIQMgByADaiEHIAMgBEECeCAEQQ14cyAEQRZ4cyAEIAVxIAYgBCAFc3FzamohAyACIBlBACgCXGpqIAdBBnggB0ELeHMgB0EZeHMgCSAHIAggCXNxc2pqIQIgBiACaiEGIAIgA0ECeCADQQ14cyADQRZ4cyADIARxIAUgAyAEc3FzamohAiAKIAtBB3ggC0ESeHMgC0EDdnNqIBNqIBhBEXggGEETeHMgGEEKdnNqIQogCSAKQQAoAmBqaiAGQQZ4IAZBC3hzIAZBGXhzIAggBiAHIAhzcXNqaiEJIAUgCWohBSAJIAJBAnggAkENeHMgAkEWeHMgAiADcSAEIAIgA3Nxc2pqIQkgCyAMQQd4IAxBEnhzIAxBA3ZzaiAUaiAZQRF4IBlBE3hzIBlBCnZzaiELIAggC0EAKAJkamogBUEGeCAFQQt4cyAFQRl4cyAHIAUgBiAHc3FzamohCCAEIAhqIQQgCCAJQQJ4IAlBDXhzIAlBFnhzIAkgAnEgAyAJIAJzcXNqaiEIIAwgDUEHeCANQRJ4cyANQQN2c2ogFWogCkEReCAKQRN4cyAKQQp2c2ohDCAHIAxBACgCaGpqIARBBnggBEELeHMgBEEZeHMgBiAEIAUgBnNxc2pqIQcgAyAHaiEDIAcgCEECeCAIQQ14cyAIQRZ4cyAIIAlxIAIgCCAJc3FzamohByANIA5BB3ggDkESeHMgDkEDdnNqIBZqIAtBEXggC0ETeHMgC0EKdnNqIQ0gBiANQQAoAmxqaiADQQZ4IANBC3hzIANBGXhzIAUgAyAEIAVzcXNqaiEGIAIgBmohAiAGIAdBAnggB0ENeHMgB0EWeHMgByAIcSAJIAcgCHNxc2pqIQYgDiAPQQd4IA9BEnhzIA9BA3ZzaiAXaiAMQRF4IAxBE3hzIAxBCnZzaiEOIAUgDkEAKAJwamogAkEGeCACQQt4cyACQRl4cyAEIAIgAyAEc3FzamohBSAJIAVqIQkgBSAGQQJ4IAZBDXhzIAZBFnhzIAYgB3EgCCAGIAdzcXNqaiEFIA8gEEEHeCAQQRJ4cyAQQQN2c2ogGGogDUEReCANQRN4cyANQQp2c2ohDyAEIA9BACgCdGpqIAlBBnggCUELeHMgCUEZeHMgAyAJIAIgA3Nxc2pqIQQgCCAEaiEIIAQgBUECeCAFQQ14cyAFQRZ4cyAFIAZxIAcgBSAGc3FzamohBCAQIBFBB3ggEUESeHMgEUEDdnNqIBlqIA5BEXggDkETeHMgDkEKdnNqIRAgAyAQQQAoAnhqaiAIQQZ4IAhBC3hzIAhBGXhzIAIgCCAJIAJzcXNqaiEDIAcgA2ohByADIARBAnggBEENeHMgBEEWeHMgBCAFcSAGIAQgBXNxc2pqIQMgESASQQd4IBJBEnhzIBJBA3ZzaiAKaiAPQRF4IA9BE3hzIA9BCnZzaiERIAIgEUEAKAJ8amogB0EGeCAHQQt4cyAHQRl4cyAJIAcgCCAJc3FzamohAiAGIAJqIQYgAiADQQJ4IANBDXhzIANBFnhzIAMgBHEgBSADIARzcXNqaiECIBIgE0EHeCATQRJ4cyATQQN2c2ogC2ogEEEReCAQQRN4cyAQQQp2c2ohEiAJIBJBACgCgAFqaiAGQQZ4IAZBC3hzIAZBGXhzIAggBiAHIAhzcXNqaiEJIAUgCWohBSAJIAJBAnggAkENeHMgAkEWeHMgAiADcSAEIAIgA3Nxc2pqIQkgEyAUQQd4IBRBEnhzIBRBA3ZzaiAMaiARQRF4IBFBE3hzIBFBCnZzaiETIAggE0EAKAKEAWpqIAVBBnggBUELeHMgBUEZeHMgByAFIAYgB3Nxc2pqIQggBCAIaiEEIAggCUECeCAJQQ14cyAJQRZ4cyAJIAJxIAMgCSACc3FzamohCCAUIBVBB3ggFUESeHMgFUEDdnNqIA1qIBJBEXggEkETeHMgEkEKdnNqIRQgByAUQQAoAogBamogBEEGeCAEQQt4cyAEQRl4cyAGIAQgBSAGc3FzamohByADIAdqIQMgByAIQQJ4IAhBDXhzIAhBFnhzIAggCXEgAiAIIAlzcXNqaiEHIBUgFkEHeCAWQRJ4cyAWQQN2c2ogDmogE0EReCATQRN4cyATQQp2c2ohFSAGIBVBACgCjAFqaiADQQZ4IANBC3hzIANBGXhzIAUgAyAEIAVzcXNqaiEGIAIgBmohAiAGIAdBAnggB0ENeHMgB0EWeHMgByAIcSAJIAcgCHNxc2pqIQYgFiAXQQd4IBdBEnhzIBdBA3ZzaiAPaiAUQRF4IBRBE3hzIBRBCnZzaiEWIAUgFkEAKAKQAWpqIAJBBnggAkELeHMgAkEZeHMgBCACIAMgBHNxc2pqIQUgCSAFaiEJIAUgBkECeCAGQQ14cyAGQRZ4cyAGIAdxIAggBiAHc3FzamohBSAXIBhBB3ggGEESeHMgGEEDdnNqIBBqIBVBEXggFUETeHMgFUEKdnNqIRcgBCAXQQAoApQBamogCUEGeCAJQQt4cyAJQRl4cyADIAkgAiADc3FzamohBCAIIARqIQggBCAFQQJ4IAVBDXhzIAVBFnhzIAUgBnEgByAFIAZzcXNqaiEEIBggGUEHeCAZQRJ4cyAZQQN2c2ogEWogFkEReCAWQRN4cyAWQQp2c2ohGCADIBhBACgCmAFqaiAIQQZ4IAhBC3hzIAhBGXhzIAIgCCAJIAJzcXNqaiEDIAcgA2ohByADIARBAnggBEENeHMgBEEWeHMgBCAFcSAGIAQgBXNxc2pqIQMgGSAKQQd4IApBEnhzIApBA3ZzaiASaiAXQRF4IBdBE3hzIBdBCnZzaiEZIAIgGUEAKAKcAWpqIAdBBnggB0ELeHMgB0EZeHMgCSAHIAggCXNxc2pqIQIgBiACaiEGIAIgA0ECeCADQQ14cyADQRZ4cyADIARxIAUgAyAEc3FzamohAiAKIAtBB3ggC0ESeHMgC0EDdnNqIBNqIBhBEXggGEETeHMgGEEKdnNqIQogCSAKQQAoAqABamogBkEGeCAGQQt4cyAGQRl4cyAIIAYgByAIc3FzamohCSAFIAlqIQUgCSACQQJ4IAJBDXhzIAJBFnhzIAIgA3EgBCACIANzcXNqaiEJIAsgDEEHeCAMQRJ4cyAMQQN2c2ogFGogGUEReCAZQRN4cyAZQQp2c2ohCyAIIAtBACgCpAFqaiAFQQZ4IAVBC3hzIAVBGXhzIAcgBSAGIAdzcXNqaiEIIAQgCGohBCAIIAlBAnggCUENeHMgCUEWeHMgCSACcSADIAkgAnNxc2pqIQggDCANQQd4IA1BEnhzIA1BA3ZzaiAVaiAKQRF4IApBE3hzIApBCnZzaiEMIAcgDEEAKAKoAWpqIARBBnggBEELeHMgBEEZeHMgBiAEIAUgBnNxc2pqIQcgAyAHaiEDIAcgCEECeCAIQQ14cyAIQRZ4cyAIIAlxIAIgCCAJc3FzamohByANIA5BB3ggDkESeHMgDkEDdnNqIBZqIAtBEXggC0ETeHMgC0EKdnNqIQ0gBiANQQAoAqwBamogA0EGeCADQQt4cyADQRl4cyAFIAMgBCAFc3FzamohBiACIAZqIQIgBiAHQQJ4IAdBDXhzIAdBFnhzIAcgCHEgCSAHIAhzcXNqaiEGIA4gD0EHeCAPQRJ4cyAPQQN2c2ogF2ogDEEReCAMQRN4cyAMQQp2c2ohDiAFIA5BACgCsAFqaiACQQZ4IAJBC3hzIAJBGXhzIAQgAiADIARzcXNqaiEFIAkgBWohCSAFIAZBAnggBkENeHMgBkEWeHMgBiAHcSAIIAYgB3Nxc2pqIQUgDyAQQQd4IBBBEnhzIBBBA3ZzaiAYaiANQRF4IA1BE3hzIA1BCnZzaiEPIAQgD0EAKAK0AWpqIAlBBnggCUELeHMgCUEZeHMgAyAJIAIgA3Nxc2pqIQQgCCAEaiEIIAQgBUECeCAFQQ14cyAFQRZ4cyAFIAZxIAcgBSAGc3FzamohBCAQIBFBB3ggEUESeHMgEUEDdnNqIBlqIA5BEXggDkETeHMgDkEKdnNqIRAgAyAQQQAoArgBamogCEEGeCAIQQt4cyAIQRl4cyACIAggCSACc3FzamohAyAHIANqIQcgAyAEQQJ4IARBDXhzIARBFnhzIAQgBXEgBiAEIAVzcXNqaiEDIBEgEkEHeCASQRJ4cyASQQN2c2ogCmogD0EReCAPQRN4cyAPQQp2c2ohESACIBFBACgCvAFqaiAHQQZ4IAdBC3hzIAdBGXhzIAkgByAIIAlzcXNqaiECIAYgAmohBiACIANBAnggA0ENeHMgA0EWeHMgAyAEcSAFIAMgBHNxc2pqIQIgEiATQQd4IBNBEnhzIBNBA3ZzaiALaiAQQRF4IBBBE3hzIBBBCnZzaiESIAkgEkEAKALAAWpqIAZBBnggBkELeHMgBkEZeHMgCCAGIAcgCHNxc2pqIQkgBSAJaiEFIAkgAkECeCACQQ14cyACQRZ4cyACIANxIAQgAiADc3FzamohCSATIBRBB3ggFEESeHMgFEEDdnNqIAxqIBFBEXggEUETeHMgEUEKdnNqIRMgCCATQQAoAsQBamogBUEGeCAFQQt4cyAFQRl4cyAHIAUgBiAHc3FzamohCCAEIAhqIQQgCCAJQQJ4IAlBDXhzIAlBFnhzIAkgAnEgAyAJIAJzcXNqaiEIIBQgFUEHeCAVQRJ4cyAVQQN2c2ogDWogEkEReCASQRN4cyASQQp2c2ohFCAHIBRBACgCyAFqaiAEQQZ4IARBC3hzIARBGXhzIAYgBCAFIAZzcXNqaiEHIAMgB2ohAyAHIAhBAnggCEENeHMgCEEWeHMgCCAJcSACIAggCXNxc2pqIQcgFSAWQQd4IBZBEnhzIBZBA3ZzaiAOaiATQRF4IBNBE3hzIBNBCnZzaiEVIAYgFUEAKALMAWpqIANBBnggA0ELeHMgA0EZeHMgBSADIAQgBXNxc2pqIQYgAiAGaiECIAYgB0ECeCAHQQ14cyAHQRZ4cyAHIAhxIAkgByAIc3FzamohBiAWIBdBB3ggF0ESeHMgF0EDdnNqIA9qIBRBEXggFEETeHMgFEEKdnNqIRYgBSAWQQAoAtABamogAkEGeCACQQt4cyACQRl4cyAEIAIgAyAEc3FzamohBSAJIAVqIQkgBSAGQQJ4IAZBDXhzIAZBFnhzIAYgB3EgCCAGIAdzcXNqaiEFIBcgGEEHeCAYQRJ4cyAYQQN2c2ogEGogFUEReCAVQRN4cyAVQQp2c2ohFyAEIBdBACgC1AFqaiAJQQZ4IAlBC3hzIAlBGXhzIAMgCSACIANzcXNqaiEEIAggBGohCCAEIAVBAnggBUENeHMgBUEWeHMgBSAGcSAHIAUgBnNxc2pqIQQgGCAZQQd4IBlBEnhzIBlBA3ZzaiARaiAWQRF4IBZBE3hzIBZBCnZzaiEYIAMgGEEAKALYAWpqIAhBBnggCEELeHMgCEEZeHMgAiAIIAkgAnNxc2pqIQMgByADaiEHIAMgBEECeCAEQQ14cyAEQRZ4cyAEIAVxIAYgBCAFc3FzamohAyAZIApBB3ggCkESeHMgCkEDdnNqIBJqIBdBEXggF0ETeHMgF0EKdnNqIRkgAiAZQQAoAtwBamogB0EGeCAHQQt4cyAHQRl4cyAJIAcgCCAJc3FzamohAiAGIAJqIQYgAiADQQJ4IANBDXhzIANBFnhzIAMgBHEgBSADIARzcXNqaiECIAogC0EHeCALQRJ4cyALQQN2c2ogE2ogGEEReCAYQRN4cyAYQQp2c2ohCiAJIApBACgC4AFqaiAGQQZ4IAZBC3hzIAZBGXhzIAggBiAHIAhzcXNqaiEJIAUgCWohBSAJIAJBAnggAkENeHMgAkEWeHMgAiADcSAEIAIgA3Nxc2pqIQkgCyAMQQd4IAxBEnhzIAxBA3ZzaiAUaiAZQRF4IBlBE3hzIBlBCnZzaiELIAggC0EAKALkAWpqIAVBBnggBUELeHMgBUEZeHMgByAFIAYgB3Nxc2pqIQggBCAIaiEEIAggCUECeCAJQQ14cyAJQRZ4cyAJIAJxIAMgCSACc3FzamohCCAMIA1BB3ggDUESeHMgDUEDdnNqIBVqIApBEXggCkETeHMgCkEKdnNqIQwgByAMQQAoAugBamogBEEGeCAEQQt4cyAEQRl4cyAGIAQgBSAGc3FzamohByADIAdqIQMgByAIQQJ4IAhBDXhzIAhBFnhzIAggCXEgAiAIIAlzcXNqaiEHIA0gDkEHeCAOQRJ4cyAOQQN2c2ogFmogC0EReCALQRN4cyALQQp2c2ohDSAGIA1BACgC7AFqaiADQQZ4IANBC3hzIANBGXhzIAUgAyAEIAVzcXNqaiEGIAIgBmohAiAGIAdBAnggB0ENeHMgB0EWeHMgByAIcSAJIAcgCHNxc2pqIQYgDiAPQQd4IA9BEnhzIA9BA3ZzaiAXaiAMQRF4IAxBE3hzIAxBCnZzaiEOIAUgDkEAKALwAWpqIAJBBnggAkELeHMgAkEZeHMgBCACIAMgBHNxc2pqIQUgCSAFaiEJIAUgBkECeCAGQQ14cyAGQRZ4cyAGIAdxIAggBiAHc3FzamohBSAPIBBBB3ggEEESeHMgEEEDdnNqIBhqIA1BEXggDUETeHMgDUEKdnNqIQ8gBCAPQQAoAvQBamogCUEGeCAJQQt4cyAJQRl4cyADIAkgAiADc3FzamohBCAIIARqIQggBCAFQQJ4IAVBDXhzIAVBFnhzIAUgBnEgByAFIAZzcXNqaiEEIBAgEUEHeCARQRJ4cyARQQN2c2ogGWogDkEReCAOQRN4cyAOQQp2c2ohECADIBBBACgC+AFqaiAIQQZ4IAhBC3hzIAhBGXhzIAIgCCAJIAJzcXNqaiEDIAcgA2ohByADIARBAnggBEENeHMgBEEWeHMgBCAFcSAGIAQgBXNxc2pqIQMgESASQQd4IBJBEnhzIBJBA3ZzaiAKaiAPQRF4IA9BE3hzIA9BCnZzaiERIAIgEUEAKAL8AWpqIAdBBnggB0ELeHMgB0EZeHMgCSAHIAggCXNxc2pqIQIgBiACaiEGIAIgA0ECeCADQQ14cyADQRZ4cyADIARxIAUgAyAEc3FzamohAiASIBNBB3ggE0ESeHMgE0EDdnNqIAtqIBBBEXggEEETeHMgEEEKdnNqIRIgCSASQQAoAoACamogBkEGeCAGQQt4cyAGQRl4cyAIIAYgByAIc3FzamohCSAFIAlqIQUgCSACQQJ4IAJBDXhzIAJBFnhzIAIgA3EgBCACIANzcXNqaiEJIBMgFEEHeCAUQRJ4cyAUQQN2c2ogDGogEUEReCARQRN4cyARQQp2c2ohEyAIIBNBACgChAJqaiAFQQZ4IAVBC3hzIAVBGXhzIAcgBSAGIAdzcXNqaiEIIAQgCGohBCAIIAlBAnggCUENeHMgCUEWeHMgCSACcSADIAkgAnNxc2pqIQggFCAVQQd4IBVBEnhzIBVBA3ZzaiANaiASQRF4IBJBE3hzIBJBCnZzaiEUIAcgFEEAKAKIAmpqIARBBnggBEELeHMgBEEZeHMgBiAEIAUgBnNxc2pqIQcgAyAHaiEDIAcgCEECeCAIQQ14cyAIQRZ4cyAIIAlxIAIgCCAJc3FzamohByAVIBZBB3ggFkESeHMgFkEDdnNqIA5qIBNBEXggE0ETeHMgE0EKdnNqIRUgBiAVQQAoAowCamogA0EGeCADQQt4cyADQRl4cyAFIAMgBCAFc3FzamohBiACIAZqIQIgBiAHQQJ4IAdBDXhzIAdBFnhzIAcgCHEgCSAHIAhzcXNqaiEGIBYgF0EHeCAXQRJ4cyAXQQN2c2ogD2ogFEEReCAUQRN4cyAUQQp2c2ohFiAFIBZBACgCkAJqaiACQQZ4IAJBC3hzIAJBGXhzIAQgAiADIARzcXNqaiEFIAkgBWohCSAFIAZBAnggBkENeHMgBkEWeHMgBiAHcSAIIAYgB3Nxc2pqIQUgFyAYQQd4IBhBEnhzIBhBA3ZzaiAQaiAVQRF4IBVBE3hzIBVBCnZzaiEXIAQgF0EAKAKUAmpqIAlBBnggCUELeHMgCUEZeHMgAyAJIAIgA3Nxc2pqIQQgCCAEaiEIIAQgBUECeCAFQQ14cyAFQRZ4cyAFIAZxIAcgBSAGc3FzamohBCAYIBlBB3ggGUESeHMgGUEDdnNqIBFqIBZBEXggFkETeHMgFkEKdnNqIRggAyAYQQAoApgCamogCEEGeCAIQQt4cyAIQRl4cyACIAggCSACc3FzamohAyAHIANqIQcgAyAEQQJ4IARBDXhzIARBFnhzIAQgBXEgBiAEIAVzcXNqaiEDIBkgCkEHeCAKQRJ4cyAKQQN2c2ogEmogF0EReCAXQRN4cyAXQQp2c2ohGSACIBlBACgCnAJqaiAHQQZ4IAdBC3hzIAdBGXhzIAkgByAIIAlzcXNqaiECIAYgAmohBiACIANBAnggA0ENeHMgA0EWeHMgAyAEcSAFIAMgBHNxc2pqIQIgAkEAKAIAaiECQQAgAjYCACADQQAoAgRqIQNBACADNgIEIARBACgCCGohBEEAIAQ2AgggBUEAKAIMaiEFQQAgBTYCDCAGQQAoAhBqIQZBACAGNgIQIAdBACgCFGohB0EAIAc2AhQgCEEAKAIYaiEIQQAgCDYCGCAJQQAoAhxqIQlBACAJNgIcIABBwABqIQAgACABSQ0ACwuCAgEBfwNAIAIgACgCAHMhAyADQQB2Qf8BcUECdCgCgHwgA0EIdkH/AXFBAnQoAoB0cyADQRB2Qf8BcUECdCgCgGwgA0EYdkH/AXFBAnQoAoBkc3MgAC0ABEECdCgCgFwgAC0ABUECdCgCgFRzIAAtAAZBAnQoAoBMIAAtAAdBAnQoAoBEc3NzIAAtAAhBAnQoAoA8IAAtAAlBAnQoAoA0cyAALQAKQQJ0KAKALCAALQALQQJ0KAKAJHNzIAAtAAxBAnQoAoAcIAAtAA1BAnQoAoAUcyAALQAOQQJ0KAKADCAALQAPQQJ0KAKABHNzc3MhAiAAQRBqIQAgACABSQ0ACyACCw==';
    const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
      // @ts-expect-error Buffer is there in Node only.
      : typeof Buffer !== 'undefined' ? Buffer.from(encoded, 'base64')
      : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    /** @type {any} */
    const { memory, sha256, crc32 } = new WebAssembly.Instance(new WebAssembly.Module(code)).exports;
    const arena = memory.buffer, table = new Uint32Array(arena, 512, 16 * 256);
    new Uint32Array(arena, 32, 64).set(SHA_K);
    table.set(CRC_TABLE);
    for (let k = 256; k < table.length; k++) {
      const c = table[k - 256];
      table[k] = CRC_TABLE[c & 255] ^ (c >>> 8);
    }
    bulk = { sha256, crc32, state: new Uint32Array(arena, 0, 8), input: new Uint8Array(arena, 16896) };
  } catch (_) { bulk = null; }
  return bulk;
}
function extendCrc32(c, bytes) {
  let i = 0;
  const kernel = bytes.length >= 512 && bytes instanceof Uint8Array && checksumKernel();
  if (kernel) {
    const { input, crc32 } = kernel, end = bytes.length - bytes.length % 16;
    while (i < end) {
      const next = Math.min(end, i + input.length);
      input.set(bytes.subarray(i, next));
      c = crc32(input.byteOffset, input.byteOffset + next - i, c);
      i = next;
    }
  }
  for (; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return c;
}
function crc32(bytes) { return (extendCrc32(0xffffffff, bytes) ^ 0xffffffff) >>> 0; }
const SHA_K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
const ror = (x,n) => (x >>> n) | (x << (32-n));
class Sha256 {
  constructor() { this.h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]); this.buf = new Uint8Array(64); this.w = new Uint32Array(64); this.used = 0; this.length = 0; }
  block(bytes,o) {
    const w=this.w, h=this.h;
    for(let i=0;i<16;i++){const p=o+i*4;w[i]=(bytes[p]<<24)|(bytes[p+1]<<16)|(bytes[p+2]<<8)|bytes[p+3];}
    for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=(w[i-16]+(ror(a,7)^ror(a,18)^(a>>>3))+w[i-7]+(ror(b,17)^ror(b,19)^(b>>>10)))>>>0;}
    let a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],k=h[7];
    for(let i=0;i<64;i++){const t1=(k+(ror(e,6)^ror(e,11)^ror(e,25))+((e&f)^(~e&g))+SHA_K[i]+w[i])>>>0,t2=((ror(a,2)^ror(a,13)^ror(a,22))+((a&b)^(a&c)^(b&c)))>>>0;k=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
    h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=k;
  }
  update(bytes) {
    this.length+=bytes.length;let o=0;
    if(this.used){const n=Math.min(64-this.used,bytes.length);this.buf.set(bytes.subarray(0,n),this.used);this.used+=n;o=n;if(this.used===64){this.block(this.buf,0);this.used=0;}}
    const kernel = bytes.length - o >= 512 && bytes instanceof Uint8Array && checksumKernel();
    if (kernel) {
      const { input, sha256, state } = kernel, end = bytes.length - (bytes.length - o) % 64;
      state.set(this.h);
      while (o < end) {
        const next = Math.min(end, o + input.length);
        input.set(bytes.subarray(o, next));
        sha256(input.byteOffset, input.byteOffset + next - o);
        o = next;
      }
      this.h.set(state);
    } else for(;o+64<=bytes.length;o+=64)this.block(bytes,o);
    if(o<bytes.length){this.buf.set(bytes.subarray(o),0);this.used=bytes.length-o;}
    return this;
  }
  hex() {
    const length=this.length, tail=new Uint8Array(this.used<56?64:128);tail.set(this.buf.subarray(0,this.used));tail[this.used]=128;
    const d=new DataView(tail.buffer);d.setUint32(tail.length-8,Math.floor(length/0x20000000),false);d.setUint32(tail.length-4,(length*8)>>>0,false);
    for(let i=0;i<tail.length;i+=64)this.block(tail,i);
    return Array.from(this.h,x=>x.toString(16).padStart(8,'0')).join('');
  }
}
return { Sha256, crc32, extendCrc32 };
}
const { Sha256, crc32, extendCrc32 } = makeChecksums();
function createChecksums() {
  const sha = new Sha256();
  let crc = 0xffffffff;
  return {
    update(bytes) { sha.update(bytes); crc = extendCrc32(crc, bytes); },
    finish() { return { hash: sha.hex(), crc: (crc ^ 0xffffffff) >>> 0, size: sha.length }; },
    snapshot() {
      const { h, buf, used, length } = sha;
      return { state: { h, buf, used, length }, crc };
    },
    accept(result, size) {
      const s = result?.state;
      if (!s || s.length !== sha.length + size || s.used !== s.length % 64 ||
          !(s.h instanceof Uint32Array) || s.h.length !== 8 ||
          !(s.buf instanceof Uint8Array) || s.buf.length !== 64 ||
          !Number.isInteger(result.crc) || result.crc !== (result.crc | 0)) return false;
      sha.h = s.h; sha.buf = s.buf; sha.used = s.used; sha.length = s.length;
      crc = result.crc;
      return true;
    }
  };
}

function checksumWorker() {
  const { Sha256, extendCrc32 } = makeChecksums();
  self.onmessage = async ({ data }) => {
    try {
      const bytes = new Uint8Array(await data.part.arrayBuffer());
      if (bytes.length !== data.part.size) throw Error();
      const sha = Object.assign(new Sha256(), data.state);
      sha.update(bytes);
      const { h, buf, used, length } = sha;
      self.postMessage({ state: { h, buf, used, length }, crc: extendCrc32(data.crc, bytes) });
    } catch (_) { self.postMessage(null); }
  };
}
function startChecksumWorker() {
  if (typeof Worker === 'undefined') return null;
  let url;
  try {
    url = URL.createObjectURL(new Blob([makeChecksums.toString(), '\n(', checksumWorker.toString(), ')();'], { type: 'text/javascript' }));
    return new Worker(url);
  } catch (_) { return null; }
  finally { if (url) URL.revokeObjectURL(url); }
}
// Only immutable Blobs built here can reuse a checksum. Never accept a digest
// from entry metadata, a filename, a caller-supplied File or a project import.
const wavChecksums = new WeakMap();
function createWavBuilder({ background = false } = {}) {
  const checksums = createChecksums(), parts = [];
  let finished = false, pending = null, failure = null, worker, abandon;
  function stopWorker() {
    if (worker) worker.terminate();
    worker = null;
  }
  function close() {
    finished = true;
    abandon?.();
    abandon = null;
    stopWorker();
    parts.length = 0;
  }
  // Only one chunk can be in flight. Send an immutable Blob and keep the
  // previous complete hash state here until the worker acknowledges it.
  // Even a failed worker midway through a WAV only costs one chunk to retry.
  async function submit(part) {
    const result = await new Promise(resolve => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = worker.onmessageerror = e => {
        e?.preventDefault?.();
        stopWorker();
        resolve(null);
      };
      try { worker.postMessage({ ...checksums.snapshot(), part }); }
      catch (_) { resolve(null); }
    });
    if (finished) return;
    // A duplicate, damaged or incomplete reply does not advance either hash.
    if (!checksums.accept(result, part.size)) {
      stopWorker();
      const bytes = await bytesOf(part);
      if (!finished) checksums.update(bytes);
    }
  }
  return {
    append(view) {
      if (failure) throw failure;
      if (finished || pending || !ArrayBuffer.isView(view)) fail('project.fileData');
      const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      // Snapshot the exact range before the decoder can reuse its PCM buffer.
      const part = new Blob([bytes]);
      parts.push(part);
      if (!background || bytes.length < 65536) return checksums.update(bytes);
      if (worker === undefined) worker = startChecksumWorker();
      if (!worker) return checksums.update(bytes);
      // Cancel can arrive while a failed worker's Blob is being read back.
      const cancelled = new Promise(resolve => { abandon = resolve; });
      pending = Promise.race([submit(part), cancelled])
        .catch(error => { failure = error; })
        .finally(() => { abandon = pending = null; });
      return pending;
    },
    close,
    finish() {
      if (failure) throw failure;
      if (finished || pending) fail('project.fileData');
      const blob = new Blob(parts, { type: 'audio/wav' });
      close();
      const { hash, crc, size } = checksums.finish();
      if (size !== blob.size) fail('project.fileData');
      wavChecksums.set(blob, { crc, hash });
      return { blob, hash };
    }
  };
}
async function blobCrc32(blob) {
  if (wavChecksums.has(blob)) return wavChecksums.get(blob).crc;
  let crc = 0xffffffff;
  await readBlobChunks(blob, block => { crc = extendCrc32(crc, block); });
  return (crc ^ 0xffffffff) >>> 0;
}
function archiveName(name) {
  string(name, label('label.archiveName'), 10000);
  if (!name || name.includes('\\') || /^[A-Za-z]:/.test(name) || name.startsWith('/') || /[\u0000-\u001f\u007f\ud800-\udfff]/u.test(name)) fail('project.archivePath');
  const segments = name.split('/');
  if (segments.some(s => !s || s === '.' || s === '..' || /[<>:"|?*]/.test(s) || /[. ]$/.test(s) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(s))) fail('project.archivePath');
  const bytes = new TextEncoder().encode(name);
  if (bytes.length > 65535) fail('project.archiveName');
  return bytes;
}
const SUMS_NAME = 'SHA256SUMS.txt';
// A file and a directory cannot share a path when the ZIP is extracted.
function archiveMembers(entries, reserveSums = false) {
  if (!Array.isArray(entries) || entries.length + Number(reserveSums) > 65535) fail('project.archiveList');
  const files = new Set(), folders = new Set();
  if (reserveSums) files.add(SUMS_NAME.toLowerCase());
  return Array.from(entries, entry => {
    record(entry, label('label.archiveEntry'));
    const { name, data } = entry, encoded = archiveName(name), key = name.normalize('NFC').toLowerCase();
    if (files.has(key) || folders.has(key)) fail('project.archiveDuplicate', { name });
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
      const folder = key.slice(0, i);
      if (files.has(folder)) fail('project.archiveDuplicate', { name });
      folders.add(folder);
    }
    files.add(key);
    return { entry, name, encoded, data };
  });
}
// Large strings remain available to the caller as text. Pack the very same
// UTF-8 snapshot that was hashed, without another conversion or CRC pass.
const packedMembers = new WeakMap();
/**
 * The files of a package, with SHA256SUMS.txt after them.
 * @param {{ name: string, data: string | Uint8Array | ArrayBuffer | Blob }[]} entries
 * @param {() => any} [check] waited for between two pieces of work; an error from it stops everything
 */
async function withChecksums(entries, check) {
  // Snapshot names and writable buffers before yielding to the browser.
  const result = archiveMembers(entries, true).map(({ name, data }) => {
    if (data instanceof Uint8Array) data = new Uint8Array(data);
    else if (data instanceof ArrayBuffer) data = data.slice(0);
    else if (typeof data !== 'string' && !(data instanceof Blob)) fail('project.fileData');
    if (data instanceof Blob && data.size >= 0xffffffff) fail('project.archiveCapacityHint');
    return Object.freeze({ name, data });
  });
  const lines = [];
  for (const entry of result) {
    if (check) await check();
    const { name, data } = entry;
    let hash = wavChecksums.get(data)?.hash;
    const largeText = typeof data === 'string' && data.length >= 4 * 1024 * 1024;
    if (!hash && (largeText || (data instanceof Blob && data.size > STREAM_THRESHOLD))) {
      const blob = largeText ? new Blob([data]) : data, digest = new Sha256();
      let crc = 0xffffffff;
      await readBlobChunks(blob, block => {
        digest.update(block);
        crc = extendCrc32(crc, block);
      }, check);
      hash = digest.hex();
      packedMembers.set(entry, { blob, crc: (crc ^ 0xffffffff) >>> 0 });
    } else if (!hash) hash = await sha256(data);
    lines.push(hash + '  ' + name + '\n');
  }
  result.push({ name: SUMS_NAME, data: lines.join('') });
  return result;
}
/** One ZIP with the files as they are, uncompressed; the same content gives the same bytes. @param {{ name: string, data: string | Uint8Array | ArrayBuffer | Blob }[]} entries */
async function zipEntries(entries) {
  const locals = [], central = []; let offset = 0, centralSize = 0;
  for (const { entry, encoded: name, data } of archiveMembers(entries)) {
    const cached = packedMembers.get(entry);
    const isBlob = typeof Blob !== 'undefined' && data instanceof Blob;
    const bytes = cached?.blob ?? (isBlob ? data : await bytesOf(data));
    const size = isBlob || cached ? bytes.size : bytes.byteLength;
    if (size >= 0xffffffff || offset + 30 + name.length + size >= 0xffffffff) fail('project.archiveCapacityHint');
    const crc = cached?.crc ?? (isBlob ? await blobCrc32(bytes) : crc32(bytes));
    const local = new Uint8Array(30 + name.length), l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true);
    l.setUint16(12, 33, true); // deterministic 1980-01-01, 00:00; provenance carries real times.
    l.setUint32(14, crc, true); l.setUint32(18, size, true); l.setUint32(22, size, true); l.setUint16(26, name.length, true); local.set(name, 30);
    const header = new Uint8Array(46 + name.length), c = new DataView(header.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(14, 33, true); c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true); header.set(name, 46);
    locals.push(local, bytes); central.push(header); centralSize += header.length; offset += local.length + size;
  }
  if (offset + centralSize + 22 >= 0xffffffff) fail('project.archiveCapacity');
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, central.length, true); v.setUint16(10, central.length, true);
  v.setUint32(12, centralSize, true); v.setUint32(16, offset, true);
  return new Blob([...locals, ...central, end], { type: 'application/zip' });
}
const api = { sha256, withChecksums, zipEntries, crc32, extendCrc32, Sha256, createChecksums, createWavBuilder, yieldTask, createYieldPoint, sortIndexRows, encodeIndex };
if (inNode) module.exports = api; else root.VDRPackage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
