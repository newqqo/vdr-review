// HLD-B（Highlander HLD-B2 VDR／HLD-S2 S-VDR）的匯出資料夾。依已觀察的 3 份實例與原廠回放軟體手冊實作；
// 格式不符就停止，不猜測，也不代表各機型、各版本都已實機驗證。
// 結構：每小時一個資料夾（年月日時），裡面每 5 分鐘一組檔，檔名＝產生時間（年月日時分秒，UTC，到秒）：
//   …_n.ogg：聲道 n（1–4；手冊稱 Audio 1–4，是 4 個混音器的輸出），每檔是完整獨立的 Ogg Vorbis（實例為單聲道 22.05 kHz）。
//   ….dat：NMEA 文字，每行「分:秒.百分秒;S<串口>;句子」，時與日取自檔名（實例中與 ZDA 的 UTC 相差 0.5 秒內）。
//   …_n.hlv：畫面，H.264（profile_idc 144，已自標準移除的舊 High 4:4:4；實例 1280×1024、每檔 20 張），瀏覽器與 FFmpeg 都無法解碼，不讀。….ini：設定；只讀 [Audio] 的 Line 名稱與 [Serials] 的串口名稱，
//   其他區段（含船名、IMO、MMSI 等識別資料）不讀。digest.txt：同資料夾各檔的 MD5（md5sum 格式）。
// 錄音時間：檔名只到秒，且是 VDR 系統時鐘（NMEA 每行的時間也是；系統時鐘會依 GPS 校正，音效卡的取樣時鐘不跟著校正）。
// 實例中相鄰兩檔的檔名差和前一檔長度相差 ±1.1 秒內，時鐘校正時可達數秒。所以同一聲道相鄰的檔依樣本數首尾相接
// （錄音不留人為的空白或重疊），再整段平移到各切點和自己檔名那一秒的中間相差最小；相差會超過 1 秒時從那個檔斷開另起一段。
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
const furuno = () => root.VDRFuruno || (typeof module !== 'undefined' && module.exports ? require('./furuno.js') : null);

const HOUR_RE = /^\d{10}$/;
const STAMP = '(\\d{4})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(\\d{2})';
const OGG_RE = new RegExp('^' + STAMP + '_([1-4])\\.ogg$', 'i');
const DAT_RE = new RegExp('^' + STAMP + '\\.dat$', 'i');
const HLV_RE = new RegExp('^' + STAMP + '_([1-4])\\.hlv$', 'i');
const INI_RE = new RegExp('^' + STAMP + '\\.ini$', 'i');
const LINE_RE = /^(\d{2}):(\d{2}(?:\.\d{1,3})?);S(\d{1,3});(.*)$/;
const MAX_FILE_S = 900;       // 實例每檔約 300 秒
const READ_CONCURRENCY = 8;

const partsOf = (path) => String(path).split(/[\\/]/);
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return s; };
function strictUtc(y, mo, d, h, mi, s) {
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, s), x = new Date(t);
  return x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? t : null;
}
// 檔名的時間；名稱前 10 位必須和所在的小時資料夾相同。
function stampOf(path) {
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
const isDigestPath = (path) => { const p = partsOf(path); return (p[p.length - 1] || '').toLowerCase() === 'digest.txt' && HOUR_RE.test(p[p.length - 2] || ''); };
// 錄音與 NMEA 才算錄音內容（錄音識別碼與索引快取的鍵）；畫面、設定、digest.txt 只需要列出或讀取。
function isRecordPath(path) { const s = stampOf(path); return !!s && (s.kind === 'ogg' || s.kind === 'dat'); }
function isHldbPath(path) { return !!stampOf(path) || isDigestPath(path); }

// digest.txt：每行「32 位十六進位 MD5、兩個空白（或空白＋*）、檔名」。看不懂的行就整份不用。
function parseDigest(bytes, path) {
  const lines = latin1(bytes).split(/\r?\n/), map = new Map();
  if (lines[lines.length - 1] === '') lines.pop();
  lines.forEach((line, i) => {
    const m = /^([0-9a-fA-F]{32}) [ *]([^\\/]+)$/.exec(line);
    if (!m || map.has(m[2].toLowerCase())) throw coreError('hldb.digest', { path, line: i + 1 });
    map.set(m[2].toLowerCase(), m[1].toLowerCase());
  });
  if (!map.size) throw coreError('hldb.digest', { path, line: 1 });
  return map;
}
// 設定檔：只讀 [Audio] 的 LineN（第一欄＝輸入名稱）與 [Serials] 的 SN（第一欄＝設備名稱，第三欄＝接收句子）。
// 其他區段不讀。名稱必須是可列印的 ASCII；不合的項目略過（只影響標示）。
function parseIni(bytes) {
  const lines = [], serials = [];
  let section = '';
  for (const raw of latin1(bytes).split(/\r?\n/)) {
    const line = raw.trim(), head = /^\[([^\]]*)\]$/.exec(line);
    if (head) { section = head[1].toLowerCase(); continue; }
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
  return { lines: lines.sort((a, b) => a.line - b.line), serials: serials.sort((a, b) => a.number - b.number) };
}
// 一個 .ogg 檔：單一串流、第一頁 BOS、最後一頁 EOS、頁序連續、標頭頁 granule 為 0、Vorbis 單聲道；最後的 granule＝樣本數。
function oggStream(bytes, path) {
  const F = furuno(), bad = () => { throw coreError('hldb.ogg', { path }); };
  let pages;
  try { pages = F.oggPages(bytes, path); } catch (e) { bad(); }
  const packets = pages.length ? F.packetsOf(pages) : [], id = packets[0]?.data, last = pages[pages.length - 1];
  if (!pages.length || !(pages[0].htype & 2) || !(last.htype & 4) || pages.some((p, i) => p.serial !== pages[0].serial || p.seq !== pages[0].seq + i || (i > 0 && p.htype & 2))
      || packets.length < 4 || !id || id.length !== 30 || id[0] !== 1 || latin1(id.subarray(1, 7)) !== 'vorbis' || !(id[29] & 1)) bad();
  const dv = new DataView(id.buffer, id.byteOffset, id.byteLength);
  if (dv.getUint32(7, true) !== 0 || packets[1].data[0] !== 3 || packets[2].data[0] !== 5 || pages.slice(0, packets[2].page + 1).some(p => p.gran !== 0)) bad();
  const channels = id[11], rate = dv.getUint32(12, true), samples = last.gran;
  if (channels !== 1) throw coreError('hldb.oggFormat', { path, channels });
  if (rate < 8000 || rate > 48000 || !Number.isSafeInteger(samples) || samples <= 0 || samples > MAX_FILE_S * rate) bad();
  return { rate, samples };
}
// NMEA：「分:秒.百分秒;S<串口>;句子」。時取自檔名；比檔名早 1 秒以上的是過了整點（下一個小時）。看不懂的行略過並計數。
function parseLog(bytes, start, path = '') {
  const out = [], hour = Math.floor(start / 3600000) * 3600000;
  let skipped = 0;
  for (const line of latin1(bytes).split(/\r?\n/)) {
    if (!line) continue;
    const m = LINE_RE.exec(line), min = m ? +m[1] : NaN, sec = m ? +m[2] : NaN;
    if (!m || !(min <= 59) || !(sec < 60) || !/^[$!]/.test(m[4])) { skipped++; continue; }
    let t = hour + min * 60000 + Math.round(sec * 1000);
    if (t < start - 1000) t += 3600000;
    out.push({ t, port: 'c' + +m[3], s: m[4] });
  }
  out.skipped = skipped;
  out.path = path;
  return out;
}
// 同一聲道依檔名排序後分段：段內各檔依樣本數首尾相接。切點和檔名的差（bound）在段內的最大最小差（spread）不超過 2 秒；
// 平移到各切點和自己檔名那一秒中間的差最小，最多 1 秒。
const MAX_SPREAD_S = 2;
function layoutChannel(files, rate) {
  const runs = [];
  let run = [];
  const bounds = (r) => { let cum = 0; return r.map(f => { const b = cum - (f.nameT - r[0].nameT) * rate / 1000; cum += f.samples; return b; }); };
  const spread = (r) => { const b = bounds(r); return Math.max(...b) - Math.min(...b); };
  for (const f of files) {
    if (run.length && spread([...run, f]) > MAX_SPREAD_S * rate) { runs.push(run); run = []; }
    run.push(f);
  }
  if (run.length) runs.push(run);
  return runs.map(r => {
    const b = bounds(r), lo = Math.min(...b), hi = Math.max(...b), pos = rate / 2 - (lo + hi) / 2;
    let cum = 0;
    for (const f of r) { f.start = r[0].nameT + (pos + cum) * 1000 / rate; cum += f.samples; }
    return { first: r[0].name, files: r.length, offset_s: +(pos / rate).toFixed(4), max_off_s: +((hi - lo) / 2 / rate).toFixed(4) };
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
function validKnown(v, kind) {
  const h = v?.hldb;
  return !!h && h.kind === kind && /^[0-9a-f]{64}$/.test(v.sha256 || '') && /^[0-9a-f]{32}$/.test(h.md5 || '')
    && (kind !== 'ogg' || h.empty === true || (Number.isInteger(h.rate) && h.rate >= 8000 && h.rate <= 48000 && Number.isSafeInteger(h.samples) && h.samples > 0 && h.samples <= MAX_FILE_S * h.rate));
}
async function indexEntries(entries, onProgress, options = {}) {
  const roots = new Set(), records = [], hlv = [], inis = [], digests = new Map(), skipped = [];
  for (const e of entries) {
    const s = stampOf(e.path);
    if (s) roots.add(s.root);
    if (s && (s.kind === 'ogg' || s.kind === 'dat')) records.push({ e, ...s });
    else if (s && s.kind === 'hlv') { hlv.push(e.path); skipped.push(e.path); }
    else if (s && s.kind === 'ini') inis.push({ e, ...s });
    else if (isDigestPath(e.path)) { const p = partsOf(e.path); digests.set(p.slice(0, -1).join('/'), e); }
    else skipped.push(e.path);
  }
  if (roots.size > 1) throw coreError('vdr.multipleRoots');
  const folderKey = (r) => r.root + '/' + r.folder;
  // 每個小時資料夾的 digest.txt；不在錄音資料夾裡的只列出。
  const lists = new Map();
  for (const [key, e] of digests) {
    if (!records.some(r => folderKey(r) === key)) { skipped.push(e.path); continue; }
    if (!e.file?.arrayBuffer) throw coreError('hldb.read', { path: e.path });
    lists.set(key, { path: e.path, map: parseDigest(new Uint8Array(await e.file.arrayBuffer()), e.path) });
  }
  let reused = 0;
  const read = await mapLimit(records, READ_CONCURRENCY, async (r) => {
    const k = options.known && typeof options.known.get === 'function' ? options.known.get(r.e.path) : null;
    if (validKnown(k, r.kind)) { reused++; return { sha256: k.sha256, ...k.hldb, reused: true }; }
    if (!r.e.file?.arrayBuffer) throw coreError('hldb.read', { path: r.e.path });
    const buffer = await r.e.file.arrayBuffer(), bytes = new Uint8Array(buffer);
    const info = { kind: r.kind, md5: furuno().md5(bytes) };
    // 0 byte 的錄音檔：列出、不使用。看不懂的錄音檔先記下，和 digest.txt 比對後再決定（MD5 不符的只列出，相符或沒有清單的就停止）。
    let invalid = null;
    if (r.kind === 'ogg') {
      if (!bytes.length) info.empty = true;
      else try { Object.assign(info, oggStream(bytes, r.e.path)); } catch (e) { invalid = e; }
    }
    return { sha256: options.hash ? await options.hash(buffer) : null, ...info, reused: false, invalid };
  }, onProgress);
  // MD5 必須和同資料夾 digest.txt 記的相同。不同的（實例：一個錄音檔複製後變成 0 byte）和沒列在 digest.txt 的檔都不使用，另外列出；
  // 其他檔照常使用。資料夾沒有 digest.txt 的檔照常使用，但計為未核對。
  const check = { folders: new Set(records.map(folderKey)).size, folders_with_digest: lists.size, files: 0, verified_now: 0, reused_from_index: 0,
    listed_absent: 0, unchecked_files: 0, mismatched: [], unlisted: [] };
  const usable = records.map((r, i) => {
    const list = lists.get(folderKey(r));
    if (!list) { check.unchecked_files++; return true; }
    const want = list.map.get(r.name.toLowerCase());
    if (!want) { check.unlisted.push(r.e.path); return false; }
    if (want !== read[i].md5) { check.mismatched.push(r.e.path); return false; }
    check.files++; read[i].reused ? check.reused_from_index++ : check.verified_now++;
    return true;
  });
  records.forEach((r, i) => { if (usable[i] && read[i].invalid) throw read[i].invalid; });
  const present = new Set(entries.map(e => partsOf(e.path).join('/').toLowerCase()));
  for (const [key, list] of lists) for (const name of list.map.keys()) if (!present.has((key + '/' + name).toLowerCase())) check.listed_absent++;
  // 錄音：聲道 1–4 → A1–A4。同一聲道取樣率必須一致。
  const audio = {}, channelInfo = {}, alignment = {}, logs = [], hldbFiles = [], empty = [];
  records.forEach((r, i) => {
    if (!usable[i]) return;
    const x = read[i], info = { kind: x.kind, md5: x.md5, ...(x.empty ? { empty: true } : x.kind === 'ogg' ? { rate: x.rate, samples: x.samples } : {}) };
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
  // 設定：取最早的一份；各份內容不同時另外計數（只用來標示名稱）。
  let config = null;
  inis.sort((a, b) => a.t - b.t);
  if (inis.length && inis[0].e.file?.arrayBuffer) {
    const texts = await Promise.all(inis.map(async x => latin1(new Uint8Array(await x.e.file.arrayBuffer()))));
    config = { path: inis[0].e.path, files: inis.length, distinct: new Set(texts).size, ...parseIni(new Uint8Array(await inis[0].e.file.arrayBuffer())) };
  }
  for (const x of inis) if (!config || x.e.path !== config.path) skipped.push(x.e.path);
  return { audio, logs, screens: [], unsupportedLogs: [], skipped, reused, channelInfo, hldbFiles,
    hldb: { folders: check.folders, files: { audio: records.length - logs.length, nmea: logs.length, screens: hlv.length, settings: inis.length },
      digest: check, alignment, config, empty_audio: empty } };
}
// 一個 .ogg 檔整檔解碼（瀏覽器 WebAudio，以檔案本身的取樣率解碼，不重新取樣）。
async function decodeOgg(buffer, rate, path) {
  const Ctx = root.OfflineAudioContext || root.webkitOfflineAudioContext;
  if (!Ctx) throw coreError('media.aacUnavailable');
  let audio;
  try { audio = await new Ctx(1, 1, rate).decodeAudioData(buffer.slice(0)); }
  catch (e) { throw coreError('hldb.decode', { path }); }
  if (audio.sampleRate !== rate || audio.numberOfChannels !== 1) throw coreError('hldb.decode', { path });
  const x = audio.getChannelData(0), pcm = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) { const v = Math.max(-1, Math.min(1, x[i])); pcm[i] = Math.round(v * (v < 0 ? 32768 : 32767)); }
  return pcm;
}

const api = { isHldbPath, isRecordPath, stampOf, parseDigest, parseIni, oggStream, parseLog, layoutChannel, indexEntries, decodeOgg };
root.VDRHldb = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
