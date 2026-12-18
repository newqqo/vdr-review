// Danelec VDR 的下載檔（.vee，VDR Explorer 讀取的單一檔）。格式依實例推定，不是原廠文件；不符就停止或略過該段並計數，不猜測。
// 整檔是一連串區段，每段以 4 bytes 標記開頭（小端 0x4AFC01xy；兩份實例相同），每 15 秒一個「時段」：
//   時段頭（標記 F0 4D FC 4A 接 00 30 FC 4A，實例 1028 bytes）：+24 起 u32 Unix 秒、u32 微秒＝時段開始的 VDR 系統時間（+32 起另一組時間多半晚 45 秒，不用）。
//     其後是該時段的畫面，每張一個 32 bytes 頭（u16 時段內 0.1 秒、u16 36、u32 含填充的長度、u32 畫面編號、u32 類型、u32 0、u32 頭後長度、
//     u32 標記長度、u32 結尾），分兩種：
//       不附標記：類型 13、標記長度 0、結尾 FF FF FF FF，頭後直接是 PNG（實例 1360×1024、8 位元調色盤；一份 2 個畫面、一份 3 個）。
//       附標記：類型 3（JPEG）或 13（PNG）、結尾 0，頭後先是 VDRI/1.0 文字標記（JSON：Source、Location、Active、Time、Time-ms 等，
//       以 "} 加換行結尾），再接圖；頭後長度＝標記長度＋圖長。實例的 ECDIS 畫面都是這種；三份實例中一份的畫面全是這種。
//       Time 和錄音、NMEA 同一個 VDR 系統時鐘；畫面常寫進下一個時段，所以可能比「時段開始＋0.1 秒」早到 15 秒。
//       類型 16 的記錄同樣附標記（Source 指出是哪台 ECDIS），內容是文字：使用中海圖（identifier=VDRI、chart.chart<i>、.edition、.update，
//       有的另有 issuer、comment），實例約每 10 分鐘與換圖時各寫一筆；雷達也有這種記錄，但沒有海圖。
//       每張畫面取同一 Source、畫面時間當下或之前最近的一筆。
//   NMEA 段（標記 0x6F）：24 bytes 頭（+12 u32 內容長度、+16 u32 0、+20 u32 筆數），每筆 u8 輸入、u8 本筆長度（含 4 bytes 頭）、u16 時段內 0.1 秒
//     （0–149，遞增），其後是該輸入收到的原始位元組；同一輸入的句子可能跨筆、跨時段接續。
//   錄音段（標記 0x4F）：20 bytes 頭（+4、+8 u32 0，+12 u32 內容長度，+16 u32 5），每筆 21 bytes 頭（u32、u16 時段內 0.1 秒、u16 21、u32 內容長度、u8 聲道數、
//     3 bytes 聲道編號（每聲道 4 位元，低位在先）、u8、u32 時間（0.01 秒，自由計數，不是日期））加 聲道數×9 個 MPEG-2 Layer III 音框
//     （實例 16 kHz 單聲道 24 kbit/s，每框 108 bytes、576 樣本），音框依聲道輪流排列（第 j 框屬第 j mod 聲道數 個）。一筆約 0.324 秒，
//     每時段約 46 筆。各聲道是一條連續的串流切成時段。
//   時段頭實例長 1028 bytes，只用前 48 bytes。畫面記錄之後補 0。另有三種區塊不讀，各以 8 bytes 標記開頭（實例每時段各一個）：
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
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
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
// 已存索引的格式：舊格式沒有附標記的畫面或沒讀部分的計數，不沿用。
const INDEX_FORMAT = 4;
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
const READ_CONCURRENCY = 4;

const u16 = (b, o) => b[o] | b[o + 1] << 8;
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return s; };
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
function scanChunk(b, base, limit, out) {
  for (let i = b.indexOf(0x4a, 3); i >= 0 && i - 3 < limit; i = b.indexOf(0x4a, i + 1)) {
    if (b[i - 1] !== 0xfc) continue;
    const o = i - 3;
    if (o + 24 > b.length) continue;
    if (b[o + 1] === 0x01 && (b[o] === TAG_NMEA || b[o] === TAG_AUDIO)) { if (sectionHeadOk(b, o, b[o])) out.push({ at: base + o, tag: b[o] }); }
    else if (periodHeadOk(b, o)) out.push({ at: base + o, tag: 'period' });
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

// NMEA 段：每筆 u8 輸入、u8 長度、u16 時段內 0.1 秒（不遞減）。不合的筆之後不讀（計數）。
function parseNmeaSection(b, path = '') {
  if (b.length < NMEA_HEAD || !sectionHeadOk(b, 0, TAG_NMEA) || u32(b, 12) !== b.length - NMEA_HEAD) throw coreError('vee.nmea', { path });
  const out = [];
  let o = NMEA_HEAD, last = 0, broken = false;
  while (o + 4 <= b.length) {
    const port = b[o], len = b[o + 1], ds = u16(b, o + 2);
    if (len < 4 || o + len > b.length || ds > 149 || ds < last) { broken = true; break; }
    out.push({ port, ds, bytes: b.subarray(o + 4, o + len) });
    last = ds; o += len;
  }
  out.declared = u32(b, 20); out.broken = broken || o !== b.length || out.length !== out.declared;
  return out;
}
// 一個時段的 NMEA：句子以 CR LF 結尾；跨筆的句子用結尾那一筆的時間；跨時段的開頭取自前一時段（prev，同樣核對過雜湊的位元組）。
// 接不上開頭的殘句（沒有 prev 時各輸入的第一行）不合句子格式，和其他看不懂的行一樣略過並計數。
function parseLog(bytes, start, path = '', prev = null) {
  const carry = new Map(), out = [];
  let skipped = 0;
  if (prev) {
    for (const r of parseNmeaSection(prev, path)) carry.set(r.port, (carry.get(r.port) || '') + latin1(r.bytes));
    for (const [port, text] of carry) { const i = text.lastIndexOf('\n'); carry.set(port, i >= 0 ? text.slice(i + 1) : text.length < 200 ? text : ''); }
  }
  const recs = parseNmeaSection(bytes, path);
  for (const r of recs) {
    const lines = ((carry.get(r.port) || '') + latin1(r.bytes)).split('\n');
    carry.set(r.port, lines.pop());
    for (const raw of lines) {
      const line = raw.replace(/\r$/, '');
      if (!line) continue;
      if (!/^[$!][^\x00-\x1f\x7f]{5,}$/.test(line)) { skipped++; continue; }
      out.push({ t: start + r.ds * 100, port: 'c' + r.port, s: line });
    }
  }
  out.skipped = skipped + (recs.broken ? 1 : 0);
  out.broken = recs.broken;
  out.path = path;
  out.blocks = recs.length;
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
  const clock = markClock(mark, time);
  return { recv: time, at: clock ?? time, unit: 'S' + (h.unit + 1), source: markText(mark.Source),
    charts: furuno.chartList(latin1(bytes.subarray(SCREEN_HEAD + h.meta))) };
}
// 每張畫面取同一 Source、在畫面時間當下或之前最近的一筆海圖記錄（約每 10 分鐘與換圖時寫，之前最近那筆就是當時的海圖）。
function chartsAt(records, source, time) {
  let best = null;
  for (const r of records) if (r.charts && r.source === source && r.at <= time && (!best || r.at >= best.at)) best = r;
  return best ? best.charts : [];
}
async function screenImage(frame, digest) {
  const buffer = await frame.file.arrayBuffer();
  if ((await digest(buffer)) !== frame.sha256) throw coreError('stream.hashMismatch', { path: frame.path });
  const bytes = new Uint8Array(buffer), r = parseScreen(bytes, frame.path, frame.recv);
  if (r.image.length !== frame.image.length) throw coreError('stream.indexMismatch');
  return new Blob([bytes.subarray(r.image.offset, r.image.offset + r.image.length)], { type: r.mime });
}

// 各聲道依樣本數首尾相接；與時段時間的偏差超過 MAX_SPREAD_S、或前一段有損壞的筆就另起一段。整段平移到偏差的中間。
function layoutChannel(files, rate) {
  const alignment = typeof module !== 'undefined' && module.exports ? require('./alignment.js') : root.VDRAlignment;
  const runs = alignment.runs(files, rate, 'stamp', MAX_SPREAD_S, true);
  const bounds = (r) => { let cum = 0; return r.map(f => { const b = cum - (f.stamp - r[0].stamp) * rate / 1000; cum += f.samples; return b; }); };
  return runs.map(r => {
    const b = bounds(r), lo = Math.min(...b), hi = Math.max(...b), pos = -(lo + hi) / 2;
    let cum = 0;
    r.forEach((f) => { f.start = r[0].stamp + (pos + cum) * 1000 / rate; cum += f.samples; });
    return { first_period_utc: new Date(r[0].period).toISOString(), periods: r.length, offset_s: +(pos / rate).toFixed(4), max_off_s: +((hi - lo) / 2 / rate).toFixed(4) };
  });
}

function mapLimit(items, limit, fn, onDone) {
  const out = new Array(items.length);
  let next = 0, done = 0, failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (error) { failed = true; throw error; }
      onDone?.(++done, items.length);
    }
  };
  return Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker)).then(() => out);
}
const HEX64 = /^[0-9a-f]{64}$/;
// 保留的索引：只在每個欄位都合理時沿用（建索引的結果，不含任何內容）。
function validKnown(v, size) {
  const x = v?.vee;
  if (!x || x.format !== INDEX_FORMAT || x.size !== size || !Array.isArray(x.periods) || !Array.isArray(x.markers)) return false;
  const span = (a, z) => Number.isSafeInteger(a) && Number.isSafeInteger(z) && a >= 0 && z > a && z <= size;
  const count = (v) => Number.isSafeInteger(v) && v >= 0 && v <= size;
  return x.periods.every(p => (p.t === null || Number.isFinite(p.t)) && span(p.at, p.at + PERIOD_HEAD) && Number.isInteger(p.badSections)
    && p.unread && ['padding', 'known', 'unknown', 'places', 'outside'].every(k => count(p.unread[k]))
    && (p.nmea == null || span(p.nmea.at, p.nmea.end) && HEX64.test(p.nmea.sha256))
    && (p.audio == null || span(p.audio.at, p.audio.end) && HEX64.test(p.audio.sha256) && Number.isSafeInteger(p.audio.frames) && p.audio.frames > 0
      && Number.isInteger(p.audio.firstDs) && Array.isArray(p.audio.ids) && Number.isInteger(p.audio.frameSize) && Number.isInteger(p.audio.rate) && Number.isInteger(p.audio.spf))
    && ['screens', 'texts'].every(kind => Array.isArray(p[kind]) && p[kind].every(s => span(s.at, s.end) && HEX64.test(s.sha256) && Number.isInteger(s.ds)
      && Number.isInteger(s.unit) && Number.isInteger(s.len) && Number.isInteger(s.meta) && s.meta >= 0 && s.meta < s.len && s.end === s.at + SCREEN_HEAD + s.len)));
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

async function readIndex(e, onProgress, options) {
  const file = e.file, size = e.size ?? file.size, markers = [];
  const chunks = Math.ceil(size / CHUNK);
  for (let k = 0; k < chunks; k++) {
    const a = k * CHUNK, b = await sliceBytes(file, a, Math.min(size, a + CHUNK + 64));
    scanChunk(b, a, Math.min(CHUNK, size - a), markers);
    onProgress?.(k + 1, chunks * 2);
  }
  markers.sort((x, y) => x.at - y.at);
  // 依標記分時段：時段頭之後到下一個時段頭之前的 NMEA、錄音段與畫面屬於該時段。
  const periods = [];
  let cur = null, orphan = 0;
  for (const m of markers) {
    if (m.tag === 'period') { cur = { at: m.at, nmea: [], audio: [], screens: [], texts: [] }; periods.push(cur); continue; }
    if (!cur) { orphan++; continue; }
    if (m.tag === 'screen') cur[m.mime === TEXT ? 'texts' : 'screens'].push({ at: m.at, end: m.at + SCREEN_HEAD + m.len, ds: m.ds, unit: m.unit, len: m.len, meta: m.meta });
    else cur[m.tag === TAG_NMEA ? 'nmea' : 'audio'].push(m.at);
  }
  const hash = options.hash || (async () => null);
  let done = 0, until = 0, nextReader;
  await mapLimit(periods, READ_CONCURRENCY, async (p, i) => {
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
    const read = nextReader;
    p.t = periodTime(new Uint8Array(await read(p.at, p.at + PERIOD_HEAD)));
    // 每種區段依序試各候選：第一個整段解得通的就用；都只解得一部分就用第一個（只讀到損壞處，計數）；都不行就計為損壞。
    for (const kind of ['nmea', 'audio']) {
      const cands = p[kind];
      let best = null;
      for (const at of cands) {
        const head = new Uint8Array(await read(at, at + 16)), end = at + (kind === 'nmea' ? NMEA_HEAD : AUDIO_HEAD) + u32(head, 12);
        if (end > size) continue;
        const buf = await read(at, end), b = new Uint8Array(buf);
        let s;
        try {
          if (kind === 'nmea') { const r = parseNmeaSection(b); s = { at, end, records: r.length, broken: r.broken }; }
          else {
            const r = parseAudioSection(b);
            s = { at, end, frames: r.frames, firstDs: r.firstDs, ids: r.ids, frameSize: r.frameSize, rate: r.rate, spf: r.samples_per_frame, broken: r.broken, records: r.records.length };
          }
        } catch (err) { if (!err.i18nKey?.startsWith('core.vee.')) throw err; continue; }
        if (!best || best.broken && !s.broken) { s.sha256 = await hash(buf); best = s; }
        if (!best.broken) break;
      }
      p[kind] = best;
      if (cands.length && !best) p.badSections = (p.badSections || 0) + 1;
    }
    // 畫面與文字記錄整筆讀出來核對（頭、標記、圖），不合的不用，計為損壞的區段。
    for (const [kind, parse] of [['screens', parseScreen], ['texts', parseText]]) {
      const kept = [];
      for (const s of p[kind]) {
        const buf = s.end <= size ? await read(s.at, s.end) : null;
        try { if (!buf) throw coreError('vdr.screenFormat', { path: e.path, position: s.at }); parse(new Uint8Array(buf), e.path, null); }
        catch (err) { if (err.i18nKey !== 'core.vdr.screenFormat') throw err; p.badSections = (p.badSections || 0) + 1; continue; }
        s.sha256 = await hash(buf); kept.push(s);
      }
      p[kind] = kept;
    }
    // 沒讀的部分：時段頭其餘（實例 1028 bytes 中 48 以後）算已知區塊，各段之間的位元組交給 sortGap 分類。
    const hi = i + 1 < periods.length ? periods[i + 1].at : size, last = i + 1 === periods.length;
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
  return { format: INDEX_FORMAT, size, periods: periods.map(p => ({ at: p.at, t: p.t, nmea: p.nmea, audio: p.audio, screens: p.screens, texts: p.texts,
    badSections: p.badSections || 0, unread: p.unread })),
    markers: [markers.length, orphan] };
}

async function indexEntries(entries, onProgress, options = {}) {
  const vees = entries.filter(e => isVeePath(e.path));
  if (vees.length > 1) throw coreError('vdr.multipleRoots');
  const e = vees[0], skipped = entries.filter(x => x !== e).map(x => x.path);
  if (!e.file?.slice) throw coreError('vee.read', { path: e.path });
  const size = e.size ?? e.file.size, k = options.known && typeof options.known.get === 'function' ? options.known.get(e.path) : null;
  const reused = validKnown(k, size);
  const index = reused ? k.vee : await readIndex(e, onProgress, options);
  // 時段時間不合理（離全檔中位數超過 MAX_DAYS_FROM_MEDIAN 天，或缺）的整段不用。
  const times = index.periods.map(p => p.t).filter(Number.isFinite).sort((a, b) => a - b), median = times[times.length >> 1];
  const ok = index.periods.filter(p => Number.isFinite(p.t) && Math.abs(p.t - median) <= MAX_DAYS_FROM_MEDIAN * 86400000).sort((a, b) => a.t - b.t || a.at - b.at);
  const badPeriods = index.periods.length - ok.length;
  const audio = {}, channelInfo = {}, alignment = {}, logs = [], screens = [], screenTexts = [];
  const tag = (kind, at) => e.path + '#' + kind + '@' + at;
  let prevLog = null;
  for (const p of ok) {
    if (p.nmea) {
      const l = { name: nameOf(e.path), path: tag('nmea', p.nmea.at), file: e.file.slice(p.nmea.at, p.nmea.end), size: p.nmea.end - p.nmea.at,
        sha256: p.nmea.sha256, start: p.t, format: 'vee', prev: prevLog && p.t - prevLog.start <= PERIOD_S * 1000 * 1.5 ? prevLog : null };
      logs.push(l); prevLog = l;
    } else prevLog = null;
    if (p.audio) for (const id of p.audio.ids) {
      const ch = 'A' + (id + 1), a = p.audio, samples = a.frames * a.spf;
      (audio[ch] ||= []).push({ name: nameOf(e.path), path: tag('audio', a.at) + ':' + ch, file: e.file.slice(a.at, a.end), size: a.end - a.at,
        sha256: a.sha256, codec: 'mp3', rate: a.rate, samples, duration: samples / a.rate, frames: a.frames, frameSize: a.frameSize,
        channelId: id, period: p.t, stamp: p.t + a.firstDs * 100, nameT: p.t + a.firstDs * 100, start: p.t + a.firstDs * 100, broken: a.broken,
        vee: { section_offset: a.at, period_start_utc: new Date(p.t).toISOString(), first_record_ds: a.firstDs, records: a.records } });
    }
    for (const s of p.screens) screens.push({ path: tag('screen', s.at), file: e.file.slice(s.at, s.end), size: s.end - s.at, sha256: s.sha256,
      unit: 'S' + (s.unit + 1), start: p.t + s.ds * 100, vee: true });
    for (const s of p.texts) screenTexts.push({ path: tag('text', s.at), file: e.file.slice(s.at, s.end), size: s.end - s.at, sha256: s.sha256,
      start: p.t + s.ds * 100 });
  }
  for (const ch of Object.keys(audio).sort()) {
    const arr = audio[ch].sort((a, b) => a.stamp - b.stamp);
    if (arr.some(f => f.rate !== arr[0].rate)) throw coreError('dm100.mixedRate', { channel: ch });
    alignment[ch] = layoutChannel(arr, arr[0].rate);
    // 解碼接續（位元庫、重疊相加）只看前一時段是否緊接且完整，和排列分段無關：錄音機寫的是一條連續的串流。
    arr.forEach((f, i) => { const p = arr[i - 1]; f.prev = p && !p.broken && f.period - p.period <= PERIOD_S * 1000 * 1.5 ? p : null; });
    channelInfo[ch] = { kind: 'Audio', number: +ch.slice(1) };
  }
  const brokenAudio = ok.filter(p => p.audio?.broken).length, brokenNmea = ok.filter(p => p.nmea?.broken).length;
  const units = [...new Set(screens.map(s => s.unit))].sort();
  // 沒讀的部分（bytes）：第一個時段之前與最後一個時段的檔尾算 outside_periods；read 是其餘（已讀的段落）。
  const total = (k) => index.periods.reduce((n, p) => n + p.unread[k], 0);
  const unread = { period_head_rest_and_known_blocks: total('known'), padding: total('padding'),
    outside_periods: (index.periods.length ? Math.min(...index.periods.map(p => p.at)) : size) + total('outside'),
    unrecognized: total('unknown'), unrecognized_places: total('places') };
  unread.read = size - unread.period_head_rest_and_known_blocks - unread.padding - unread.outside_periods - unread.unrecognized;
  return { audio, logs, screens, screenTexts, unsupportedLogs: [], skipped, reused: reused ? 1 : 0, channelInfo,
    veeFiles: [{ path: e.path, info: index }],
    vee: { file: e.path, bytes: size, periods: index.periods.length, periods_used: ok.length, bad_periods: badPeriods,
      bad_sections: ok.reduce((n, p) => n + (p.badSections || 0), 0), broken_audio_sections: brokenAudio, broken_nmea_sections: brokenNmea,
      without_audio: ok.filter(p => !p.audio).length, without_nmea: ok.filter(p => !p.nmea).length,
      channels: Object.keys(audio).sort(), screens: screens.length, screen_units: units, alignment, reused_index: reused, unread,
      audio_format: ok.find(p => p.audio) ? { codec: 'MPEG-2 Layer III', sample_rate: ok.find(p => p.audio).audio.rate, frame_bytes: ok.find(p => p.audio).audio.frameSize } : null } };
}

const api = { isVeePath, isRecordPath: isVeePath, scanChunk, sortGap, MAX_BLOCK, BLOCK_GAP, periodTime, parseAudioSection, channelFrames, parseNmeaSection, parseLog,
  parseScreen, parseText, chartsAt, screenImage, layoutChannel, indexEntries, MAX_SPREAD_S, FRAMES_PER_CHANNEL };
root.VDRVee = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
