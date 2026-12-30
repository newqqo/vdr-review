// HLD-B（Highlander HLD-B2 VDR／HLD-S2 S-VDR）的匯出資料夾。依已觀察的 3 份實例與原廠回放軟體手冊實作；
// 格式不符就停止，不猜測，也不代表各機型、各版本都已實機驗證。
// 結構：每小時一個資料夾（年月日時），裡面每 5 分鐘一組檔，檔名＝產生時間（年月日時分秒，UTC，到秒）：
//   …_n.ogg：聲道 n（1–4；手冊稱 Audio 1–4，是 4 個混音器的輸出），每檔是完整獨立的 Ogg Vorbis（實例為單聲道 22.05 kHz）。
//   ….dat：NMEA 文字，每行「分:秒.百分秒;S<串口>;句子」，時與日取自檔名（實例中與 ZDA 的 UTC 相差 0.5 秒內）。
//   …_n.hlv：畫面 n，H.264（profile_idc 144，已自標準移除的舊 High 4:4:4；實例 1280×1024、每檔 15–20 張），瀏覽器與 FFmpeg 都無法解碼，
//   由 h264.js 在背景解碼（hlv_worker.js）；結構見 parseHlv。….ini：設定；只讀 [Audio] 的 Line 名稱、[Serials] 的串口名稱
//   與 [Channel-N] 的感測器表，其他區段（含船名、IMO、MMSI 等識別資料）不讀。digest.txt：同資料夾各檔的 MD5（md5sum 格式）。
// 錄音時間：檔名只到秒，且是 VDR 系統時鐘（NMEA 每行的時間也是；系統時鐘會依 GPS 校正，音效卡的取樣時鐘不跟著校正）。
// 實例中相鄰兩檔的檔名差和前一檔長度相差 ±1.1 秒內，時鐘校正時可達數秒。所以同一聲道相鄰的檔依樣本數首尾相接
// （錄音不留人為的空白或重疊），再整段平移到各切點和自己檔名那一秒的中間相差最小；相差會超過 1 秒時從那個檔斷開另起一段。
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const coreError = (key, params) => I18N.error('core.' + key, params);
const furuno = () => root.VDRFuruno || (typeof module !== 'undefined' && module.exports ? require('./furuno.js') : null);

const HOUR_RE = /^\d{10}$/;
const STAMP = '(\\d{4})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(\\d{2})';
const OGG_RE = new RegExp('^' + STAMP + '_([1-4])\\.ogg$', 'i');
const DAT_RE = new RegExp('^' + STAMP + '\\.dat$', 'i');
const HLV_RE = new RegExp('^' + STAMP + '_([1-4])\\.hlv$', 'i');
const INI_RE = new RegExp('^' + STAMP + '\\.ini$', 'i');
const LINE_RE = /^(\d{2}):(\d{2}(?:\.\d{1,3})?);S(\d{1,3});(.*)$/;
const MAX_FILE_S = 900;       // 實例每檔約 300 秒

const partsOf = (path) => String(path).split(/[\\/]/);
const u32le = (b, i) => (b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24) >>> 0;
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };
function strictUtc(y, mo, d, h, mi, s) {
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, s), x = new Date(t);
  return x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? t : null;
}
// 檔名的時間；名稱前 10 位必須和所在的小時資料夾相同。
function stampOf(path) {
  if (!/(?:^|[\\/])\d{10}[\\/]\d{14}/.test(path)) return null;
  const parts = partsOf(path), name = parts[parts.length - 1] || '', folder = parts[parts.length - 2] || '';
  if (name.startsWith('._') || !HOUR_RE.test(folder)) return null;
  for (const [kind, re] of [['ogg', OGG_RE], ['dat', DAT_RE], ['hlv', HLV_RE], ['ini', INI_RE]]) {
    const m = re.exec(name);
    if (!m) continue;
    if (name.slice(0, 10) !== folder) return null;
    const t = strictUtc(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]);
    return t == null ? null : { kind, t, channel: m[7] ? +m[7] : null, name, folder, root: parts.slice(0, -2).join('/') };
  }
  return null;
}
const isDigestPath = (path) => /(?:^|[\\/])\d{10}[\\/]digest\.txt$/i.test(String(path));
// 錄音與 NMEA 才算錄音內容（錄音識別碼與索引快取的鍵）；畫面、設定、digest.txt 只需要列出或讀取。
function isRecordPath(path) { const s = stampOf(path); return !!s && (s.kind === 'ogg' || s.kind === 'dat'); }
function isHldbPath(path) { return !!stampOf(path) || isDigestPath(path); }

// digest.txt：每行「32 位十六進位 MD5、兩個空白（或空白＋*）、檔名」。空的、有看不懂的行就整份不用，當作沒有。
// 沒有換行的最後一行可能只寫了一半（複製中斷）：不是資料夾裡的檔名就不算。
function parseDigest(bytes, path, isFile = (_name) => true) {
  const lines = latin1(bytes).split(/\r?\n/), map = new Map(), last = lines.pop() || '';
  if (/^[0-9a-fA-F]{32} [ *]/.test(last) && isFile(last.slice(34).toLowerCase())) lines.push(last);
  lines.forEach((line, i) => {
    const m = /^([0-9a-fA-F]{32}) [ *]([^\\/]+)$/.exec(line);
    if (!m || map.has(m[2].toLowerCase())) throw coreError('hldb.digest', { path, line: i + 1 });
    map.set(m[2].toLowerCase(), m[1].toLowerCase());
  });
  if (!map.size) throw coreError('hldb.digest', { path, line: 1 });
  return map;
}
// 設定檔：只讀 [Audio] 的 LineN（第一欄＝輸入名稱）與 [Serials] 的 SN（第一欄＝設備名稱，第三欄＝接收句子）。
// [Channel-N] 是感測器表，只取接點（DI）與轉換器數值（AI），它們都來自 $VRXDR：Source「S1_XDR0101」＝串口 1、句子裡編號 0101 的那一項；
// 接點的 Format「A/B」＝狀態 1 顯示 A、狀態 0 顯示 B（與原廠播放軟體顯示的相符）；AI 的 Curve 是「原始值,數值;…」的折線。
// 其他區段不讀。名稱必須是可列印的 ASCII；不合的項目略過（只影響標示與換算）。
const SENSOR_RE = /^S(\d{1,2})_XDR([A-Z0-9]{1,8})$/i, MAX_SENSORS = 999;
function sensorOf(number, p) {
  const source = SENSOR_RE.exec(p.source || ''), type = (p.type || '').toUpperCase(), text = (v) => /^[\x20-\x7e]{1,80}$/.test(v || '') ? v : '';
  if (!source || (type !== 'DI' && type !== 'AI') || !text(p.name)) return null;
  const states = type === 'DI' && /^([^/]{1,20})\/([^/]{1,20})$/.exec(text(p.format));
  return { number, name: p.name, port: 'c' + +source[1], id: source[2], type, unit: text(p.unit), on: states ? states[1].trim() : '', off: states ? states[2].trim() : '',
    curve: type === 'AI' ? curveOf(p.curve || '') : null };
}
// 實例中有一條曲線把一個分號寫成逗號，所以兩種符號都當分隔，依序兩個一組；數字不成對，或原始值不是遞增，就不換算。
function curveOf(text) {
  const n = text.split(/[;,]/).map(x => x.trim());
  if (n[n.length - 1] === '') n.pop();
  if (n.length < 4 || n.length % 2 || !n.every(x => /^[+-]?\d{1,7}(?:\.\d{1,6})?$/.test(x))) return null;
  const points = [];
  for (let i = 0; i < n.length; i += 2) points.push([+n[i], +n[i + 1]]);
  return points.every((p, i) => !i || p[0] > points[i - 1][0]) ? points : null;
}
function parseIni(bytes) {
  const lines = [], serials = [], channels = new Map();
  let section = '', channel = null;
  for (const raw of latin1(bytes).split(/\r?\n/)) {
    const line = raw.trim(), head = /^\[([^\]]*)\]$/.exec(line);
    if (head) {
      section = head[1].toLowerCase();
      const n = /^channel-(\d{1,3})$/.exec(section);
      channel = n && !channels.has(+n[1]) && channels.size < MAX_SENSORS ? {} : null;
      if (channel) channels.set(+n[1], channel);
      continue;
    }
    if (channel) {
      const p = /^(Name|Source|Type|Unit|Format|Curve)=(.*)$/i.exec(line);
      if (p) channel[p[1].toLowerCase()] = p[2].trim();
      continue;
    }
    if (section !== 'audio' && section !== 'serials') continue;
    const kv = /^([A-Za-z]+)(\d{1,2})=(.*)$/.exec(line);
    if (!kv) continue;
    if (section === 'audio' && kv[1].toLowerCase() === 'line') {
      const name = kv[3].split(',')[0].trim();
      if (/^[\x20-\x7e]{1,40}$/.test(name)) lines.push({ line: +kv[2], name });
    } else if (section === 'serials' && kv[1].toUpperCase() === 'S') {
      const f = kv[3].split(';'), name = (f[0] || '').trim(), sentences = (f[2] || '').split(',').map(x => x.trim()).filter(x => /^(?:[A-Z]{3,5}|\*)$/.test(x));
      if (/^[\x20-\x7e]{1,40}$/.test(name)) serials.push({ port: 'c' + +kv[2], number: +kv[2], name, sentences });
    }
  }
  return { lines: lines.sort((a, b) => a.line - b.line), serials: serials.sort((a, b) => a.number - b.number),
    sensors: [...channels].map(([n, p]) => sensorOf(n, p)).filter(Boolean).sort((a, b) => a.number - b.number) };
}
// 一個 .ogg 檔：單一串流、第一頁 BOS、最後一頁 EOS、頁序連續、標頭頁 granule 為 0、Vorbis 單聲道；最後的 granule＝樣本數。
function oggStream(bytes, path) {
  const F = furuno(), bad = () => { throw coreError('hldb.ogg', { path }); };
  let pages;
  try { pages = F.oggPages(bytes, path); } catch (e) { bad(); }
  const packets = pages.length ? F.packetsOf(pages, 4) : [], id = packets[0]?.data, last = pages[pages.length - 1];
  if (!pages.length || !(pages[0].htype & 2) || !(last.htype & 4) || pages.some((p, i) => p.serial !== pages[0].serial || p.seq !== pages[0].seq + i || (i > 0 && p.htype & 2))
      || packets.length < 4 || !id || id.length !== 30 || id[0] !== 1 || latin1(id.subarray(1, 7)) !== 'vorbis' || !(id[29] & 1)) bad();
  const dv = new DataView(id.buffer, id.byteOffset, id.byteLength);
  if (dv.getUint32(7, true) !== 0 || packets[1].data[0] !== 3 || packets[2].data[0] !== 5 || pages.slice(0, packets[2].page + 1).some(p => p.gran !== 0)) bad();
  const channels = id[11], rate = dv.getUint32(12, true), samples = last.gran;
  if (channels !== 1) throw coreError('hldb.oggFormat', { path, channels });
  if (rate < 8000 || rate > 48000 || !Number.isSafeInteger(samples) || samples <= 0 || samples > MAX_FILE_S * rate) bad();
  return { rate, samples };
}
// NMEA：「分:秒.百分秒;S<串口>;句子」，沒有時：取離前一行（第一行是檔名的時刻）最近的那個小時。看不懂的行略過並計數。
function parseLog(bytes, start, path = '') {
  const out = [], hour = Math.floor(start / 3600000) * 3600000;
  let skipped = 0, last = start;
  for (const line of latin1(bytes).split(/\r?\n/)) {
    if (!line) continue;
    const m = LINE_RE.exec(line), min = m ? +m[1] : NaN, sec = m ? +m[2] : NaN;
    if (!m || !(min <= 59) || !(sec < 60) || !/^[$!]/.test(m[4])) { skipped++; continue; }
    let t = hour + min * 60000 + Math.round(sec * 1000);
    t += Math.round((last - t) / 3600000) * 3600000; last = t;
    out.push({ t, port: 'c' + +m[3], s: m[4] });
  }
  out.skipped = skipped;
  out.path = path;
  return out;
}
// .hlv 畫面檔，依已觀察的實例（3 份匯出、812 個檔全部相同的結構）：
//   檔頭 32 bytes：'HLDV'、u32 197121，位置 12 起 16 字元「年月日時分秒.十分之一秒」＝第一張畫面的時間（VDR 系統時鐘，UTC）。
//   之後一筆一筆：u32 長度 L、FF FF FF FF、u32、u32、78 56 34 12，接著 L−12 bytes 是一個 H.264 NAL 單元（已含防止起始碼的 0x03）。
//   每張畫面（NAL 類型 1、5）後面接 20 bytes：下一張畫面的時間（格式同上）和一個 u32；最後一張畫面之後就是檔尾。
//   每張畫面只有一個切片（first_mb_in_slice＝0），第一張是 IDR，之前只有 SPS、PPS。和這些不同就整檔不用（列出），不猜測。
const HLV_HEAD = 32, HLV_MARK = [0x78, 0x56, 0x34, 0x12], HLV_TIME_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\.(\d)$/;
function hlvTime(bytes, at) {
  const m = at + 16 <= bytes.length ? HLV_TIME_RE.exec(latin1(bytes.subarray(at, at + 16))) : null;
  const t = m ? strictUtc(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]) : null;
  return t == null ? null : t + +m[7] * 100;
}
function parseHlv(bytes, path) {
  const bad = (position) => { throw coreError('hldb.hlv', { path, position }); };
  if (bytes.length < HLV_HEAD + 21 || latin1(bytes.subarray(0, 4)) !== 'HLDV' || u32le(bytes, 4) !== 197121) bad(0);
  let next = hlvTime(bytes, 12), p = HLV_HEAD;
  if (next == null) bad(12);
  const nals = [], pictures = [];
  while (p < bytes.length) {
    const L = p + 21 <= bytes.length ? u32le(bytes, p) : 0, end = p + 8 + L;
    if (L < 14 || end > bytes.length || [4, 5, 6, 7].some(i => bytes[p + i] !== 0xff) || HLV_MARK.some((v, i) => bytes[p + 16 + i] !== v)
        || bytes[p + 20] & 0x80) bad(p);
    const type = bytes[p + 20] & 31, picture = type === 1 || type === 5;
    if (picture ? next == null || (!pictures.length && type !== 5) || !(bytes[p + 21] & 0x80) : pictures.length || (type !== 7 && type !== 8)) bad(p);
    if (picture) { pictures.push({ time: next, nal: nals.length }); next = null; }
    nals.push({ offset: p + 20, length: L - 12, type });
    p = end;
    if (picture && p < bytes.length) {
      if ((next = hlvTime(bytes, p)) == null || p + 20 >= bytes.length) bad(p);
      p += 20;
    }
  }
  if (!pictures.length) bad(p);
  return { nals, pictures };
}
// 畫面檔在載入時讀一次：有 digest.txt 記的 MD5 就核對，列出每張畫面的時間。圖本身播放到才解碼（screenImage）。
function parseScreen(bytes, path, md5) {
  if (md5 && furuno().md5(bytes) !== md5) throw coreError('hldb.hlvMd5', { path });
  const r = parseHlv(bytes, path);
  return r.pictures.map((x, i) => ({ recv: x.time, time: x.time, picture: i, pictures: r.pictures.length, charts: [], source: '', location: '' }));
}
// The files of the pictures asked for last, each read and checked against its SHA-256 once: a further picture of the same file needs neither
// the disk nor another hash, and dragging along the timeline does not start a read for every place passed. At most four files and 48 MB.
const KEPT_FILES = 4, KEPT_BYTES = 48 * 1024 * 1024;
const kept = new Map();   // file → { sha256, bytes: a promise, size, askers: the signals of those who wait }
function trimKept() {
  let files = 0, size = 0;
  for (const [file, entry] of [...kept].reverse()) if (++files > KEPT_FILES || (size += entry.size) > KEPT_BYTES) kept.delete(file);
}
function checkedBytes({ file, path, sha256 }, digest, signal) {
  let entry = kept.get(file);
  if (entry?.sha256 === sha256) entry.askers.push(signal);
  else {
    entry = { sha256, bytes: null, size: 0, askers: [signal] };
    entry.bytes = (async () => {
      const buffer = await file.arrayBuffer();
      if (entry.askers.every(s => s?.aborted)) { if (kept.get(file) === entry) kept.delete(file); throw signal.reason; }   // nobody waits any more
      if ((await digest(buffer)) !== sha256) throw coreError('stream.hashMismatch', { path });
      return buffer;
    })();
    entry.bytes.then(buffer => { entry.size = buffer.byteLength; entry.askers = []; trimKept(); }, () => { if (kept.get(file) === entry) kept.delete(file); });
  }
  kept.delete(file); kept.set(file, entry);
  trimKept();
  return entry.bytes;
}
// 顯示一張畫面：讀檔並核對 SHA-256（同一檔只做一次），交給背景解碼（decode：app 提供，回傳 BMP）。同一檔往後的畫面由背景接著解。
async function screenImage(frame, digest, decode, signal) {
  if (signal?.aborted) throw signal.reason;
  const bytes = await checkedBytes(frame, digest, signal);
  if (signal?.aborted) throw signal.reason;
  const r = parseHlv(new Uint8Array(bytes), frame.path);
  if (r.pictures.length !== frame.pictures) throw coreError('stream.indexMismatch');
  // The decoder takes its copy away with it.
  const bmp = await decode({ key: frame.path, sha256: frame.sha256, buffer: bytes.slice(0), nals: r.nals.map(n => [n.offset, n.length]), picture: frame.picture });
  if (signal?.aborted) throw signal.reason;
  return new Blob([bmp], { type: 'image/bmp' });
}
// 同一聲道依檔名排序後分段：段內各檔依樣本數首尾相接。切點和檔名的差（bound）在段內的最大最小差（spread）不超過 2 秒；
// 平移到各切點和自己檔名那一秒中間的差最小，最多 1 秒。
const MAX_SPREAD_S = 2;
function layoutChannel(files, rate) {
  const { runs, centre } = typeof module !== 'undefined' && module.exports ? require('./alignment.js') : root.VDRAlignment;
  return runs(files, rate, 'nameT', MAX_SPREAD_S).map(r => ({ first: r[0].name, files: r.length, ...centre(r, rate, 'nameT', rate / 2) }));
}
function validKnown(v, kind) {
  const h = v?.hldb;
  return !!h && h.kind === kind && /^[0-9a-f]{64}$/.test(v.sha256 || '') && /^[0-9a-f]{32}$/.test(h.md5 || '')
    && (kind !== 'ogg' || h.empty === true || (Number.isInteger(h.rate) && h.rate >= 8000 && h.rate <= 48000 && Number.isSafeInteger(h.samples) && h.samples > 0 && h.samples <= MAX_FILE_S * h.rate));
}
// What the index holds of one recording or NMEA file. Runs on the page or in a worker (integrity_worker.js).
async function indexHldbFile({ file, path, kind }, digest) {
  const buffer = await furuno().bufferOf(file), bytes = new Uint8Array(buffer), info = { kind, md5: furuno().md5(bytes) };
  // 0 byte 或讀不出（例如最後一檔沒有寫完）的錄音檔：列出、不使用。
  if (kind === 'ogg') {
    if (!bytes.length) info.empty = true;
    else try { Object.assign(info, oggStream(bytes, path)); }
    catch (e) { if (!e.i18nKey) throw e; info.invalid = { key: e.i18nKey, params: e.i18nParams }; }
  }
  return { sha256: digest ? await digest(buffer) : null, ...info };
}
const JOBS = { indexHldbFile };
async function indexEntries(entries, onProgress, options = {}, { READ_CONCURRENCY, mapLimit }) {
  const roots = new Set(), records = [], hlv = [], inis = [], digests = new Map(), skipped = [];
  for (const e of entries) {
    const s = stampOf(e.path);
    if (s) roots.add(s.root);
    if (s && (s.kind === 'ogg' || s.kind === 'dat')) records.push({ e, ...s });
    else if (s && s.kind === 'hlv') hlv.push({ e, ...s });
    else if (s && s.kind === 'ini') inis.push({ e, ...s });
    else if (isDigestPath(e.path)) { const p = partsOf(e.path); digests.set(p.slice(0, -1).join('/'), e); }
    else skipped.push(e.path);
  }
  if (roots.size > 1) throw coreError('vdr.multipleRoots');
  const folderKey = (r) => partsOf(r.e.path).slice(0, -1).join('/');
  // 每個小時資料夾的 digest.txt；不在錄音資料夾裡的只列出。
  const lists = new Map(), folders = new Set(records.map(folderKey)), present = new Set(entries.map(e => partsOf(e.path).join('/').toLowerCase()));
  for (const [key, e] of digests) {
    if (!folders.has(key)) { skipped.push(e.path); continue; }
    if (!e.file?.arrayBuffer) throw coreError('hldb.read', { path: e.path });
    const bytes = new Uint8Array(await e.file.arrayBuffer());
    try { lists.set(key, { path: e.path, cut: false, map: parseDigest(bytes, e.path, (name) => present.has((key + '/' + name).toLowerCase())) }); } catch (_) { skipped.push(e.path); }
  }
  // The list is written in the order of time. Where everything it leaves out comes at its end or later, it was cut short
  // (an interrupted copy) or not finished: those files are used and count as not checked.
  const leftOut = new Map();
  for (const r of [...records, ...hlv]) {
    const key = folderKey(r), list = lists.get(key);
    if (list && !list.map.has(r.name.toLowerCase())) leftOut.set(key, Math.min(r.t, leftOut.get(key) ?? Infinity));
  }
  for (const [key, from] of leftOut) {
    const list = lists.get(key);
    list.cut = [...list.map.keys()].every((name) => (stampOf(key + '/' + name)?.t ?? -Infinity) <= from);
  }
  const run = options.run || ((name, job) => JOBS[name](job, options.hash));
  let reused = 0;
  const read = await mapLimit(records, READ_CONCURRENCY, async (r) => {
    const k = options.known && typeof options.known.get === 'function' ? options.known.get(r.e.path) : null;
    if (validKnown(k, r.kind)) { reused++; return { sha256: k.sha256, ...k.hldb, reused: true }; }
    if (!r.e.file?.arrayBuffer) throw coreError('hldb.read', { path: r.e.path });
    return run('indexHldbFile', { file: r.e.file, path: r.e.path, kind: r.kind });
  }, onProgress);
  // MD5 必須和同資料夾 digest.txt 記的相同。不同的（實例：一個錄音檔複製後變成 0 byte）和沒列在 digest.txt 的檔都不使用，另外列出；
  // 其他檔照常使用。資料夾沒有 digest.txt 的檔照常使用，但計為未核對。
  const check = { folders: folders.size, folders_with_digest: lists.size, files: 0, verified_now: 0, reused_from_index: 0,
    listed_absent: 0, unchecked_files: 0, mismatched: [], unlisted: [] };
  const usable = records.map((r, i) => {
    const list = lists.get(folderKey(r));
    if (!list) { check.unchecked_files++; return true; }
    const want = list.map.get(r.name.toLowerCase());
    if (!want && list.cut) { check.unchecked_files++; return true; }
    if (!want) { check.unlisted.push(r.e.path); return false; }
    if (want !== read[i].md5) { check.mismatched.push(r.e.path); return false; }
    check.files++; read[i].reused ? check.reused_from_index++ : check.verified_now++;
    return true;
  });
  // 畫面檔：同資料夾有 digest.txt 卻沒列的不用；其他的在載入時（只讀校時範圍內的）核對 MD5、讀出各張時間。
  const screens = [];
  for (const h of hlv.sort((a, b) => a.t - b.t || a.e.path.localeCompare(b.e.path))) {
    const list = lists.get(folderKey(h)), md5 = list?.map.get(h.name.toLowerCase()) ?? null;
    if (list && !md5 && !list.cut) { check.unlisted.push(h.e.path); continue; }
    screens.push({ path: h.e.path, file: h.e.file, size: h.e.size ?? h.e.file?.size, start: h.t, unit: String(h.channel), hldb: true, md5 });
  }
  for (const [key, list] of lists) for (const name of list.map.keys()) if (!present.has((key + '/' + name).toLowerCase())) check.listed_absent++;
  // 錄音：聲道 1–4 → A1–A4。同一聲道取樣率必須一致。
  const audio = {}, channelInfo = {}, alignment = {}, logs = [], hldbFiles = [], empty = [], unread = [];
  records.forEach((r, i) => {
    if (!usable[i]) return;
    const x = read[i];
    if (x.invalid) { unread.push({ path: r.e.path, start: r.t, until: r.t + 300000, error: I18N.error(x.invalid.key, x.invalid.params) }); return; }
    const info = { kind: x.kind, md5: x.md5, ...(x.empty ? { empty: true } : x.kind === 'ogg' ? { rate: x.rate, samples: x.samples } : {}) };
    hldbFiles.push({ path: r.e.path, sha256: x.sha256, info });
    const base = { name: r.name, folder: r.folder, path: r.e.path, file: r.e.file, size: r.e.size ?? r.e.file?.size, ...(x.sha256 ? { sha256: x.sha256 } : {}), md5: x.md5 };
    if (r.kind === 'dat') { logs.push({ ...base, start: r.t, format: 'hldb' }); return; }
    if (x.empty) { empty.push(r.e.path); return; }
    const ch = 'A' + r.channel;
    (audio[ch] ||= []).push({ ...base, nameT: r.t, start: r.t, codec: 'ogg', rate: x.rate, samples: x.samples, duration: x.samples / x.rate });
  });
  for (const ch of Object.keys(audio).sort()) {
    const arr = audio[ch].sort((a, b) => a.nameT - b.nameT || a.path.localeCompare(b.path));
    if (arr.some(f => f.rate !== arr[0].rate)) throw coreError('hldb.mixedRate', { channel: ch });
    alignment[ch] = layoutChannel(arr, arr[0].rate);
    channelInfo[ch] = { kind: 'Audio', number: +ch.slice(1) };
  }
  logs.sort((a, b) => a.start - b.start);
  // 設定：取最早一份讀得出線路、序列埠或感測器的（複製中斷的檔是空的或只有一段）；各份內容不同時另外計數（只用來標示名稱）。
  let config = null;
  const filled = inis.filter(x => (x.e.size ?? x.e.file?.size) !== 0).sort((a, b) => a.t - b.t);
  // Without sound, the missing sound is what the page has to name.
  if (Object.keys(audio).length) for (const x of inis) if (!filled.includes(x)) unread.push({ path: x.e.path, start: x.t, until: x.t + 300000, error: coreError('vdr.fileEmpty', { path: x.e.path }) });
  if (filled.length && filled[0].e.file?.arrayBuffer) {
    const all = await Promise.all(filled.map(async x => new Uint8Array(await x.e.file.arrayBuffer()))), read = all.map(parseIni);
    const first = Math.max(0, read.findIndex(c => c.lines.length || c.serials.length || c.sensors.length));
    config = { path: filled[first].e.path, files: inis.length, distinct: new Set(all.map(latin1)).size, ...read[first] };
  }
  for (const x of inis) if (!config || x.e.path !== config.path) skipped.push(x.e.path);
  return { audio, logs, screens, unsupportedLogs: [], skipped, reused, channelInfo, hldbFiles, unread,
    hldb: { folders: check.folders, files: { audio: records.filter(r => r.kind === 'ogg').length, nmea: records.filter(r => r.kind === 'dat').length, screens: hlv.length, settings: inis.length },
      digest: check, alignment, config, empty_audio: empty } };
}
// 一個 .ogg 檔整檔解碼（瀏覽器 WebAudio，以檔案本身的取樣率解碼，不重新取樣）。
async function decodeOgg(buffer, rate, path, floats = false) {
  const Ctx = root.OfflineAudioContext || root.webkitOfflineAudioContext;
  if (!Ctx) throw coreError('media.aacUnavailable');
  let audio;
  try { audio = await new Ctx(1, 1, rate).decodeAudioData(buffer.slice(0)); }
  catch (e) { throw coreError('hldb.decode', { path }); }
  if (audio.sampleRate !== rate || audio.numberOfChannels !== 1) throw coreError('hldb.decode', { path });
  const x = audio.getChannelData(0);
  return floats ? x : oggPcm(x);
}
function oggPcm(x) {
  const pcm = new Int16Array(x.length);
  if (root.DSP?.writePCM) root.DSP.writePCM(x, pcm);
  else for (let i = 0; i < x.length; i++) { const v = Math.max(-1, Math.min(1, x[i])); pcm[i] = Math.round(v * (v < 0 ? 32768 : 32767)); }
  return pcm;
}

const api = { JOBS, isHldbPath, isRecordPath, stampOf, parseIni, oggStream, parseLog, parseHlv, parseScreen, screenImage, layoutChannel, indexEntries, decodeOgg, oggPcm, HLV_SPAN_MS: MAX_FILE_S * 1000 };
root.VDRHldb = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
