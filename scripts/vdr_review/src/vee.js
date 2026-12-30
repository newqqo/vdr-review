// Danelec VDR 的下載檔（.vee，VDR Explorer 讀取的單一檔）。格式依實例推定，不是原廠文件；不符就停止或略過該段並計數，不猜測。
// LongTerm 的 512 bytes 時段頭有八個區段的目錄（vee_directory.js），每段另包內層記錄。
// 其他版型沿用掃描內層標記的方式。每 15 秒一個「時段」：
//   時段頭（標記 F0 4D FC 4A 接 00 30 FC 4A）：+24 起 u32 Unix 秒、u32 微秒＝時段開始的 VDR 系統時間（+32 起另一組時間多半晚 45 秒，不用）。
//     其後是該時段的畫面，每張一個 32 bytes 頭（u16 時段內 0.1 秒、u16 36、u32 含填充的長度、u32 畫面編號、u32 類型、u32 0、u32 頭後長度、
//     u32 標記長度、u32 結尾），分兩種：
//       不附標記：類型 13、標記長度 0、結尾 FF FF FF FF，頭後直接是 PNG（實例 1360×1024、8 位元調色盤；一份 2 個畫面、一份 3 個）。
//       附標記：類型 3（JPEG）或 13（PNG）、結尾 0，頭後先是 VDRI/1.0 文字標記（JSON：Source、Location、Active、Time、Time-ms 等，
//       以 "} 加換行結尾），再接圖；頭後長度＝標記長度＋圖長。實例的 ECDIS 畫面都是這種；三份實例中一份的畫面全是這種。
//       Time 和錄音、NMEA 同一個 VDR 系統時鐘；畫面常寫進下一個時段，所以可能比「時段開始＋0.1 秒」早到 15 秒。
//       類型 16 的記錄同樣附標記。雷達與 ECDIS 皆可能提供使用中海圖（identifier=VDRI、chart.chart<i>、.edition、.update）、
//       issuer、comment、顯示設定及警報門檻。附的計數器與 Delay 不用來代替 Time。
//       每張畫面取同一 Source、畫面時間當下或之前最近的一筆。
//   NMEA 段（標記 0x6F）：24 bytes 頭（+12 u32 內容長度、+16 u32 0、+20 u32 筆數），每筆 u8 輸入、u8 本筆長度（含 4 bytes 頭）、u16 時段內 0.1 秒
//     （0–149，同一輸入不遞減，不同輸入可差一格），其後是該輸入收到的原始位元組；同一輸入的句子可能跨筆、跨時段接續。
//   錄音段（標記 0x4F）：20 bytes 頭（+4、+8 u32 0，+12 u32 內容長度，+16 u32 5），每筆 21 bytes 頭（u32、u16 時段內 0.1 秒、u16 21、u32 內容長度、u8 聲道數、
//     3 bytes 聲道編號（每聲道 4 位元，低位在先）、u8、u32 時間（0.01 秒，自由計數，不是日期））加 聲道數×9 個 MPEG-2 Layer III 音框
//     （實例 16 kHz 單聲道 24 kbit/s，每框 108 bytes、576 樣本），音框依聲道輪流排列（第 j 框屬第 j mod 聲道數 個）。一筆約 0.324 秒，
//     每時段約 46 筆。各聲道是一條連續的串流切成時段。
//   無可用目錄時，時段開頭 1028 bytes 只用前 48 bytes。畫面記錄之後補 0。另有三種區塊不讀，各以 8 bytes 標記開頭：
//     3F 06 FC 4A 30 07 FC 4A（畫面之後、NMEA 之前，實例固定 1000 bytes）、7F 01 FC 4A 70 01 FC 4A（NMEA 之後，約 0.5–1 KB）、
//     5F 01 FC 4A 50 01 FC 4A（錄音之後，約 6–13 KB，內含一串子段，有的是 VDR 自己的狀態句等文字，以 EF 01 FC 4A E0 01 FC 4A 結束，時段到此為止）。
//   第一個時段之前與最後一個時段之後還有不屬於任何時段的區域（實例一份檔頭約 8 MiB、另兩份檔尾約 8–9 MiB，大多是 0）。
// 沒讀的部分都計數（sortGap）：已讀段落之間的 0 是填充，從上述標記開始的是不讀的已知區塊，其他非 0 的資料是認不得的
// （可能是損壞，或還沒見過的記錄種類），在資料夾摘要列出。ECDIS 畫面曾因為頭的樣子不同而整類被略過，沒有任何計數。
// 標記的 4 bytes 也可能剛好出現在畫面或錄音資料裡（實例有幾處），所以只認頭部固定欄位也相符的位置，同一時段有多個候選時取第一個整段解得通的。
// 錄音時間：時段開始時間＋第一筆的 0.1 秒（VDR 系統時間）；各聲道依樣本數首尾相接，再整段平移到各時段和自己時間最接近
// （實例的錄音時脈比 VDR 時鐘約快或慢 110–160 ppm，3 小時差 1–2 秒，所以每段最多擺動 MAX_SPREAD_S 就分段）。
// 單一檔可達數百 MB：建索引時分塊讀，之後錄音、NMEA、畫面都以檔內位置切片讀取，各片各自算 SHA-256，讀取時再核對。
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const Dir = typeof module !== 'undefined' && module.exports ? require('./vee_directory.js') : root.VDRVeeDirectory;
const coreError = (key, params) => I18N.error('core.' + key, params);
// MPEG audio Layer III 音框頭（只用來檢查與計長度；解碼在 mp3.js）。
const L3_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const L3_KBPS = { 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
function layer3Header(b, o) {
  if (o + 4 > b.length || b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0 || ((b[o + 1] >> 1) & 3) !== 1) return null;
  const version = (b[o + 1] >> 3) & 3, kbps = (L3_KBPS[version === 3 ? 3 : 2])[b[o + 2] >> 4], rate = L3_RATES[version]?.[(b[o + 2] >> 2) & 3];
  if (version === 1 || !kbps || !rate) return null;
  const samples = version === 3 ? 1152 : 576;
  return { rate, samples, size: Math.floor(samples / 8 * kbps * 1000 / rate) + ((b[o + 2] >> 1) & 1), mono: (b[o + 3] >> 6) === 3 };
}

const CHUNK = 16 * 1024 * 1024;
const PERIOD_HEAD = 48, PERIOD_HEAD_LEN = 1028, NMEA_HEAD = 24, AUDIO_HEAD = 20, RECORD_HEAD = 21, SCREEN_HEAD = 32, SCREEN_MARK = 36;
const TAG_NMEA = 0x6f, TAG_AUDIO = 0x4f;
const MAX_SECTION = 8 * 1024 * 1024, MAX_IMAGE = 32 * 1024 * 1024, MAX_META = 4096, MAX_TEXT = 65536;
// 畫面時間（標記的 Time）離 VDR 收到時間超過這麼多就不用，改以收到時間顯示。
const MAX_SCREEN_GAP_MS = 60000;
// 舊索引可能在不同輸入交錯時誤判 NMEA 損壞，必須重建。
const INDEX_FORMAT = 10;
// 不讀的已知區塊：標記的第 0、1、4、5 個位元組（第 2、3 與 6、7 個是 FC 4A）。END_MARK 是 5F 區塊（時段最後一段）的結尾。
const BLOCK_MARKS = [[0x3f, 0x06, 0x30, 0x07], [0x7f, 0x01, 0x70, 0x01], [0x5f, 0x01, 0x50, 0x01]], END_MARK = [0xef, 0x01, 0xe0, 0x01];
// 已知區塊從標記起最多算這麼多非 0 內容（實例最大約 13 KB），超出的算認不得。一段資料遇到連續這麼多個 0 就算結束（實例區塊內最長約 2 KB）。
const MAX_BLOCK = 64 * 1024, BLOCK_GAP = 4096;
// 一段沒讀的區域超過這麼大就不讀內容：在時段內整段算認不得，在最後一個時段之後算檔尾。
const MAX_GAP_READ = 16 * 1024 * 1024;
const FRAMES_PER_CHANNEL = 9;
const MAX_SPREAD_S = 0.5;
const PERIOD_S = 15;
const MAX_DAYS_FROM_MEDIAN = 400;
const PERIODS_AT_ONCE = 4;   // each may hold a window of 2 MiB, or the whole period

const u16 = (b, o) => b[o] | b[o + 1] << 8;
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };
const nameOf = (path) => {
  const p = String(path);
  return p.slice(1 + Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')));
};
function isVeePath(path) { const n = nameOf(path); return /\.vee$/i.test(n) && !n.startsWith('._'); }

// 標記：F0 4D FC 4A（時段頭）、6F 01 FC 4A（NMEA）、4F 01 FC 4A（錄音）；畫面以 32 bytes 頭加 PNG 簽章（不附標記）或 "{"（附標記）辨認。
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const SCREEN_TYPES = { 3: 'image/jpeg', 13: 'image/png', 16: 'text/plain' };
const TEXT = 'text/plain';
// 文字記錄只看第一個字是英文字母（實例都以 identifier= 開頭）。
const imageSigAt = (b, o, mime) => mime === 'image/png' ? PNG_SIG.every((v, k) => b[o + k] === v)
  : mime === TEXT ? (b[o] | 0x20) >= 0x61 && (b[o] | 0x20) <= 0x7a : b[o] === 0xff && b[o + 1] === 0xd8 && b[o + 2] === 0xff;
// 回傳 { ds, unit, len（頭後長度）, meta（標記長度，不附標記的是 0）, mime }。附標記的圖在掃描區塊之外時，簽章留到讀整筆時再核對。
function screenHeadAt(b, o) {
  if (o < 0 || o + SCREEN_HEAD + 8 > b.length) return null;
  if (u16(b, o + 2) !== SCREEN_MARK || u32(b, o + 16) !== 0) return null;
  const ds = u16(b, o), unit = u32(b, o + 8), mime = SCREEN_TYPES[u32(b, o + 12)], len = u32(b, o + 20), meta = u32(b, o + 24), end = u32(b, o + 28);
  if (ds > 149 || unit > 15 || !mime) return null;
  if (end === 0xffffffff) {
    if (meta !== 0 || mime !== 'image/png' || len < 57 || len > MAX_IMAGE || !imageSigAt(b, o + SCREEN_HEAD, mime)) return null;
  } else {
    const at = o + SCREEN_HEAD + meta;
    if (end !== 0 || meta < 2 || meta > MAX_META || len < meta + 16 || len - meta > (mime === TEXT ? MAX_TEXT : MAX_IMAGE) || b[o + SCREEN_HEAD] !== 0x7b) return null;
    if (at + 8 <= b.length && !imageSigAt(b, at, mime)) return null;
  }
  return { ds, unit, len, meta, mime };
}
const sectionHeadOk = (b, o, tag) => b[o] === tag && b[o + 1] === 1 && b[o + 2] === 0xfc && b[o + 3] === 0x4a && u32(b, o + 12) > 0 && u32(b, o + 12) <= MAX_SECTION
  && (tag === TAG_AUDIO ? u32(b, o + 4) === 0 && u32(b, o + 8) === 0 && u32(b, o + 16) === 5 : u32(b, o + 16) === 0);
const periodHeadOk = (b, o) => u32(b, o) === 0x4afc4df0 && u32(b, o + 4) === 0x4afc3000;
function scanChunk(b, base, limit, out, fileSize) {
  for (let i = b.indexOf(0x4a, 3); i >= 0 && i - 3 < limit; i = b.indexOf(0x4a, i + 1)) {
    if (b[i - 1] !== 0xfc) continue;
    const o = i - 3;
    if (o + 24 > b.length) continue;
    if (b[o + 1] === 0x01 && (b[o] === TAG_NMEA || b[o] === TAG_AUDIO)) { if (sectionHeadOk(b, o, b[o])) out.push({ at: base + o, tag: b[o] }); }
    else if (periodHeadOk(b, o)) {
      const at = base + o, marker = { at, tag: 'period' };
      if (fileSize != null) marker.dir = Dir.directory(b.subarray(o, o + Dir.SECTOR), fileSize - at);
      out.push(marker);
    }
  }
  // 頭後第一個位元組：0x89 是 PNG（不附標記），0x7B「{」是標記開頭。兩種頭的條件互斥，同一位置不會算兩次。
  for (const first of [0x89, 0x7b]) {
    for (let i = b.indexOf(first, SCREEN_HEAD); i >= 0 && i - SCREEN_HEAD < limit; i = b.indexOf(first, i + 1)) {
      const h = screenHeadAt(b, i - SCREEN_HEAD);
      if (h) out.push({ at: base + i - SCREEN_HEAD, tag: 'screen', ...h });
    }
  }
}
const sliceBytes = async (file, a, z) => new Uint8Array(await file.slice(a, z).arrayBuffer());
async function verifiedBytes(f, digest) {
  const buf = await f.file.arrayBuffer();
  if (!f.sha256 || await digest(buf) !== f.sha256) throw coreError('stream.hashMismatch', { path: f.path });
  return new Uint8Array(buf);
}
const readInventory = (files, digest) => Dir.inventory(files, f => verifiedBytes(f, digest));

const markAt = (b, i, m) => i + 8 <= b.length && b[i + 2] === 0xfc && b[i + 3] === 0x4a && b[i + 6] === 0xfc && b[i + 7] === 0x4a
  && b[i] === m[0] && b[i + 1] === m[1] && b[i + 4] === m[2] && b[i + 5] === m[3];
const blockAt = (b, i) => BLOCK_MARKS.some(m => markAt(b, i, m));
// 已讀段落之間的一段位元組分類：padding（0）、known（不讀的已知區塊）、unknown／places（認不得的非 0 資料與處數）、
// outside（last＝檔案最後一個時段時，區塊的結尾標記之後，或第一段連續 BLOCK_GAP 個 0 起，到最後都是檔尾，不屬於任何時段）。
// 一段非 0 資料延伸到下一個區塊標記、區塊的結尾標記（含）或連續 BLOCK_GAP 個 0 為止（其後的 0 是填充）；
// 從區塊標記開始的最多 MAX_BLOCK 算已知區塊。
function sortGap(b, last = false) {
  const out = { padding: 0, known: 0, unknown: 0, places: 0, outside: 0 };
  let i = 0, ended = false;
  while (i < b.length) {
    if (ended && last) { out.outside += b.length - i; break; }
    if (!b[i]) {
      let j = i;
      while (j < b.length && !b[j]) j++;
      if (last && j - i >= BLOCK_GAP) { out.outside += b.length - i; break; }
      out.padding += j - i; i = j; continue;
    }
    const block = blockAt(b, i);
    let z = i + (block ? 8 : 1), zeros = 0;
    for (let j = z; j < b.length; j++) {
      if (b[j]) {
        if (blockAt(b, j)) break;
        if (block && markAt(b, j, END_MARK)) { z = j + 8; ended = true; break; }
        zeros = 0; z = j + 1;
      } else if (++zeros >= BLOCK_GAP) break;
    }
    const n = z - i, known = block ? Math.min(n, MAX_BLOCK) : 0;
    out.known += known;
    if (n > known) { out.unknown += n - known; out.places++; }
    i = z;
  }
  return out;
}

// 時段頭：開始時間（毫秒，含微秒的小數）。
function periodTime(b) {
  const s = u32(b, 24), us = u32(b, 28);
  if (us > 999999 || s < 946684800 || s > 4102444800) return null;
  return s * 1000 + us / 1000;
}

// 錄音段：逐筆檢查，遇到第一筆不合的就停止（其後不讀，計為損壞）。回傳每筆的時段內時間、時間計數、各聲道的音框位置。
function parseAudioSection(b, path = '') {
  const bad = () => { throw coreError('vee.audio', { path }); };
  if (b.length < AUDIO_HEAD || !sectionHeadOk(b, 0, TAG_AUDIO) || u32(b, 12) !== b.length - AUDIO_HEAD) bad();
  const records = [];
  let o = AUDIO_HEAD, frameHead = null, frameSize = 0, rate = 0, spf = 0, ids = null, broken = false;
  while (o + RECORD_HEAD <= b.length) {
    const ds = u16(b, o + 4), hl = u16(b, o + 6), pl = u32(b, o + 8), nch = b[o + 12];
    if (hl !== RECORD_HEAD || nch < 1 || nch > 6 || ds > 149 || pl < 4 || o + RECORD_HEAD + pl > b.length) { broken = true; break; }
    const map = [];
    for (let s = 0; s < nch; s++) { const x = b[o + 13 + (s >> 1)]; map.push(s & 1 ? x >> 4 : x & 15); }
    if (new Set(map).size !== nch) { broken = true; break; }
    const at = o + RECORD_HEAD;
    if (!frameHead) {
      const h = layer3Header(b, at);
      if (!h || !h.mono) { broken = true; break; }
      frameHead = u32(b, at); frameSize = h.size; rate = h.rate; spf = h.samples; ids = map.slice().sort((x, y) => x - y);
    }
    if (pl % (nch * frameSize) || pl / (nch * frameSize) !== FRAMES_PER_CHANNEL || map.slice().sort((x, y) => x - y).join() !== ids.join()) { broken = true; break; }
    let ok = true;
    for (let k = 0; k < pl; k += frameSize) if (u32(b, at + k) !== frameHead) { ok = false; break; }
    if (!ok) { broken = true; break; }
    records.push({ at, ds, cs: u32(b, o + 17), map });
    o = at + pl;
  }
  if (!records.length) bad();
  if (o !== b.length) broken = true;
  return { records, frameSize, rate, ids, frames: records.length * FRAMES_PER_CHANNEL, firstDs: records[0].ds, broken, samples_per_frame: spf };
}
// 一個聲道在錄音段裡的音框（依序接起來）。
function channelFrames(b, id, path = '') {
  const s = parseAudioSection(b, path), out = new Uint8Array(s.frames * s.frameSize);
  let w = 0;
  for (const r of s.records) {
    const slot = r.map.indexOf(id);
    if (slot < 0) throw coreError('vee.audio', { path });
    for (let j = 0; j < FRAMES_PER_CHANNEL; j++) {
      const at = r.at + (j * r.map.length + slot) * s.frameSize;
      out.set(b.subarray(at, at + s.frameSize), w); w += s.frameSize;
    }
  }
  return { bytes: out, frames: s.frames, frameSize: s.frameSize, rate: s.rate };
}

// NMEA 段：每筆 u8 輸入、u8 長度、u16 時段內 0.1 秒。不同輸入交錯時會落後一格。
// 同一輸入仍須依序。用全段至今的最大值限制落差，不能連續倒退。保留寫入順序接續句子。
function parseNmeaSection(b, path = '') {
  if (b.length < NMEA_HEAD || !sectionHeadOk(b, 0, TAG_NMEA) || u32(b, 12) !== b.length - NMEA_HEAD) throw coreError('vee.nmea', { path });
  const out = [], last = new Uint8Array(256);
  let o = NMEA_HEAD, high = 0, inversions = 0;
  while (o + 4 <= b.length) {
    const port = b[o], len = b[o + 1], ds = u16(b, o + 2);
    if (len < 4 || o + len > b.length || ds > 149 || ds < last[port] || ds + 1 < high) break;
    if (out.length && ds < out[out.length - 1].ds) inversions++;
    out.push({ port, ds, bytes: b.subarray(o + 4, o + len) });
    last[port] = ds; high = Math.max(high, ds); o += len;
  }
  out.declared = u32(b, 20); out.broken = o !== b.length || out.length !== out.declared;
  out.inversions = inversions;
  return out;
}
function xorRange(line, start, end) {
  let check = 0;
  for (let i = start; i < end; i++) check ^= line.charCodeAt(i);
  return check;
}
// 有的風向風速輸入每句都缺起始符。只接受完整 MWV 欄位、明確的檢查碼且 XOR 吻合。
// 補的 $ 只供解讀，原始句子檢視仍顯示收到的內容。
function bareWind(line) {
  const m = /^[A-OQ-Z][A-Z]MWV,(\d{1,3}(?:\.\d+)?),[RT],(\d{1,3}(?:\.\d+)?),[KMNS],[AV]\*[0-9a-fA-F]{2}$/.exec(line);
  if (!m || +m[1] > 360 || +m[2] > 500) return false;
  return xorRange(line, 0, line.length - 3) === parseInt(line.slice(-2), 16);
}
// 一些 ETL 的 CR LF 後另有一行檢查碼。第二個 XOR 包括第一個 *hh 與 CR LF，仍不含起始符。
function extraCheck(prev, line) {
  if (!prev || !/^\*[0-9a-fA-F]{2}$/.test(line)) return false;
  const s = prev.s;
  return /^\$[A-Z]{2}ETL,[^*]*\*[0-9a-fA-F]{2}$/.test(s) &&
    xorRange(s, 1, s.length - 3) === parseInt(s.slice(-2), 16) &&
    (xorRange(s, 1, s.length) ^ 13 ^ 10) === parseInt(line.slice(1), 16);
}
// 一個時段的 NMEA：句子以 CR LF 結尾；跨筆的句子用結尾那一筆的時間；跨時段的開頭取自前一時段（prev，同樣核對過雜湊的位元組）。
// 接不上開頭的殘句（沒有 prev 時各輸入的第一行）不合句子格式，和其他看不懂的行一樣略過並計數。
function parseLog(bytes, start, path = '', prev = null) {
  if (u32(bytes, 0) === 0x4afc01bf) return parseNetwork(bytes, start, path);
  const carry = new Map(), telegraphs = new Map(), out = [];
  let skipped = 0, restoredStarts = 0, extraChecks = 0;
  if (prev) {
    const earlier = parseNmeaSection(prev, path);
    if (!earlier.broken) for (const r of earlier) carry.set(r.port, (carry.get(r.port) || '') + latin1(r.bytes));
    for (const [port, text] of carry) { const i = text.lastIndexOf('\n'); carry.set(port, i >= 0 ? text.slice(i + 1) : text.length < 200 ? text : ''); }
  }
  const recs = parseNmeaSection(bytes, path);
  for (const r of recs) {
    const lines = ((carry.get(r.port) || '') + latin1(r.bytes)).split('\n');
    carry.set(r.port, lines.pop());
    for (const raw of lines) {
      const line = raw.replace(/\r$/, '');
      const prior = telegraphs.get(r.port);
      if (prior) {
        telegraphs.delete(r.port);
        if (raw.endsWith('\r') && extraCheck(prior, line)) {
          prior.raw = prior.s + '\r\n' + line;
          extraChecks++; continue;
        }
      }
      if (!line) continue;
      const t = start + r.ds * 100, port = 'c' + r.port;
      if (/^[$!][^\x00-\x1f\x7f]{5,}$/.test(line)) {
        const row = { t, port, s: line };
        if (line.startsWith('ETL,', 3) && raw.endsWith('\r')) telegraphs.set(r.port, row);
        out.push(row);
      }
      else if (bareWind(line)) { out.push({ t, port, s: '$' + line, raw: line }); restoredStarts++; }
      else skipped++;
    }
  }
  if (recs.inversions) out.sort((a, b) => a.t - b.t);
  out.restoredStarts = restoredStarts;
  out.extraChecks = extraChecks;
  out.pendingBytes = 0;
  for (const tail of carry.values()) out.pendingBytes += tail.length;
  out.skipped = skipped + (recs.broken ? 1 : 0);
  out.broken = recs.broken;
  out.path = path;
  out.blocks = recs.length;
  return out;
}

// Both slices contribute to a joined line. Check each against its own
// indexed digest and put only provenance and counts in the receipt.
async function readLog(f, digest, run = null) {
  const own = verifiedBytes(f, digest), last = run?.serial;
  // Adjacent serial sections usually need the very same immutable slice
  // twice. Share its checked bytes even if the read is still in flight.
  // Network records can come between them. Never infer adjacency by time.
  let before = null;
  if (!f.member && f.prev) before = last && last.file === f.prev.file && last.sha256 === f.prev.sha256
    ? last.bytes : verifiedBytes(f.prev, digest);
  if (run && !f.member) run.serial = !f.endOfRun && f.file instanceof Blob && f.file.size <= MAX_SECTION
    ? { file: f.file, sha256: f.sha256, bytes: own } : null;
  before?.catch(() => {});   // the error of the section itself comes first
  const bytes = await own, prev = await before;
  const r = parseLog(bytes, f.start, f.path, prev);
  return { r, source: { file: f.path, bytes: bytes.length, sha256: f.sha256, skipped_lines: r.skipped,
    ...(f.member ? { member: f.member } : {}),
    ...(r.extraChecks ? { verified_extra_checksums: r.extraChecks } : {}),
    ...(f.endOfRun && r.pendingBytes ? { incomplete_tail_bytes: r.pendingBytes } : {}),
    ...(r.restoredStarts ? { restored_mwv_starts: r.restoredStarts } : {}), continued_from: prev ? f.prev.path : null } };
}

// 01BF 段，已確認的單一網路輸入群組。外層 24 bytes，群組頭 16 bytes，
// 每筆 u8 輸入、u8 時段內 0.1 秒、u16 含頭長度，再接一整句（含 CR LF）。
function parseNetwork(b, start, path = '') {
  const bad = () => { throw coreError('vee.nmea', { path }); };
  if (b.length < 40 || b.length > MAX_SECTION || u32(b, 0) !== 0x4afc01bf || u32(b, 12) !== b.length - 24 ||
      u32(b, 16) !== 1 || u32(b, 20) !== 1 || u32(b, 24) || u16(b, 28) || u16(b, 30) !== 16 || u32(b, 32) !== b.length - 40) bad();
  const out = [], count = u32(b, 36);
  let o = 40, skipped = 0;
  for (let i = 0; i < count; i++) {
    const port = b[o], ds = b[o + 1], len = u16(b, o + 2);
    if (o + 4 > b.length || len < 6 || o + len > b.length || ds > 149) bad();
    const line = latin1(b.subarray(o + 4, o + len));
    if (!/^[$!][\x20-\x7e]{5,}\r\n$/.test(line)) skipped++;
    else out.push({ t: start + ds * 100, port: 'd' + port, s: line.slice(0, -2) });
    o += len;
  }
  if (o !== b.length) bad();
  out.skipped = skipped; out.broken = false; out.path = path; out.blocks = count;
  return out;
}

// 806F 段的診斷訊息是文字，沒有 NMEA 起始符或 CR LF。保留其獨立來源與接收時刻。
function parseDiagnostics(b, start, path = '') {
  const bad = () => { throw coreError('vee.diagnostic', { path }); };
  if (b.length < 20 || b.length > MAX_SECTION || u32(b, 0) !== 0x4afc806f || u32(b, 12) !== b.length - 20) bad();
  const out = [], count = u32(b, 16);
  let o = 20;
  for (let i = 0; i < count; i++) {
    const port = b[o], len = b[o + 1], ds = u16(b, o + 2);
    if (o + 4 > b.length || len < 5 || o + len > b.length || ds > 149) bad();
    const text = latin1(b.subarray(o + 4, o + len));
    if (!/^[\x20-\x7e]+$/.test(text)) bad();
    out.push({ t: start + ds * 100, port, text });
    o += len;
  }
  if (o !== b.length) bad();
  return out;
}

// 標記的 Time（如「Sun, 23 Jun 2024 22:00:08」，逗號後可能沒有空格）加 Time-ms；看不懂或不是真的日期就回傳 null。
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function markTime(text, ms) {
  const m = /^(?:[a-z]{3},\s*)?(\d{1,2}) ([a-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2})$/i.exec(text), mo = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  if (!m || mo < 0 || !/^\d{0,3}$/.test(ms)) return null;
  const t = Date.UTC(+m[3], mo, +m[1], +m[4], +m[5], +m[6], +ms || 0), d = new Date(t);
  return d.getUTCFullYear() === +m[3] && d.getUTCMonth() === mo && d.getUTCDate() === +m[1] && d.getUTCHours() === +m[4]
    && d.getUTCMinutes() === +m[5] && d.getUTCSeconds() === +m[6] ? t : null;
}
const markText = (v) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) : '';
// 附的標記必須是 JSON 物件。標記有 Time 且離收到時間（time）不到 MAX_SCREEN_GAP_MS 時才用它。
function readMark(bytes, h, bad) {
  let mark = null;
  try { mark = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(SCREEN_HEAD, SCREEN_HEAD + h.meta))); } catch (_) { /* checked below */ }
  if (!mark || typeof mark !== 'object' || Array.isArray(mark)) bad(SCREEN_HEAD);
  return mark;
}
function markClock(mark, time) {
  const t = markTime(markText(mark.Time), markText(mark['Time-ms']));
  return t !== null && Number.isFinite(time) && Math.abs(time - t) <= MAX_SCREEN_GAP_MS ? t : null;
}
// These are recorder fields. Neither a UTC epoch for the counter nor a
// unit for Delay is established. Never turn either into a playback offset.
function displayTags(mark) {
  const tags = {};
  for (const key of ['ndp_image_timestamp', 'Delay', 'ndp_image_type', 'ndp_recompression_level']) {
    const value = mark[key];
    if (typeof value === 'string' && /^\d{1,16}(?:\.\d{1,9})?$/.test(value)) tags[key] = value;
  }
  const mime = markText(mark.ndp_type_name), version = markText(mark.ndp_status_text_version);
  if (/^(?:image\/(?:png|jpeg)|text\/plain)$/.test(mime)) tags.ndp_type_name = mime;
  if (/^[A-Za-z]{1,16}\/\d{1,3}\.\d{1,3}$/.test(version)) tags.ndp_status_text_version = version;
  return Object.keys(tags).length ? tags : null;
}
// Display fields only, including presentation keys with a slash. Retain units
// and formatting, without interpreting display thresholds as live readings.
const DISPLAY_FIELD = /^(?:identifier\.version|software\.application\d{1,3}(?:\.version)?|chart\.chart\d{1,3}(?:\.(?:edition|update|issuer|comment))?|ownship\.(?:safety_contour|safety_depth|shallow_contour|deep_contour)|presentation\.lat\/lon_grid|alarm\.(?:(?:ais|arpa)\.t?cpa|arpa\.lost_target_alarm_range))$/;
// 畫面：檢查頭、附的標記（必須是 JSON 物件）與圖（PNG 看 IHDR，JPEG 看 SOF 且以 EOI 結尾）。
// time＝建索引時的時段開始＋0.1 秒（VDR 收到時間）；標記有 Time 且離收到時間不遠時，以它為畫面時間。
function parseScreen(bytes, path, time) {
  const bad = (position) => { throw coreError('vdr.screenFormat', { path, position }); };
  const h = screenHeadAt(bytes, 0);
  if (!h || h.mime === TEXT || bytes.length !== SCREEN_HEAD + h.len) bad(0);
  const p = SCREEN_HEAD + h.meta;
  if (!imageSigAt(bytes, p, h.mime)) bad(p);
  let width, height;
  if (h.mime === 'image/png') {
    if (u32(bytes, p + 8) !== 0x0d000000 || latin1(bytes.subarray(p + 12, p + 16)) !== 'IHDR') bad(p + 8);
    width = (bytes[p + 16] << 24 | bytes[p + 17] << 16 | bytes[p + 18] << 8 | bytes[p + 19]) >>> 0;
    height = (bytes[p + 20] << 24 | bytes[p + 21] << 16 | bytes[p + 22] << 8 | bytes[p + 23]) >>> 0;
  } else {
    const furuno = typeof module !== 'undefined' && module.exports ? require('./furuno.js') : root.VDRFuruno;
    ({ width, height } = furuno.jpegSize(bytes.subarray(p)) || {});
  }
  if (!width || !height || width > 10000 || height > 10000) bad(p);
  const out = { recv: time, time: null, image: { offset: p, length: bytes.length - p }, mime: h.mime, width, height, unit: 'S' + (h.unit + 1),
    charts: [], source: '', location: '', active: '' };
  if (h.meta) {
    const mark = readMark(bytes, h, bad);
    out.source = markText(mark.Source); out.location = markText(mark.Location); out.active = markText(mark.Active).toLowerCase();
    out.time = markClock(mark, time);
    out.ndp = displayTags(mark);
  }
  return out;
}
// 類型 16 的文字記錄（使用中海圖）：頭與標記和畫面一樣核對；文字看不懂（不是 identifier=VDRI）時 charts 是 null，不算損壞，對應時略過。
// time 同畫面：時段開始＋0.1 秒；at＝標記的 Time（離收到時間不遠時），否則就是收到時間。
function parseText(bytes, path, time) {
  const bad = (position) => { throw coreError('vdr.screenFormat', { path, position }); };
  const h = screenHeadAt(bytes, 0);
  if (!h || h.mime !== TEXT || bytes.length !== SCREEN_HEAD + h.len) bad(0);
  const mark = readMark(bytes, h, bad), furuno = typeof module !== 'undefined' && module.exports ? require('./furuno.js') : root.VDRFuruno;
  const clock = markClock(mark, time), details = {};
  const charts = furuno.chartList(latin1(bytes.subarray(SCREEN_HEAD + h.meta)), (key, value) => {
    if (DISPLAY_FIELD.test(key)) details[key] = value;
  });
  return { recv: time, at: clock ?? time, unit: 'S' + (h.unit + 1), source: markText(mark.Source),
    ndp: displayTags(mark), charts, details };
}
// 每張畫面取同一 Source、在畫面時間當下或之前最近的一筆海圖記錄（約每 10 分鐘與換圖時寫，之前最近那筆就是當時的海圖）。
// The records are those of the whole folder: they are put in order once, not looked through for every picture.
/** @param {any[]} records @returns {(source: string, time: number) => any[]} */
function chartsAt(records) {
  const bySource = new Map();
  for (const r of records.filter(r => r.charts).sort((a, b) => a.at - b.at)) if (bySource.get(r.source)?.push(r) === undefined) bySource.set(r.source, [r]);
  return (source, time) => {
    const list = bySource.get(source) || [];
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].at <= time) lo = mid + 1; else hi = mid; }
    return lo ? list[lo - 1].charts : [];
  };
}
async function screenImage(frame, digest) {
  const bytes = await verifiedBytes(frame, digest), r = parseScreen(bytes, frame.path, frame.recv);
  if (r.image.length !== frame.image.length) throw coreError('stream.indexMismatch');
  return new Blob([bytes.subarray(r.image.offset, r.image.offset + r.image.length)], { type: r.mime });
}

// 各聲道依樣本數首尾相接；與時段時間的偏差超過 MAX_SPREAD_S、或前一段有損壞的筆就另起一段。整段平移到偏差的中間。
function layoutChannel(files, rate) {
  const { runs, centre } = typeof module !== 'undefined' && module.exports ? require('./alignment.js') : root.VDRAlignment;
  return runs(files, rate, 'stamp', MAX_SPREAD_S, true).map(r => ({ first_period_utc: new Date(r[0].period).toISOString(), periods: r.length, ...centre(r, rate, 'stamp') }));
}

const HEX64 = /^[0-9a-f]{64}$/;
// 保留的索引：只在每個欄位都合理時沿用（建索引的結果，不含任何內容）。
function validKnown(v, size) {
  const x = v?.vee;
  if (!x || x.format !== INDEX_FORMAT || x.size !== size || !Array.isArray(x.periods) || !Array.isArray(x.markers)) return false;
  const span = (a, z) => Number.isSafeInteger(a) && Number.isSafeInteger(z) && a >= 0 && z > a && z <= size;
  const count = (v) => Number.isSafeInteger(v) && v >= 0 && v <= size;
  const hasDigest = s => typeof s.sha256 === 'string' && HEX64.test(s.sha256);
  if (!Object.hasOwn(x, 'trailer') || x.markers.length !== 2 || !x.markers.every(count)) return false;
  if (x.trailer !== null) {
    const { files, info } = x.trailer || {}, first = x.periods[0]?.at, last = x.periods[x.periods.length - 1]?.layout?.end;
    if (!info || !['index_entries', 'disagreements', 'crc_checked', 'crc_failed', 'errors'].every(k => count(info[k])) ||
        info.crc_failed > info.crc_checked || info.disagreements > info.index_entries ||
        !files || Array.isArray(files) || typeof files !== 'object' || !Object.entries(files).every(([kind, s]) =>
          ['recorder', 'explorer'].includes(kind) && s && span(s.at, s.end) && (s.at >= last || s.end <= first) && s.at % Dir.SECTOR === 0 &&
          s.end <= size - Dir.SECTOR && s.end - s.at <= MAX_SECTION && s.end - s.at > Dir.SECTOR && hasDigest(s))) return false;
    const { recorder, explorer } = files;
    if (recorder && explorer && recorder.at < explorer.end && explorer.at < recorder.end) return false;
  }
  return x.periods.every((p, i) => {
    const hi = x.periods[i + 1]?.at ?? size;
    if (!p || !span(p.at, hi) || p.at + PERIOD_HEAD > hi || !count(p.badSections) ||
        !(p.t === null || Number.isFinite(p.t) && p.t >= 946684800000 && p.t < 4102444801000)) return false;
    const { layout, unread: u, audio: a, nmea: n } = p;
    if (!u || !['padding', 'known', 'unknown', 'places', 'outside'].every(k => count(u[k]))) return false;
    if (layout != null && (!span(p.at, layout.end) || layout.end > hi || layout.end - p.at > Dir.MAX_PERIOD ||
        (layout.end - p.at) % Dir.SECTOR || !count(layout.crcChecked) || layout.crcChecked < 1 || layout.crcChecked > 8 ||
        !count(layout.crcFailed) || layout.crcFailed >= layout.crcChecked)) return false;
    const head = layout ? Dir.SECTOR : PERIOD_HEAD, end = layout?.end ?? hi, slices = [];
    const part = (s, limit) => {
      if (!s || !span(s.at, s.end) || s.at < p.at + head || s.end > end || s.end - s.at > limit || !hasDigest(s)) return false;
      slices.push(s);
      return true;
    };
    for (const kind of ['network', 'diagnostic']) {
      const s = p[kind];
      if (layout && !Object.hasOwn(p, kind)) return false;
      if (s != null && (!layout || !part(s, MAX_SECTION) || !count(s.records) ||
          (kind === 'network' ? !count(s.skipped) || 40 + 6 * (s.records + s.skipped) > s.end - s.at
            : 20 + 5 * s.records > s.end - s.at))) return false;
    }
    if (n != null && (!part(n, MAX_SECTION + NMEA_HEAD) || typeof n.broken !== 'boolean' ||
        !count(n.records) || !count(n.inversions) || n.inversions > n.records || NMEA_HEAD + n.records * 4 > n.end - n.at)) return false;
    if (a != null && (!part(a, MAX_SECTION + AUDIO_HEAD) || typeof a.broken !== 'boolean' ||
        !count(a.records) || !a.records || a.frames !== FRAMES_PER_CHANNEL * a.records ||
        !count(a.firstDs) || a.firstDs > 149 || !Array.isArray(a.ids) || !a.ids.length || a.ids.length > 6 ||
        new Set(a.ids).size !== a.ids.length || !a.ids.every(id => count(id) && id <= 15) ||
        ![a.frameSize, a.rate, a.spf].every(v => Number.isSafeInteger(v) && v > 0 && v <= 48000) ||
        AUDIO_HEAD + a.records * RECORD_HEAD + a.frames * a.frameSize * a.ids.length > a.end - a.at)) return false;
    for (const kind of ['screens', 'texts']) {
      if (!Array.isArray(p[kind])) return false;
      for (const s of p[kind]) if (!part(s, SCREEN_HEAD + MAX_META + (kind === 'texts' ? MAX_TEXT : MAX_IMAGE)) ||
          !count(s.ds) || s.ds > 149 || !count(s.unit) || s.unit > 15 || !count(s.len) || !count(s.meta) ||
          s.meta > MAX_META || s.meta >= s.len || s.end !== s.at + SCREEN_HEAD + s.len) return false;
    }
    slices.sort((a, b) => a.at - b.at);
    if (slices.some((s, j) => j && s.at < slices[j - 1].end)) return false;
    // Missing entries must not silently disappear from a kept directory.
    return !layout || head + slices.reduce((bytes, s) => bytes + s.end - s.at, 0) +
      u.known + u.padding + u.unknown + u.outside === hi - p.at;
  });
}

// The verification pass visits nearby headers and sections from a few
// periods concurrently. Avoid a separate disk round trip for each tiny
// slice. Group whole periods into non-overlapping windows. A worker holds
// a window only for the duration of its period, not for the whole index.
// Each parser and SHA-256 call still receives its exact section in isolation.
function sectionReader(file, start, end) {
  let pending;
  return async (a, z) => {
    const direct = () => file.slice(a, z).arrayBuffer();
    if (a < start || z > end) return direct();
    try {
      const data = await (pending ||= file.slice(start, end).arrayBuffer());
      if (data.byteLength === end - start) return data.slice(a - start, z - start);
    } catch (_) { /* A larger read can fail even if the section is readable. */ }
    return direct(); // Report only the result or error from the original range.
  };
}

async function readIndex(e, onProgress, options, mapLimit, parsed) {
  const file = e.file, size = e.size ?? file.size, markers = [];
  const chunks = Math.ceil(size / CHUNK);
  for (let k = 0; k < chunks; k++) {
    const a = k * CHUNK, b = await sliceBytes(file, a, Math.min(size, a + CHUNK + Dir.SECTOR));
    scanChunk(b, a, Math.min(CHUNK, size - a), markers, size);
    onProgress?.(k + 1, chunks * 2);
  }
  markers.sort((x, y) => x.at - y.at);
  // 依標記分時段：時段頭之後到下一個時段頭之前的 NMEA、錄音段與畫面屬於該時段。
  const periods = [];
  let cur = null, orphan = 0;
  for (const m of markers) {
    // A validated directory covers the entire period, including any marker-like
    // bytes embedded in its images. Keep the scanner for other layouts.
    if (cur?.dir?.size && m.at < cur.at + cur.dir.size) continue;
    if (m.tag === 'period') {
      cur = { at: m.at, dir: m.dir, nmea: [], audio: [], screens: [], texts: [] };
      periods.push(cur); continue;
    }
    if (cur?.dir?.size) continue;
    if (!cur) { orphan++; continue; }
    if (m.tag === 'screen') cur[m.mime === TEXT ? 'texts' : 'screens'].push({ at: m.at, end: m.at + SCREEN_HEAD + m.len, ds: m.ds, unit: m.unit, len: m.len, meta: m.meta });
    else cur[m.tag === TAG_NMEA ? 'nmea' : 'audio'].push(m.at);
  }
  const hash = options.hash || (async () => null);
  let done = 0, until = 0, nextReader;
  await mapLimit(periods, PERIODS_AT_ONCE, async (p, i) => {
    // mapLimit starts periods in order. Capture the reader before yielding.
    // At most four 2 MiB windows can be live. Very long periods fall back
    // to reading only their indicated sections.
    if (p.at >= until) {
      const limit = p.at + 2 * 1024 * 1024;
      until = size <= limit ? size : p.at;
      if (until === p.at) {
        for (let j = i + 1; j < periods.length && periods[j].at <= limit; j++) until = periods[j].at;
      }
      nextReader = sectionReader(file, p.at, until);
    }
    const hi = periods[i + 1]?.at ?? size, last = i + 1 === periods.length;
    let read = nextReader;
    if (p.dir?.size) {
      const end = p.at + p.dir.size, bytes = new Uint8Array(await read(p.at, end));
      if (bytes.length !== p.dir.size) throw coreError('vee.read', { path: e.path });
      const d = Dir.sections(bytes, p.at, p.dir, screenHeadAt);
      p.layout = { end, crcChecked: d.crcChecked, crcFailed: d.crcFailed };
      p.badSections = d.bad; p.unread = d.unread;
      p.screens = d.screens; p.texts = d.texts; p.nmea = d.nmea; p.audio = d.audio;
      // Reuse the bounded buffer for exact-slice parsing and SHA-256.
      read = async (a, z) => bytes.buffer.slice(a - p.at, z - p.at);
      for (const [kind, parse] of [['network', parseNetwork], ['diagnostic', parseDiagnostics]]) {
        const s = d[kind];
        if (!s) continue;
        const buf = await read(s.at, s.end);
        let rows;
        try { rows = parse(new Uint8Array(buf), 0); }
        catch (err) {
          if (!err.i18nKey?.startsWith('core.vee.')) throw err;
          p.badSections++; p.unread.unknown += s.end - s.at; p.unread.places++; continue;
        }
        p[kind] = { ...s, records: rows.length, ...(kind === 'network' ? { skipped: rows.skipped } : {}), sha256: await hash(buf) };
      }
    }
    p.t = periodTime(new Uint8Array(await read(p.at, p.at + PERIOD_HEAD)));
    // 每種區段依序試各候選：第一個整段解得通的就用；都只解得一部分就用第一個（只讀到損壞處，計數）；都不行就計為損壞。
    for (const kind of ['nmea', 'audio']) {
      const cands = p[kind];
      let best = null;
      for (const at of cands) {
        const head = new Uint8Array(await read(at, at + 16)), end = at + (kind === 'nmea' ? NMEA_HEAD : AUDIO_HEAD) + u32(head, 12);
        if (end > (p.layout?.end ?? hi)) continue;
        const buf = await read(at, end), b = new Uint8Array(buf);
        let s;
        try {
          if (kind === 'nmea') { const r = parseNmeaSection(b); s = { at, end, records: r.length, inversions: r.inversions, broken: r.broken }; }
          else {
            const r = parseAudioSection(b);
            s = { at, end, frames: r.frames, firstDs: r.firstDs, ids: r.ids, frameSize: r.frameSize, rate: r.rate, spf: r.samples_per_frame, broken: r.broken, records: r.records.length };
          }
        } catch (err) { if (!err.i18nKey?.startsWith('core.vee.')) throw err; continue; }
        if (!best || best.broken && !s.broken) { s.sha256 = await hash(buf); best = s; }
        if (!best.broken) break;
      }
      p[kind] = best;
      if (cands.length && !best) {
        p.badSections = (p.badSections || 0) + 1;
        if (p.layout) {
          const head = new Uint8Array(await read(cands[0], cands[0] + 16));
          p.unread.unknown += (kind === 'nmea' ? NMEA_HEAD : AUDIO_HEAD) + u32(head, 12);
          p.unread.places++;
        }
      }
    }
    // 畫面與文字記錄整筆讀出來核對（頭、標記、圖），不合的不用，計為損壞的區段。
    for (const [kind, parse] of [['screens', parseScreen], ['texts', parseText]]) {
      const kept = [];
      for (const s of p[kind]) {
        const buf = s.end <= (p.layout?.end ?? hi) ? await read(s.at, s.end) : null;
        try { if (!buf) throw coreError('vdr.screenFormat', { path: e.path, position: s.at }); parsed.set(s, parse(new Uint8Array(buf), e.path, p.t + s.ds * 100)); }
        catch (err) {
          if (err.i18nKey !== 'core.vdr.screenFormat') throw err;
          p.badSections = (p.badSections || 0) + 1;
          if (p.layout) { p.unread.unknown += s.end - s.at; p.unread.places++; }
          continue;
        }
        s.sha256 = await hash(buf); kept.push(s);
      }
      p[kind] = kept;
    }
    if (p.layout) {
      const u = p.unread, parts = [...p.screens, ...p.texts, p.nmea, p.audio, p.network, p.diagnostic].filter(Boolean);
      u.known = p.dir.size - Dir.SECTOR - parts.reduce((n, s) => n + s.end - s.at, 0) - u.padding - u.unknown;
      if (last) u.outside = hi - p.layout.end;
      else if (hi > p.layout.end) { u.unknown += hi - p.layout.end; u.places++; }
      onProgress?.(chunks + Math.round(++done / periods.length * chunks), chunks * 2);
      return;
    }
    // 無可用目錄時，按內層標記推算各段之間沒讀的部分。
    const spans = [...p.screens, ...p.texts, p.nmea, p.audio].filter(Boolean).map(s => [s.at, s.end]).sort((x, y) => x[0] - y[0]);
    const headEnd = Math.min(p.at + PERIOD_HEAD_LEN, spans.length ? spans[0][0] : hi, hi);
    const unread = { padding: 0, known: Math.max(0, headEnd - p.at - PERIOD_HEAD), unknown: 0, places: 0, outside: 0 };
    let pos = Math.max(headEnd, p.at + PERIOD_HEAD);
    for (const [a, z] of [...spans, [hi, hi]]) {
      if (a > pos) {
        if (a - pos > MAX_GAP_READ) { if (last && a === hi) unread.outside += a - pos; else { unread.unknown += a - pos; unread.places++; } }
        else { const r = sortGap(new Uint8Array(await read(pos, a)), last && a === hi); for (const k in unread) unread[k] += r[k]; }
      }
      pos = Math.max(pos, z);
    }
    p.unread = unread;
    onProgress?.(chunks + Math.round(++done / periods.length * chunks), chunks * 2);
  });
  const trailer = await Dir.readTrailer(file, size, periods, hash);
  return { format: INDEX_FORMAT, size, trailer, periods: periods.map(p => ({ at: p.at, t: p.t, nmea: p.nmea, audio: p.audio, screens: p.screens, texts: p.texts,
    ...(p.layout ? { layout: p.layout, network: p.network || null, diagnostic: p.diagnostic || null } : {}),
    ...(p.dir?.error ? { directoryError: p.dir.error } : {}),
    badSections: p.badSections || 0, unread: p.unread })),
    markers: [markers.length, orphan] };
}

async function indexEntries(entries, onProgress, options = {}, { mapLimit }) {
  const vees = entries.filter(e => isVeePath(e.path));
  if (vees.length > 1) throw coreError('vdr.multipleRoots');
  const e = vees[0], skipped = entries.filter(x => x !== e).map(x => x.path);
  if (!e.file?.slice) throw coreError('vee.read', { path: e.path });
  const size = e.size ?? e.file.size, k = options.known && typeof options.known.get === 'function' ? options.known.get(e.path) : null;
  const reused = validKnown(k, size);
  // What the pictures say about themselves goes on to loading, which then need not read them again. It is no part of the kept index.
  const parsed = new Map(), index = reused ? k.vee : await readIndex(e, onProgress, options, mapLimit, parsed);
  // 時段時間不合理（離全檔中位數超過 MAX_DAYS_FROM_MEDIAN 天，或缺）的整段不用。
  const times = index.periods.map(p => p.t).filter(Number.isFinite).sort((a, b) => a - b), median = times[times.length >> 1];
  const follows = (t, earlier) => t > earlier && t - earlier <= PERIOD_S * 1000 * 1.5;
  // 時段頭的 CRC 不符時，時間可能也壞了：和檔案裡前一段或後一段接得上，或落在兩者之間，才用。
  const placed = (p, i, all) => {
    const before = all[i - 1]?.t, after = all[i + 1]?.t;
    return p.directoryError !== 'crc' || all.length === 1 || follows(p.t, before) || follows(after, p.t) || before < p.t && p.t < after;
  };
  const ok = index.periods.filter((p, i, all) => Number.isFinite(p.t) && Math.abs(p.t - median) <= MAX_DAYS_FROM_MEDIAN * 86400000 && placed(p, i, all)).sort((a, b) => a.t - b.t || a.at - b.at);
  const badPeriods = index.periods.length - ok.length;
  const audio = {}, channelInfo = {}, alignment = {}, logs = [], screens = [], screenTexts = [], veeDiagnostics = [];
  const tag = (kind, at) => e.path + '#' + kind + '@' + at;
  const veeSettings = Object.entries(index.trailer?.files || {}).map(([kind, s]) => ({
    kind, path: tag(kind, s.at), file: e.file.slice(s.at, s.end), size: s.end - s.at, sha256: s.sha256
  }));
  // 前一時段看檔案裡的順序（檔案的第一段才看時間），時間也要接得上：時鐘被調回之後，依時間排在前面的是另一段。
  const before = new Map([...ok].sort((a, b) => a.at - b.at).map((p, i, all) => [p, all[i - 1]])), logOf = new Map();
  for (const [i, p] of ok.entries()) {
    const was = before.get(p) || ok[i - 1];
    if (p.nmea) {
      const prevLog = logOf.get(was), l = { name: nameOf(e.path), path: tag('nmea', p.nmea.at), file: e.file.slice(p.nmea.at, p.nmea.end), size: p.nmea.end - p.nmea.at,
        sha256: p.nmea.sha256, start: p.t, format: 'vee', endOfRun: true,
        prev: prevLog && !prevLog.broken && (was.layout?.end == null || was.layout.end === p.at) && follows(p.t, was.t) ? prevLog : null, broken: p.nmea.broken };
      if (l.prev) l.prev.endOfRun = false;
      logs.push(l); logOf.set(p, l);
    }
    for (const kind of ['network', 'diagnostic']) {
      const part = p[kind];
      if (!part?.records && !part?.skipped) continue;
      const f = { name: nameOf(e.path), path: tag(kind, part.at), file: e.file.slice(part.at, part.end),
        size: part.end - part.at, sha256: part.sha256, start: p.t, format: 'vee', member: kind, prev: null };
      if (kind === 'network') logs.push(f);
      else veeDiagnostics.push(f);
    }
    // One Blob for all channels of the section, so that stream.js reads it once for all of them.
    const section = p.audio && e.file.slice(p.audio.at, p.audio.end);
    if (p.audio) for (const id of p.audio.ids) {
      const ch = 'A' + (id + 1), a = p.audio, samples = a.frames * a.spf;
      (audio[ch] ||= []).push({ name: nameOf(e.path), path: tag('audio', a.at) + ':' + ch, file: section, size: a.end - a.at,
        sha256: a.sha256, codec: 'mp3', rate: a.rate, samples, duration: samples / a.rate, frames: a.frames, frameSize: a.frameSize,
        channelId: id, period: p.t, at: p.at, after: was?.at, stamp: p.t + a.firstDs * 100, nameT: p.t + a.firstDs * 100, start: p.t + a.firstDs * 100, broken: a.broken,
        vee: { section_offset: a.at, period_start_utc: new Date(p.t).toISOString(), first_record_ds: a.firstDs, records: a.records } });
    }
    for (const s of p.screens) screens.push({ path: tag('screen', s.at), file: e.file.slice(s.at, s.end), size: s.end - s.at, sha256: s.sha256,
      unit: 'S' + (s.unit + 1), start: p.t + s.ds * 100, vee: true, frame: parsed.get(s) });
    for (const s of p.texts) screenTexts.push({ path: tag('text', s.at), file: e.file.slice(s.at, s.end), size: s.end - s.at, sha256: s.sha256,
      start: p.t + s.ds * 100 });
  }
  for (const ch of Object.keys(audio).sort()) {
    const arr = audio[ch].sort((a, b) => a.stamp - b.stamp);
    if (arr.some(f => f.rate !== arr[0].rate)) throw coreError('dm100.mixedRate', { channel: ch });
    alignment[ch] = layoutChannel(arr, arr[0].rate);
    // 解碼接續（位元庫、重疊相加）只看前一時段是否緊接且完整，和排列分段無關：錄音機寫的是一條連續的串流。
    const byPlace = new Map(arr.map(f => [f.at, f]));
    for (const f of arr) { const p = byPlace.get(f.after); f.prev = p && !p.broken && follows(f.period, p.period) ? p : null; }
    channelInfo[ch] = { kind: 'Audio', number: +ch.slice(1) };
  }
  const brokenAudio = ok.filter(p => p.audio?.broken).length, brokenNmea = ok.filter(p => p.nmea?.broken).length;
  const units = [...new Set(screens.map(s => s.unit))].sort();
  // 沒讀的部分（bytes）：第一個時段之前與最後一個時段的檔尾算 outside_periods；read 是其餘（已讀的段落）。
  const total = (k) => index.periods.reduce((n, p) => n + p.unread[k], 0);
  const unread = { period_head_rest_and_known_blocks: total('known'), padding: total('padding'),
    outside_periods: (index.periods[0]?.at ?? size) + total('outside'),
    unrecognized: total('unknown'), unrecognized_places: total('places') };
  unread.read = size - unread.period_head_rest_and_known_blocks - unread.padding - unread.outside_periods - unread.unrecognized;
  const sum = (field, key) => index.periods.reduce((n, p) => n + (p[field]?.[key] || 0), 0);
  const directories = index.periods.filter(p => p.layout).length, invalid = index.periods.filter(p => p.directoryError).length;
  const structure = directories || invalid ? { directories, invalid_directories: invalid,
    crc_checked: sum('layout', 'crcChecked'), crc_failed: sum('layout', 'crcFailed'),
    serial_records: sum('nmea', 'records'), serial_inversions: sum('nmea', 'inversions'),
    network_sentences: sum('network', 'records'), diagnostics: sum('diagnostic', 'records'),
    ...(index.trailer ? { trailer: index.trailer.info } : {}) } : null;
  return { audio, logs, screens, screenTexts, veeDiagnostics, veeSettings, unsupportedLogs: [], skipped, reused: reused ? 1 : 0, channelInfo,
    veeFiles: [{ path: e.path, info: index }],
    vee: { file: e.path, bytes: size, periods: index.periods.length, periods_used: ok.length, bad_periods: badPeriods,
      bad_sections: ok.reduce((n, p) => n + (p.badSections || 0), 0), broken_audio_sections: brokenAudio, broken_nmea_sections: brokenNmea,
      without_audio: ok.filter(p => !p.audio).length, without_nmea: ok.filter(p => !p.nmea).length,
      channels: Object.keys(audio).sort(), screens: screens.length, screen_units: units, alignment, reused_index: reused, unread,
      ...(structure ? { structure } : {}),
      audio_format: ok.find(p => p.audio) ? { codec: 'MPEG-2 Layer III', sample_rate: ok.find(p => p.audio).audio.rate, frame_bytes: ok.find(p => p.audio).audio.frameSize } : null } };
}

const api = { isVeePath, isRecordPath: isVeePath, scanChunk, sortGap, MAX_BLOCK, BLOCK_GAP, parseAudioSection, channelFrames, parseNmeaSection, parseLog,
  parseDiagnostics, verifiedBytes, readLog, readInventory, nameChannels: Dir.nameChannels, parseScreen, parseText, chartsAt, screenImage, layoutChannel, indexEntries, MAX_SPREAD_S };
root.VDRVee = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
