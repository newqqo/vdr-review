// 每分鐘一個資料夾的匯出（製造商不詳；錄音是 G.722.1 的 .itu）。格式依一份實例推定，不是原廠文件；不符就略過該檔並計數，不猜測。
//   <根>/<yyyy-mm-dd-hh-mm>/N.itu：聲道 N 這一分鐘的錄音。RIFF WAVE，格式碼 0x7221（G.722.1）、單聲道、16 kHz、平均 4000 bytes/秒；
//     資料是一個個 86 bytes 的區塊：6 bytes 區塊頭（實例一律 00 7D 00 00 00 50）加一個 80 bytes 的 G.722.1 音框（32 kbit/s，20 ms、320 樣本，
//     16 位元字低位元組在先）。實例每檔 3000 框＝60 秒，聲道 4 約每 20 分鐘有一檔少 50 框（59 秒）。
//     區塊頭不是這個樣子的區塊不當作聲音，解碼時當作遺失的音框（靜音），計數列出；整檔都不是、或檔頭就不是上述格式就不使用，按聲道計數
//     （實例最後半小時各聲道 29 檔從檔頭起整檔都是遞增的數字）。
//   <根>/<資料夾>/mNN.txt：序列埠 NN（設定檔 [comX] 的 comid）收到的 NMEA，一行一句：「"yyyy-mm-dd-hh-mm-ss 句子"」，時間到秒；
//     檔內夾雜的二進位資料不讀（計數）。實例的時間和資料夾名稱同一時鐘（VDR 系統時間），比 RMC 的 UTC 慢 5 秒。
//   <根>/<資料夾>/N.wav：同一分鐘的 16 位元 PCM（實例只有 8 分鐘有；和本工具的解碼結果逐樣本相同），不使用，只計數。
//   <根>/sys.ini：設定。只讀 [comX]（comid、句型、是否使用）與 [micX]（是否使用、錄在哪個聲道、位置）；其他段（含船舶識別與密碼）一律不讀。
// 時間：資料夾名稱是該分鐘開始的 VDR 系統時間（當作 UTC）；各聲道依樣本數首尾相接，偏差超過 MAX_SPREAD_S 就分段（例如少 1 秒的檔之後）。
// 解碼：每檔各自從頭解（不接前一檔），和製造商自己的播放程式相同；輸出保留 14 位元（最低 2 位元清除），如 ITU 參考解碼程式；
// 未通過參考解碼器位元檢查的音框照讀到的內容解出（不以前一框代替），實例中這樣才和製造商的 .wav 相同。實例 24 個 .wav 全部逐樣本相同。
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
const g7221 = () => root.VDRG7221 || (typeof module !== 'undefined' && module.exports ? require('./g7221.js') : null);

const FOLDER_RE = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})$/;
const AUDIO_RE = /^(\d{1,2})\.itu$/i, NMEA_RE = /^m(\d{2})\.txt$/i, PCM_RE = /^(\d{1,2})\.wav$/i, CONFIG_RE = /^sys\.ini$/i;
const BLOCK = 86, FRAME = 80, SAMPLES = 320, RATE = 16000, BIT_RATE = 32000;
const BLOCK_HEAD = [0x00, 0x7d, 0x00, 0x00, 0x00, 0x50];
const MAX_SPREAD_S = 0.5;
const READ_CONCURRENCY = 4;

const u16 = (b, o) => b[o] | b[o + 1] << 8;
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const parts = (path) => String(path).split(/[\\/]/);

// 路徑：資料夾名稱的分鐘與檔案種類；根資料夾（分鐘資料夾的上一層）用來確認只有一份匯出。
function stampOf(path) {
  const p = parts(path), name = p[p.length - 1], folder = p[p.length - 2] || '', m = FOLDER_RE.exec(folder);
  if (name.startsWith('._')) return null;
  if (!m) return CONFIG_RE.test(name) ? { type: 'config', root: p.slice(0, -1).join('/') } : null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  if (!Number.isFinite(t) || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31 || +m[4] > 23 || +m[5] > 59) return null;
  const rootPath = p.slice(0, -2).join('/');
  let x;
  if ((x = AUDIO_RE.exec(name))) return { type: 'audio', t, channel: +x[1], root: rootPath, folder };
  if ((x = NMEA_RE.exec(name))) return { type: 'nmea', t, port: +x[1], root: rootPath, folder };
  if ((x = PCM_RE.exec(name))) return { type: 'pcm', t, channel: +x[1], root: rootPath, folder };
  return null;
}
const isRecordPath = (path) => {
  if (!/\.(?:itu|txt)$/i.test(path)) return false;
  const s = stampOf(path); return !!s && (s.type === 'audio' || s.type === 'nmea');
};
const isItuPath = (path) => !!stampOf(path);

// RIFF WAVE（格式碼 0x7221）：檢查格式、找資料段，逐區塊看區塊頭。回傳區塊數、各區塊是否為 G.722.1 音框。
function parseWave(bytes, path = '') {
  const bad = () => { throw coreError('itu.format', { path }); };
  if (bytes.length < 12 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WAVE') bad();
  let o = 12, fmt = null, data = null;
  while (o + 8 <= bytes.length) {
    const id = tag(bytes, o), len = u32(bytes, o + 4);
    if (id === 'fmt ' && len >= 16 && o + 8 + len <= bytes.length) fmt = { tag: u16(bytes, o + 8), channels: u16(bytes, o + 10), rate: u32(bytes, o + 12), avg: u32(bytes, o + 16), align: u16(bytes, o + 20) };
    if (id === 'data') { data = { at: o + 8, len: Math.min(len, bytes.length - o - 8) }; break; }
    o += 8 + len + (len & 1);
  }
  if (!fmt || !data || fmt.tag !== 0x7221 || fmt.channels !== 1 || fmt.rate !== RATE || fmt.avg * 8 !== BIT_RATE || fmt.align !== BLOCK || data.len % BLOCK) bad();
  const blocks = data.len / BLOCK, good = new Uint8Array(blocks);
  let goodCount = 0;
  for (let k = 0; k < blocks; k++) {
    const b = data.at + k * BLOCK;
    let ok = true;
    for (let j = 0; j < 6; j++) if (bytes[b + j] !== BLOCK_HEAD[j]) { ok = false; break; }
    if (ok) { good[k] = 1; goodCount++; }
  }
  return { dataAt: data.at, blocks, good, goodCount, trailing: bytes.length - data.at - data.len };
}
// 連續 3 個以上（超過 0.05 秒）不是音框的區塊：這段沒有錄到聲音，列為缺段。回傳 [起, 迄) 的區塊編號。
function lostRuns(good) {
  const runs = [];
  for (let k = 0, from = 0; k <= good.length; k++) if (k === good.length || good[k]) { if (k - from >= 3) runs.push([from, k]); from = k + 1; }
  return runs;
}
// 一檔解碼：G.722.1 音框依序解；不是音框的區塊當作遺失（G.722.1 建議書 4.6 的補法：重用前一框的係數一次，連續遺失則用全零係數，近乎靜音）。輸出清除最低 2 位元（14 位元）。
function decode(bytes, path = '') {
  const w = parseWave(bytes, path), dec = g7221().decoder({ bitRate: BIT_RATE, wordOrder: 'le' });
  const pcm = new Int16Array(w.blocks * SAMPLES);
  let errors = 0;
  for (let k = 0; k < w.blocks; k++) {
    const out = dec.frame(bytes, w.dataAt + k * BLOCK + 6, !w.good[k]);
    if (w.good[k] && dec.flag) errors++;
    for (let i = 0; i < SAMPLES; i++) pcm[k * SAMPLES + i] = out[i] & ~3;
  }
  return { pcm, frames: w.blocks, erased: w.blocks - w.goodCount, errors };
}

// NMEA 文字檔：「"yyyy-mm-dd-hh-mm-ss 句子"」。時間是行首的 VDR 系統時間（到秒）；不合格式的行（含檔內的二進位資料）不讀，計數。
const LINE_RE = /^"(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2}) ([$!][^\x00-\x1f\x7f"]{5,})"?$/;
function parseLog(bytes, start, path = '') {
  const port = +(NMEA_RE.exec(parts(path).pop()) || [])[1];
  const out = [];
  let skipped = 0, text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line) continue;
    const m = LINE_RE.exec(line);
    if (!m || !Number.isFinite(port)) { skipped++; continue; }
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    if (!Number.isFinite(t)) { skipped++; continue; }
    out.push({ t, port: 'c' + port, s: m[7] });
  }
  out.skipped = skipped;
  return out;
}

// 設定檔：只讀 [comX] 與 [micX] 段的指定欄位，其他段整段跳過（不解讀、不保留）。
function decodeText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch (e) { try { return new TextDecoder('gbk').decode(bytes); } catch (x) { let s = ''; for (const c of bytes) s += String.fromCharCode(c); return s; } }
}
function parseConfig(bytes) {
  const serials = [], mics = [];
  let cur = null;
  const clean = (s) => String(s || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60);
  for (const raw of decodeText(bytes).split(/\r?\n/)) {
    const line = raw.trim(), sec = /^\[(com|mic)(\d{1,2})\]$/i.exec(line);
    if (/^\[.*\]$/.test(line)) { cur = sec ? { kind: sec[1].toLowerCase(), n: +sec[2], v: {} } : null; if (cur) (cur.kind === 'com' ? serials : mics).push(cur); continue; }
    if (!cur) continue;
    const kv = /^([a-z_]+)\s*=\s*(.*)$/i.exec(line);
    if (kv && ['comid', 'id', 'bln_use', 'blnuse', 'testif', 'ch', 'position'].includes(kv[1].toLowerCase())) cur.v[kv[1].toLowerCase()] = clean(kv[2]);
  }
  return {
    serials: serials.filter(s => /^\d{1,2}$/.test(s.v.comid || '')).map(s => ({ port: 'c' + +s.v.comid, number: +s.v.comid, name: 'COM' + s.n,
      sentences: (s.v.id || '').split(',').map(x => x.trim()).filter(x => /^[A-Z]{3}$/.test(x)), off: s.v.bln_use === '0' })).sort((a, b) => a.number - b.number || a.name.localeCompare(b.name)),
    audio: mics.map(m => ({ input: m.n, channel: /^\d{1,2}$/.test(m.v.ch || '') ? +m.v.ch : null, position: m.v.position || '', enabled: m.v.blnuse === '1',
      self_test: m.v.testif === '1' })).sort((a, b) => a.input - b.input),
  };
}

// 各聲道依樣本數首尾相接；與資料夾時間的偏差超過 MAX_SPREAD_S 就另起一段。整段平移到偏差的中間。
function layoutChannel(files, rate) {
  const alignment = typeof module !== 'undefined' && module.exports ? require('./alignment.js') : root.VDRAlignment;
  const runs = alignment.runs(files, rate, 'stamp', MAX_SPREAD_S);
  const bounds = (r) => { let cum = 0; return r.map(f => { const b = cum - (f.stamp - r[0].stamp) * rate / 1000; cum += f.samples; return b; }); };
  return runs.map(r => {
    const b = bounds(r), lo = Math.min(...b), hi = Math.max(...b), pos = -(lo + hi) / 2;
    let cum = 0;
    r.forEach((f) => { f.start = r[0].stamp + (pos + cum) * 1000 / rate; cum += f.samples; });
    return { first_utc: new Date(r[0].stamp).toISOString(), files: r.length, offset_s: +(pos / rate).toFixed(4), max_off_s: +((hi - lo) / 2 / rate).toFixed(4) };
  });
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
function validKnown(v) {
  const x = v?.itu;
  if (!x || !/^[0-9a-f]{64}$/.test(v.sha256 || '')) return false;
  if (x.not_wave === true) return true;
  return Number.isSafeInteger(x.blocks) && x.blocks >= 0 && Number.isSafeInteger(x.good) && x.good >= 0 && x.good <= x.blocks && Number.isInteger(x.data_at) && x.data_at > 0
    && (x.lost === undefined || Array.isArray(x.lost) && x.lost.every((r, i) => Array.isArray(r) && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= (i ? x.lost[i - 1][1] : 0) && r[1] > r[0] && r[1] <= x.blocks));
}

async function indexEntries(entries, onProgress, options = {}) {
  const roots = new Set(), audioFiles = [], logs = [], skipped = [], configs = [];
  const pcm = {};
  for (const e of entries) {
    const s = stampOf(e.path);
    if (s?.type === 'audio') { roots.add(s.root); audioFiles.push({ e, ...s }); }
    else if (s?.type === 'nmea') { roots.add(s.root); logs.push({ name: parts(e.path).pop(), path: e.path, file: e.file, size: e.size ?? e.file?.size, start: s.t, format: 'itu' }); }
    else if (s?.type === 'pcm') { pcm[s.channel] = (pcm[s.channel] || 0) + 1; skipped.push(e.path); }
    else if (s?.type === 'config') configs.push({ e, ...s });
    else skipped.push(e.path);
  }
  if (roots.size > 1) throw coreError('vdr.multipleRoots');
  let reused = 0;
  const read = await mapLimit(audioFiles, READ_CONCURRENCY, async (r) => {
    const k = options.known && typeof options.known.get === 'function' ? options.known.get(r.e.path) : null;
    if (validKnown(k)) { reused++; return { sha256: k.sha256, ...k.itu }; }
    if (!r.e.file?.arrayBuffer) throw coreError('itu.read', { path: r.e.path });
    const buffer = await r.e.file.arrayBuffer(), sha256 = options.hash ? await options.hash(buffer) : null;
    let w;
    try { w = parseWave(new Uint8Array(buffer), r.e.path); }
    catch (err) { if (err.i18nKey !== 'core.itu.format') throw err; return { sha256, not_wave: true, blocks: 0, good: 0 }; }
    const lost = lostRuns(w.good);
    return { sha256, blocks: w.blocks, good: w.goodCount, data_at: w.dataAt, ...(lost.length ? { lost } : {}) };
  }, onProgress);
  const audio = {}, channelInfo = {}, alignment = {}, ituFiles = [], notAudio = {}, partly = {}, short = {};
  audioFiles.forEach((r, i) => {
    const x = read[i], ch = 'A' + r.channel;
    ituFiles.push({ path: r.e.path, sha256: x.sha256, info: x.not_wave ? { not_wave: true } : { blocks: x.blocks, good: x.good, data_at: x.data_at, ...(x.lost ? { lost: x.lost } : {}) } });
    if (x.not_wave || !x.good) { notAudio[ch] = (notAudio[ch] || 0) + 1; return; }
    if (x.good < x.blocks) partly[ch] = (partly[ch] || 0) + 1;
    (audio[ch] ||= []).push({ name: parts(r.e.path).pop(), path: r.e.path, file: r.e.file, size: r.e.size ?? r.e.file?.size, ...(x.sha256 ? { sha256: x.sha256 } : {}),
      codec: 'g7221', rate: RATE, samples: x.blocks * SAMPLES, duration: x.blocks * SAMPLES / RATE, frames: x.blocks, erasedBlocks: x.blocks - x.good, ...(x.lost ? { lost: x.lost.map(([a, b]) => [a * SAMPLES, b * SAMPLES]) } : {}),
      stamp: r.t, nameT: r.t, start: r.t, channelNumber: r.channel });
  });
  for (const ch of Object.keys(audio).sort((a, b) => +a.slice(1) - +b.slice(1))) {
    const arr = audio[ch].sort((a, b) => a.stamp - b.stamp || a.path.localeCompare(b.path));
    const common = arr.map(f => f.frames).sort((a, b) => a - b)[arr.length >> 1];
    short[ch] = arr.filter(f => f.frames < common).length;
    alignment[ch] = layoutChannel(arr, RATE);
    channelInfo[ch] = { kind: 'Audio', number: +ch.slice(1) };
  }
  logs.sort((a, b) => a.start - b.start || a.path.localeCompare(b.path));
  let config = null;
  const chosen = configs.find(c => roots.has(c.root));
  if (chosen?.e.file?.arrayBuffer) {
    try { config = { path: chosen.e.path, ...parseConfig(new Uint8Array(await chosen.e.file.arrayBuffer())) }; } catch (e) { config = null; }
  }
  for (const c of configs) if (!config || c.e.path !== config.path) skipped.push(c.e.path);
  // The files were read side by side: list the channels in their own order, not in the order the reads ended.
  const byChannel = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })));
  const minutes = new Set(audioFiles.map(r => r.t).concat(logs.map(l => l.start))).size;
  return { audio, logs, screens: [], unsupportedLogs: [], skipped, reused, channelInfo, ituFiles,
    itu: { minutes, files: { audio: audioFiles.length, nmea: logs.length, pcm_copies: Object.values(pcm).reduce((a, b) => a + b, 0) },
      alignment, config, not_audio_files: byChannel(notAudio), partly_not_audio_files: byChannel(partly), short_files: byChannel(short),
      erased_blocks: Object.values(audio).flat().reduce((n, f) => n + f.erasedBlocks, 0),
      frame_check: 'block header 00 7D 00 00 00 50' } };
}

const api = { isItuPath, isRecordPath, stampOf, parseWave, lostRuns, decode, parseLog, parseConfig, layoutChannel, indexEntries, MAX_SPREAD_S };
root.VDRItu = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
