// FURUNO VR-7000／7000S：Live Player「Furuno Format」抽取資料夾。依已觀察的實例實作；格式不符即停止，不猜測，
// 也不代表各機型、各韌體版本都已實機驗證。
// 結構：block.<軌>.<編號>[.gz]＝每 15 秒一個 gzip 壓縮的 tar，內含 audio<n>（Ogg Vorbis，立體聲＝兩個輸入）、
// serial（每行自帶 UTC 時間的 NMEA）、configure（設定 XML）等，tar 內每個檔名都接 .<編號>。
// Track.txt：<編號>,<軌>,<區塊起點 Unix 秒>。VdrCheckList.dat：每區塊 48 bytes 檔名＋16 bytes 該區塊檔的 MD5。
// VdrCheckFile.dat：Track.txt、TrackInfo.txt、VdrCheckList.dat 的 MD5；64-byte 版另含 viewerConfig.dat。
// 每對輸入是一個不中斷的 Vorbis 編碼器，每 15 秒在 Ogg 頁邊界切檔並重放三個標頭封包：單獨解碼一檔會少開頭 512 個樣本，
// 所以解碼時先接上前一檔的最後一個封包。時間上依樣本數連續排列，再整段平移到每個切點都不晚於其區塊時間
// （實例中各麥克風以此排列後的互相關延遲與預測相差約 16 ms，未平移則差到數百 ms）。
// 分檔版（較舊機型的匯出，見下方「分檔版」）：同樣的內容不打包，每個一檔「名稱.軌.編號」，音訊是 16 位元 PCM。
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const coreError = (key, params) => I18N.error('core.' + key, params);

const BLOCK_RE = /^block\.(\d{1,6})\.(\d{1,15})(\.gz)?$/i;
const META = ['track.txt', 'trackinfo.txt', 'vdrchecklist.dat', 'vdrcheckfile.dat', 'viewerconfig.dat'];
const CHECKED = ['track.txt', 'trackinfo.txt', 'vdrchecklist.dat', 'viewerconfig.dat'];
const LIST_META = ['track.txt', 'trackinfo.txt', 'viewerconfig.dat'];
const BLOCK_MS = 15000;
const MAX_SPREAD_S = 1.5;          // 一段連續音訊的切點相對區塊時間的總擺動；實例最多約 0.6 秒
const MAX_MISSING = 1024;          // 解碼少於 Ogg 宣告的樣本數上限（單獨解碼時為 512）
const MAX_CHUNK_S = 20;
const LINE_RE = /^([^|]*)\|(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})\.(\d{3}) (.*)$/;

const nameOf = (path) => {
  const p = String(path);
  return p.slice(1 + Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')));
};
const folderOf = (path) => String(path).split(/[\\/]/).slice(0, -1).join('/');
// 分檔版的內容檔：與區塊 tar 內同名的內容，各自一檔，檔名再接「.軌.編號」。
const SPLIT_RE = /^(audio\d{1,2}|serial|configure|radar\d{1,2}|sporadic|alarmblock)\.(\d{1,6})\.(\d{1,15})$/i;
function isFurunoPath(path) { const n = nameOf(path); return BLOCK_RE.test(n) || SPLIT_RE.test(n) || META.includes(n.toLowerCase()); }
const isBlockPath = (path) => { const n = nameOf(path); return BLOCK_RE.test(n) || SPLIT_RE.test(n); };
const hex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };

function strictUtc(year, month, day, hour, minute, second, ms) {
  if (![year, month, day, hour, minute, second, ms].every(Number.isInteger) || year < 1000 || month < 1 || month > 12
      || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59 || ms > 999) return null;
  const t = Date.UTC(year, month - 1, day, hour, minute, second, ms), d = new Date(t);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? t : null;
}

// ---- MD5（RFC 1321）：只用來比對 FURUNO 自己的檢查檔；證據識別仍用 SHA-256 ----
const MD5_K = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296));
const MD5_R = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
let digestKernel;
function md5Kernel() {
  if (digestKernel !== undefined) return digestKernel;
  try {
    const encoded = /* wasm:base64 */ 'AGFzbQEAAAABBgFgAn9/AAMCAQAFBAEBAQEHEAIGbWVtb3J5AgADbWQ1AAAKghIB/xEEAX8BfwF/AX9BACgCACECQQAoAgQhA0EAKAIIIQRBACgCDCEFA0AgAyACIAUgAyAEIAVzcXNqIAAoAgBB+Miqu31qakEHd2ohAiACIAUgBCACIAMgBHNxc2ogACgCBEHW7p7GfmpqQQx3aiEFIAUgBCADIAUgAiADc3FzaiAAKAIIQdvhgaECampBEXdqIQQgBCADIAIgBCAFIAJzcXNqIAAoAgxB7p33jXxqakEWd2ohAyADIAIgBSADIAQgBXNxc2ogACgCEEGvn/Crf2pqQQd3aiECIAIgBSAEIAIgAyAEc3FzaiAAKAIUQaqMn7wEampBDHdqIQUgBSAEIAMgBSACIANzcXNqIAAoAhhBk4zBwXpqakERd2ohBCAEIAMgAiAEIAUgAnNxc2ogACgCHEGBqppqampBFndqIQMgAyACIAUgAyAEIAVzcXNqIAAoAiBB2LGCzAZqakEHd2ohAiACIAUgBCACIAMgBHNxc2ogACgCJEGv75PaeGpqQQx3aiEFIAUgBCADIAUgAiADc3FzaiAAKAIoQbG3fWpqQRF3aiEEIAQgAyACIAQgBSACc3FzaiAAKAIsQb6v88p4ampBFndqIQMgAyACIAUgAyAEIAVzcXNqIAAoAjBBoqLA3AZqakEHd2ohAiACIAUgBCACIAMgBHNxc2ogACgCNEGT4+FsampBDHdqIQUgBSAEIAMgBSACIANzcXNqIAAoAjhBjofls3pqakERd2ohBCAEIAMgAiAEIAUgAnNxc2ogACgCPEGhkNDNBGpqQRZ3aiEDIAMgAiAEIAUgAyAEc3FzaiAAKAIEQeLK+LB/ampBBXdqIQIgAiAFIAMgBCACIANzcXNqIAAoAhhBwOaCgnxqakEJd2ohBSAFIAQgAiADIAUgAnNxc2ogACgCLEHRtPmyAmpqQQ53aiEEIAQgAyAFIAIgBCAFc3FzaiAAKAIAQaqP281+ampBFHdqIQMgAyACIAQgBSADIARzcXNqIAAoAhRB3aC8sX1qakEFd2ohAiACIAUgAyAEIAIgA3Nxc2ogACgCKEHTqJASampBCXdqIQUgBSAEIAIgAyAFIAJzcXNqIAAoAjxBgc2HxX1qakEOd2ohBCAEIAMgBSACIAQgBXNxc2ogACgCEEHI98++fmpqQRR3aiEDIAMgAiAEIAUgAyAEc3FzaiAAKAIkQeabh48CampBBXdqIQIgAiAFIAMgBCACIANzcXNqIAAoAjhB1o/cmXxqakEJd2ohBSAFIAQgAiADIAUgAnNxc2ogACgCDEGHm9Smf2pqQQ53aiEEIAQgAyAFIAIgBCAFc3FzaiAAKAIgQe2p6KoEampBFHdqIQMgAyACIAQgBSADIARzcXNqIAAoAjRBhdKPz3pqakEFd2ohAiACIAUgAyAEIAIgA3Nxc2ogACgCCEH4x75nampBCXdqIQUgBSAEIAIgAyAFIAJzcXNqIAAoAhxB2YW8uwZqakEOd2ohBCAEIAMgBSACIAQgBXNxc2ogACgCMEGKmanpeGpqQRR3aiEDIAMgAiADIAQgBXNzaiAAKAIUQcLyaGpqQQR3aiECIAIgBSACIAMgBHNzaiAAKAIgQYHtx7t4ampBC3dqIQUgBSAEIAUgAiADc3NqIAAoAixBosL17AZqakEQd2ohBCAEIAMgBCAFIAJzc2ogACgCOEGM8JRvampBF3dqIQMgAyACIAMgBCAFc3NqIAAoAgRBxNT7pXpqakEEd2ohAiACIAUgAiADIARzc2ogACgCEEGpn/veBGpqQQt3aiEFIAUgBCAFIAIgA3NzaiAAKAIcQeCW7bV/ampBEHdqIQQgBCADIAQgBSACc3NqIAAoAihB8Pj+9XtqakEXd2ohAyADIAIgAyAEIAVzc2ogACgCNEHG/e3EAmpqQQR3aiECIAIgBSACIAMgBHNzaiAAKAIAQfrPhNV+ampBC3dqIQUgBSAEIAUgAiADc3NqIAAoAgxBheG8p31qakEQd2ohBCAEIAMgBCAFIAJzc2ogACgCGEGFuqAkampBF3dqIQMgAyACIAMgBCAFc3NqIAAoAiRBuaDTzn1qakEEd2ohAiACIAUgAiADIARzc2ogACgCMEHls+62fmpqQQt3aiEFIAUgBCAFIAIgA3NzaiAAKAI8Qfj5if0BampBEHdqIQQgBCADIAQgBSACc3NqIAAoAghB5ayxpXxqakEXd2ohAyADIAIgBCADIAVBf3Nyc2ogACgCAEHExKShf2pqQQZ3aiECIAIgBSADIAIgBEF/c3JzaiAAKAIcQZf/q5kEampBCndqIQUgBSAEIAIgBSADQX9zcnNqIAAoAjhBp8fQ3HpqakEPd2ohBCAEIAMgBSAEIAJBf3Nyc2ogACgCFEG5wM5kampBFXdqIQMgAyACIAQgAyAFQX9zcnNqIAAoAjBBw7PtqgZqakEGd2ohAiACIAUgAyACIARBf3Nyc2ogACgCDEGSmbP4eGpqQQp3aiEFIAUgBCACIAUgA0F/c3JzaiAAKAIoQf3ov39qakEPd2ohBCAEIAMgBSAEIAJBf3Nyc2ogACgCBEHRu5GseGpqQRV3aiEDIAMgAiAEIAMgBUF/c3JzaiAAKAIgQc/8of0GampBBndqIQIgAiAFIAMgAiAEQX9zcnNqIAAoAjxB4M2zcWpqQQp3aiEFIAUgBCACIAUgA0F/c3JzaiAAKAIYQZSGhZh6ampBD3dqIQQgBCADIAUgBCACQX9zcnNqIAAoAjRBoaOg8ARqakEVd2ohAyADIAIgBCADIAVBf3Nyc2ogACgCEEGC/c26f2pqQQZ3aiECIAIgBSADIAIgBEF/c3JzaiAAKAIsQbXk6+l7ampBCndqIQUgBSAEIAIgBSADQX9zcnNqIAAoAghBu6Xf1gJqakEPd2ohBCAEIAMgBSAEIAJBf3Nyc2ogACgCJEGRp5vcfmpqQRV3aiEDIAJBACgCAGohAkEAIAI2AgAgA0EAKAIEaiEDQQAgAzYCBCAEQQAoAghqIQRBACAENgIIIAVBACgCDGohBUEAIAU2AgwgAEHAAGohACAAIAFJDQALCw==';
    const code = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(encoded)
      : typeof Buffer !== 'undefined' ? Buffer.from(encoded,'base64')
      : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const { memory, md5 } = new WebAssembly.Instance(new WebAssembly.Module(code)).exports;
    digestKernel = { md5, state: new Uint8Array(memory.buffer, 0, 16), input: new Uint8Array(memory.buffer, 64) };
  } catch (e) { digestKernel = null; }
  return digestKernel;
}
function blockDigest(bytes, { md5, state, input }) {
  state.set([0x01,0x23,0x45,0x67, 0x89,0xab,0xcd,0xef, 0xfe,0xdc,0xba,0x98, 0x76,0x54,0x32,0x10]);
  const n = bytes.length, full = n - n % 64;
  for (let p = 0; p < full; p += input.length) {
    const count = Math.min(full - p, input.length);
    input.set(bytes.subarray(p, p + count));
    md5(64, 64 + count);
  }
  const tail = n % 64, end = tail < 56 ? 64 : 128, bits = n * 8;
  input.set(bytes.subarray(full));
  input[tail] = 0x80;
  input.fill(0, tail + 1, end - 8);
  const view = new DataView(input.buffer, input.byteOffset);
  view.setUint32(end - 8, bits >>> 0, true);
  view.setUint32(end - 4, Math.floor(bits / 4294967296), true);
  md5(64, 64 + end);
  return hex(state);
}
function md5(bytes) {
  const kernel = bytes.length >= 512 && bytes instanceof Uint8Array && md5Kernel();
  if (kernel) return blockDigest(bytes, kernel);
  const n = bytes.length, total = (Math.floor((n + 8) / 64) + 1) * 64, buf = new Uint8Array(total);
  buf.set(bytes); buf[n] = 0x80;
  const dv = new DataView(buf.buffer), bits = n * 8;
  dv.setUint32(total - 8, bits >>> 0, true); dv.setUint32(total - 4, Math.floor(bits / 4294967296), true);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  const M = new Int32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      const r = MD5_R[(i >> 4) * 4 + (i & 3)], x = (A + F + MD5_K[i] + M[g]) | 0;
      A = D; D = C; C = B; B = (B + ((x << r) | (x >>> (32 - r)))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const out = new Uint8Array(16), ov = new DataView(out.buffer);
  ov.setInt32(0, a0, true); ov.setInt32(4, b0, true); ov.setInt32(8, c0, true); ov.setInt32(12, d0, true);
  return hex(out);
}

// ---- gzip＋tar ----
async function gunzip(bytes, path) {
  try {
    const stream = new root.Blob([bytes]).stream().pipeThrough(new root.DecompressionStream('gzip'));
    return new Uint8Array(await new root.Response(stream).arrayBuffer());
  } catch (e) { throw coreError('furuno.gzip', { path }); }
}
function untar(bytes, path) {
  const members = new Map(), field = (h, a, n) => latin1(h.subarray(a, a + n)).replace(/\0.*$/s, '');
  for (let o = 0; ; ) {
    if (o === bytes.length) break;
    if (o + 512 > bytes.length) throw coreError('furuno.tar', { path });
    const h = bytes.subarray(o, o + 512);
    if (h.every(b => b === 0)) break;
    let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    const declared = parseInt(field(h, 148, 8).trim(), 8), size = parseInt(field(h, 124, 12).trim() || '0', 8), type = h[156];
    if (declared !== sum || !Number.isSafeInteger(size) || size < 0 || o + 512 + size > bytes.length) throw coreError('furuno.tar', { path });
    const prefix = field(h, 257, 6) === 'ustar' ? field(h, 345, 155) : '', name = (prefix ? prefix + '/' : '') + field(h, 0, 100);
    if (type === 0 || type === 0x30) {
      if (members.has(name)) throw coreError('furuno.member', { path, name });
      members.set(name, bytes.subarray(o + 512, o + 512 + size));
    }
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return members;
}
// tar 內每個檔名都是「名稱.區塊編號」；編號不符就不是這個區塊的內容。
async function readBlock(bytes, path, id) {
  const members = new Map();
  for (const [name, data] of untar(await gunzip(bytes, path), path)) {
    const m = /^([a-z0-9_]+)\.(\d{1,15})$/i.exec(name);
    if (!m) continue; // 不認得的內容不讀
    if (+m[2] !== id || members.has(m[1])) throw coreError('furuno.member', { path, name });
    members.set(m[1], data);
  }
  return members;
}

// ---- Ogg ----
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0; } return t; })();
// Big-endian Ogg CRC. Row n gives each byte's contribution with n
// following zero bytes. The stored checksum field counts as four zeros.
const CRC8 = new Uint32Array(8 * 256);
CRC8.set(CRC);
for (let i = 256; i < CRC8.length; i++) {
  const c = CRC8[i - 256];
  CRC8[i] = (c << 8) ^ CRC[c >>> 24];
}
function oggCrc(bytes) {
  const end = bytes.length;
  let c = 0, i = 0;
  for (; i + 8 <= end; i += 8) {
    const a = c ^ (bytes[i] << 24 | bytes[i+1] << 16 | bytes[i+2] << 8 | bytes[i+3]);
    c = CRC8[1792 + (a >>> 24)] ^ CRC8[1536 + (a >>> 16 & 255)]
      ^ CRC8[1280 + (a >>> 8 & 255)] ^ CRC8[1024 + (a & 255)]
      ^ CRC8[768 + bytes[i+4]] ^ CRC8[512 + bytes[i+5]]
      ^ CRC8[256 + bytes[i+6]] ^ CRC8[bytes[i+7]];
  }
  for (; i < end; i++) c = (c << 8) ^ CRC[(c >>> 24) ^ bytes[i]];
  return c >>> 0;
}
function oggPages(bytes, path) {
  const pages = [], dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let o = 0; o < bytes.length;) {
    const bad = () => { throw coreError('furuno.ogg', { path, position: o }); };
    if (o + 27 > bytes.length || bytes[o] !== 0x4f || bytes[o + 1] !== 0x67 || bytes[o + 2] !== 0x67 || bytes[o + 3] !== 0x53 || bytes[o + 4] !== 0) bad();
    const nseg = bytes[o + 26], lace = bytes.subarray(o + 27, o + 27 + nseg);
    if (o + 27 + nseg > bytes.length) bad();
    let size = 0; for (const l of lace) size += l;
    const end = o + 27 + nseg + size;
    if (end > bytes.length) bad();
    const page = bytes.slice(o, end); page[22] = page[23] = page[24] = page[25] = 0;
    if (oggCrc(page) !== dv.getUint32(o + 22, true)) bad();
    const lo = dv.getUint32(o + 6, true), hi = dv.getInt32(o + 10, true);
    pages.push({ o, end, htype: bytes[o + 5], gran: hi * 4294967296 + lo, serial: dv.getUint32(o + 14, true),
      seq: dv.getUint32(o + 18, true), lace, body: bytes.subarray(o + 27 + nseg, end) });
    o = end;
  }
  return pages;
}
function packetsOf(pages, limit = Infinity) {
  const out = []; let parts = [];
  for (let k = 0; k < pages.length; k++) {
    const p = pages[k];
    let off = 0;
    for (const l of p.lace) {
      parts.push(p.body.subarray(off, off + l)); off += l;
      if (l < 255) {
        const n = parts.reduce((s, x) => s + x.length, 0), pkt = new Uint8Array(n);
        let w = 0; for (const x of parts) { pkt.set(x, w); w += x.length; }
        out.push({ data: pkt, page: k }); parts = [];
        if (out.length === limit) return out;
      }
    }
  }
  return out;
}
// 只讀標頭與頁框：聲道數、取樣率、標頭頁數、最後的 granule（本檔宣告的樣本數）。
function oggInfo(bytes, path, headersOnly = false) {
  // Validate all pages. The index and the current half of a splice need
  // the three headers and proof of at least one complete audio packet.
  const pages = oggPages(bytes, path), packets = packetsOf(pages, headersOnly ? 4 : Infinity), id = packets[0]?.data;
  const bad = () => { throw coreError('furuno.vorbis', { path }); };
  if (!pages.length || !(pages[0].htype & 2) || pages.some(p => p.serial !== pages[0].serial) || packets.length < 4 || !id
      || id.length !== 30 || id[0] !== 1 || latin1(id.subarray(1, 7)) !== 'vorbis' || !(id[29] & 1)) bad();
  const dv = new DataView(id.buffer, id.byteOffset, id.byteLength);
  if (dv.getUint32(7, true) !== 0 || packets[1].data[0] !== 3 || packets[2].data[0] !== 5) bad();
  const headerPages = packets[2].page + 1, last = pages[pages.length - 1];
  if (headerPages >= pages.length || pages.slice(0, headerPages).some(p => p.gran !== 0) || (pages[headerPages].htype & 1)) bad();
  const channels = id[11], rate = dv.getUint32(12, true), granule = last.gran;
  const lastLace = last.lace[last.lace.length - 1];
  if (!Number.isSafeInteger(granule) || granule <= 0 || granule > MAX_CHUNK_S * rate) bad();
  return { channels, rate, granule, headerPages, pages, packets, header: bytes.subarray(0, pages[headerPages].o), complete: lastLace !== undefined && lastLace < 255 };
}
function page({ htype, gran, serial, seq, lace, body }) {
  const out = new Uint8Array(27 + lace.length + body.length), dv = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, htype]);
  dv.setUint32(6, gran >>> 0, true); dv.setInt32(10, Math.floor(gran / 4294967296), true);
  dv.setUint32(14, serial, true); dv.setUint32(18, seq, true); out[26] = lace.length;
  out.set(lace, 27); out.set(body, 27 + lace.length); dv.setUint32(22, oggCrc(out), true);
  return out;
}
// 本檔的標頭＋前一檔最後一個封包（granule 0，解碼器丟棄它的輸出）＋本檔的音訊頁：解碼後的長度就是本檔宣告的樣本數。
function stitch(cur, prevPacket) {
  const parts = [cur.header], serial = cur.pages[0].serial;
  let seq = cur.pages[cur.headerPages - 1].seq + 1;
  const lace = []; for (let n = prevPacket.length; ; n -= 255) { lace.push(Math.min(n, 255)); if (n < 255) break; }
  if (lace.length > 255) return null;
  parts.push(page({ htype: 0, gran: 0, serial, seq: seq++, lace: Uint8Array.from(lace), body: prevPacket }));
  for (const p of cur.pages.slice(cur.headerPages)) parts.push(page({ htype: p.htype, gran: p.gran, serial, seq: seq++, lace: p.lace, body: p.body }));
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let w = 0; for (const x of parts) { out.set(x, w); w += x.length; }
  return out;
}
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const sameHeaders = (a, b) => [0, 1, 2].every(i => sameBytes(a.packets[i].data, b.packets[i].data));
const utf8 = (s) => new TextEncoder().encode(s);

// ---- 設定（configure 的 Audio 類別）----
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()]);
function categorySection(text, id) {
  const a = text.indexOf('<category id="' + id + '">');
  if (a < 0) return null;
  const b = text.indexOf('</category>', a);
  return b < 0 ? null : text.slice(a, b);
}
const audioSection = (text) => categorySection(text, 'Audio');
const attrsOf = (s) => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map(a => [a[1], unxml(a[2])]));
function channelsOf(section) {
  const out = [];
  for (const m of (section || '').matchAll(/<channel\s+([^>]*)>([\s\S]*?)<\/channel>/g)) {
    const params = {};
    for (const p of m[2].matchAll(/<parameter\s+([^>]*?)\/?>/g)) { const a = attrsOf(p[1]); if (a.name != null) params[a.name] = a.value ?? ''; }
    out.push({ attrs: attrsOf(m[1]), params });
  }
  return out;
}
// 回傳每個輸入一筆：{id:'M1'|'V1', kind, number, input, position, category, member:'audio<n>', side:0|1, rate, cid}
function parseConfig(section, path) {
  const bad = (key = 'furuno.config', params = {}) => { throw coreError(key, { path, ...params }); };
  if (!section) bad();
  const out = [], used = new Set();
  for (const { attrs, params } of channelsOf(section)) {
    const cid = +attrs.id;
    if (!Number.isInteger(cid) || cid < 1 || cid > 16) bad();
    if (attrs.validity !== 'true' || params.Active !== 'true') continue;
    if (!/^oggvorbis$/i.test(params.Codec || '')) bad('furuno.codec', { channel: cid, codec: params.Codec || '' });
    const rate = /^(\d{4,6})\s*Hz$/i.exec(params['Sampling Frequency'] || '');
    if (!rate) bad();
    const delay = (params['Delay Offset(ms)'] ?? '0').trim();
    if (delay !== '' && delay !== '0') bad('furuno.delay', { channel: cid, delay });
    const inputs = (params['Input Type'] || '').split('/').map(s => s.trim()), positions = [params['MIC 1/3/5/7 Position'], params['MIC 2/4/6/8 Position']];
    if (inputs.length !== 2) bad();
    inputs.forEach((input, side) => {
      const n = /^(MIC|VHF)\s*0*(\d{1,2})$/i.exec(input);
      if (!n || +n[2] < 1) bad('furuno.channelName', { input });
      const kind = n[1].toUpperCase(), id = (kind === 'VHF' ? 'V' : 'M') + +n[2];
      if (used.has(id)) bad('furuno.channelName', { input });
      used.add(id);
      out.push({ id, kind, number: +n[2], input, position: (positions[side] || '').trim(), category: (params['Equipment Category'] || '').trim(),
        member: 'audio' + (cid - 1), side, rate: +rate[1], cid });
    });
  }
  if (!out.length) bad('furuno.noAudio');
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// 資料流清單用：設定中其他「有效且啟用」的輸入。船舶識別、系統、網路等類別不讀也不顯示。
// serial 每行標籤「<c…>」對應 Serial（序列埠）類別、「<d…>」對應 Sensor（網路感測器）類別：
// 依實例中兩類啟用的編號與實際出現的標籤編號完全一致推定，不是原廠文件。
const clean = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
// 類比輸入的兩點校正：[電壓, 工程值] 兩組。沒有啟用校正，或數字不完整、兩點電壓相同時回 null（只有電壓可用）。
function calibration(p) {
  if (p['Calibration Active'] !== 'true') return null;
  const points = [1, 2].map(n => ['', ' Value'].map(what => (p['Calibration Point' + n + what] || '').trim()));
  if (!points.flat().every(v => /^[+-]?\d{1,7}(?:\.\d{1,6})?$/.test(v)) || +points[0][0] === +points[1][0]) return null;
  return points.map(x => x.map(Number));
}
function inventory(text) {
  const active = (cat) => channelsOf(categorySection(text, cat))
    .filter(c => c.attrs.validity === 'true' && c.params.Active === 'true' && /^\d{1,4}$/.test(c.attrs.id || ''))
    .map(c => ({ id: +c.attrs.id, p: c.params }));
  const equipment = (p) => [clean(p.Brand), clean(p['Type No.(Equipment Name)'])].filter(Boolean).join(' ');
  const nmea = (cat, tag, kind) => active(cat).map(({ id, p }) => ({ key: tag + id, kind, number: id,
    name: clean(p['Data Name']), equipment: equipment(p), category: clean(p['Equipment Category']) }));
  return {
    nmea: [...nmea('Serial', 'c', 'serial'), ...nmea('Sensor', 'd', 'lan')],
    digital: active('Digital').map(({ id, p }) => ({ id, name: clean(p['Data Name']), category: clean(p['Equipment Category']), input: clean(p['Interface (JB or SA1-8)']),
      on: clean(p['Active Status(1)']), off: clean(p['Active Status(0)']) })),
    analog: active('Analog').map(({ id, p }) => ({ id, name: [...new Set([clean(p['Type No.(Equipment Name)']), clean(p['Data Name'])].filter(Boolean))].join(' / '),
      category: clean(p['Equipment Category']), unit: clean(p['Engineering Value Unit']), scale: calibration(p) })),
    image: active('ImageRecordSetting').map(({ id, p }) => ({ id, name: clean(p.No) || String(id) })),
    screens: active('ImageInterface').map(({ id, p }) => ({ id, name: clean(p.No), equipment: equipment(p) })),
  };
}
// 區塊裡的 vdr_version、vlc1_version、vlc2_version（實例：類別 Softversion／VLC1Version…，參數 name＝項目、value＝版本號）。
// 只收看起來是版本號的值（英數字與 . - _ ，最多 40 字）。
function versions(members) {
  const out = [];
  for (const name of [...members.keys()].filter(n => /^(?:vdr|vlc\d)_version$/.test(n)).sort()) {
    for (const c of channelsOf(new TextDecoder('utf-8').decode(members.get(name))))
      for (const [k, v] of Object.entries(c.params)) if (clean(k) && /^[\w.-]{1,40}$/.test(clean(v))) out.push({ name: clean(k), value: clean(v) });
  }
  return out;
}
// 讀第一個區塊的設定全文（約 1 MB，不放進索引快取）與版本檔；與其他讀取一樣先比對 SHA-256。
async function readInventory(ref, digest) {
  // 分檔版：configure 自己一檔，沒有版本檔。
  if (ref.split) return { ...inventory(new TextDecoder('utf-8').decode(await splitBytes(ref, digest))), versions: [] };
  const buffer = await ref.file.arrayBuffer(), hash = await digest(buffer);
  if (!ref.sha256 || hash.toLowerCase() !== ref.sha256.toLowerCase()) throw coreError('stream.hashMismatch', { path: ref.path });
  const members = await readBlock(new Uint8Array(buffer), ref.path, ref.id), conf = members.get('configure');
  if (!conf) throw coreError('furuno.config', { path: ref.path });
  return { ...inventory(new TextDecoder('utf-8').decode(conf)), versions: versions(members) };
}

// ---- 中繼檔 ----
function parseTrack(text, path) {
  const rows = new Map();
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const m = /^\s*(\d{1,15}),(\d{1,6}),(\d{9,11})\s*$/.exec(line);
    if (!m || rows.has(+m[1])) throw coreError('furuno.trackLine', { path, line: i + 1 });
    rows.set(+m[1], { track: +m[2], time: +m[3] * 1000 });
  });
  if (!rows.size) throw coreError('furuno.trackLine', { path, line: 1 });
  return rows;
}
function parseCheckList(bytes, path) {
  if (!bytes.length || bytes.length % 64) throw coreError('furuno.checkListFormat', { path });
  const out = new Map();
  for (let o = 0; o < bytes.length; o += 64) {
    const name = latin1(bytes.subarray(o, o + 48)).replace(/\0+$/, '');
    if ((!BLOCK_RE.test(name) && !LIST_META.includes(name.toLowerCase())) || out.has(name.toLowerCase()))
      throw coreError('furuno.checkListFormat', { path });
    out.set(name.toLowerCase(), hex(bytes.subarray(o + 48, o + 64)));
  }
  return out;
}

// The 48-byte variant also lists three metadata files alongside the blocks.
// Never infer verification of a missing entry from a match on the outer file.
async function extractionChecks(metaBytes, blocks, rows, hash) {
  const cf = metaBytes['vdrcheckfile.dat'], bytes = metaBytes['vdrchecklist.dat'];
  const result = { file: null, format: null, list: null, listHash: null, metadata: [] };
  if (cf) {
    if (cf.length !== 48 && cf.length !== 64) throw coreError('furuno.checkFormat', { bytes: cf.length });
    result.format = cf.length + '-byte';
    result.file = {};
    for (const [i, name] of CHECKED.slice(0, cf.length / 16).entries()) {
      if (!metaBytes[name]) throw coreError('furuno.checkMissing', { name });
      if (md5(metaBytes[name]) !== hex(cf.subarray(i * 16, i * 16 + 16))) throw coreError('furuno.checkFile', { name });
      result.file[name] = 'match';
    }
  }
  if (!bytes) return result;
  if (!cf) result.format = 'list-only';
  const list = parseCheckList(bytes, 'VdrCheckList.dat');
  const includesMetadata = cf ? cf.length === 48 : LIST_META.some(name => list.has(name));
  for (const name of LIST_META) {
    if (list.has(name) !== includesMetadata) throw coreError('furuno.checkListFormat', { path: name });
    if (!includesMetadata) continue;
    if (!metaBytes[name]) throw coreError('furuno.checkMissing', { name });
    if (md5(metaBytes[name]) !== list.get(name)) throw coreError('furuno.checkList', { path: name });
    result.metadata.push(name);
    list.delete(name);
  }
  const matched = new Set();
  for (const b of blocks) {
    const file = b.name.toLowerCase(), key = list.has(file) ? file : file.replace(/\.gz$/, '');
    if (!list.has(key) || matched.has(key)) throw coreError('furuno.checkListMissing', { path: b.path });
    matched.add(key);
    b.expectedMd5 = list.get(key);
  }
  for (const name of list.keys()) if (!matched.has(name)) throw coreError('furuno.checkMissing', { name });
  const present = new Set(blocks.map(b => b.id));
  for (const [id, row] of rows) if (!present.has(id)) throw coreError('furuno.checkMissing', { name: 'block.' + row.track + '.' + id });
  result.list = list;
  if (hash) result.listHash = await hash(bytes.buffer);
  return result;
}

// ---- 每行 serial：「前綴:<c9,1000XX,1>:…|DD/MM/YYYY hh:mm:ss.mmm NMEA」；來源記為標籤字母＋編號（c1＝序列 1、d11＝網路 11）----
function serialPort(prefix) {
  const tag = /<([a-z])\d+,([0-9a-f]{1,8}),\d+>/i.exec(prefix), n = tag ? parseInt(tag[2], 16) - 0x100000 : -1;
  return tag && n >= 0 ? tag[1].toLowerCase() + n : null;
}
// 分檔匯出（較舊機型）的序列標籤編號不是設定編號：0x41–0x48 是主機板（Board Name VR-…）channel 1–8，0x01–0x08 是介面板
// （IF-…）channel 9–16。依 5 份實例推定：換算後有資料的標籤全都落在設定中啟用的 channel，兩份設定裡沒啟用的 channel（2、4）
// 也剛好沒有對應標籤（66、68）的資料；不換算時 65–72 全都對不上。其他編號照原樣。VR-7000 抽取資料的標籤就是設定編號，不換算。
const SPLIT_PORT_RULE = 'Per-stream exports: serial tag 0x41-0x48 is main-board channel 1-8 and tag 0x01-0x08 is interface-board channel 9-16 of the settings; other tags are kept. Inferred from five real exports (every tag with data maps to an active channel, and inactive channels have no data); not a manufacturer specification.';
function splitPort(port) {
  const m = /^c(\d+)$/.exec(port || ''), n = m ? +m[1] : 0;
  return n >= 65 && n <= 72 ? 'c' + (n - 64) : n >= 1 && n <= 8 ? 'c' + (n + 8) : port;
}
function parseSerialText(text, blockStart, path, split = false) {
  const out = [], skippedBySource = {}, portOf = (prefix) => { const p = serialPort(prefix); return split ? splitPort(p) : p; }; let skipped = 0;
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    if (!line) return;
    const m = LINE_RE.exec(line);
    if (!m) {
      const port = portOf(line.split('|', 1)[0]) || 'unknown';
      skippedBySource[port] = (skippedBySource[port] || 0) + 1;
      skipped++; return;
    }
    const t = strictUtc(+m[4], +m[3], +m[2], +m[5], +m[6], +m[7], +m[8]);
    // 每行時間必須落在本區塊附近；離很遠代表日／月順序或時間欄理解錯了，停止而不是猜。
    if (t == null || t < blockStart - 60000 || t > blockStart + BLOCK_MS + 60000) throw coreError('furuno.serialTime', { path, line: i + 1 });
    out.push({ t, port: portOf(m[1]), s: m[9] });
  });
  return { records: out, skipped, skippedBySource };
}

// ---- 雷達畫面：radar<台>_<n>，每區塊每台一張（依實例推定，不是原廠文件）----
// u32 Unix 秒（VDR 收到的時間）、u32、u32 頭長 H（從 offset 8 算起）、u32 圖長；offset 20 起是一個位元組長度＋MIME，
// 接著「VDRI/1.0」文字頭（Time、Time-ms、Source、Location、Active），以 \0 結束；圖從 8＋H 開始。
// 實例內容都是 JPEG：有畫面時是雷達顯示器的整個畫面；沒有輸入時是 FURUNO「No Input」圖，此時 MIME 寫 image/bmp、沒有 Time、
// 圖長寫未壓縮大小。只接受內容本身是完整 JPEG 的。畫面上的數值是雷達當時的顯示，不是本工具計算。
const RADAR_RE = /^radar(\d{1,2})_(\d{1,2})$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function jpegSize(b) {
  let end = b.length; while (end > 2 && b[end - 1] === 0) end--;
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[end - 2] !== 0xff || b[end - 1] !== 0xd9) return null;
  for (let i = 2; i + 9 < end;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = b[i + 5] << 8 | b[i + 6], width = b[i + 7] << 8 | b[i + 8];
      return width && height ? { width, height } : null;
    }
    i += 2 + (b[i + 2] << 8 | b[i + 3]);
  }
  return null;
}
function parseRadar(bytes, path, blockStart) {
  const bad = () => { throw coreError('furuno.radar', { path }); };
  if (bytes.length < 24) bad();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const recv = dv.getUint32(0, true) * 1000, start = 8 + dv.getUint32(8, true), declared = dv.getUint32(12, true), mlen = bytes[20];
  if (21 + mlen >= start || start >= bytes.length) bad();
  const mime = latin1(bytes.subarray(21, 21 + mlen)).toLowerCase();
  const lines = latin1(bytes.subarray(21 + mlen, start)).replace(/\0[\s\S]*$/, '').split('\r\n');
  if (lines[0] !== 'VDRI/1.0') bad();
  const f = {};
  for (const l of lines.slice(1)) { const i = l.indexOf(':'); if (i > 0) f[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
  const jpeg = bytes.subarray(start), size = jpegSize(jpeg);
  if (!size) bad();
  let time = null;
  if (f.time != null) {
    const m = /^(?:[a-z]{3},\s*)?(\d{1,2}) ([a-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2})$/i.exec(f.time), ms = f['time-ms'] ?? '0';
    time = m && /^\d{1,3}$/.test(ms) ? strictUtc(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1], +m[4], +m[5], +m[6], +ms) : null;
    if (time == null || mime !== 'image/jpeg' || declared !== jpeg.length) bad();
  }
  // 收到的時間必須在本區塊附近；離很遠代表時間欄理解錯了，這張不用。
  if (!(recv >= blockStart - 60000 && recv <= blockStart + BLOCK_MS + 60000)) throw coreError('furuno.radarTime', { path });
  // As for the other formats: a display clock more than a minute off is no time of the picture.
  const wrong = time != null && Math.abs(time - recv) > 60000;
  return { time: wrong ? recv : time ?? recv, recv, ...(wrong ? { noTime: true, ownTime: time } : {}), placeholder: time == null, active: clean(f.active).toLowerCase(), source: clean(f.source), location: clean(f.location),
    width: size.width, height: size.height, start, length: jpeg.length };
}

// ---- 使用中海圖：attachedinfo<n>（依實例推定，不是原廠文件）----
// n 是畫面輸入的編號，與畫面成員 radar<台>_<n> 的第二個數字相同，也是設定 ImageInterface 的頻道編號減 1；每個區塊存一份當時的現值。
// 沒有錄畫面的輸入也有（實例：第二台 ECDIS 設為備援，第一台有訊號就不錄它）。
// u32 Unix 秒（VDR 最後收到的時間）、u32 旗標（最高位元＝這個輸入有送），之後是 CR LF 分行的 key=value：
// identifier=VDRI、identifier.version、chart.chart<i>（圖幅）、chart.chart<i>.edition、chart.chart<i>.update。雷達輸入寫 NoInput。
// Danelec .vee 的類型 16 記錄是同樣的文字。不是 identifier=VDRI 的回傳 null（看不懂）；看不懂就不列海圖：只是畫面說明，不影響其他資料。
function chartList(text, onField) {
  const kv = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([\w./]+)=(.*)$/.exec(line), k = m && m[1].toLowerCase();
    if (m && !kv.has(k)) kv.set(k, clean(m[2]));
  }
  if (kv.get('identifier') !== 'VDRI') return null;
  const out = [];
  for (const [k, v] of kv) {
    if (typeof onField === 'function') onField(k, v);
    if (/^chart\.chart\d{1,3}$/.test(k) && v && v !== 'NoInput') out.push({ id: v, edition: kv.get(k + '.edition') || '', update: kv.get(k + '.update') || '' });
  }
  return out;
}
// 沒有送的輸入海圖是空的；看不懂的回傳 null。
function parseAttachedInfo(bytes) {
  if (bytes.length < 8 || bytes.length > 65536) return null;
  const charts = bytes[7] & 0x80 ? chartList(latin1(bytes.subarray(8))) : [];
  return charts && { time: new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) * 1000, charts };
}

// ---- sporadic：每個區塊存一份「各輸入目前狀態＋最後變化時間」（依實例推定）----
// offset 4＝項目數 N；8／16＝區塊起訖（打包時間）；64＝16 個 u16 的各類別項目數（總和＝N）；96 起 N×8 項目表
// （u16 類型、u16 欄位、u32 位址＝0x100000＋通道），接著 N×u32 位移表。每筆紀錄：u32 下一筆位移（低 24 位，0＝沒有；
// 同一區塊內的多次變化接成鏈）、u16 項目序號、u16 旗標（0x8000＝有效）、u32 打包時間、u32（意義未明）、u32 狀態；
// 類型 500–503（VDR 本身的警報等）沒有狀態欄，16 bytes。紀錄時間是最後變化的時間，可能早於錄音開始。
// 打包時間（UTC）：秒 6 位、分 6、時 5、日減 1 共 5、月減 1 共 4、年減 1990 共 6；實例 480 個區塊的區塊結束時間都等於檔案時間。
// 這裡只取兩類。數位輸入：類型 111，位址低位＝設定中 Digital 的通道編號，狀態 0／1。類比輸入：類型 110，位址低位＝Analog 的通道編號，
// 值的低 16 位是有號整數，滿刻度 10 V；每 0.5 秒一筆而時間只到秒，所以同一秒有兩筆（與原廠播放軟體顯示的電壓相符）。
const DIGITAL_TYPE = 111, ANALOG_TYPE = 110, VALID = 0x8000;
function packedTime(v) {
  return strictUtc(1990 + (v >>> 26), (v >>> 22 & 15) + 1, (v >>> 17 & 31) + 1, v >>> 12 & 31, v >>> 6 & 63, v & 63, 0);
}
function parseSporadic(bytes, path, blockStart) {
  const bad = () => { throw coreError('furuno.sporadic', { path }); };
  if (bytes.length < 96) bad();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = dv.getUint32(4, true);
  const table = 96, offsets = table + 8 * n, data = offsets + 4 * n;
  if (n < 1 || n > 65535 || data > bytes.length) bad();
  let sum = 0; for (let i = 0; i < 16; i++) sum += dv.getUint16(64 + 2 * i, true);
  const start = packedTime(dv.getUint32(8, true)), end = packedTime(dv.getUint32(16, true));
  if (sum !== n || start == null || end == null || end - start !== BLOCK_MS || Math.abs(start - blockStart) > 60000) bad();
  const digital = [], analog = [];
  for (let i = 0; i < n; i++) {
    const type = dv.getUint16(table + 8 * i, true), addr = dv.getUint32(table + 8 * i + 4, true), size = type >= 500 && type <= 503 ? 16 : 20;
    let o = dv.getUint32(offsets + 4 * i, true);
    for (let hop = 0; ; hop++) {
      if (hop > 256 || o < data || o + size > bytes.length || dv.getUint16(o + 4, true) !== i) bad();
      if (type === DIGITAL_TYPE && dv.getUint16(o + 6, true) === VALID && addr > 0x100000 && addr < 0x110000) {
        const time = packedTime(dv.getUint32(o + 8, true)), state = dv.getUint32(o + 16, true);
        if (time == null || state > 1) bad();
        digital.push({ id: addr - 0x100000, state, time, blockStart: start, order: hop, snapshot: time < start });
      } else if (type === ANALOG_TYPE && dv.getUint16(o + 6, true) === VALID && addr > 0x100000 && addr < 0x110000) {
        const time = packedTime(dv.getUint32(o + 8, true));
        if (time == null) bad();
        analog.push({ id: addr - 0x100000, time, volts: dv.getInt16(o + 16, true) * 10 / 32768, blockStart: start });
      }
      const next = dv.getUint32(o, true) & 0xffffff;
      if (!next) break;
      if (next <= o) bad();
      o = next;
    }
  }
  return { start, end, digital, analog };
}
// Same-second transitions follow block and linked-record order. Subsequent
// snapshots repeat the last change and must not reorder that chain by state.
function digitalTimeline(records) {
  const by = new Map();
  for (const r of records) (by.get(r.id) || by.set(r.id, []).get(r.id)).push(r);
  const out = new Map();
  for (const [id, list] of [...by].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a.time - b.time || a.blockStart - b.blockStart || a.order - b.order);
    const seq = [];
    let prev;
    for (const r of list) {
      if (prev && prev.state === r.state) continue;
      const item = { time: r.time, state: r.state };
      if (prev && prev.time === r.time && (prev.blockStart == null || r.blockStart == null ||
          prev.blockStart === r.blockStart && !(prev.order < r.order) || r.snapshot)) {
        seq[seq.length - 1].uncertain = true;
        item.uncertain = true;
      }
      seq.push(item);
      prev = r;
    }
    out.set(id, seq);
  }
  return out;
}
// ---- VDR 自身警報（alarmblock）：每行一筆狀態變化（依實例推定，不是原廠文件）----
// 前段與 serial 一樣是「…/時/分/秒/毫秒/序號:<…>:…」；「|」後依序是類別、說明、編號,實例、狀態（代碼:文字）、等級。
// 這一段沒有年月日：時間取前段的時分秒，日期取離區塊時間最近的那一天，且須落在區塊前後 60 秒內，否則略過並計數。
const ALARM_RE = /^\d{1,4}\/\d{1,2}\/\d{1,2}\/(\d{2})\/(\d{2})\/(\d{2})\/(\d{3})\/\d+:<[^>]*>[^|]*\|(.*)$/;
// 分檔版（split）的欄位不同（依實例推定）：類別|項目|值|結果|，例如 Alarm|<輸入> No Connection|<編號>|Occurrence|。
// 依「類別＋項目」追蹤狀態變化；內容列出類別、項目與值，結果當成狀態。類別 Alarm、Alarm ACK 的值是面板代碼（操作手冊 OME-44370 第 3.2 節），
// 各個代碼分開追蹤：Alarm ACK 的項目都相同，只有代碼說明確認的是哪一個警報。
function parseAlarmText(text, blockStart, split = false) {
  const alarms = []; let skipped = 0;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    const m = ALARM_RE.exec(line);
    if (!m || +m[1] > 23 || +m[2] > 59 || +m[3] > 59) { skipped++; continue; }
    let t = Math.floor(blockStart / 86400000) * 86400000 + ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4];
    if (t - blockStart > 43200000) t -= 86400000; else if (blockStart - t > 43200000) t += 86400000;
    if (t < blockStart - 60000 || t > blockStart + BLOCK_MS + 60000) { skipped++; continue; }
    const fields = m[5].split('|').map((x) => x.trim());
    if (split) {
      const [category = '', item = '', value = '', result = ''] = fields;
      alarms.push({ t, category, text: [item, value].filter(Boolean).join(' — '), id: category, instance: item, value, code: '', state: result, priority: '', split: true,
        ...(/^alarm\b/i.test(category) ? { follows: value } : {}) });
      continue;
    }
    const [category = '', message = '', ref = '', state = '', priority = ''] = fields;
    const comma = ref.indexOf(','), colon = state.indexOf(':');
    alarms.push({ t, category, text: message, id: comma < 0 ? ref : ref.slice(0, comma), instance: comma < 0 ? '' : ref.slice(comma + 1),
      code: colon < 0 ? '' : state.slice(0, colon), state: colon < 0 ? state : state.slice(colon + 1).trim(), priority });
  }
  return { alarms, skipped };
}

// The sentences of a block. When one of them has a time that cannot be of this block, none is used and the file is named; the sound is not affected.
function readSerial(out, bytes, block, path, split) {
  try { const p = parseSerialText(latin1(bytes), block.start, path, split); out.records = p.records; out.serialSkipped = p.skipped; out.serialSkippedBySource = p.skippedBySource; }
  catch (error) {
    if (error.i18nKey !== 'core.furuno.serialTime') throw error;
    out.unread = { path, start: block.start, until: block.start + BLOCK_MS, error, sentences: true };
  }
}
// 讀一個區塊裡本工具用得到的內容：NMEA、雷達畫面的頭（圖本身播放時才另外讀）、數位輸入狀態、VDR 自身警報。
// 雷達或 sporadic 讀不出來只記下錯誤，不影響錄音與航行資料。
async function readBlockData(bytes, log) {
  const members = await readBlock(bytes, log.path, log.blockId), serial = members.get('serial');
  const out = { records: [], unread: null, serialSkipped: 0, serialSkippedBySource: {}, radar: [], charts: [], digital: null, analog: [], alarms: [], alarmSkipped: 0, errors: [] };
  if (serial) readSerial(out, serial, log, log.path);
  const alarm = members.get('alarmblock');
  if (alarm && alarm.length) { const a = parseAlarmText(latin1(alarm), log.start); out.alarms = a.alarms; out.alarmSkipped = a.skipped; }
  for (const [name, data] of members) {
    if (!RADAR_RE.test(name)) continue;
    try { out.radar.push({ member: name, ...parseRadar(data, log.path + ':' + name, log.start) }); }
    catch (e) { out.errors.push({ kind: 'radar', error: e }); }
  }
  // 使用中海圖每個輸入一筆，再接到同一區塊、同一輸入的畫面。
  for (const [name, data] of members) {
    const n = /^attachedinfo(\d{1,2})$/.exec(name), info = n && parseAttachedInfo(data);
    if (info) out.charts.push({ input: +n[1], ...info });
  }
  for (const f of out.radar) f.charts = out.charts.find((c) => c.input === +RADAR_RE.exec(f.member)[2])?.charts || [];
  const sporadic = members.get('sporadic');
  if (sporadic) {
    try { const s = parseSporadic(sporadic, log.path + ':sporadic', log.start); out.digital = s.digital; out.analog = s.analog; }
    catch (e) { out.errors.push({ kind: 'sporadic', error: e }); }
  }
  return out;
}

// ---- 索引 ----
// 沿用先前完整讀過、大小與修改時間都沒變的區塊（呼叫端負責比對）。設定全文只存在第一個區塊，其餘只存指紋。
const validAnalog = list => Array.isArray(list) && list.every(a => a && Number.isInteger(a.id) && ['name', 'category', 'unit'].every(key => typeof a[key] === 'string')
  && (a.scale === null || Array.isArray(a.scale) && a.scale.length === 2 && a.scale.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))));
function validKnown(k, row, id, listHash) {
  const f = k && k.furuno;
  return !!f && /^[0-9a-f]{64}$/.test(k.sha256 || '') && f.id === id && f.track === row.track && f.time === row.time
    && f.checkListSha256 === listHash && Array.isArray(f.digital)
    && f.digital.every(d => d && Number.isInteger(d.id) && ['name', 'category', 'on', 'off'].every(key => typeof d[key] === 'string')) && validAnalog(f.analog)
    && /^[0-9a-f]{32}$/.test(f.audioMd5 || '') && (f.audio == null || (typeof f.audio === 'string' && md5(utf8(f.audio)) === f.audioMd5))
    && f.granules && typeof f.granules === 'object' && typeof f.serial === 'boolean'
    && Array.isArray(f.members) && f.members.length <= 64 && f.members.every(n => typeof n === 'string' && /^[a-z0-9_]{1,40}$/i.test(n))
    && Object.values(f.granules).every(g => g === null || (Number.isSafeInteger(g) && g > 0));
}
// 索引裡只留數位與類比輸入的名稱、狀態文字與校正。
function inputsOf(text) { const { digital, analog } = inventory(text); return { digital, analog }; }
// 各區塊的設定依時間收成「從何時起是這一份」；和前一份相同的不列。
function inputVersions(blocks, kind) {
  const out = [];
  let last = null;
  for (const { start, info } of [...blocks].sort((a, b) => a.start - b.start)) { // a later track may hold earlier blocks
    const list = info?.[kind];
    if (!list || list === last || JSON.stringify(list) === JSON.stringify(last)) continue;
    out.push({ start, [kind]: list });
    last = list;
  }
  return out;
}
function digitalConfigAt(furuno, ms) {
  const versions = furuno?.digital_configs || [];
  let lo = 0, hi = versions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (versions[mid].start <= ms) lo = mid + 1;
    else hi = mid;
  }
  return versions[Math.max(0, lo - 1)]?.digital || [];
}
// 一段連續區塊（同軌、編號連續、時間相差 15 秒、該檔都在）裡，依樣本數連續排列，再平移到所有切點都不晚於其區塊時間。
// 切點和區塊時間的差距散到 MAX_SPREAD_S 以上（前一塊沒錄滿、長時間的時鐘誤差）時，從那一塊重新排起；最後一塊沒錄滿，它的結尾不算切點。
function layoutRuns(run, rate, member) {
  const parts = [];
  for (let from = 0, to = 0; from < run.length; from = to) {
    const first = run[from].time; let cum = 0, lo = 0, hi = 0;
    const fits = time => {
      const off = cum - (time - first) * rate / 1000, l = Math.min(lo, off), h = Math.max(hi, off);
      if (h - l > MAX_SPREAD_S * rate) return false;
      lo = l; hi = h; return true;
    };
    for (to = from; to < run.length && fits(run[to].time); to++) cum += run[to].granules[member];
    fits(run[to - 1].time + BLOCK_MS);
    const blocks = run.slice(from, to), starts = []; let pos = -hi;
    for (const b of blocks) { starts.push(first + pos * 1000 / rate); pos += b.granules[member]; }
    parts.push({ blocks, starts, shift_s: -hi / rate, spread_s: (hi - lo) / rate });
  }
  return parts;
}
// ---- 逐檔的檢核與讀取：一次把該檔要用的都取完，回傳小資料，可以交給背景執行緒（integrity_worker.js） ----
// 沒有背景執行緒時就在這裡做，結果與錯誤相同。seen 記住看過的數位與類比輸入設定，相同的不重複解析。
const exactBuffer = bytes => bytes.buffer.byteLength === bytes.length ? bytes.buffer : bytes.slice().buffer;
// A job is given the file, or its bytes where the page has read them.
const bufferOf = file => file.byteLength === undefined ? file.arrayBuffer() : file;
async function fileBytes(file, path) { if (!file?.arrayBuffer && file?.byteLength === undefined) throw coreError('furuno.read', { path }); return new Uint8Array(await bufferOf(file)); }
function inputsSeen(text, seen) {
  // Copy the key out of the full XML string and keep only public channel
  // labels; the complete configuration contains unrelated vessel details.
  const key = ['Digital', 'Analog'].map(x => md5(utf8(categorySection(text, x) || ''))).join();
  if (!seen.has(key)) seen.set(key, inputsOf(text));
  return { inputKey: key, inputs: seen.get(key) };
}
// config 是第一個區塊的錄音設定（只要成員與取樣率）；第一個區塊本身沒有，由它自己的設定得出，並附回設定文字。
async function indexBlock({ file, path, id, checked, md5: expected, config, sectionMd5 }, digest, seen = new Map()) {
  const bytes = await fileBytes(file, path);
  if (checked && md5(bytes) !== expected) throw coreError('furuno.checkList', { path });
  const sha256 = digest ? await digest(exactBuffer(bytes)) : null, members = await readBlock(bytes, path, id);
  const conf = members.get('configure'), text = conf ? new TextDecoder('utf-8').decode(conf) : '', audio = audioSection(text);
  if (!audio) throw coreError('furuno.config', { path });
  const inputs = inputsSeen(text, seen), audioMd5 = md5(utf8(audio));
  if (config && audioMd5 !== sectionMd5) throw coreError('furuno.configChanged', { path });
  const channels = config || parseConfig(audio, path), granules = {};
  for (const member of new Set(channels.map(c => c.member))) {
    const data = members.get(member);
    if (!data) { granules[member] = null; continue; }
    const o = oggInfo(data, path + ':' + member, true), rate = channels.find(c => c.member === member).rate;
    if (o.channels !== 2 || o.rate !== rate) throw coreError('furuno.vorbisFormat', { path: path + ':' + member });
    granules[member] = o.granule;
  }
  return { sha256, ...inputs, audioMd5, granules, serial: members.has('serial'), members: [...members.keys()].sort(), ...(config ? {} : { audio }) };
}
async function indexSplitFile({ file, path, member, size, checked, md5: expected }, digest, seen = new Map()) {
  const bytes = await fileBytes(file, path);
  if (bytes.length !== size) throw coreError('furuno.read', { path });
  const result = checked ? checkMd5(bytes, expected) : { check: null, covered: 0 };
  if (!result) throw coreError('furuno.checkList', { path });
  const out = { ...result, sha256: digest ? await digest(exactBuffer(bytes)) : null };
  if (member === 'configure') {
    const text = new TextDecoder('utf-8').decode(bytes), audio = audioSection(text);
    if (!audio) throw coreError('furuno.config', { path });
    Object.assign(out, inputsSeen(text, seen), { audioMd5: md5(utf8(audio)), audio });
  } else if (/^audio\d+$/.test(member) && size % 2) throw coreError('furuno.pcmSize', { path });
  return out;
}
// 載入一個區塊：雜湊不符就不解析，由呼叫端停止。
async function readCheckedBlock({ file, path, blockId, start, sha256 }, digest) {
  const buffer = await bufferOf(file), hash = await digest(buffer);
  return { hash, bytes: buffer.byteLength, r: hash === sha256 ? await readBlockData(new Uint8Array(buffer), { path, blockId, start }) : null };
}
const JOBS = { indexBlock, indexSplitFile, readCheckedBlock };

async function indexEntries(entries, onProgress, options = {}, { READ_CONCURRENCY, mapLimit, orderedReads }) {
  const split = entries.some(e => SPLIT_RE.test(nameOf(e.path)));
  if (split && entries.some(e => BLOCK_RE.test(nameOf(e.path)))) throw coreError('furuno.mixedLayout');
  if (split) return indexSplit(entries, onProgress, options, { READ_CONCURRENCY, mapLimit });
  const blocks = [], folders = new Set(), meta = {}, skipped = [];
  for (const e of entries) {
    const m = BLOCK_RE.exec(nameOf(e.path));
    if (m) { folders.add(folderOf(e.path)); blocks.push({ e, track: +m[1], id: +m[2], name: nameOf(e.path), path: e.path }); }
  }
  if (folders.size > 1) throw coreError('vdr.multipleRoots');
  const folder = [...folders][0];
  for (const e of entries) {
    if (BLOCK_RE.test(nameOf(e.path))) continue;
    const n = nameOf(e.path).toLowerCase();
    if (META.includes(n) && folderOf(e.path) === folder) {
      if (meta[n]) throw coreError('furuno.checkListFormat', { path: e.path });
      meta[n] = e;
    } else skipped.push(e.path);
  }
  const bytesOf = e => fileBytes(e.file, e.path);
  if (!meta['track.txt']) throw coreError('furuno.track', { path: folder || '.' });
  const metaBytes = {};
  for (const n of Object.keys(meta)) metaBytes[n] = await bytesOf(meta[n]);
  const rows = parseTrack(latin1(metaBytes['track.txt']), meta['track.txt'].path);
  const blockIds = new Set();
  for (const b of blocks) {
    if (rows.get(b.id)?.track !== b.track || blockIds.has(b.id)) throw coreError('furuno.notInTrack', { path: b.path });
    blockIds.add(b.id);
  }
  const check = await extractionChecks(metaBytes, blocks, rows, options.hash), list = check.list;
  blocks.sort((a, b) => a.track - b.track || a.id - b.id);
  let config = null, sectionMd5 = null, reused = 0, verified = 0;
  const infos = [], inputsBySection = new Map(), run = options.run || ((name, job) => JOBS[name](job, options.hash, inputsBySection));
  async function prepare(b) {
    const row = rows.get(b.id);
    const known = options.known?.get?.(b.path);
    if ((!list || check.listHash) && validKnown(known, row, b.id, check.listHash)
        && (config ? known.furuno.audioMd5 === sectionMd5 : typeof known.furuno.audio === 'string')) {
      return { info: known.furuno, sha256: known.sha256 };
    }
    return run('indexBlock', { file: b.e.file, path: b.path, id: b.id, checked: !!list, md5: b.expectedMd5,
      config: config && config.map(({ member, rate }) => ({ member, rate })), sectionMd5 });
  }
  async function* preparedBlocks() {
    // The first block establishes the configuration used to validate every
    // retained index entry. Only subsequent reads can overlap. Each result is
    // small, so with workers a few finished ones may wait behind a slower one.
    for (const some of [blocks.slice(0, 1), blocks.slice(1)]) yield* orderedReads(some, prepare, b => b.e.size ?? b.e.file?.size, options.run ? READ_CONCURRENCY : 4);
  }
  for await (const { item: b, result } of preparedBlocks()) {
    const row = rows.get(b.id), { sha256 } = result;
    let info = result.info;
    if (info) {
      reused++;
      if (!config) { config = parseConfig(info.audio, b.path); sectionMd5 = info.audioMd5; }
    } else {
      if (list) verified++;
      const { granules, serial, members, inputKey, audio, audioMd5 } = result;
      if (!config) { config = parseConfig(audio, b.path); sectionMd5 = audioMd5; }
      if (!inputsBySection.has(inputKey)) inputsBySection.set(inputKey, result.inputs);
      info = { id: b.id, track: b.track, time: row.time, granules, serial, members,
        checkListSha256: check.listHash, ...inputsBySection.get(inputKey), audioMd5, ...(audio == null ? {} : { audio }) };
    }
    const size = b.e.size ?? b.e.file?.size;
    b.ref = { path: b.path, file: b.e.file, size, sha256, id: b.id };
    infos.push(Object.assign(b, { time: row.time, granules: info.granules, serial: info.serial, info }));
    onProgress?.(infos.length, blocks.length);
  }
  if (!infos.length) throw coreError('furuno.noBlocks');
  const audio = {}, alignment = {};
  for (const member of new Set(config.map(c => c.member))) {
    const sides = config.filter(c => c.member === member), rate = sides[0].rate;
    alignment[member] = [];
    let run = [];
    const flush = () => {
      for (const { blocks, starts, shift_s, spread_s } of layoutRuns(run, rate, member)) {
        alignment[member].push({ first_block: blocks[0].id, last_block: blocks[blocks.length - 1].id, blocks: blocks.length, shift_s, cut_spread_s: spread_s });
        blocks.forEach((b, k) => {
          for (const c of sides) {
            (audio[c.id] ||= []).push({ start: starts[k], duration: b.granules[member] / rate, samples: b.granules[member], rate, codec: 'vorbis',
              name: b.name, folder: nameOf(folder), path: b.path, rel: b.name, file: b.e.file, size: b.ref.size, ...(b.ref.sha256 ? { sha256: b.ref.sha256 } : {}),
              member, side: c.side, block: b.ref, prevBlock: k ? blocks[k - 1].ref : null, furunoBlock: b.info });
          }
        });
      }
      run = [];
    };
    for (const b of infos) {
      const prev = run[run.length - 1];
      if (b.granules[member] == null) { flush(); continue; }
      if (prev && !(b.track === prev.track && b.id === prev.id + 1 && b.time === prev.time + BLOCK_MS)) flush();
      run.push(b);
    }
    flush();
  }
  infos.sort((a, b) => a.time - b.time);   // a later track may hold earlier blocks
  const logs = infos.filter(b => b.serial).map(b => ({ start: b.time, duration: 15, name: b.name, folder: nameOf(folder), path: b.path, rel: b.name,
    file: b.e.file, size: b.ref.size, ...(b.ref.sha256 ? { sha256: b.ref.sha256 } : {}), format: 'furuno', blockId: b.id, block: b.ref, furunoBlock: b.info }));
  const blockInputs = infos.map(b => ({ start: b.time, info: b.info }));
  const memberBlocks = {};
  for (const b of infos) for (const n of b.info.members) memberBlocks[n] = (memberBlocks[n] || 0) + 1;
  const channelInfo = Object.fromEntries(config.map(c => [c.id, { kind: c.kind, number: c.number, input: c.input, position: c.position, member: c.member, side: c.side }]));
  for (const arr of Object.values(audio)) arr.sort((a, b) => a.start - b.start);
  // 每個區塊（不論有沒有 NMEA）：載入時讀雷達畫面與數位輸入用。
  const furunoBlocks = infos.map(b => ({ start: b.time, path: b.path, blockId: b.id, serial: b.serial, block: b.ref }));
  return { audio, logs, unsupportedLogs: [], skipped, reused, channelInfo, furunoBlocks,
    furuno: { blocks: infos.length, tracks: [...new Set(infos.map(b => b.track))].sort((a, b) => a - b), missing_blocks: rows.size - blockIds.size,
      check_format: check.format, check_list_sha256: check.listHash, check_list_metadata: check.metadata, digital_configs: inputVersions(blockInputs, 'digital'), analog_configs: inputVersions(blockInputs, 'analog'),
      check_file: check.file, check_list: list ? { blocks: list.size, verified_now: verified, reused_from_index: reused } : null,
      channels: config.map(({ id, input, position, member, side, rate }) => ({ id, input, position, member, side, rate })), alignment,
      members: memberBlocks, config_block: infos[0].ref } };
}

// ---- 分檔版（較舊機型的 FURUNO 匯出；依實例推定，不是原廠文件）----
// 每個 15 秒區塊的內容各自一檔：audio<n>、serial、configure、radar<n>、sporadic、alarmblock，檔名接「.軌.編號」。
// Track.txt、TrackInfo.txt、VdrCheckList.dat、VdrCheckFile.dat 與區塊版相同，但清單逐檔列出內容檔。
// 音訊：configure 的 Codec「1」、Sampling Data Bit「16bit」＝16 位元小端 PCM，一檔一個單聲道輸入；
// Input Type「V1」是一台 VHF，「M1/M2」是兩支麥克風混成一軌。實例的取樣率 15625 Hz，每檔約 15 秒，樣本數每檔略有不同。
// 雷達：u32 VDR 收到的 UTC 秒、4 bytes（實例都相同，意義未明），接著一張完整 PNG。serial、sporadic、alarmblock 與區塊版相同。
// 實例中最後一個區塊常有檔案、也在清單裡，但 Track.txt 沒列（TrackInfo.txt 的結束時間也不含它）：不讀，列出數量。
// 清單列了但資料夾沒有的檔只列出數量，不停止；資料夾有但清單沒列，或 MD5 不符，則停止。

// FURUNO 的檢查程式以 Windows 文字模式讀檔：遇到 0x1A 就當成檔尾，CRLF 讀成 LF。分檔版的 VdrCheckList.dat 與 VdrCheckFile.dat
// 是對這樣讀到的內容算 MD5（實例中每個檔都只能這樣對上），所以二進位檔的 MD5 只涵蓋第一個 0x1A 之前的部分。
function textModeView(bytes) {
  let end = bytes.indexOf(0x1a);
  if (end < 0) end = bytes.length;
  let crlf = -1;
  for (let i = bytes.indexOf(13); i >= 0 && i + 1 < end; i = bytes.indexOf(13, i + 1)) if (bytes[i + 1] === 10) { crlf = i; break; }
  if (crlf < 0) return { bytes: bytes.subarray(0, end), covered: end };
  const out = new Uint8Array(end);
  let w = 0;
  for (let i = 0; i < end; i++) if (!(bytes[i] === 13 && bytes[i + 1] === 10 && i + 1 < end)) out[w++] = bytes[i];
  return { bytes: out.subarray(0, w), covered: end };
}
// 'whole'：整檔的 MD5 相符；'text'：以文字模式讀到的內容相符，covered＝涵蓋到的位元組數。都不符回傳 null。
// The per-stream lists use the text-mode reading, so it is tried first; a file without 0x1A or CRLF reads the same either way.
function checkMd5(bytes, expected) {
  const t = textModeView(bytes);
  if (md5(t.bytes) === expected) return { check: t.bytes.length === bytes.length ? 'whole' : 'text', covered: t.covered };
  return t.bytes.length !== bytes.length && md5(bytes) === expected ? { check: 'whole', covered: bytes.length } : null;
}
function parseSplitCheckList(bytes, path) {
  if (!bytes.length || bytes.length % 64) throw coreError('furuno.checkListFormat', { path });
  const out = new Map();
  for (let o = 0; o < bytes.length; o += 64) {
    const name = latin1(bytes.subarray(o, o + 48)).replace(/\0+$/, ''), key = name.toLowerCase();
    if ((!SPLIT_RE.test(name) && !LIST_META.includes(key)) || out.has(key)) throw coreError('furuno.checkListFormat', { path });
    out.set(key, hex(bytes.subarray(o + 48, o + 64)));
  }
  return out;
}
// 回傳每個啟用的聲道一筆：{id:'V1'|'M1', kind, number, inputs, input, position, category, member:'audio<n>', side:null, rate, cid, mixed}。
// 兩支麥克風混成一軌時以第一支的編號命名（M1/M2 → M1），說明裡列出兩支。
function parseSplitConfig(section, path) {
  const bad = (key = 'furuno.config', params = {}) => { throw coreError(key, { path, ...params }); };
  if (!section) bad();
  const out = [], used = new Set();
  for (const { attrs, params } of channelsOf(section)) {
    const cid = +attrs.id;
    if (!Number.isInteger(cid) || cid < 1 || cid > 16) bad();
    if (attrs.validity !== 'true' || params.Active !== 'true') continue;
    const codec = (params.Codec || '').trim(), bits = (params['Sampling Data Bit'] || '').trim();
    if (codec !== '1' || !/^16\s*bit$/i.test(bits)) bad('furuno.pcmCodec', { channel: cid, codec: [codec, bits].filter(Boolean).join(' / ') });
    const rate = /^(\d{4,6})\s*Hz$/i.exec(params['Sampling Frequency'] || '');
    if (!rate) bad();
    const delay = (params['Delay Offset(ms)'] ?? '0').trim();
    if (delay !== '' && delay !== '0') bad('furuno.delay', { channel: cid, delay });
    const input = (params['Input Type'] || '').trim(), v = /^V\s*0*(\d{1,2})$/i.exec(input), m = /^M\s*0*(\d{1,2})\s*\/\s*M\s*0*(\d{1,2})$/i.exec(input);
    let id, kind, inputs;
    if (v && +v[1] >= 1) { id = 'V' + +v[1]; kind = 'VHF'; inputs = [+v[1]]; }
    else if (m && +m[1] >= 1 && +m[2] === +m[1] + 1) { id = 'M' + +m[1]; kind = 'MIC'; inputs = [+m[1], +m[2]]; }
    else bad('furuno.channelName', { input });
    if (used.has(id)) bad('furuno.channelName', { input });
    used.add(id);
    const positions = Object.keys(params).filter(k => /^MIC\b.*Position$/i.test(k)).sort().map(k => clean(params[k])).filter(Boolean);
    out.push({ id, kind, number: inputs[0], inputs, input, position: kind === 'MIC' ? positions.join(' / ') : '', category: clean(params['Equipment Category']),
      member: 'audio' + (cid - 1), side: null, rate: +rate[1], cid, mixed: inputs.length > 1 });
  }
  if (!out.length) bad('furuno.noAudio');
  return out.sort((a, b) => a.id.localeCompare(b.id));
}
function pngSize(b) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 8 + 25 + 12 || sig.some((x, i) => b[i] !== x) || latin1(b.subarray(12, 16)) !== 'IHDR') return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length;
  if (dv.getUint32(8) !== 13 || dv.getUint32(n - 12) !== 0 || latin1(b.subarray(n - 8, n - 4)) !== 'IEND') return null;
  const width = dv.getUint32(16), height = dv.getUint32(20);
  return width && height && width <= 16384 && height <= 16384 ? { width, height } : null;
}
function parseSplitRadar(bytes, path, blockStart) {
  if (bytes.length < 8) throw coreError('furuno.radar', { path });
  const recv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) * 1000, size = pngSize(bytes.subarray(8));
  if (!size) throw coreError('furuno.radar', { path });
  if (!(recv >= blockStart - 60000 && recv <= blockStart + BLOCK_MS + 60000)) throw coreError('furuno.radarTime', { path });
  return { time: recv, recv, placeholder: false, noTime: true, active: '', source: '', location: '', width: size.width, height: size.height,
    start: 8, length: bytes.length - 8, mime: 'image/png' };
}
function validSplitKnown(k, f, row, listHash) {
  const i = k && k.furuno;
  if (!i || i.split !== 1 || !/^[0-9a-f]{64}$/.test(k.sha256 || '') || i.member !== f.member || i.id !== f.id || i.track !== f.track
      || i.time !== row.time || i.size !== f.size || i.checkListSha256 !== listHash || !(i.check === null || i.check === 'whole' || i.check === 'text')
      || !Number.isSafeInteger(i.covered) || i.covered < 0 || i.covered > i.size) return false;
  if (f.member !== 'configure') return true;
  return /^[0-9a-f]{32}$/.test(i.audioMd5 || '') && (i.audio == null || (typeof i.audio === 'string' && md5(utf8(i.audio)) === i.audioMd5))
    && Array.isArray(i.digital) && i.digital.every(d => d && Number.isInteger(d.id) && ['name', 'category', 'on', 'off'].every(key => typeof d[key] === 'string')) && validAnalog(i.analog);
}
async function indexSplit(entries, onProgress, options, { READ_CONCURRENCY, mapLimit }) {
  const files = [], folders = new Set(), meta = {}, skipped = [];
  for (const e of entries) {
    const m = SPLIT_RE.exec(nameOf(e.path));
    if (m) { folders.add(folderOf(e.path)); files.push({ e, member: m[1].toLowerCase(), track: +m[2], id: +m[3], name: nameOf(e.path), path: e.path, size: e.size ?? e.file?.size }); }
  }
  if (folders.size > 1) throw coreError('vdr.multipleRoots');
  const folder = [...folders][0];
  for (const e of entries) {
    if (SPLIT_RE.test(nameOf(e.path))) continue;
    const n = nameOf(e.path).toLowerCase();
    if (META.includes(n) && folderOf(e.path) === folder) {
      if (meta[n]) throw coreError('furuno.checkListFormat', { path: e.path });
      meta[n] = e;
    } else skipped.push(e.path);
  }
  const bytesOf = e => fileBytes(e.file, e.path);
  if (!meta['track.txt']) throw coreError('furuno.track', { path: folder || '.' });
  const metaBytes = {};
  for (const n of Object.keys(meta)) metaBytes[n] = await bytesOf(meta[n]);
  const rows = parseTrack(latin1(metaBytes['track.txt']), meta['track.txt'].path);
  // 每個區塊編號只能有一個軌號，每個內容只能一檔。
  const blocks = new Map(), notInTrack = new Set();
  for (const f of files) {
    const b = blocks.get(f.id) || blocks.set(f.id, { id: f.id, track: f.track, members: new Map() }).get(f.id);
    if (b.track !== f.track || b.members.has(f.member)) throw coreError('furuno.notInTrack', { path: f.path });
    b.members.set(f.member, f);
    const row = rows.get(f.id);
    if (!row) notInTrack.add(f.id);
    else if (row.track !== f.track) throw coreError('furuno.notInTrack', { path: f.path });
  }
  // 抽取時的檢查檔：VdrCheckFile.dat 依序是 Track.txt、TrackInfo.txt、VdrCheckList.dat（64-byte 版另含 viewerConfig.dat）的 MD5。
  const cf = metaBytes['vdrcheckfile.dat'], listBytes = metaBytes['vdrchecklist.dat'];
  const check = { format: null, file: null, list: null, listHash: null };
  if (cf) {
    if (cf.length !== 48 && cf.length !== 64) throw coreError('furuno.checkFormat', { bytes: cf.length });
    check.format = cf.length + '-byte';
    check.file = {};
    for (const [i, name] of CHECKED.slice(0, cf.length / 16).entries()) {
      if (!metaBytes[name]) throw coreError('furuno.checkMissing', { name });
      const r = checkMd5(metaBytes[name], hex(cf.subarray(i * 16, i * 16 + 16)));
      if (!r) throw coreError('furuno.checkFile', { name });
      check.file[name] = r.check === 'whole' ? 'match' : r.covered === metaBytes[name].length ? 'match-text-mode' : 'match-text-mode-prefix';
    }
  }
  if (listBytes) {
    if (!cf) check.format = 'list-only';
    check.list = parseSplitCheckList(listBytes, 'VdrCheckList.dat');
    if (options.hash) check.listHash = await options.hash(listBytes.slice().buffer);
    for (const f of files) if (!check.list.has(f.name.toLowerCase())) throw coreError('furuno.checkListMissing', { path: f.path });
  }
  const metadata = [];
  if (check.list) for (const name of LIST_META) {
    if (!check.list.has(name)) continue;
    if (!metaBytes[name]) continue;
    if (!checkMd5(metaBytes[name], check.list.get(name))) throw coreError('furuno.checkList', { path: name });
    metadata.push(name);
  }
  // Track.txt 沒列的區塊不讀（時間不明）。其餘每個檔：比對清單的 MD5、算 SHA-256；configure 另取錄音設定與數位輸入名稱。
  const used = files.filter(f => rows.has(f.id)).sort((a, b) => a.track - b.track || a.id - b.id || a.member.localeCompare(b.member));
  for (const f of files) if (!rows.has(f.id)) skipped.push(f.path);
  const audioText = new Map(), inputsBySection = new Map(), run = options.run || ((name, job) => JOBS[name](job, options.hash, inputsBySection));
  let reused = 0, verified = 0;
  await mapLimit(used, READ_CONCURRENCY, async (f) => {
    const row = rows.get(f.id), known = options.known?.get?.(f.path);
    if ((!check.list || check.listHash) && validSplitKnown(known, f, row, check.listHash)) {
      f.sha256 = known.sha256; f.info = known.furuno; reused++;
      if (f.info.audio != null) audioText.set(f.info.audioMd5, f.info.audio);
      return;
    }
    const result = await run('indexSplitFile', { file: f.e.file, path: f.path, member: f.member, size: f.size, checked: !!check.list, md5: check.list?.get(f.name.toLowerCase()) });
    if (check.list) verified++;
    f.sha256 = result.sha256;
    const info = { split: 1, member: f.member, id: f.id, track: f.track, time: row.time, size: f.size, check: result.check, covered: result.covered, checkListSha256: check.listHash };
    if (f.member === 'configure') {
      if (!inputsBySection.has(result.inputKey)) inputsBySection.set(result.inputKey, result.inputs);
      info.audioMd5 = result.audioMd5; Object.assign(info, inputsBySection.get(result.inputKey));
      audioText.set(info.audioMd5, result.audio);
    }
    f.info = info;
  }, onProgress);
  const byBlock = [...blocks.values()].filter(b => rows.has(b.id)).sort((a, b) => a.track - b.track || a.id - b.id);
  if (!byBlock.length) throw coreError('furuno.noBlocks');
  // 錄音設定：第一個有 configure 的區塊為準；之後任何區塊的 Audio 類別不同就停止。設定全文只留在第一個 configure 的索引裡。
  const configs = byBlock.map(b => b.members.get('configure')).filter(Boolean);
  if (!configs.length) throw coreError('furuno.config', { path: folder || '.' });
  const first = configs[0], sectionMd5 = first.info.audioMd5;
  let section = audioText.get(sectionMd5);
  // Every configure here was reused from the index but the kept section text is gone: read the first one again.
  if (section == null && options.hash) section = audioSection(new TextDecoder('utf-8').decode(await splitBytes({ path: first.path, file: first.e.file, sha256: first.sha256 }, options.hash)));
  if (section == null || md5(utf8(section)) !== sectionMd5) throw coreError('furuno.config', { path: first.path });
  for (const c of configs) {
    if (c.info.audioMd5 !== sectionMd5) throw coreError('furuno.configChanged', { path: c.path });
    if (c !== first) delete c.info.audio;
  }
  first.info.audio = section;
  const config = parseSplitConfig(section, first.path);
  const ref = (f) => ({ path: f.path, file: f.e.file, size: f.size, sha256: f.sha256, member: f.member, id: f.id, split: true });
  const infos = byBlock.map(b => ({ id: b.id, track: b.track, time: rows.get(b.id).time, members: b.members,
    granules: Object.fromEntries(config.map(c => [c.member, b.members.get(c.member)?.size / 2 || null])),
    path: (b.members.get('serial') || [...b.members.values()][0]).path }));
  const audio = {}, alignment = {};
  for (const member of new Set(config.map(c => c.member))) {
    const sides = config.filter(c => c.member === member), rate = sides[0].rate;
    alignment[member] = [];
    let run = [];
    const flush = () => {
      for (const { blocks, starts, shift_s, spread_s } of layoutRuns(run, rate, member)) {
        alignment[member].push({ first_block: blocks[0].id, last_block: blocks[blocks.length - 1].id, blocks: blocks.length, shift_s, cut_spread_s: spread_s });
        blocks.forEach((b, k) => {
          const f = b.members.get(member);
          for (const c of sides) {
            (audio[c.id] ||= []).push({ start: starts[k], duration: b.granules[member] / rate, samples: b.granules[member], rate, codec: 'pcm',
              name: f.name, folder: nameOf(folder), path: f.path, rel: f.name, file: f.e.file, size: f.size, ...(f.sha256 ? { sha256: f.sha256 } : {}),
              member, side: null, blockId: b.id, split: true });
          }
        });
      }
      run = [];
    };
    for (const b of infos) {
      const prev = run[run.length - 1];
      if (b.granules[member] == null) { flush(); continue; }
      if (prev && !(b.track === prev.track && b.id === prev.id + 1 && b.time === prev.time + BLOCK_MS)) flush();
      run.push(b);
    }
    flush();
  }
  for (const arr of Object.values(audio)) arr.sort((a, b) => a.start - b.start);
  infos.sort((a, b) => a.time - b.time);
  // An empty sound file is a gap in its channel.
  const unread = infos.flatMap(b => [...new Set(config.map(c => c.member))].map(m => b.members.get(m)).filter(f => f?.size === 0)
    .map(f => ({ path: f.path, start: b.time, until: b.time + BLOCK_MS, error: coreError('vdr.fileEmpty', { path: f.path }) })));
  const logs = infos.filter(b => b.members.has('serial')).map(b => { const f = b.members.get('serial');
    return { start: b.time, duration: 15, name: f.name, folder: nameOf(folder), path: f.path, rel: f.name, file: f.e.file, size: f.size,
      ...(f.sha256 ? { sha256: f.sha256 } : {}), format: 'furuno', blockId: b.id, split: true }; });
  const furunoBlocks = infos.map(b => ({ start: b.time, path: b.path, blockId: b.id, serial: b.members.has('serial'), split: true,
    members: [...b.members.values()].filter(f => f.member !== 'configure' && !/^audio\d+$/.test(f.member)).map(ref) }));
  const blockInputs = infos.map(b => ({ start: b.time, info: b.members.get('configure')?.info }));
  const memberBlocks = {};
  for (const b of infos) for (const n of b.members.keys()) memberBlocks[n] = (memberBlocks[n] || 0) + 1;
  // 清單列出、但資料夾沒有（或不是認得的內容檔）的檔：依內容名稱計數。
  const absent = {};
  if (check.list) {
    const present = new Set(files.map(f => f.name.toLowerCase()));
    for (const name of check.list.keys()) {
      if (LIST_META.includes(name) || present.has(name)) continue;
      const k = (SPLIT_RE.exec(name)?.[1] || name).toLowerCase();
      absent[k] = (absent[k] || 0) + 1;
    }
  }
  const listed = used.filter(f => f.info.check);
  const partial = listed.filter(f => f.info.covered < f.size);
  const coverage = {};
  for (const f of listed) {
    const k = f.member.replace(/\d+$/, ''), c = coverage[k] ||= { files: 0, whole_file_md5: 0, text_mode_md5: 0, files_covered_in_part: 0, bytes: 0, bytes_covered: 0 };
    c.files++; c[f.info.check === 'whole' ? 'whole_file_md5' : 'text_mode_md5']++; if (f.info.covered < f.size) c.files_covered_in_part++;
    c.bytes += f.size; c.bytes_covered += f.info.covered;
  }
  const channelInfo = Object.fromEntries(config.map(c => [c.id, { kind: c.kind, number: c.number, inputs: c.inputs, input: c.input, position: c.position, member: c.member, side: null, mixed: c.mixed }]));
  const furunoFiles = used.map(f => ({ path: f.path, sha256: f.sha256, info: f.info }));
  return { audio, logs, unsupportedLogs: [], skipped, reused, channelInfo, furunoBlocks, furunoFiles, unread,
    furuno: { layout: 'split', serial_port_rule: SPLIT_PORT_RULE, blocks: infos.length, tracks: [...new Set(infos.map(b => b.track))].sort((a, b) => a - b), missing_blocks: [...rows.keys()].filter(id => !blocks.has(id)).length,
      not_in_track: notInTrack.size, check_format: check.format, check_list_sha256: check.listHash, check_list_metadata: metadata, digital_configs: inputVersions(blockInputs, 'digital'), analog_configs: inputVersions(blockInputs, 'analog'),
      check_file: check.file,
      check_list: check.list ? { files: listed.length, verified_now: verified, reused_from_index: reused, files_covered_in_part: partial.length,
        bytes: listed.reduce((s, f) => s + f.size, 0), bytes_covered: listed.reduce((s, f) => s + f.info.covered, 0), by_member: coverage,
        listed_absent: Object.values(absent).reduce((s, n) => s + n, 0), listed_absent_by_member: absent,
        rule: 'FURUNO computes these MD5 values over the file as read in Windows text mode (reading stops at the first 0x1A byte and CRLF is read as LF). A binary file is therefore covered only up to its first 0x1A byte.' } : null,
      channels: config.map(({ id, input, position, member, rate, mixed }) => ({ id, input, position, member, rate, mixed })), alignment,
      members: memberBlocks, config_block: ref(first) } };
}
// 分檔版一個區塊在載入時要讀的內容（serial、sporadic、alarmblock、雷達）：逐檔比對 SHA-256 後解析，回傳格式同 readBlockData，另附讀過的檔。
async function readSplitBlock(block, digest) {
  const out = { records: [], unread: null, serialSkipped: 0, serialSkippedBySource: {}, radar: [], charts: [], digital: null, analog: [], alarms: [], alarmSkipped: 0, errors: [], sources: [] };
  for (const r of block.members) {
    let buffer;
    try { buffer = await r.file.arrayBuffer(); } catch (e) { throw coreError('furuno.read', { path: r.path }); }
    const hash = await digest(buffer);
    if (!r.sha256 || hash.toLowerCase() !== r.sha256.toLowerCase()) throw coreError('stream.hashMismatch', { path: r.path });
    const bytes = new Uint8Array(buffer);
    out.sources.push({ file: r.path, bytes: bytes.length, sha256: hash, member: r.member, block_id: block.blockId });
    if (r.member === 'serial') {
      readSerial(out, bytes, block, r.path, true);
    } else if (r.member === 'alarmblock') {
      if (bytes.length) { const a = parseAlarmText(latin1(bytes), block.start, true); out.alarms = a.alarms; out.alarmSkipped = a.skipped; }
    } else if (r.member === 'sporadic') {
      try { const s = parseSporadic(bytes, r.path, block.start); out.digital = s.digital; out.analog = s.analog; } catch (e) { out.errors.push({ kind: 'sporadic', error: e }); }
    } else if (/^radar\d+$/.test(r.member)) {
      try { out.radar.push({ member: r.member, ...parseSplitRadar(bytes, r.path, block.start), path: r.path, sha256: hash, ref: r }); }
      catch (e) { out.errors.push({ kind: 'radar', error: e }); }
    }
  }
  return out;
}
// 分檔版的檔直接讀：比對 SHA-256 後交出內容。
async function splitBytes(ref, digest) {
  let buffer;
  try { buffer = await ref.file.arrayBuffer(); } catch (e) { throw coreError('furuno.read', { path: ref.path }); }
  const hash = await digest(buffer);
  if (!ref.sha256 || hash.toLowerCase() !== ref.sha256.toLowerCase()) throw coreError('stream.hashMismatch', { path: ref.path });
  return new Uint8Array(buffer);
}

// ---- 解碼（瀏覽器）----
// 最近用過的區塊與解碼結果留在記憶體：同一區塊的兩個輸入（左／右）和下一區塊的接續都會再用到。
const blockCache = new Map(), pcmCache = new Map();
function remember(map, key, value, max) { map.delete(key); map.set(key, value); while (map.size > max) map.delete(map.keys().next().value); }
async function blockMembers(ref, digest, verifiedBlocks) {
  const hit = blockCache.get(ref.path);
  const cached = hit && hit.sha256 === ref.sha256;
  let buffer;
  if (!cached || !ref.sha256 || verifiedBlocks?.get(ref.path)?.sha256 !== ref.sha256) {
    let hash;
    try { buffer = await ref.file.arrayBuffer(); hash = await digest(buffer); }
    catch (e) { throw coreError('furuno.read', { path: ref.path }); }
    if (!ref.sha256 || hash.toLowerCase() !== ref.sha256.toLowerCase()) throw coreError('stream.hashMismatch', { path: ref.path });
    verifiedBlocks?.set(ref.path, { file: ref.path, block_id: ref.id, bytes: buffer.byteLength, sha256: ref.sha256 });
  }
  if (cached) { remember(blockCache, ref.path, hit, 6); return hit.members; }
  // 設定全文約 1 MB，不放進快取；只留錄音與雷達畫面。
  const all = await readBlock(new Uint8Array(buffer), ref.path, ref.id), members = new Map();
  // Copy the retained views so they do not hold the entire unpacked tar in memory.
  for (const [name, data] of all) if (/^audio\d+$/.test(name) || RADAR_RE.test(name)) members.set(name, data.slice());
  remember(blockCache, ref.path, { sha256: ref.sha256, members }, 6);
  return members;
}
async function decodeRecord(f, { digest, verifiedBlocks }) {
  const block = f.block.sha256 ? f.block : { ...f.block, sha256: f.sha256 };
  const data = (await blockMembers(block, digest, verifiedBlocks)).get(f.member);
  if (!data) throw coreError('furuno.vorbis', { path: f.path + ':' + f.member });
  const prevData = f.prevBlock && (await blockMembers(f.prevBlock, digest, verifiedBlocks)).get(f.member);
  const key = [block.path, block.sha256, f.member, f.prevBlock?.path || '', f.prevBlock?.sha256 || '', f.rate, f.samples].join('|');
  let hit = pcmCache.get(key);
  if (!hit) {
    const cur = oggInfo(data, f.path + ':' + f.member, true);
    if (cur.granule !== f.samples || cur.rate !== f.rate || cur.channels !== 2) throw coreError('stream.indexMismatch');
    let stream = data, stitched = false;
    if (prevData) {
      const prev = oggInfo(prevData, f.prevBlock.path + ':' + f.member);
      if (prev.complete && sameHeaders(prev, cur)) {
        const s = stitch(cur, prev.packets[prev.packets.length - 1].data);
        if (s) { stream = s; stitched = true; }
      }
    }
    const Ctx = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    if (!Ctx) throw coreError('media.aacUnavailable');
    let audio;
    try { audio = await new Ctx(1, 1, f.rate).decodeAudioData(stream.slice().buffer); }
    catch (e) { throw coreError('furuno.decode', { path: f.path + ':' + f.member }); }
    const missing = f.samples - audio.length;
    if (audio.numberOfChannels !== 2 || audio.sampleRate !== f.rate || missing < 0 || missing > MAX_MISSING)
      throw coreError('furuno.decodedLength', { path: f.path + ':' + f.member });
    // 少掉的樣本在開頭（解碼器丟棄第一個封包的輸出），所以對齊到本檔結尾；開頭留空並列為缺段，不補靜音冒充錄音。
    const sides = [0, 1].map(s => {
      const x = audio.getChannelData(s), pcm = new Int16Array(f.samples);
      if (root.DSP?.writePCM) root.DSP.writePCM(x, pcm, missing);
      else for (let i = 0; i < x.length; i++) { const v = Math.max(-1, Math.min(1, x[i])); pcm[missing + i] = Math.round(v * (v < 0 ? 32768 : 32767)); }
      return pcm;
    });
    hit = { sides, missing, decoderSamples: audio.length, stitched };
    remember(pcmCache, key, hit, 8);
  }
  return { pcm: hit.sides[f.side].slice(), missing: hit.missing, decoderSamples: hit.decoderSamples, stitched: hit.stitched };
}
// 播放到哪就讀哪一張：重讀該區塊（先比對 SHA-256），確認和載入時讀到的是同一張再交出 JPEG。
async function radarImage(frame, digest) {
  if (frame.ref?.split) {
    const bytes = await splitBytes(frame.ref, digest), r = parseSplitRadar(bytes, frame.path, frame.blockStart);
    if (r.time !== frame.time || r.length !== frame.length) throw coreError('stream.indexMismatch');
    return new root.Blob([bytes.subarray(r.start)], { type: 'image/png' });
  }
  const where = frame.path + ':' + frame.member, data = (await blockMembers(frame.block, digest)).get(frame.member);
  if (!data) throw coreError('furuno.radar', { path: where });
  const r = parseRadar(data, where, frame.blockStart);
  if (r.time !== frame.time || r.length !== frame.length) throw coreError('stream.indexMismatch');
  return new root.Blob([data.subarray(r.start)], { type: 'image/jpeg' });
}
function clearCaches() { blockCache.clear(); pcmCache.clear(); }

const api = { isFurunoPath, isBlockPath, indexEntries, decodeRecord, parseSerialText, parseConfig,
  JOBS, inventory, readInventory, readBlockData, parseAlarmText, parseRadar, chartList, packedTime, digitalTimeline, digitalConfigAt, radarImage, jpegSize,
  readBlock, oggInfo, oggPages, packetsOf, stitch, layoutRuns, md5, clearCaches,
  readSplitBlock, parseSplitRadar };
root.VDRFuruno = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
