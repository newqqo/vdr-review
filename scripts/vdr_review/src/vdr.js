// JRC VDR 原始資料讀取：已觀察的 G.726 分鐘檔與 AAC 單筆容器、Log（NMEA）與 AIS。
// 格式驗證不等於機型認證；1800／1900／1950 仍須各機型實例比對，遇到不符的檔頭即停止，不猜測。
(function (root) {
  'use strict';
  const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
  const ui = (key, params) => I18N.t('core.' + key, params);
  // FURUNO Live Player 抽取資料夾另由 furuno.js 讀取；這裡只負責分流。
  const furuno = () => root.VDRFuruno || (typeof module !== 'undefined' && module.exports ? require('./furuno.js') : null);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}

  const AUDIO_RE = /^([AC]\d)(\d{2})(\d{2})(\d{2})\.dat$/i;
  const AAC_RE = /^([AC]\d)_.+\.dat$/i;
  // L0mmsscc.log：每筆以分鐘內位移計時；L_mmsscc.log（Internal_Storage）：每筆自帶 UTC 時間。
  const LOG_RE = /^L(\d|_)(\d{2})(\d{2})(\d{2})\.log$/i;
  const FOLDER_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/;
  const CHANNEL_RE = /^(?:A[1-6]|C[12])$/;
  const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

  // Date.UTC 會把 2/30、24:00 等正規化到另一日，不能用來默認修正證據時標。
  function strictUtc(year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
    if (![year, month, day, hour, minute, second, ms].every(Number.isInteger)
        || year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31
        || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59 || ms < 0 || ms > 999) return null;
    const t = Date.UTC(year, month - 1, day, hour, minute, second, ms), d = new Date(t);
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? t : null;
  }
  function folderUtc(fm) { return strictUtc(+fm[1], +fm[2], +fm[3], +fm[4], +fm[5]); }
  function pathUtc(fm, m) { return strictUtc(+fm[1], +fm[2], +fm[3], +fm[4], +m[2], +m[3], +m[4] * 10); }
  function ascii(bytes, start, end) { return String.fromCharCode(...bytes.subarray(start, end)); }
  function be32(bytes, o) { return ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0; }
  function headerHex(bytes, size) { return Array.from(bytes.subarray(0, size), (b) => b.toString(16).padStart(2, '0')).join(''); }
  function recordingRoot(parts) {
    const base = parts.slice(0, -3);
    if (base[base.length - 1]?.toLowerCase() === 'internal_storage') base.pop();
    return base.join('/');
  }
  function oneRoot(roots) {
    if (roots.size > 1) throw coreError('vdr.multipleRoots');
  }
  function sortIndex(result) {
    for (const k of Object.keys(result.audio)) result.audio[k].sort((a, b) => a.start - b.start || a.path.localeCompare(b.path));
    result.logs.sort((a, b) => a.start - b.start);
    return result;
  }

  // 依路徑分類檔案；entries：[{path:'.../Audio/202601011000/A1000000.dat', file}]
  function classify(entries) {
    const audio = {}, logs = [], unsupportedLogs = [], skipped = [], roots = new Set();
    for (const e of entries) {
      const parts = e.path.split(/[\\/]/);
      const name = parts[parts.length - 1], folder = parts[parts.length - 2] || '';
      const fm = FOLDER_RE.exec(folder);
      const kind = (parts[parts.length - 3] || '').toLowerCase();
      let m;
      if (fm && kind === 'audio' && (m = AUDIO_RE.exec(name))) {
        roots.add(recordingRoot(parts));
        const start = pathUtc(fm, m);
        if (folderUtc(fm) == null || start == null || !CHANNEL_RE.test(m[1].toUpperCase())) throw coreError('vdr.audioTime', { path: e.path });
        (audio[m[1].toUpperCase()] ||= []).push({ start, name, folder, path: e.path, file: e.file, size: e.size ?? e.file?.size });
      } else if (fm && kind === 'log' && (m = LOG_RE.exec(name))) {
        roots.add(recordingRoot(parts));
        const start = pathUtc(fm, m);
        if (folderUtc(fm) == null || start == null) throw coreError('vdr.logTime', { path: e.path });
        logs.push({ start, name, folder, path: e.path, file: e.file, size: e.size ?? e.file?.size, format: m[1] === '_' ? 'stamped' : 'offset' });
      } else {
        if (kind === 'log' && /\.log$/i.test(name)) unsupportedLogs.push(e.path);
        skipped.push(e.path);
      }
    }
    oneRoot(roots);
    return sortIndex({ audio, logs, unsupportedLogs, skipped });
  }

  // 只有錄音（G.726、AAC）與航行 Log 會被讀取；其他檔只列出路徑。走訪資料夾時據此決定哪些檔要開啟。
  function jrcPath(path) {
    const parts = String(path).split(/[\\/]/), name = parts[parts.length - 1];
    const kind = (parts[parts.length - 3] || '').toLowerCase();
    if (!FOLDER_RE.test(parts[parts.length - 2] || '')) return false;
    return (kind === 'audio' && (AAC_RE.test(name) || AUDIO_RE.test(name))) || (kind === 'log' && LOG_RE.test(name));
  }
  function recognizedPath(path) { return jrcPath(path) || !!furuno()?.isFurunoPath(path); }
  // 沿用先前完整讀過、且大小與修改時間都沒變的 AAC 記錄（呼叫端負責比對）。格式不完整就重新讀檔；
  // 播放時每個記錄仍會重算 SHA-256 並和這裡的值比對。
  function knownAac(known, e, channel) {
    const k = known && typeof known.get === 'function' ? known.get(e.path) : null;
    const ok = k && k.channel === channel && Number.isSafeInteger(k.start) && k.rate === (channel[0] === 'A' ? 16000 : 8000)
      && Number.isSafeInteger(k.frames) && k.frames > 0 && k.duration === k.frames * 1024 / k.rate
      && /^\d{16}$/.test(k.recordedTimestamp || '') && /^[0-9a-f]{64}$/.test(k.sha256 || '');
    return ok ? k : null;
  }

  // 讀取 AAC 的容器時間，不以資料夾分鐘猜測。逐檔驗證，不把音訊 payload 留在索引中。
  // onProgress(done, total)：每讀完一個 AAC 記錄回報一次；從光碟讀數千個檔要好幾分鐘，畫面需要進度。
  // options.hash(buffer)：讀檔時順便算 SHA-256，之後算錄音識別碼不必再讀一次。
  // options.known：Map(path → 先前的記錄與 SHA-256)，命中的檔不再讀取；result.reused 為沿用的數量。
  async function indexEntries(entries, onProgress, options = {}) {
    const fur = furuno();
    if (fur && entries.some(e => fur.isBlockPath(e.path))) {
      // 一次只讀一份錄音：FURUNO 區塊和 JRC 錄音／Log 同時出現就停止。
      if (entries.some(e => jrcPath(e.path))) throw coreError('vdr.multipleRoots');
      return fur.indexEntries(entries, onProgress, options);
    }
    const legacy = [], modern = [], roots = new Set();
    for (const e of entries) {
      const parts = e.path.split(/[\\/]/), name = parts[parts.length - 1];
      const kind = (parts[parts.length - 3] || '').toLowerCase();
      const fm = FOLDER_RE.exec(parts[parts.length - 2] || ''), am = AAC_RE.exec(name);
      if (fm && kind === 'audio' && am) {
        if (folderUtc(fm) == null) throw coreError('vdr.folderDate', { path: e.path });
        roots.add(recordingRoot(parts)); modern.push({ e, parts, am });
      } else {
        legacy.push(e);
        if (fm && ((kind === 'audio' && AUDIO_RE.test(name)) || (kind === 'log' && LOG_RE.test(name)))) roots.add(recordingRoot(parts));
      }
    }
    oneRoot(roots);
    const result = classify(legacy);
    for (const arr of Object.values(result.audio)) {
      for (const f of arr) {
        const rate = f.path.split(/[\\/]/).pop()[0].toUpperCase() === 'A' ? 14000 : 8000;
        // 檔頭於載入時再驗證；先依已驗證格式的固定長度拒絕截斷或不同取樣率。
        if (f.size != null && f.size !== rate * 60 * 3 / 8 + 34) throw coreError('vdr.minuteFile', { path: f.path });
        Object.assign(f, { codec: 'g726', rate, duration: 60 });
      }
    }
    let reused = 0;
    for (const [k, { e, parts, am }] of modern.entries()) {
      const channel = am[1].toUpperCase();
      let rec = knownAac(options.known, e, channel), hash = rec ? rec.sha256 : null;
      if (rec) reused++;
      else {
        if (!e.file?.arrayBuffer) throw coreError('vdr.aacRead', { path: e.path });
        const buffer = await e.file.arrayBuffer();
        rec = readAudioRecord(new Uint8Array(buffer), channel);
        if (rec.codec !== 'aac') throw coreError('vdr.aacName', { path: e.path });
        if (options.hash) hash = await options.hash(buffer);
      }
      (result.audio[rec.channel] ||= []).push({ start: rec.start, name: parts[parts.length - 1], folder: parts[parts.length - 2],
        path: e.path, file: e.file, size: e.size ?? e.file?.size, codec: 'aac', rate: rec.rate,
        duration: rec.duration, frames: rec.frames, recordedTimestamp: rec.recordedTimestamp, ...(hash ? { sha256: hash } : {}) });
      onProgress?.(k + 1, modern.length);
    }
    result.reused = reused;
    return sortIndex(result);
  }

  // 音訊分鐘檔：32 bytes 檔頭（"VoyageDtRec "…、第26–29 byte 為 big-endian 長度＝檔長−32、第30–31 byte 為 CRLF），
  // 其後為 G.726 3-bit 資料，檔尾 CRLF 不屬音訊。
  function parseAudioRecord(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 34) throw coreError('vdr.short34');
    const head = String.fromCharCode(...bytes.subarray(0, 12));
    if (head !== 'VoyageDtRec ') throw coreError('vdr.header');
    const declared = be32(bytes, 26);
    if (bytes[30] !== 13 || bytes[31] !== 10 || declared !== bytes.length - 32) {
      if (bytes.length >= 80 && bytes[44] === 0xFF && bytes[45] === 0xFF && be32(bytes, 48) === bytes.length - 80)
        throw coreError('vdr.aacNotG726');
      if (bytes[30] !== 13 || bytes[31] !== 10) throw coreError('vdr.headerCrlf');
      throw coreError('vdr.length', { declared, actual: bytes.length - 32 });
    }
    if (bytes[bytes.length - 2] !== 13 || bytes[bytes.length - 1] !== 10) throw coreError('vdr.trailer');
    const payload = bytes.subarray(32, bytes.length - 2);
    return { payload, headerHex: headerHex(bytes, 32) };
  }

  function readAudioRecord(bytes, channel) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 34) throw coreError('vdr.short');
    if (channel != null && !CHANNEL_RE.test(channel)) throw coreError('vdr.channel', { channel });
    // G.726 payload 可偶然含 FF FF；已成立的 32-byte 容器不能因此被誤判成 AAC。
    const isLegacy = bytes[30] === 13 && bytes[31] === 10 && be32(bytes, 26) === bytes.length - 32;
    const isAac = !isLegacy && bytes.length >= 80 && ascii(bytes, 0, 11) === 'VoyageDtRec'
      && bytes[44] === 0xff && bytes[45] === 0xff;
    if (!isAac) {
      if (!channel) throw coreError('vdr.channelRequired');
      const rec = parseAudioRecord(bytes), rate = channel[0] === 'A' ? 14000 : 8000;
      if (rec.payload.length !== rate * 60 * 3 / 8) throw coreError('vdr.minuteFormat');
      return { ...rec, codec: 'g726', rate, duration: 60, samples: rate * 60, channel };
    }
    if (bytes.length < 87 || !/^VoyageDtRec \d{16}/.test(ascii(bytes, 0, 44))
        || ![1, 2].includes(bytes[46]) || bytes[47] !== 0) throw coreError('vdr.aacHeader');
    const trailer = [0, 0, 13, 10, 0, 0, 13, 10];
    if (be32(bytes, 48) !== bytes.length - 80 || !trailer.every((v, i) => bytes[bytes.length - 8 + i] === v)) throw coreError('vdr.aacLength');
    const stamp = ascii(bytes, 52, 68), ch = ascii(bytes, 68, 70);
    if (!/^\d{16}$/.test(stamp) || ascii(bytes, 12, 28) !== stamp) throw coreError('vdr.aacTimes');
    const start = strictUtc(+stamp.slice(0, 4), +stamp.slice(4, 6), +stamp.slice(6, 8), +stamp.slice(8, 10),
      +stamp.slice(10, 12), +stamp.slice(12, 14), +stamp.slice(14, 16) * 10);
    if (start == null) throw coreError('vdr.aacTime');
    if (!CHANNEL_RE.test(ch) || bytes[70] !== 0 || bytes[71] !== 0 || bytes[46] !== (ch[0] === 'A' ? 1 : 2)
        || (channel && channel !== ch)) throw coreError('vdr.aacChannel');
    const payload = bytes.subarray(72, bytes.length - 8);
    let pos = 0, frames = 0, rate = null, profile = null;
    while (pos < payload.length) {
      const h = payload.subarray(pos, pos + 7);
      if (h.length < 7 || h[0] !== 0xff || (h[1] & 0xf6) !== 0xf0) throw coreError('vdr.adtsHeader', { position: pos });
      const ri = (h[2] >> 2) & 15, r = AAC_RATES[ri], channels = ((h[2] & 1) << 2) | (h[3] >> 6);
      const size = ((h[3] & 3) << 11) | (h[4] << 3) | (h[5] >> 5), headerSize = h[1] & 1 ? 7 : 9;
      const currentProfile = (h[2] >> 6) + 1;
      if (currentProfile !== 2) throw coreError('vdr.aacProfile');
      if (!r || r !== (ch[0] === 'A' ? 16000 : 8000) || channels !== 1) throw coreError('vdr.aacMono');
      if (size < headerSize || pos + size > payload.length || (h[6] & 3)) throw coreError('vdr.adtsLength');
      if (rate != null && (rate !== r || profile !== currentProfile)) throw coreError('vdr.aacChanged');
      rate = r; profile = currentProfile; pos += size; frames++;
    }
    if (!frames) throw coreError('vdr.aacEmpty');
    return { payload, codec: 'aac', rate, duration: frames * 1024 / rate, frames, samples: frames * 1024,
      channel: ch, start, recordedTimestamp: stamp, profile, headerHex: headerHex(bytes, 72) };
  }

  // 由 payload 長度推定取樣率（假設每檔60秒、3-bit），並檢查是否為常見值
  function inferRate(payloadBytes, codeSize = 3, seconds = 60) {
    const r = payloadBytes * 8 / codeSize / seconds;
    const common = [8000, 11025, 12000, 14000, 16000, 22050, 24000];
    return { rate: Math.round(r), exact: Number.isInteger(r), common: common.includes(Math.round(r)) };
  }

  // Log（offset）：每筆 0xFFFF＋2 bytes 分鐘內位移（1/256 秒）＋2 bytes 埠號＋NMEA 句＋CRLF
  // Log（stamped）：見 parseStampedLog；兩者都回傳 [{t（毫秒）, port, s}]
  function parseLog(bytes, startMs, { format = 'offset', path = '' } = {}) {
    if (format === 'stamped') return parseStampedLog(bytes, path);
    const out = [];
    for (let i = 0; i + 7 < bytes.length; i++) {
      if (bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF) continue;
      const c = bytes[i + 6];
      if (c !== 0x24 && c !== 0x21) continue; // $ 或 !
      let j = i + 6;
      while (j < bytes.length && bytes[j] !== 13 && bytes[j] !== 10 && j - i < 200) j++;
      if (j >= bytes.length || bytes[j] !== 13) continue;
      const off = (bytes[i + 2] << 8) | bytes[i + 3];
      const port = (bytes[i + 4] << 8) | bytes[i + 5];
      let s = '';
      for (let k = i + 6; k < j; k++) s += String.fromCharCode(bytes[k]);
      out.push({ t: startMs + off * 1000 / 256, port, s });
      i = j;
    }
    return out;
  }

  // 44 bytes 檔頭："VoyageDtRec "＋16 位數時間＋01 00＋…＋第32–35 byte 為紀錄區總長（檔長−48）＋CRLF。
  // 每筆：FF FF＋01 00＋4 bytes 句長（含 CRLF）＋16 位數 UTC 時間（百分之一秒）＋2 bytes 埠號＋6 bytes 未用＋NMEA 句＋00 00 CR LF；
  // 檔尾再一組 00 00 CR LF。依已觀察的 Internal_Storage 檔案；框架不符即停止，不猜測。
  function parseStampedLog(bytes, path) {
    const bad = (position) => { throw coreError('vdr.logFormat', { path, position }); };
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || !/^\d{16}$/.test(ascii(bytes, 12, 28))
        || bytes[28] !== 1 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10
        || !suffix(bytes.length - 4)) bad(0);
    const out = [], end = bytes.length - 4;
    for (let i = 44; i < end;) {
      if (i + 36 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 2] !== 1 || bytes[i + 3] !== 0) bad(i);
      const length = be32(bytes, i + 4), body = i + 32, next = body + length + 4, stamp = ascii(bytes, i + 8, i + 24);
      const t = /^\d{16}$/.test(stamp) ? strictUtc(+stamp.slice(0, 4), +stamp.slice(4, 6), +stamp.slice(6, 8), +stamp.slice(8, 10),
        +stamp.slice(10, 12), +stamp.slice(12, 14), +stamp.slice(14, 16) * 10) : null;
      if (length < 2 || length > 4096 || next > end || t == null || bytes[body + length - 2] !== 13 || bytes[body + length - 1] !== 10
          || !suffix(body + length)) bad(i);
      out.push({ t, port: (bytes[i + 24] << 8) | bytes[i + 25], s: ascii(bytes, body, body + length - 2) });
      i = next;
    }
    return out;
  }

  function checksumOk(s) {
    const star = s.lastIndexOf('*');
    if (star < 0) return true;
    if (!/^[0-9a-f]{2}$/i.test(s.slice(star + 1))) return false;
    let x = 0;
    for (let k = 1; k < star; k++) x ^= s.charCodeAt(k);
    return x === parseInt(s.slice(star + 1, star + 3), 16);
  }

  function nmeaLatLon(v, h, negative) {
    const latitude = negative === 'S', max = latitude ? 90 : 180;
    if (!v || !(latitude ? ['N', 'S'] : ['E', 'W']).includes(h)
        || !(latitude ? /^\d{4}(?:\.\d+)?$/ : /^\d{5}(?:\.\d+)?$/).test(v)) return null;
    const d = Math.floor(+v / 100), m = +v - d * 100;
    if (m >= 60 || d > max || (d === max && m !== 0)) return null;
    let x = d + m / 60;
    if (h === negative) x = -x;
    return Number.isFinite(x) ? x : null;
  }
  function finiteField(value, min, max, exclusive = false) {
    if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
    const n = +value;
    return Number.isFinite(n) && n >= min && (exclusive ? n < max : n <= max) ? n : null;
  }
  const navMode = (mode) => !mode || /^[ADEFMPRS]+$/.test(mode);

  // 逐秒航行資料：{utc（秒）, lat, lon, sog, cog, hdg, stw}；同秒多筆取最後一筆
  function navSeries(records) {
    const by = new Map();
    const zda = [];
    const get = (t) => { const k = Math.floor(t / 1000); let o = by.get(k); if (!o) { o = { utc: k }; by.set(k, o); } return o; };
    for (const r of records) {
      if (!Number.isFinite(r.t) || typeof r.s !== 'string' || r.s[0] !== '$' || !checksumOk(r.s)) continue;
      const f = r.s.split('*')[0].split(','), type = f[0].slice(3);
      const o = () => get(r.t);
      const assign = (key, value, min, max, exclusive = false) => { const n = finiteField(value, min, max, exclusive); if (n != null) o()[key] = n; };
      if (type === 'GGA' && /^[1-8]$/.test(f[6] || '')) { const a = nmeaLatLon(f[2], f[3], 'S'), b = nmeaLatLon(f[4], f[5], 'W'); if (a != null && b != null) Object.assign(o(), { lat: a, lon: b }); }
      else if (type === 'GNS' && f[6] && navMode(f[6])) { const a = nmeaLatLon(f[2], f[3], 'S'), b = nmeaLatLon(f[4], f[5], 'W'); if (a != null && b != null) Object.assign(o(), { lat: a, lon: b }); }
      else if (type === 'RMC' && f[2] === 'A' && navMode(f[12])) { const a = nmeaLatLon(f[3], f[4], 'S'), b = nmeaLatLon(f[5], f[6], 'W'); if (a != null && b != null) Object.assign(o(), { lat: a, lon: b }); assign('sog', f[7], 0, 200); assign('cog', f[8], 0, 360, true); }
      else if (type === 'VTG' && navMode(f[9])) { if (f[2] === 'T') assign('cog', f[1], 0, 360, true); if (f[6] === 'N') assign('sog', f[5], 0, 200); }
      else if (type === 'HDT' && f[2] === 'T') assign('hdg', f[1], 0, 360, true);
      else if (type === 'THS' && f[2] === 'A') assign('hdg', f[1], 0, 360, true);
      else if (type === 'VBW' && f[3] === 'A') assign('stw', f[1], -200, 200);
      else if (type === 'VHW' && f[6] === 'N') assign('stw', f[5], 0, 200);
      else if (type === 'ZDA' && f[1] && f[4]) {
        const tm = /^(\d{2})(\d{2})(\d{2})(?:\.(\d+))?$/.exec(f[1]);
        if (!tm || !/^\d{4}$/.test(f[4]) || !/^\d{1,2}$/.test(f[2]) || !/^\d{1,2}$/.test(f[3])) continue;
        const z = strictUtc(+f[4], +f[3], +f[2], +tm[1], +tm[2], +tm[3], +((tm[4] || '').padEnd(3, '0').slice(0, 3)));
        if (z != null) zda.push((r.t - z) / 1000);
      }
    }
    const series = [...by.values()].sort((a, b) => a.utc - b.utc);
    return { series, zdaOffsets: zda };
  }

  // ---- 操船資料與警報 ----
  // 依公開的 IEC 61162-1（NMEA 0183）欄位定義解讀，不用原廠設定或程式。每筆保留 VDR 收到時間（t）與來源（port）。
  // 數值只取狀態有效（A）的；車鐘、操舵模式與各種警報只在狀態變化時列為事件（第一次出現的警報若正在發生也列）。
  // 回傳 { values: { rudder, order, steer, telegraph, thruster, rot, wind, depth }（各依時間排序）, events }。
  // 代碼保留原值（例如車鐘 '05'），文字由介面依語言對照。
  const ACTIVE_FIRST = { alr: (s) => s.cond === 'A', alf: (s) => s.state !== 'N', ala: (s) => /^[HJLKX]$/.test(s.cond),
    fir: (s) => /^[AX]$/.test(s.cond), wat: (s) => s.cond !== '' && !/^[NV]$/.test(s.cond) };
  const CONNING_TYPES = new Set(['RSA', 'ROR', 'HTD', 'ETL', 'TRC', 'TRD', 'ROT', 'MWV', 'MWD', 'DPT', 'DBT', 'ALR', 'ALF', 'ALA', 'FIR', 'WAT', 'EVE']);
  function conningSeries(records) {
    const values = { rudder: [], order: [], steer: [], telegraph: [], thruster: [], rot: [], wind: [], depth: [] }, events = [];
    const last = new Map(), alfExtra = new Map(), eveLast = new Map();
    const num = (v, min, max) => finiteField(v, min, max);
    const signed = (v, side) => { const n = num(v, 0, 180); return n == null ? null : side === 'L' ? -n : side === 'R' ? n : null; };
    // 同一個 key 的狀態變了才記；state 相同（含只是重送）不記。第一次出現：first(state) 為真才記，沒有前一個狀態。
    const change = (key, state, ev, first) => {
      const sig = JSON.stringify(state), prev = last.get(key);
      last.set(key, { sig, state });
      if (prev ? prev.sig === sig : !(first && first(state))) return null;
      const e = { ...ev, ...state, prev: prev ? prev.state : null };
      events.push(e); return e;
    };
    const sorted = records.filter((r) => Number.isFinite(r.t) && typeof r.s === 'string' && r.s[0] === '$' && r.s[6] === ',' && CONNING_TYPES.has(r.s.slice(3, 6)) && checksumOk(r.s))
      .sort((a, b) => a.t - b.t);
    for (const r of sorted) {
      const f = r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','), tag = f[0].slice(1);
      if (tag[0] === 'P' || tag.length !== 5) continue;
      const talker = tag.slice(0, 2), type = tag.slice(2), src = r.port ?? null, base = { t: r.t, port: src, talker };
      const k = (...parts) => [type, src, talker, ...parts].join('\u0001');
      if (type === 'RSA' || type === 'ROR') {
        const a = f[2] === 'A' ? num(f[1], -90, 90) : null, b = f[4] === 'A' ? num(f[3], -90, 90) : null;
        if (a != null || b != null) values[type === 'RSA' ? 'rudder' : 'order'].push({ ...base, stbd: a, portSide: b, loc: type === 'ROR' ? f[5] || '' : '' });
      } else if (type === 'HTD') {
        const mode = /^[MSHTR]$/.test(f[4] || '') ? f[4] : null;
        if (!mode) continue;
        values.steer.push({ ...base, mode, rudder: signed(f[2], f[3]), heading: num(f[10], 0, 360), track: num(f[12], 0, 360) });
        change(k(), { mode }, { ...base, kind: 'steer' });
      } else if (type === 'ETL') {
        const order = f[2] === 'O' ? 'O' : f[2] === 'A' ? 'A' : null, lever = /^\d{2}$/.test(f[3] || '') ? f[3] : '', sub = /^\d{2}$/.test(f[4] || '') ? f[4] : '';
        if (!order || (!lever && !sub)) continue;
        const engine = /^\d{1,2}$/.test(f[6] || '') ? +f[6] : 0, loc = f[5] || '';
        values.telegraph.push({ ...base, order, lever, sub, loc, engine });
        change(k(order, engine, loc), { lever, sub }, { ...base, kind: 'etl', order, engine, loc });
      } else if (type === 'TRC' || type === 'TRD') {
        const n = /^\d{1,2}$/.test(f[1] || '') ? +f[1] : null;
        if (n == null) continue;
        const rpm = /^[PR]$/.test(f[3] || '') ? num(f[2], -10000, 10000) : null, pitch = /^[PD]$/.test(f[5] || '') ? num(f[4], -1000, 1000) : null, az = num(f[6], 0, 360);
        if (rpm == null && pitch == null && az == null) continue;
        values.thruster.push({ ...base, n, kind: type === 'TRC' ? 'order' : 'response', rpm, rpmUnit: rpm == null ? '' : f[3], pitch, pitchUnit: pitch == null ? '' : f[5], az, loc: type === 'TRC' ? f[7] || '' : '' });
      } else if (type === 'ROT') {
        const v = f[2] === 'A' ? num(f[1], -10000, 10000) : null;
        if (v != null) values.rot.push({ ...base, rot: v });
      } else if (type === 'MWV') {
        const angle = num(f[1], 0, 360), speed = num(f[3], 0, 500);
        if (f[5] === 'A' && /^[RT]$/.test(f[2] || '') && angle != null && speed != null && /^[KMNS]$/.test(f[4] || '')) values.wind.push({ ...base, ref: f[2], angle, speed, unit: f[4] });
      } else if (type === 'MWD') {
        const angle = f[2] === 'T' ? num(f[1], 0, 360) : null, ms = f[8] === 'M' ? num(f[7], 0, 300) : null, kn = f[6] === 'N' ? num(f[5], 0, 500) : null;
        if (angle != null && (ms != null || kn != null)) values.wind.push({ ...base, ref: 'N', angle, speed: ms ?? kn, unit: ms != null ? 'M' : 'N' });
      } else if (type === 'DPT') {
        const m = num(f[1], 0, 12000);
        if (m != null) values.depth.push({ ...base, m, offset: num(f[2], -100, 100) });
      } else if (type === 'DBT') {
        const m = f[4] === 'M' ? num(f[3], 0, 12000) : null;
        if (m != null) values.depth.push({ ...base, m, offset: null });
      } else if (type === 'ALR') {
        change(k(f[2] || ''), { cond: f[3] || '', ack: f[4] || '' }, { ...base, kind: 'alr', id: f[2] || '', text: f[5] || '' }, ACTIVE_FIRST.alr);
      } else if (type === 'ALF') {
        // 一則警報可分兩句：第 1 句有狀態，第 2 句只有補充說明。兩句用同一序號、收到時間相差 1 秒內配對（先後都可）。
        const id = k(f[8] || '', f[9] || '', f[10] || ''), seq = k('seq', f[3] || ''), pair = alfExtra.get(seq);
        const near = pair && Math.abs(pair.t - r.t) <= 1000;
        if (f[2] === '1') {
          if (!/^[VSAOUN]$/.test(f[7] || '')) continue;
          if (near && pair.text) alfExtra.set(id, pair.text);
          const e = change(id, { state: f[7] }, { ...base, kind: 'alf', category: f[5] || '', priority: f[6] || '', id: f[9] || '', instance: f[10] || '', text: f[13] || '', more: alfExtra.get(id) || '' }, ACTIVE_FIRST.alf);
          alfExtra.set(seq, { t: r.t, id, e });
        } else if (f[13]) {
          if (near && pair.id) { alfExtra.set(pair.id, f[13]); if (pair.e && !pair.e.more) pair.e.more = f[13]; }
          else alfExtra.set(seq, { t: r.t, text: f[13] });
        }
      } else if (type === 'ALA') {
        change(k(f[2] || '', f[3] || '', f[4] || '', f[5] || ''), { cond: f[6] || '', ack: f[7] || '', text: f[8] || '' },
          { ...base, kind: 'ala', system: f[2] || '', sub: f[3] || '', instance: f[4] || '', alarm: f[5] || '' }, ACTIVE_FIRST.ala);
      } else if (type === 'FIR' || type === 'WAT') {
        // 狀態、確認、說明固定是最後三欄；有些設備省略時間欄，中間的位置欄照原樣列出。
        const n = f.length, middle = f.slice(2, n - 3).filter((x, i) => !(i === 0 && /^\d{6}(?:\.\d*)?$/.test(x)));
        if (n < 5) continue;
        const kind = type.toLowerCase();
        change(k(f[1] || '', ...middle), { cond: f[n - 3] || '', ack: f[n - 2] || '' },
          { ...base, kind, message: f[1] || '', where: middle.filter(Boolean).join(' '), text: f[n - 1] || '' }, ACTIVE_FIRST[kind]);
      } else if (type === 'EVE') {
        // 一般事件：60 秒內同一來源、同一代碼與說明的重複事件併成一列並計次。
        const key = k(f[2] || '', f[3] || ''), prev = eveLast.get(key);
        if (prev && r.t - prev.last <= 60000) { prev.count++; prev.last = r.t; continue; }
        const e = { ...base, kind: 'eve', tag: f[2] || '', text: f[3] || '', count: 1, last: r.t, prev: null };
        events.push(e); eveLast.set(key, e);
      }
    }
    for (const list of Object.values(values)) list.sort((a, b) => a.t - b.t);
    events.sort((a, b) => a.t - b.t);
    return { values, events };
  }

  function stats(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    return { n: s.length, median: s[Math.floor(s.length / 2)], min: s[0], max: s[s.length - 1],
             mean: s.reduce((a, b) => a + b, 0) / s.length };
  }

  // ---- AIS ----
  function bitsOf(payload, fill) {
    let s = '';
    for (const ch of payload) { let v = ch.charCodeAt(0) - 48; if (v > 40) v -= 8; s += v.toString(2).padStart(6, '0'); }
    return fill ? s.slice(0, s.length - fill) : s;
  }
  const U = (b, a, n) => parseInt(b.substr(a, n), 2);
  const I = (b, a, n) => { const v = U(b, a, n); return v >= 2 ** (n - 1) ? v - 2 ** n : v; };
  const TXT = '@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_ !"#$%&\'()*+,-./0123456789:;<=>?';
  const T = (b, a, n) => { let o = ''; for (let k = 0; k + 6 <= n && a + k + 6 <= b.length; k += 6) o += TXT[U(b, a + k, 6)]; return o.replace(/@/g, '').trim(); };

  // 回傳 {positions:{mmsi:[[tMs,lat,lon,sog,cog,hdg|null,own]]}, statics:{mmsi:{name,callsign,A,B,C,D,own}}, ownMmsi}
  // 資料流清單：每個來源（JRC 埠號；FURUNO c＝序列埠、d＝網路感測器）實際收到哪些句子、幾筆、時間範圍、
  // 檢查碼不符幾筆。只統計，不解讀內容。uses＝本工具拿這些句子做什麼（對應 navSeries、conningSeries 與 decodeAis）。
  const USES = { GGA: ['position'], GNS: ['position'], RMC: ['position', 'sog'], VTG: ['sog'], HDT: ['heading'], THS: ['heading'],
    VBW: ['stw'], VHW: ['stw'], ZDA: ['clock'], VDM: ['ais'], VDO: ['ais'], RSA: ['steering'], ROR: ['steering'], HTD: ['steering'],
    ETL: ['telegraph'], TRC: ['thruster'], TRD: ['thruster'], ROT: ['rot'], MWV: ['wind'], MWD: ['wind'], DPT: ['depth'], DBT: ['depth'],
    ALR: ['alerts'], ALF: ['alerts'], ALA: ['alerts'], FIR: ['alerts'], WAT: ['alerts'], EVE: ['events'] };
  const sentenceType = (s) => { const m = /^[$!]([A-Z0-9]{1,8})(?=[,*]|$)/.exec(s); return m ? m[1] : null; };
  const sentenceUses = (type) => type[0] === 'P' || type.length !== 5 ? [] : USES[type.slice(2)] || [];
  const portOrder = (p) => p == null ? ['~', 0] : typeof p === 'number' ? ['', p] : [String(p).replace(/\d+$/, ''), +(/\d+$/.exec(String(p)) || [0])[0]];
  // 原始句子：依來源分組、依收到時間排序（同時間保留原順序），播放時查「當下或之前最近的一句」。只留時間與原文，不解讀。
  function sourceIndex(records) {
    const by = new Map();
    for (const r of records) {
      if (!Number.isFinite(r.t) || typeof r.s !== 'string') continue;
      const key = r.port == null ? '' : typeof r.port + ':' + r.port;
      let g = by.get(key);
      if (!g) by.set(key, g = { port: r.port ?? null, rows: [] });
      g.rows.push(r);
    }
    return [...by.values()].map((g) => { g.rows.sort((a, b) => a.t - b.t); return { port: g.port, t: g.rows.map((r) => r.t), s: g.rows.map((r) => r.s) }; })
      .sort((a, b) => { const x = portOrder(a.port), y = portOrder(b.port); return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]; });
  }
  function streamSummary(records) {
    const by = new Map();
    for (const r of records) {
      if (!Number.isFinite(r.t) || typeof r.s !== 'string') continue;
      const key = r.port == null ? '' : typeof r.port + ':' + r.port;
      let o = by.get(key);
      if (!o) by.set(key, o = { port: r.port ?? null, count: 0, first: r.t, last: r.t, types: new Map(), bad_checksum: 0, unrecognized: 0 });
      o.count++; if (r.t < o.first) o.first = r.t; if (r.t > o.last) o.last = r.t;
      const type = sentenceType(r.s);
      if (!type) { o.unrecognized++; continue; }
      o.types.set(type, (o.types.get(type) || 0) + 1);
      if (r.s.includes('*') && !checksumOk(r.s)) o.bad_checksum++;
    }
    return [...by.values()].map(o => ({ ...o, types: [...o.types].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
      uses: [...new Set([...o.types.keys()].flatMap(sentenceUses))] }))
      .sort((a, b) => { const x = portOrder(a.port), y = portOrder(b.port); return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]; });
  }

  function decodeAis(records) {
    const pos = {}, st = {}, parts = new Map();
    const ownCount = {};
    for (const r of records) {
      if (!Number.isFinite(r.t) || typeof r.s !== 'string' || !/^!..VD[MO],/.test(r.s) || !checksumOk(r.s)) continue;
      const own = r.s.slice(3, 6) === 'VDO';
      const f = r.s.split('*')[0].split(',');
      if (f.length < 7) continue;
      const total = +f[1], num = +f[2], seq = f[3], payload = f[5], fill = +(f[6] || 0);
      if (!Number.isInteger(total) || total < 1 || total > 9 || !Number.isInteger(num) || num < 1 || num > total
          || !Number.isInteger(fill) || fill < 0 || fill > 5 || (num < total && fill !== 0)
          || !payload || !/^[0-W`-w]+$/.test(payload)) continue;
      let b;
      if (total > 1) {
        const key = seq + '|' + f[4] + '|' + own + '|' + (r.port ?? '');
        let g = parts.get(key);
        if (!g || g.total !== total || Math.abs(r.t - g.t) > 10000 || num === 1) g = { total, t: r.t, pieces: {} };
        g.pieces[num] = [payload, fill];
        parts.set(key, g);
        if (Object.keys(g.pieces).length < total) continue;
        parts.delete(key);
        let ok = true; b = '';
        for (let k = 1; k <= total; k++) { if (!g.pieces[k]) { ok = false; break; } b += bitsOf(g.pieces[k][0], k === total ? g.pieces[k][1] : 0); }
        if (!ok) continue;
      } else b = bitsOf(payload, fill);
      if (b.length < 38) continue;
      const mt = U(b, 0, 6), mmsi = String(U(b, 8, 30));
      if (+mmsi < 1 || +mmsi > 999999999) continue;
      if (own) ownCount[mmsi] = (ownCount[mmsi] || 0) + 1;
      if ((mt >= 1 && mt <= 3) && b.length >= 168) {
        const lon = I(b, 61, 28) / 600000, lat = I(b, 89, 27) / 600000, hd = U(b, 128, 9);
        const speed = U(b, 50, 10), course = U(b, 116, 12);
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) (pos[mmsi] ||= []).push([r.t, lat, lon, speed === 1023 ? null : speed / 10, course >= 3600 ? null : course / 10, hd >= 360 ? null : hd, own]);
      } else if ((mt === 18 || mt === 19) && b.length >= 168) {
        const lon = I(b, 57, 28) / 600000, lat = I(b, 85, 27) / 600000, hd = U(b, 124, 9);
        const speed = U(b, 46, 10), course = U(b, 112, 12);
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) (pos[mmsi] ||= []).push([r.t, lat, lon, speed === 1023 ? null : speed / 10, course >= 3600 ? null : course / 10, hd >= 360 ? null : hd, own]);
      } else if (mt === 5 && b.length >= 420) {
        st[mmsi] = Object.assign(st[mmsi] || {}, { name: T(b, 112, 120), callsign: T(b, 70, 42), A: U(b, 240, 9), B: U(b, 249, 9), C: U(b, 258, 6), D: U(b, 264, 6), own });
      } else if (mt === 24 && b.length >= 160) {
        const d = st[mmsi] ||= { own };
        if (U(b, 38, 2) === 0) d.name = T(b, 40, 120);
        else if (U(b, 38, 2) === 1 && b.length >= 168) Object.assign(d, { A: U(b, 132, 9), B: U(b, 141, 9), C: U(b, 150, 6), D: U(b, 156, 6) });
      }
    }
    for (const k of Object.keys(pos)) pos[k].sort((a, c) => a[0] - c[0]);
    const ownMmsi = Object.entries(ownCount).sort((a, c) => c[1] - a[1])[0]?.[0] || null;
    return { positions: pos, statics: st, ownMmsi };
  }

  const api = { classify, indexEntries, recognizedPath, readAudioRecord, parseAudioRecord, inferRate, parseLog, navSeries, conningSeries, decodeAis, stats, checksumOk, streamSummary, sourceIndex, sentenceUses };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDR = api;
})(typeof self !== 'undefined' ? self : this);
