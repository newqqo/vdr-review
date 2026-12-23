// 檔名為「年月日(6),時分秒(6),種類,序號.副檔名」的分檔匯出（與 Danelec DM100 實例的檔名、資料夾與設定檔格式相同）。
// 依已觀察的實例實作；格式不符就停止，不猜測，也不代表各機型、各版本都已實機驗證。
// 結構：…/年月日(8)/時(2)/<種類>/<檔>，每 5 分鐘一組：
//   A1…A5 .spx：各聲道錄音。一份實例為 MPEG-2 Layer II（16 kHz 單聲道、32 kbit/s），每檔是連續的完整音框，最後多 4 byte；
//     另一份（Danelec DM100）是沒有 Ogg 外殼的 Speex 寬頻音框（每框 52 bytes＝窄頻子模式 5＋寬頻子模式 2，20 毫秒），
//     整檔同一模式、剛好整數框；某聲道的檔全是 0 byte（不使用，列出）。
//   DD .dat：NMEA。一份實例每約 100 毫秒一段：「Recv Data!」加二進位資料一行、「Time : 年-月-日 時:分:秒.毫秒」一行，
//     之後「CH<輸入>:句子」；另一份（Data 資料夾）是空行、「TIME:年-月-日 時:分:秒 UTC」（只到秒，一秒數段），之後「COM<輸入>:句子」。
//     時間是 VDR 系統時間（實例中比 RMC 的 UTC 慢約 1 秒）。CH／COM 號碼 ＝ 設定檔 Serial 的 com。
//   R1、R2 … .zip：畫面截圖。一個 gzip 成員（實例沒有檔名等欄位、時間欄為 0），解開是 BMP（實例 1680×1050、16 位元）；
//     其後多 8 bytes：4 bytes 意義不明、4 bytes 是擷取時間不足一秒的毫秒（0–999；檔名的秒加上它，實例相鄰兩張相隔 14.6 秒上下幾毫秒）。
//   CF .xml：設定，只讀串口（Standard 或 DAU 裡的 Serial：com、name、manufacturer、model）
//     與錄音輸入（Audio 的 Value：mic、configtype、position、enable、channel）；其他元素與屬性（含 AIS 區段的 IMO、船名，
//     公司、人員、序號等）不讀。
//     OP .xml（狀態報告）、.log 只列出。
// 錄音時間：檔名只到秒（VDR 系統時間）。實例中同一聲道依樣本數首尾相接，2 小時內和檔名相差在 0.2 秒內，
// 所以和 HLD-B 一樣分段首尾相接，再平移到各檔開頭和檔名那一秒的中間最接近。
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
const mp2 = () => root.VDRMp2 || (typeof module !== 'undefined' && module.exports ? require('./mp2.js') : null);
const speex = () => root.VDRSpeex || (typeof module !== 'undefined' && module.exports ? require('./speex.js') : null);
const hldb = () => root.VDRHldb || (typeof module !== 'undefined' && module.exports ? require('./hldb.js') : null);

const NAME_RE = /^(\d{2})(\d{2})(\d{2}),(\d{2})(\d{2})(\d{2}),([A-Z]{1,3})(\d{0,2}),(\d{1,9})\.(spx|dat|zip|xml|log)$/i;
const READ_CONCURRENCY = 8;
const partsOf = (path) => String(path).split(/[\\/]/);
const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return s; };
function strictUtc(y, mo, d, h, mi, s, ms = 0) {
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59 || ms > 999) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi, s, ms), x = new Date(t);
  return x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? t : null;
}
// 檔名的時間與種類。錄音、NMEA、畫面必須在「年月日/時/種類」資料夾裡，且資料夾和檔名的日期、小時相同。
function stampOf(path) {
  if (!String(path).includes(',')) return null;
  const parts = partsOf(path), name = parts[parts.length - 1] || '', m = NAME_RE.exec(name);
  if (!m || name.startsWith('._')) return null;
  const kind = m[7].toUpperCase() + m[8], ext = m[10].toLowerCase(), y = 2000 + +m[1];
  const t = strictUtc(y, +m[2], +m[3], +m[4], +m[5], +m[6]);
  if (t == null) return null;
  const type = /^A\d{1,2}$/.test(kind) && ext === 'spx' ? 'audio' : kind === 'DD' && ext === 'dat' ? 'nmea'
    : /^R\d{1,2}$/.test(kind) && ext === 'zip' ? 'screen' : kind === 'CF' && ext === 'xml' ? 'config'
    : kind === 'OP' && ext === 'xml' ? 'report' : ext === 'log' ? 'log' : null;
  if (!type) return null;
  if (type === 'audio' || type === 'nmea' || type === 'screen') {
    const hour = parts[parts.length - 3] || '', day = parts[parts.length - 4] || '';
    if (hour !== m[4] || day !== String(y) + m[2] + m[3]) return null;
    return { type, kind, t, seq: +m[9], name, root: parts.slice(0, -4).join('/') };
  }
  return { type, kind, t, seq: +m[9], name, root: null };
}
// An audio file by its name alone, wherever it lies.
function isAudioName(path) { const m = NAME_RE.exec(partsOf(path).pop() || ''); return !!m && /^A\d{1,2}$/i.test(m[7] + m[8]) && m[10].toLowerCase() === 'spx'; }
function isRecordPath(path) { const s = stampOf(path); return !!s && (s.type === 'audio' || s.type === 'nmea'); }

// 畫面檔：檢查 gzip 檔頭與檔尾，時間＝檔名的秒＋檔尾的毫秒（VDR 系統時間）。圖本身顯示時才解開（screenImage）。
const MAX_SCREEN_BYTES = 64 * 1024 * 1024;
function parseScreen(bytes, path) {
  const s = stampOf(path), n = bytes?.length || 0;
  const bad = (position) => { throw coreError('vdr.screenFormat', { path, position }); };
  if (!s || s.type !== 'screen') bad(0);
  if (n < 10 + 2 + 16 || bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 8) bad(0);
  if (bytes[3] !== 0) bad(3);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, n), size = dv.getUint32(n - 12, true), ms = dv.getUint32(n - 4, true);
  if (size < 54 || size > MAX_SCREEN_BYTES) bad(n - 12);
  if (ms > 999) bad(n - 4);
  return { recv: s.t + ms, time: null, image: { offset: 0, length: n - 8 }, bmp_bytes: size, unit: s.kind, charts: [], source: '', location: '' };
}
async function screenImage(frame, digest) {
  const buffer = await frame.file.arrayBuffer();
  if ((await digest(buffer)) !== frame.sha256) throw coreError('stream.hashMismatch', { path: frame.path });
  const bytes = new Uint8Array(buffer), r = parseScreen(bytes, frame.path);
  if (r.recv !== frame.recv || r.image.length !== frame.image.length) throw coreError('stream.indexMismatch');
  let bmp;
  // 瀏覽器的 gzip 解壓會核對檔尾的 CRC-32 與長度。
  try { bmp = new Uint8Array(await new Response(new Blob([bytes.subarray(0, r.image.length)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
  catch (e) { throw coreError('vdr.screenFormat', { path: frame.path, position: 10 }); }
  if (bmp.length !== r.bmp_bytes || bmp[0] !== 0x42 || bmp[1] !== 0x4d) throw coreError('vdr.screenFormat', { path: frame.path, position: 10 });
  return new Blob([bmp], { type: 'image/bmp' });
}
function isDm100Path(path) { return !!stampOf(path); }

// NMEA：每段「Time : 年-月-日 時:分:秒.毫秒」或「TIME:年-月-日 時:分:秒 UTC」之後的「CH<輸入>:句子」或「COM<輸入>:句子」。
// 不在任何一段裡的行不讀；以 CH／COM 開頭但看不懂的行略過並計數（「Recv Data!」那一行含二進位資料，不讀）。
const TIME_RE = /(?:Time : |TIME:)(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(?: UTC)?\r?\n/g;
// 舵角指示器自己的句子：$LDXA、有正負號的角度、逗號、2 個二進位位元組、*、總和（從 $ 之後加到 * 之前，16 位元，高位在前）。
// 總和相符才收，而且只留文字部分。
const INDICATOR_RE = /^(?:CH|COM)(\d{1,3}):(\$LDXA[+-]\d\d\.\d),[\s\S]{2}\*([\s\S])([\s\S])$/;
function indicator(line) {
  const x = INDICATOR_RE.exec(line);
  if (!x) return null;
  let sum = 0;
  for (let i = line.indexOf('$') + 1; i < line.length - 3; i++) sum += line.charCodeAt(i);
  return sum === x[3].charCodeAt(0) * 256 + x[4].charCodeAt(0) ? x : null;
}
function parseLog(bytes, start, path = '') {
  const text = latin1(bytes), out = [], heads = [];
  let skipped = 0, m;
  TIME_RE.lastIndex = 0;
  while ((m = TIME_RE.exec(text))) heads.push({ t: strictUtc(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], +(m[7] || 0)), from: TIME_RE.lastIndex, at: m.index });
  heads.forEach((h, i) => {
    const seg = text.slice(h.from, i + 1 < heads.length ? heads[i + 1].at : text.length);
    for (const line of seg.split(/\r?\n/)) {
      if (!line.startsWith('CH') && !line.startsWith('COM')) continue;
      // 8 位元字元（例：度數符號）照收；含控制字元的（實例：某輸入的自有句子帶二進位資料）略過。
      const x = /^(?:CH|COM)(\d{1,3}):([$!][^\x00-\x1f\x7f]{5,})$/.exec(line) || indicator(line);
      if (!x || h.t == null) { skipped++; continue; }
      out.push({ t: h.t, port: 'c' + +x[1], s: x[2] });
    }
  });
  out.skipped = skipped;
  out.path = path;
  out.blocks = heads.length;
  return out;
}

// 設定檔：只讀下列元素的下列屬性。
const attrsOf = (tag) => { const a = {}; for (const m of tag.matchAll(/([A-Za-z_][\w.-]*)="([^"]*)"/g)) a[m[1]] = m[2]; return a; };
const clean = (s) => { const v = String(s ?? '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim(); return /^[^\x00-\x1f]{1,60}$/.test(v) ? v : ''; };
function decodeText(bytes) {
  const head = latin1(bytes.subarray(0, 200));
  const enc = /encoding="([^"]+)"/i.exec(head)?.[1]?.toLowerCase() || 'utf-8';
  const label = /^gb[-_]?2312$|^gbk$|^gb18030$/.test(enc) ? 'gbk' : /^utf-?8$/.test(enc) ? 'utf-8' : 'latin1';
  try { return new TextDecoder(label, { fatal: false }).decode(bytes); } catch (e) { return latin1(bytes); }
}
function parseConfig(bytes) {
  const text = decodeText(bytes), serials = [], audio = [];
  const section = (name) => { const m = new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)</' + name + '>').exec(text); return m ? m[1] : ''; };
  for (const m of (section('Standard') + section('DAU')).matchAll(/<Serial\b([^>]*)>/g)) {
    const a = attrsOf(m[1]), com = /^\d{1,3}$/.test(a.com || '') ? +a.com : null;
    if (com != null) serials.push({ port: 'c' + com, number: com, name: clean(a.name), equipment: [clean(a.manufacturer), clean(a.model)].filter(Boolean).join(' ') });
  }
  for (const m of section('Audio').matchAll(/<Value\b([^>]*)>/g)) {
    const a = attrsOf(m[1]);
    // enable、configtype、channel 不是每份都有：沒寫的不猜（enabled 為 null）。channel 照檔內數字列出，和 A 資料夾的對應沒有記載。
    if (/^\d{1,2}$/.test(a.mic || '')) audio.push({ input: +a.mic, type: clean(a.configtype), position: clean(a.position),
      enabled: a.enable == null ? null : a.enable === '1', channel: /^\d{1,2}$/.test(a.channel || '') ? +a.channel : null });
  }
  return { serials: serials.sort((a, b) => a.number - b.number), audio: audio.sort((a, b) => a.input - b.input) };
}

function mapLimit(items, limit, fn, onDone) {
  const out = new Array(items.length);
  let next = 0, done = 0, failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (error) { failed = true; throw I18N.lostFile(error, items[i].e?.path); }
      if (failed) return;
      onDone?.(++done, items.length);
    }
  };
  return Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker)).then(() => out);
}
function validKnown(v, type) {
  const d = v?.dm100;
  if (!d || d.type !== type || !/^[0-9a-f]{64}$/.test(v.sha256 || '')) return false;
  if (type !== 'audio' || d.empty === true) return true;
  if (!Number.isInteger(d.rate) || !Number.isSafeInteger(d.samples) || d.samples <= 0) return false;
  if (d.codec === 'speex') return Number.isSafeInteger(d.frames) && d.frames > 0 && Number.isInteger(d.frame_bytes) && d.frame_bytes > 0 && typeof d.mode === 'string';
  return d.codec === 'mp2' && Number.isSafeInteger(d.last_frame) && d.last_frame >= 0
    && Number.isInteger(d.frame_size) && d.frame_size > 0 && Number.isInteger(d.trailing) && d.trailing >= 0;
}
// Speex：只收實例那種「整檔同一模式、剛好整數框、沒有頻內訊號或多餘位元」的檔；其他一律當作不認得，
// 以免把別種資料當成 Speex 解出雜音（任意位元在固定模式下都是合法的 Speex 音框，所以要靠整檔一致來排除）。
function speexInfo(bytes, path) {
  let s = null;
  try { s = speex().scan(bytes, path); } catch (e) { s = null; }
  const modes = s ? Object.keys(s.submodes || {}) : [];
  if (!s || !s.frames || modes.length !== 1 || s.trailingBits || bytes.length % s.frames) throw coreError('dm100.codec', { path });
  return { codec: 'speex', rate: s.rate, samples: s.samples, frames: s.frames, frame_bytes: bytes.length / s.frames, mode: modes[0] };
}
const AUDIO_FIELDS = { mp2: ['codec', 'rate', 'samples', 'frames', 'last_frame', 'frame_size', 'trailing'], speex: ['codec', 'rate', 'samples', 'frames', 'frame_bytes', 'mode'] };
const audioFields = (x) => x.empty ? { empty: true } : Object.fromEntries(AUDIO_FIELDS[x.codec].map((k) => [k, x[k]]));
async function indexEntries(entries, onProgress, options = {}) {
  const roots = new Set(), records = [], screens = [], configs = [], skipped = [];
  for (const e of entries) {
    const s = stampOf(e.path);
    if (s?.root != null) roots.add(s.root);
    if (s && (s.type === 'audio' || s.type === 'nmea')) records.push({ e, ...s });
    else if (s?.type === 'screen') screens.push({ path: e.path, file: e.file, size: e.size ?? e.file?.size, unit: s.kind, start: s.t, dm100: true });
    else if (s?.type === 'config') configs.push({ e, ...s });
    else skipped.push(e.path);
  }
  if (roots.size > 1) throw coreError('vdr.multipleRoots');
  let reused = 0;
  const M = mp2();
  const read = await mapLimit(records, READ_CONCURRENCY, async (r) => {
    const k = options.known && typeof options.known.get === 'function' ? options.known.get(r.e.path) : null;
    if (validKnown(k, r.type)) { reused++; return { sha256: k.sha256, ...k.dm100, reused: true }; }
    if (!r.e.file?.arrayBuffer) throw coreError('dm100.read', { path: r.e.path });
    const buffer = await r.e.file.arrayBuffer(), bytes = new Uint8Array(buffer), info = { type: r.type };
    if (r.type === 'audio' && !bytes.length) info.empty = true;
    else if (r.type === 'audio') try {
      if (M.header(bytes, 0)) {
        const s = M.scan(bytes, r.e.path);
        Object.assign(info, { codec: 'mp2', rate: s.rate, samples: s.samples, frames: s.frames, last_frame: s.offsets[s.offsets.length - 1],
          frame_size: bytes.length - s.trailing - s.offsets[s.offsets.length - 1], trailing: s.trailing });
      } else Object.assign(info, speexInfo(bytes, r.e.path));
    } catch (error) { if (!error.i18nKey) throw error; return { error }; } // a file cut short: named and not used
    return { sha256: options.hash ? await options.hash(buffer) : null, ...info, reused: false };
  }, onProgress);
  const audio = {}, channelInfo = {}, alignment = {}, logs = [], dm100Files = [], emptyAudio = {}, unread = [];
  records.forEach((r, i) => {
    const x = read[i];
    if (x.error) { unread.push({ path: r.e.path, start: r.t, until: r.t + 300000, error: x.error }); return; }
    const info = { type: x.type, ...(x.type === 'audio' ? audioFields(x) : {}) };
    dm100Files.push({ path: r.e.path, sha256: x.sha256, info });
    const base = { name: r.name, path: r.e.path, file: r.e.file, size: r.e.size ?? r.e.file?.size, ...(x.sha256 ? { sha256: x.sha256 } : {}) };
    if (r.type === 'nmea') { logs.push({ ...base, start: r.t, format: 'dm100' }); return; }
    // 0 byte 的錄音檔（實例：某聲道整段都是）不使用，按聲道計數列出。
    if (x.empty) { emptyAudio[r.kind] = (emptyAudio[r.kind] || 0) + 1; return; }
    (audio[r.kind] ||= []).push({ ...base, nameT: r.t, start: r.t, codec: x.codec, rate: x.rate, samples: x.samples, duration: x.samples / x.rate,
      ...(x.codec === 'mp2' ? { lastFrame: x.last_frame, frameSize: x.frame_size, trailing: x.trailing } : { frames: x.frames, frameBytes: x.frame_bytes, mode: x.mode }) });
  });
  for (const ch of Object.keys(audio).sort()) {
    const arr = audio[ch].sort((a, b) => a.nameT - b.nameT || a.path.localeCompare(b.path));
    if (arr.some(f => f.rate !== arr[0].rate || f.codec !== arr[0].codec)) throw coreError('dm100.mixedRate', { channel: ch });
    alignment[ch] = hldb().layoutChannel(arr, arr[0].rate);
    // 同一段裡相鄰的檔：解碼時先以前一檔最後一個音框接續濾波器（錄音機本身是一條連續的串流）。
    let k = 0;
    for (const run of alignment[ch]) { for (let j = 1; j < run.files; j++) arr[k + j].prev = arr[k + j - 1]; k += run.files; }
    channelInfo[ch] = { kind: 'Audio', number: +ch.slice(1) };
  }
  logs.sort((a, b) => a.start - b.start);
  // 設定：用錄音開始時有效的那一份（時間不晚於第一個時段的最後一份；都較晚就用最早的）。只用來標示名稱，讀不出來就不標示。
  let config = null;
  configs.sort((a, b) => a.t - b.t || a.seq - b.seq);
  // 0 byte 的設定檔（實例有 2 個）不選。
  const usable = configs.filter((x) => (x.e.size ?? x.e.file?.size) > 0);
  const firstPeriod = Math.min(...records.map(r => r.t)), chosen = usable.filter(x => x.t <= firstPeriod).pop() || usable[0];
  if (chosen?.e.file?.arrayBuffer) {
    try { config = { path: chosen.e.path, files: configs.length, ...parseConfig(new Uint8Array(await chosen.e.file.arrayBuffer())) }; }
    catch (e) { config = null; }
  }
  for (const x of configs) if (!config || x.e.path !== config.path) skipped.push(x.e.path);
  const periods = new Set(records.map(r => r.t)).size;
  screens.sort((a, b) => a.start - b.start || a.path.localeCompare(b.path));
  return { audio, logs, screens, unsupportedLogs: [], skipped, reused, channelInfo, dm100Files, unread,
    dm100: { periods, files: { audio: records.length - logs.length, nmea: logs.length, screens: screens.length, settings: configs.length },
      alignment, config, empty_audio: emptyAudio, codecs: [...new Set(Object.values(audio).flat().map(f => f.codec))].sort(),
      speex_modes: [...new Set(Object.values(audio).flat().filter(f => f.codec === 'speex').map(f => f.mode + ' ' + f.frameBytes + ' bytes'))].sort(),
      trailing_bytes: [...new Set(Object.values(audio).flat().filter(f => f.codec === 'mp2').map(f => f.trailing))].sort((a, b) => a - b) } };
}

const api = { isDm100Path, isRecordPath, isAudioName, stampOf, parseLog, parseConfig, parseScreen, screenImage, indexEntries };
root.VDRDm100 = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
