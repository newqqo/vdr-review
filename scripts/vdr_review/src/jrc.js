// @ts-check
// JRC 錄音機的檔案：G.726 分鐘檔與 AAC 單筆容器、Log 的兩種框架、螢幕畫面、VDR 的事件紀錄、資料檢查與設定檔，以及 JRC 設備自己送出的句子。
// 依已觀察的實例。格式驗證不等於機型認證；1800／1900／1950 仍須各機型實例比對，遇到不符的檔頭即停止，不猜測。哪些檔屬於一份錄音由 vdr.js 決定。
// The files of JRC recorders: audio (minute files in G.726, records in AAC), the two framings of the log, screens, the recorder's own events, data checks
// and settings, and the sentences that JRC equipment sends by itself. They follow observed exports; what does not match stops and is never guessed.
// Which files make up a recording is decided in vdr.js.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  const I18N = inNode ? require('./i18n_core.js') : root.VDRI18n;
  /** @type {typeof import('./nmea.js')} */
  const Nmea = inNode ? require('./nmea.js') : root.VDRNmea;
  const { strictUtc } = Nmea;
  const coreError = (key, params) => I18N.error('core.' + key, params);

  const CHANNEL_RE = /^(?:A[1-6]|C[12])$/;
  const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  // One code unit per input byte, including the C1 range that a browser's
  // "latin1" TextDecoder would map to Windows-1252 punctuation.
  function ascii(bytes, start, end) { return String.fromCharCode.apply(null, bytes.subarray(start, end)); }
  function be32(bytes, o) { return ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0; }
  const HEX = Array.from({length: 256}, (_, b) => b.toString(16).padStart(2, '0'));
  function headerHex(bytes, size) {
    let value = '';
    for (let j = 0; j < size && j < bytes.length; j++) value += HEX[bytes[j]];
    return value;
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

  function readAudioRecord(bytes, channel, includeHeader = true) {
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
      // Validate each ADTS frame in place, without allocating a view for it.
      if (pos + 7 > payload.length || payload[pos] !== 0xff || (payload[pos+1] & 0xf6) !== 0xf0) throw coreError('vdr.adtsHeader', { position: pos });
      const a = payload[pos+2], b = payload[pos+3];
      const ri = (a >> 2) & 15, r = AAC_RATES[ri], channels = ((a & 1) << 2) | (b >> 6);
      const size = ((b & 3) << 11) | (payload[pos+4] << 3) | (payload[pos+5] >> 5), headerSize = payload[pos+1] & 1 ? 7 : 9;
      const currentProfile = (a >> 6) + 1;
      if (currentProfile !== 2) throw coreError('vdr.aacProfile');
      if (!r || r !== (ch[0] === 'A' ? 16000 : 8000) || channels !== 1) throw coreError('vdr.aacMono');
      if (size < headerSize || pos + size > payload.length || (payload[pos+6] & 3)) throw coreError('vdr.adtsLength');
      if (rate != null && (rate !== r || profile !== currentProfile)) throw coreError('vdr.aacChanged');
      rate = r; profile = currentProfile; pos += size; frames++;
    }
    if (!frames) throw coreError('vdr.aacEmpty');
    return { payload, codec: 'aac', rate, duration: frames * 1024 / rate, frames, samples: frames * 1024,
      channel: ch, start, recordedTimestamp: stamp, profile, headerHex: includeHeader ? headerHex(bytes, 72) : undefined };
  }

  // 由 payload 長度推定取樣率（假設每檔60秒、3-bit），並檢查是否為常見值
  function inferRate(payloadBytes, codeSize = 3, seconds = 60) {
    const r = payloadBytes * 8 / codeSize / seconds;
    const common = [8000, 11025, 12000, 14000, 16000, 22050, 24000];
    return { rate: Math.round(r), exact: Number.isInteger(r), common: common.includes(Math.round(r)) };
  }

  // Log（offset）：每筆 0xFFFF＋1 byte 秒＋1 byte 秒內位移（5 毫秒為單位，0–199）＋2 bytes 埠號＋NMEA 句＋CRLF
  function parseOffsetLog(bytes, startMs) {
    const out = [];
    for (let i = 0; i + 7 < bytes.length; i++) {
      if (bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF) continue;
      const c = bytes[i + 6];
      if (c !== 0x24 && c !== 0x21) continue; // $ 或 !
      let j = i + 6;
      while (j < bytes.length && bytes[j] !== 13 && bytes[j] !== 10 && j - i < 200) j++;
      if (j >= bytes.length || bytes[j] !== 13) continue;
      const port = (bytes[i + 4] << 8) | bytes[i + 5];
      const s = ascii(bytes, i + 6, j);
      out.push({ t: startMs + bytes[i + 2] * 1000 + bytes[i + 3] * 5, port, s });
      i = j;
    }
    return out;
  }

  // Read the two eight-digit fields without joining all sixteen into
  // one number (which could exceed Number.MAX_SAFE_INTEGER).
  function readStamp(bytes, at) {
    let date = 0, time = 0;
    for (let i = at; i < at + 8; i++) {
      const a = bytes[i] - 48, b = bytes[i + 8] - 48;
      if (a < 0 || a > 9 || b < 0 || b > 9) return null;
      date = date * 10 + a;
      time = time * 10 + b;
    }
    return strictUtc(Math.floor(date / 10000), Math.floor(date / 100) % 100, date % 100,
      Math.floor(time / 1000000), Math.floor(time / 10000) % 100, Math.floor(time / 100) % 100, (time % 100) * 10);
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
      const length = be32(bytes, i + 4), body = i + 32, next = body + length + 4, t = readStamp(bytes, i + 8);
      if (length < 2 || length > 4096 || next > end || t == null || bytes[body + length - 2] !== 13 || bytes[body + length - 1] !== 10
          || !suffix(body + length)) bad(i);
      out.push({ t, port: (bytes[i + 24] << 8) | bytes[i + 25], s: ascii(bytes, body, body + length - 2) });
      i = next;
    }
    return out;
  }

  // 螢幕畫面檔（依已觀察的 Internal_Storage/visual 檔案）：容器與 Log 相同（44 bytes 檔頭，第 28–29 byte 為 02 00，
  // 第 30–31 byte 為紀錄數），每筆為 FF FF＋類型（01／02／03）00＋4 bytes 長度＋16 位數 UTC 收到時間（百分之一秒）＋
  // 2 字元來源（D1…，有的機型是雷達 R1／R2、ECDIS E1）＋2 bytes＋內容＋00 00 CR LF。類型 1 是 PNG 圖；類型 2 是說明（image/png、VDRI/1.0、Time、Time-ms、
  // Source、Location，Time 是畫面本身的時間）；類型 3 是附帶資訊（identifier、ECDIS 的 chart.chartN 與版次、更新）。
  // 有的機型類型 2、3 是空的（長度 0，時間欄是 "0" 或全為 0 byte），這時沒有畫面時間、來源與海圖，只有 VDR 收到時間。
  // 框架不符就停止讀這個檔，不猜測；圖本身播放到才讀。
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  function stampUtc(stamp) {
    return /^\d{16}$/.test(stamp) ? strictUtc(+stamp.slice(0, 4), +stamp.slice(4, 6), +stamp.slice(6, 8), +stamp.slice(8, 10),
      +stamp.slice(10, 12), +stamp.slice(12, 14), +stamp.slice(14, 16) * 10) : null;
  }
  function parseScreen(bytes, path, expectUnit) {
    const bad = (position) => { throw coreError('vdr.screenFormat', { path, position }); };
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 2 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10
        || !suffix(bytes.length - 4)) bad(0);
    /** @type {any} */
    const out = { start: stampUtc(ascii(bytes, 12, 28)), unit: null, recv: null, time: null, source: '', location: '', image: null, width: null, height: null, charts: [] };
    const count = (bytes[30] << 8) | bytes[31], end = bytes.length - 4, seen = [];
    for (let i = 44; i < end;) {
      if (i + 32 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 3] !== 0) bad(i);
      const type = bytes[i + 2], length = be32(bytes, i + 4), body = i + 28, next = body + length + 4, t = stampUtc(ascii(bytes, i + 8, i + 24)), unit = ascii(bytes, i + 24, i + 26);
      const empty = (type === 2 || type === 3) && length === 0 && /^0?\0*$/.test(ascii(bytes, i + 8, i + 24));
      if (next > end || (t == null && !empty) || !/^[A-Z]\d$/.test(unit) || (out.unit && unit !== out.unit) || (expectUnit && unit !== expectUnit) || !suffix(body + length) || seen.includes(type)) bad(i);
      out.unit = unit; seen.push(type);
      if (type === 1) {
        // PNG：簽章＋IHDR 才算圖，寬高取自 IHDR。
        if (length < 33 || be32(bytes, body) !== 0x89504E47 || be32(bytes, body + 4) !== 0x0D0A1A0A || ascii(bytes, body + 12, body + 16) !== 'IHDR') bad(body);
        out.recv = t; out.image = { offset: body, length }; out.width = be32(bytes, body + 16); out.height = be32(bytes, body + 20);
      } else if (empty) {
        // 空的說明或附帶資訊：沒有內容可讀。
      } else if (type === 2) {
        const text = ascii(bytes, body, body + length);
        const time = /\r?\nTime: *[A-Za-z]{3}, *(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2})\r?\n/.exec(text), ms = /\nTime-ms: *(\d{1,3})\r?\n/.exec(text);
        if (!/image\/png\0VDRI\/1\.0\r\n/.test(text)) bad(body);
        const month = time ? MONTHS.indexOf(time[2].toUpperCase()) + 1 : 0;
        out.time = time && month ? strictUtc(+time[3], month, +time[1], +time[4], +time[5], +time[6], ms ? +ms[1] : 0) : null;
        out.source = (/\nSource: *([^\r\n]*)/.exec(text) || [, ''])[1].trim(); out.location = (/\nLocation: *([^\r\n]*)/.exec(text) || [, ''])[1].trim();
        out.declared = be32(bytes, body + 4);
      } else if (type === 3) {
        const kv = new Map(ascii(bytes, body, body + length).split(/\r?\n/).map((x) => /^([\w.]+)=(.*)$/.exec(x)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
        for (const [k, v] of kv) { const m = /^chart\.chart(\d+)$/.exec(k); if (m && v) out.charts.push({ id: v, edition: kv.get(k + '.edition') || '', update: kv.get(k + '.update') || '' }); }
      } else bad(i);
      i = next;
    }
    // 說明裡記的圖長度要和圖一致，否則可能不是同一張。
    if (!out.image || seen.length !== count || (out.declared != null && out.declared !== out.image.length)) bad(44);
    delete out.declared;
    return out;
  }
  // JCY-1800／1850 的雷達畫面（依已觀察的實例）：32 bytes 檔頭同 G.726 分鐘檔（"VoyageDtRec "，第 12 byte 為西元年−1900，第 13–17 byte 為月、日、時、分、秒，
  // 第 26–29 byte 為 big-endian 長度＝檔長−32，第 30–31 byte 為 CRLF），之後是一張完整的 PNG，檔尾 CRLF。
  // 檔裡沒有畫面時間、來源或說明，只有這個時間；它必須與資料夾＋檔名的時間（start）同一秒，否則不用。
  function parseOldScreen(bytes, path, start) {
    const bad = (position) => { throw coreError('vdr.screenFormat', { path, position }); };
    const n = bytes instanceof Uint8Array ? bytes.length : 0, d = new Date(start);
    if (n < 32 + 33 + 12 + 2 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || be32(bytes, 26) !== n - 32 || bytes[30] !== 13 || bytes[31] !== 10
        || bytes[n - 2] !== 13 || bytes[n - 1] !== 10 || !Number.isFinite(start)) bad(0);
    if (![d.getUTCFullYear() - 1900, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]
      .every((v, i) => bytes[12 + i] === v)) bad(12);
    const end = n - 2, iend = [0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82];
    if (be32(bytes, 32) !== 0x89504E47 || be32(bytes, 36) !== 0x0D0A1A0A || ascii(bytes, 44, 48) !== 'IHDR' || !iend.every((v, i) => bytes[end - 12 + i] === v)) bad(32);
    return { start, unit: 'R1', recv: start, time: null, source: '', location: '', image: { offset: 32, length: end - 32 },
      width: be32(bytes, 48), height: be32(bytes, 52), charts: [] };
  }
  // 播放到才讀圖：重新讀檔、核對 SHA-256 與載入時讀到的同一張圖，再取出 PNG。
  async function screenImage(frame, digest) {
    const buffer = await frame.file.arrayBuffer();
    if ((await digest(buffer)) !== frame.sha256) throw coreError('stream.hashMismatch', { path: frame.path });
    const bytes = new Uint8Array(buffer), r = frame.legacy ? parseOldScreen(bytes, frame.path, frame.start) : parseScreen(bytes, frame.path, frame.unit);
    if (r.recv !== frame.recv || r.image.length !== frame.image.length) throw coreError('stream.indexMismatch');
    return new Blob([bytes.subarray(r.image.offset, r.image.offset + r.image.length)], { type: 'image/png' });
  }

  // event/event###.evt（依已觀察的 JCY-1900 匯出）：44 bytes 檔頭（"VoyageDtRec "＋16 位數時間＝第一筆的時間、第 28 byte 為 09、第 42–43 byte 為 CRLF），
  // 之後每筆 40 bytes：FF FF 01 00、00 00 00 08、16 位數 UTC 時間、4 個 0、類別（2 bytes）、代碼（2 bytes）、參數（4 bytes）、00 00 0D 0A；
  // 寫滿的檔最後多 00 00 0D 0A。檔案輪流寫，紀錄依寫入順序排列；VDR 開機時鐘還沒設定的紀錄是 2000 年。框架不符就整個不用，不猜測。
  // JCY-1800／1850 的 Event/event###.evt（依已觀察的匯出）：沒有檔頭，每筆 16 bytes：西元年−1900、月、日、時、分、秒（各 1 byte）、
  // 秒內位移（1 byte，5 毫秒為單位，0–199，與 L…0000.log 相同）、0、類別（2 bytes）、代碼（2 bytes）、參數（4 bytes），都是大端序；沒寫到的地方是 0。
  function readOldEvents(bytes) {
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length % 16 || ascii(bytes, 0, 11) === 'VoyageDtRec') return null;
    const records = [];
    for (let o = 0; o < bytes.length; o += 16) {
      if (bytes.subarray(o, o + 16).every((x) => x === 0)) continue;
      const t = bytes[o + 6] > 199 || bytes[o + 7] ? null : strictUtc(1900 + bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3], bytes[o + 4], bytes[o + 5], bytes[o + 6] * 5);
      if (t == null) return null;
      records.push({ t, cat: (bytes[o + 8] << 8) | bytes[o + 9], code: (bytes[o + 10] << 8) | bytes[o + 11], param: be32(bytes, o + 12) });
    }
    return records.length ? records : null;
  }
  function parseJrcEvents(bytes, path) {
    const bad = (position) => { throw coreError('vdr.eventFormat', { path, position }); };
    const tail = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    const old = readOldEvents(bytes);
    if (old) return { records: old, old: true };
    if (!(bytes instanceof Uint8Array) || bytes.length < 44 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 9 || bytes[42] !== 13 || bytes[43] !== 10) bad(0);
    const rest = (bytes.length - 44) % 40, n = (bytes.length - 44 - rest) / 40;
    if (rest && (rest !== 4 || !tail(bytes.length - 4))) bad(bytes.length - rest);
    const records = [];
    for (let i = 0; i < n; i++) {
      const o = 44 + i * 40, t = readStamp(bytes, o + 8);
      if (bytes[o] !== 0xff || bytes[o + 1] !== 0xff || bytes[o + 2] !== 1 || bytes[o + 3] !== 0 || be32(bytes, o + 4) !== 8
          || t == null || be32(bytes, o + 24) !== 0 || !tail(o + 36)) bad(o);
      records.push({ t, cat: (bytes[o + 28] << 8) | bytes[o + 29], code: (bytes[o + 30] << 8) | bytes[o + 31], param: be32(bytes, o + 32) });
    }
    if (n && ascii(bytes, 12, 28) !== ascii(bytes, 52, 68)) bad(12);
    return { records };
  }
  // 事件紀錄檔的格式與編號沒有公開。以下意義先用同一份錄音比對（VDR 自己的警報句 ALF 與 ALC、螢幕畫面的中斷、麥克風自檢），
  // 再對照 JCY-1900 使用說明書（7ZPNA4384K）6.3.2 的警報清單與 6.3.3 的資訊清單；檔內編號不是操作面板上的代碼，依意義對應：
  // 類別 1 代碼 03／43＝警報發出／解除（時間與 ALF 相同到 0.03 秒）：參數 20NN＝麥克風 CH NN（1–12；手冊 Lost MIC CH，自檢失敗）、
  // 21NN＝序列埠 CH NN（1–24；手冊 Lost serial CH；NN＝設定的感測器編號＝Log 的來源編號＝ALC 的 3003 第 NN 號）、
  // 5051／5052／5053＝S 波段雷達／X 波段雷達／ECDIS 中斷（手冊 Lost S-BAND／X-BAND／ECDIS；S、X 也分別與 D2、D1 畫面中斷同時）。
  // 代碼 04／44＝手冊的「資訊」（不是警報，不發警報句）發出／解除：參數 502N＝第 N 個畫面收不到（手冊 Lost image No；最後一張畫面後約 70 秒記下）。
  // 類別 5 代碼 01 參數 0003NNNN／0004NNNN＝麥克風 CH NN 自檢通過／失敗（手冊 4.6.4：每 12 小時一次；失敗後每小時重測是觀察到的）。
  // 類別 2 代碼 02＝停止、代碼 01（參數 0）＝啟動（推定）：手冊沒有。實例 43 次停止紀錄之後，下一筆一定是開機時的一串紀錄（大量解除等），
  // 中間即使隔了數十小時也沒有任何紀錄（連每 12 小時的自檢都沒有，所以是關機）；停止到開機那串約 2 分鐘，與手冊 3.1、3.2 的開關機時間相符。
  // 啟動紀錄在開機那串中、解除之後約 3.5 秒。沒有停止紀錄就啟動的（實例 13 次）推定是斷電之類的非正常停止。
  // 其他（類別 1 的代碼 02／05、類別 2 的其他代碼、類別 3–7）手冊沒有，照原代碼列出，不解讀。
  function jrcEventMeaning(r) {
    const base = r.code & 0x3f, cleared = (r.code & 0x40) !== 0, hi = r.param >>> 8, lo = r.param & 0xff;
    if (r.cat === 1 && base === 3) {
      const alert = { kind: 'alert', key: 'a' + r.param, state: cleared ? 'cleared' : 'raised' };
      if (hi === 0x20 && lo >= 1 && lo <= 12) return { ...alert, subject: 'mic', number: lo };
      if (hi === 0x21 && lo >= 1 && lo <= 24) return { ...alert, subject: 'input', number: lo };
      if (r.param === 0x5051) return { ...alert, subject: 'sband' };
      if (r.param === 0x5052) return { ...alert, subject: 'xband' };
      if (r.param === 0x5053) return { ...alert, subject: 'ecdis' };
      return { ...alert, subject: 'other' };
    }
    if (r.cat === 1 && base === 4) {
      if (r.param >= 0x5021 && r.param <= 0x5026) return { kind: 'screen', key: 's' + r.param, unit: 'D' + (r.param - 0x5020), state: cleared ? 'resumed' : 'stopped' };
      return { kind: 'info', key: 'i' + r.param, subject: 'other', state: cleared ? 'cleared' : 'raised' };
    }
    if (r.cat === 2 && r.code === 2) return { kind: 'power', key: 'p', state: 'off' };
    if (r.cat === 2 && r.code === 1 && r.param === 0) return { kind: 'power', key: 'p', state: 'on' };
    const test = r.param >>> 16, mic = r.param & 0xffff;
    if (r.cat === 5 && r.code === 1 && (test === 3 || test === 4) && mic) return { kind: 'micTest', key: 'm' + mic, number: mic, state: test === 3 ? 'pass' : 'fail' };
    return { kind: 'unknown', key: null, state: null };
  }
  // JCY-1800／1850：檔案的編號同樣沒有公開。以下意義由兩份錄音（約 2 萬筆）與同一份錄音的句子、雷達畫面比對，再對照安裝指南（7ZPJD0387C）第 7 章：
  // 類別 18（十六進位，下同）代碼 1／0＝序列埠輸入中斷／恢復，參數＝Log 的埠號（CH 編號減 1），20／21＝NSK 艏向／航速（CH 33／34）。
  //   恢復與該埠第一句同一秒；中斷在最後一句之後約 15 秒。參數高半部是 1 的（實例總與同一埠的紀錄成對）意義未定，不解讀。
  // 類別 15 代碼 8 參數 12／11＝雷達畫面 CH1 中斷／恢復：最後一張畫面後 15 秒、第一張畫面後 1 秒內。CH2 沒有實例，不猜。
  // 類別 12 代碼 2（開機時）、3（每 12 小時）參數 0001NNNN／0002NNNN＝麥克風 NN 自檢通過／失敗。
  // 類別 1 代碼 B／C＝外部電源中斷／恢復；代碼 D＝停電後電池供電結束而停止（實例 6 次都在停電後 121 分鐘，手冊 5.2.2 為 2 小時）；代碼 1＝啟動。
  // 類別 2 代碼 1 參數以十六進位寫出的四位數＝操作面板的錯誤代碼。實例 547 筆中有 546 筆落在同一項目的中斷與恢復之間，延遲中位數約 9 秒，
  //   所以推定是按 ALARM ACK 的紀錄（手冊 5.2.2：每個錯誤按一次），不是發出警報的時刻。
  // 其他代碼不解讀也不列出（多半是例行紀錄），只計筆數。
  function jrcOldEventMeaning(r) {
    const hi = r.param >>> 16, lo = r.param & 0xffff;
    if (r.cat === 0x18 && r.code <= 1 && hi === 0 && lo <= 0x21) return { kind: 'input', key: 'n' + lo, number: lo + 1, state: r.code ? 'stopped' : 'resumed' };
    if (r.cat === 0x15 && r.code === 8 && (r.param === 0x11 || r.param === 0x12)) return { kind: 'radar', key: 'r1', number: 1, state: r.param === 0x12 ? 'stopped' : 'resumed' };
    if (r.cat === 0x12 && (r.code === 2 || r.code === 3) && (hi === 1 || hi === 2) && lo >= 1 && lo <= 9) return { kind: 'micTest', key: 'm' + lo, number: lo, state: hi === 1 ? 'pass' : 'fail' };
    if (r.cat === 1 && r.param === 0) {
      if (r.code === 0xb || r.code === 0xc) return { kind: 'mains', key: 'e', state: r.code === 0xb ? 'stopped' : 'resumed' };
      if (r.code === 0xd || r.code === 1) return { kind: 'power', key: 'p', state: r.code === 1 ? 'on' : 'off' };
    }
    if (r.cat === 2 && r.code === 1 && hi === 0) return { kind: 'panel', key: null, panel: jrcPanelCode(lo), code4: r.param.toString(16).padStart(4, '0'), state: 'acked' };
    return { kind: 'unknown', key: null, state: null };
  }
  // 操作面板的四位數錯誤代碼（安裝指南 7ZPJD0387C 表 7-1、7-2）：前兩位是錯誤，後兩位只有 60／61 用來表示輸入。表上沒有的回傳 null。
  // 81 在表 7-1 沒印號碼，見第 8 章。e50 的 number＝麥克風（51–59）、e70 的 number＝雷達 CH（70、71）；60／61 的 channel＝序列埠 CH 1–32，source＝表 7-2 的設備編號。
  const PANEL_ERRORS = new Set([0, 1, 10, 11, 12, 20, 21, 22, 30, 31, 32, 33, 34, 35, 36, 37, 38, 40, 41, 42, 72, 73, 74, 75, 76, 80, 81]);
  function jrcPanelCode(value) {
    const s = value.toString(16).padStart(4, '0');
    if (!/^\d{4}$/.test(s)) return null;
    const error = +s.slice(0, 2), part = +s.slice(2);
    if (error === 60 || error === 61) {
      if (part >= 1 && part <= 32) return { error: 'e' + error, channel: part };
      return part === 33 || part === 34 || (part >= 41 && part <= 73 && part !== 69) ? { error: 'e' + error, source: part } : null;
    }
    if (part) return null;
    if (error >= 51 && error <= 59) return { error: 'e50', number: error - 50 };
    if (error === 70 || error === 71) return { error: 'e70', number: error - 69 };
    return PANEL_ERRORS.has(error) ? { error: 'e' + s.slice(0, 2) } : null;
  }
  const EVENT_OPEN = new Set(['raised', 'stopped', 'fail']);
  // files：各檔 parseJrcEvents 的結果。依各檔第一筆有設定時鐘的紀錄排先後，逐筆依寫入順序追蹤狀態（開機時的解除也算進去）。
  // 回傳時段內的紀錄（附意義、前一個狀態與其開始時間）與載入開始時仍在發生的警報、畫面中斷、自檢失敗（附開始時間）。
  // 啟動紀錄前後相鄰不超過 BOOT_GAP_MS 的一串紀錄是開機時的狀態重整，標 boot（實例每次 46–110 筆、前後幾秒內），值為該啟動紀錄的時間。
  // JCY-1800／1850（f.old）啟動後只重報仍中斷的，不報正常的，所以啟動時清掉輸入、畫面與外部電源的狀態；沒解讀的不列，只計入 other。
  const BOOT_GAP_MS = 15000;
  function jrcEventLog(files, W0, W1) {
    const clock = Date.UTC(2001, 0, 1), firstReal = (f) => f.records.find((r) => r.t >= clock)?.t ?? Infinity;
    const ordered = [...files].sort((a, b) => firstReal(a) - firstReal(b));
    const state = new Map(), rows = [];
    let open = null, total = 0, other = 0;
    const snapshot = () => [...state.values()].filter((x) => EVENT_OPEN.has(x.state)).sort((a, b) => a.since - b.since);
    for (const f of ordered) for (const r of f.records) {
      total++;
      if (open == null && r.t >= W0) open = snapshot();
      const m = f.old ? { ...jrcOldEventMeaning(r), old: true } : jrcEventMeaning(r), prev = m.key ? state.get(m.key) || null : null;
      if (f.old && m.kind === 'unknown') { if (r.t >= W0 && r.t <= W1) other++; continue; }
      if (r.t >= W0 && r.t <= W1) rows.push({ ...r, ...m, prev: prev ? prev.state : null, prevSince: prev ? prev.since : null });
      if (f.old && m.kind === 'power' && m.state === 'on') for (const [k, x] of state) if (x.kind === 'input' || x.kind === 'radar' || x.kind === 'mains') state.delete(k);
      if (m.key && (open == null || r.t <= W1)) state.set(m.key, prev && prev.state === m.state ? prev : { ...r, ...m, since: r.t });
    }
    rows.sort((a, b) => a.t - b.t);
    rows.forEach((r, i) => {
      if (r.kind !== 'power' || r.state !== 'on') return;
      for (let j = i - 1; j >= 0 && rows[j + 1].t - rows[j].t <= BOOT_GAP_MS && rows[j].kind !== 'power'; j--) rows[j].boot = r.t;
      for (let j = i + 1; j < rows.length && rows[j].t - rows[j - 1].t <= BOOT_GAP_MS && rows[j].kind !== 'power'; j++) rows[j].boot = r.t;
    });
    return { rows, open: open ?? snapshot(), records: total, other };
  }

  // test/<時間>/OP_<時間>.dat（依已觀察的 JCY-1900 匯出 8 個檔；欄位對照使用說明書 7ZPNA4384K 4.6「DATA CHECK」）：
  // 容器同 vdrinfo.dat（44 bytes 檔頭，第 28 byte 為 06、第 30–31 byte 為紀錄數、第 32–35 byte 為檔長減 48，最後 00 00 0D 0A），
  // 每筆 FF FF＋類型＋00＋4 bytes 長度＋16 位數 UTC 時間＋4 bytes 項目＋內容（長度）＋00 00 0D 0A。檔頭時間＝按下儲存的時間。
  // 類型 2＝感測器（項目＝埠號，與 Log 的來源編號相同）、3＝畫面（D1–D4）、4＝麥克風（M1…）、5＝VHF（V1…）、
  // 6＝麥克風的自我診斷（只出現在麥克風，且都在該麥克風判定之前；推定是手冊 4.6.4 的 [Test]），內容第 1 個 4 bytes（小端序）是判定，
  // 實例都是 1（良好）。類型 7＝記錄媒體（項目 0101／0201／0301），內容＝判定、已記錄時數、要求時數（都以 0.1 小時計，大端序）；
  // 要求時數 48／48／720 小時與 IEC 61996-1 的固定式、自浮式、長期記錄媒體相符，所以依此推定是哪一種。
  // 類型 1＝總表：各類別的判定與最後判定時間，位置依實例（感測器 0／8、畫面 24／32、音訊 48／56、自我診斷 72／80、媒體 160／144）；
  // 值 1＝全部良好、3 只出現在有項目沒判定時（手冊：黃色＝有未判定項目），其他值照原數字列出。其他類型只計數。
  function parseJrcCheck(bytes, path) {
    const bad = (position) => { throw coreError('vdr.checkFormat', { path, position }); };
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 6 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10 || !suffix(bytes.length - 4)) bad(0);
    const le32 = (o) => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
    const stamp = (o) => /^\d{16}$/.test(ascii(bytes, o, o + 16)) ? stampUtc(ascii(bytes, o, o + 16)) : null;
    const count = (bytes[30] << 8) | bytes[31], end = bytes.length - 4, items = [];
    const KIND = { 2: 'sensor', 3: 'image', 4: 'mic', 5: 'vhf', 6: 'micTest' };
    let summary = null, other = 0, n = 0;
    for (let i = 44; i < end; n++) {
      if (i + 28 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 3] !== 0) bad(i);
      const type = bytes[i + 2], length = be32(bytes, i + 4), body = i + 28, next = body + length + 4, t = stamp(i + 8);
      if (next > end || t == null || !suffix(body + length)) bad(i);
      if (type === 1 && length === 168 && !summary) {
        const part = (result, time) => ({ result: le32(body + result), t: stamp(body + time) });
        summary = { sensor: part(0, 8), image: part(24, 32), audio: part(48, 56), micTest: part(72, 80), medium: part(160, 144) };
      } else if (KIND[type] && length === 8) {
        const id = KIND[type] === 'sensor' ? (bytes[i + 24] << 8) | bytes[i + 25] : ascii(bytes, i + 24, i + 26);
        if (KIND[type] === 'sensor' ? bytes[i + 26] || bytes[i + 27] : !/^[A-Z]\d$/.test(id) || bytes[i + 26] || bytes[i + 27]) bad(i + 24);
        items.push({ kind: KIND[type], id, t, result: le32(body) });
      } else if (type === 7 && length === 16) {
        items.push({ kind: 'medium', id: (bytes[i + 24] << 8) | bytes[i + 25], t, result: le32(body), recorded: be32(bytes, body + 4) / 10, required: be32(bytes, body + 8) / 10 });
      } else other++;
      i = next;
    }
    if (n !== count) bad(30);
    return { t: stampUtc(ascii(bytes, 12, 28)), summary, items, other };
  }

  // init/vdrinfo.dat（依已觀察的 JCY-1900 匯出）：容器同畫面檔（44 bytes 檔頭，第 28–29 byte 為 08 00、第 30–31 byte 為紀錄數），每筆紀錄是一個設定檔：
  // FF FF 01 00＋4 bytes 長度＋16 位數 UTC 時間＋4 bytes 編號＋內容（32 bytes 檔名、64 bytes 路徑，都以 0 補齊，之後是檔案本身）。
  // 只讀聲道設定（vdr_audio_static／vdr_audio_setup：M1–M12、V1–V4 的位置、說明與是否啟用）與感測器設定
  // （vdr_sensor_setup：感測器編號＝Log 的來源編號，設備名稱與型號）。段落依欄位組合辨認，不依段落編號；
  // 船名、IMO 等識別資料所在的系統設定不讀。框架不符就整個不用，不猜測。
  function parseJrcConfig(bytes, path) {
    const bad = (position) => { throw coreError('vdr.configFormat', { path, position }); };
    if (bytes instanceof Uint8Array && /^JCY-18[05]0 /.test(ascii(bytes, 0, 9))) return parseSysInfo(bytes, path, bad);
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    const cstr = (a, b) => { const z = bytes.subarray(a, b).indexOf(0); return ascii(bytes, a, z < 0 ? b : a + z); };
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 8 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10 || !suffix(bytes.length - 4)) bad(0);
    const count = (bytes[30] << 8) | bytes[31], end = bytes.length - 4, files = new Map();
    let n = 0;
    for (let i = 44; i < end; n++) {
      if (i + 28 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 2] !== 1 || bytes[i + 3] !== 0) bad(i);
      const length = be32(bytes, i + 4), body = i + 28, next = body + length + 4;
      if (length < 96 || next > end || stampUtc(ascii(bytes, i + 8, i + 24)) == null || !suffix(body + length)) bad(i);
      const name = cstr(body, body + 32);
      if (!/^[\w.-]+$/.test(name)) bad(body);
      files.set(name, bytes.subarray(body + 96, body + length));
      i = next;
    }
    if (n !== count) bad(44);
    const json = (name) => {
      const b = files.get(name);
      if (!b) return null;
      try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b)); } catch { return bad(0); }
    };
    // 段落：值是一組物件、每個物件的欄位剛好是指定的那幾個。
    const section = (doc, keys) => {
      for (const v of Object.values(doc && typeof doc === 'object' ? doc : {})) {
        const items = v && typeof v === 'object' ? Object.values(v) : [];
        if (items.length && items.every((x) => x && typeof x === 'object' && Object.keys(x).sort().join(',') === keys)) return items;
      }
      return [];
    };
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const audio = json('vdr_audio_setup.conf'), names = section(json('vdr_audio_static.conf'), 'ArbChNo,AudioChId');
    const on = new Map(section(audio, 'ArbChNo,Enabled').map((x) => [String(x.ArbChNo), x.Enabled]));
    const place = new Map(section(audio, 'ArbChNo,Comment,Location,Manufacturer,MicType,Model,SerialNo').map((x) => [String(x.ArbChNo), x]));
    const inputs = {};
    for (const x of names) {
      if (!/^[MV]\d{1,2}$/.test(x.AudioChId || '')) continue;
      const p = place.get(String(x.ArbChNo)), enabled = on.get(String(x.ArbChNo));
      inputs[x.AudioChId] = { enabled: typeof enabled === 'boolean' ? enabled : null, location: str(p?.Location), comment: str(p?.Comment) };
    }
    const sensor = json('vdr_sensor_setup.conf');
    const sensorOn = new Map(section(sensor, 'Enabled,SensorId').map((x) => [String(x.SensorId).toUpperCase(), x.Enabled]));
    const sensors = [];
    for (const x of section(sensor, 'Comment,Equipment,Manufacturer,Model,SensorId,SerialNo,Version')) {
      if (!/^[0-9A-F]{8}$/i.test(x.SensorId || '') || !(str(x.Equipment) || str(x.Model))) continue;
      const enabled = sensorOn.get(x.SensorId.toUpperCase());
      sensors.push({ id: parseInt(x.SensorId, 16), enabled: typeof enabled === 'boolean' ? enabled : null, equipment: str(x.Equipment), model: str(x.Model), comment: str(x.Comment) });
    }
    // vdr_system_dynamic.conf：只取各單元的軟體日期（鍵 SoftDate.<單元>、值為 16 位數時間；手冊以日期辨識程式版本）。同檔的帳號資料不讀。
    const software = [];
    for (const v of Object.values(json('vdr_system_dynamic.conf') || {})) {
      for (const x of Object.values(v && typeof v === 'object' ? v : {})) {
        const m = x && typeof x === 'object' && typeof x.Key === 'string' ? /^SoftDate\.([A-Z]{2,5}\d?)$/.exec(x.Key) : null;
        if (m && typeof x.Value === 'string' && /^\d{16}$/.test(x.Value) && stampUtc(x.Value) != null) software.push({ unit: m[1], date: stampUtc(x.Value) });
      }
    }
    return { model: 'JCY-1900', inputs, sensors: sensors.sort((a, b) => a.id - b.id), software };
  }

  // Init/SysInfo.dat（JCY-1800／1850；依已觀察的實例，欄位對照 JRC 維護軟體手冊 7ZPNA4014 第 4.3–4.8 節的設定畫面）：
  // 固定長度 199936 bytes，開頭是 MCB 的機型字串（手冊 9.4：SysInfo.dat 收著各單元的設定）。只讀：
  // - 麥克風 MIC 1–9：0x980 起每 2 bytes 一個型別（實例中 '0' 的位置都空白、'2' 都在室外翼台，推定為未裝、室內型、防水型），
  //   0x992 起每 32 bytes 一個位置文字（手冊的 Place）。
  // - VHF 1–3：0xB20 起每 2 bytes 一個旗標（'1' 接上），0xB26 起每 0x40 bytes 一筆（型號 24、廠商 24、序號 16；只讀型號）。
  // - NMEA 輸入 CH01–CH32：0xFBF 起每 0x1C0 bytes 一筆，第 1 byte '0'＝停用、'1'＝啟用；+0x121 設備名稱（32）、+0x141 型號（24）、
  //   實例中也有 '3'（GPS 那一筆；Log 該埠有資料、句子與設定完全對上），所以也算啟用，'3' 本身的意義不推定。
  //   +0x41 起 12 格、每格 8 bytes 的設定接收句子（"??GGA"；實例也有 "?????"，推定為不限句型）。Log 的埠號＝這裡的筆次（從 0 起算），
  //   實例中啟用且有資料的輸入，句子都完全對上。
  // - NSK（CH33 艏向、CH34 航速；同步／步進與脈衝訊號由 VDR 轉成 NMEA）：接在 32 筆之後，每筆 0x80 bytes，
  //   第 1 byte '1'＝啟用，+3 設備名稱（32）、+0x23 型號（24）。Log 埠號不在這裡，見 vrPort。
  // 其他區段（含船名等識別資料、序號）不讀。欄位必須是可列印字元後接 0，型別碼與旗標必須是已知值，否則整份不用。
  function parseSysInfo(bytes, path, bad) {
    if (bytes.length !== 199936) bad(0);
    const field = (a, size) => {
      const z = bytes.subarray(a, a + size).indexOf(0), cut = z < 0 ? size : z;
      for (let i = 0; i < size; i++) { const c = bytes[a + i]; if (i < cut ? c < 0x20 || c > 0x7e : c !== 0) bad(a + i); }
      return ascii(bytes, a, a + cut).trim();
    };
    const model = field(0, 16);
    if (!/^JCY-18[05]0\b/.test(model)) bad(0);
    const inputs = {};
    for (let i = 0; i < 9; i++) {
      const type = bytes[0x980 + 2 * i];
      if (type < 0x30 || type > 0x32 || bytes[0x981 + 2 * i] !== 0) bad(0x980 + 2 * i);
      inputs['M' + (i + 1)] = { enabled: type !== 0x30, location: field(0x992 + 32 * i, 32), comment: '' };
    }
    for (let i = 0; i < 3; i++) {
      const flag = bytes[0xB20 + 2 * i];
      if ((flag !== 0x30 && flag !== 0x31) || bytes[0xB21 + 2 * i] !== 0) bad(0xB20 + 2 * i);
      inputs['V' + (i + 1)] = { enabled: flag === 0x31, location: '', comment: '', model: field(0xB26 + 0x40 * i, 24) };
    }
    const sensors = [];
    for (let k = 0; k < 32; k++) {
      const a = 0xFBF + 0x1C0 * k, flag = bytes[a + 1];
      if (flag !== 0x30 && flag !== 0x31 && flag !== 0x33) bad(a + 1);
      const name = field(a + 0x121, 32), model = field(a + 0x141, 24), sentences = [];
      for (let j = 0; j < 12; j++) {
        const x = field(a + 0x41 + 8 * j, 8);
        if (x && !/^(?:\?\?|[A-Z]{2})(?:[A-Z]{3}|\?\?\?)$/.test(x)) bad(a + 0x41 + 8 * j);
        if (x) sentences.push(x.slice(2));
      }
      if (name || model) sensors.push({ id: k, enabled: flag !== 0x30, equipment: name, model, comment: '', sentences });
    }
    const nsk = [['heading', 'HDT'], ['speed', 'VBW']].map(([kind, sentence], j) => {
      const a = 0xFBF + 0x1C0 * 32 + 0x80 * j, flag = bytes[a + 1];
      if (flag !== 0x30 && flag !== 0x31) bad(a + 1);
      return { channel: 33 + j, kind, sentence, enabled: flag === 0x31, equipment: field(a + 3, 32), model: field(a + 0x23, 24) };
    });
    return { model: model.slice(0, 8), inputs, sensors, nsk };
  }

  // JCY-1800／1850 的 NSK 轉出的句子以 VDR 自己的發話者 VR 送出（實例：$VRHDT、$VRVBW，Log 埠 770、771）。手冊沒有給埠號，
  // 所以只在「CH01–32 以外、所有句子都是 $VR＋這個句型」的埠恰好一個時才對上，否則回傳 null、不標名稱。
  function vrPort(records, type) {
    const ports = new Map();
    for (const r of records) {
      if (typeof r.port !== 'number' || r.port < 32 || typeof r.s !== 'string') continue;
      const o = ports.get(r.port) || ports.set(r.port, { ok: 0, other: 0 }).get(r.port);
      if (r.s.startsWith('$VR' + type + ',')) o.ok++; else o.other++;
    }
    const hits = [...ports].filter(([, o]) => o.ok && !o.other).map(([p]) => p);
    return hits.length === 1 ? hits[0] : null;
  }

  // JRC 設備自己送出的 $PJRCL,VR,1 句（實例中一個埠上的設備約每 5 分鐘一句）：機型與兩個程式版本。最後一欄是序號，不取、不顯示。
  function jrcVersionSentences(records) {
    const out = new Map();
    for (const r of records) {
      if (typeof r.s !== 'string' || !r.s.startsWith('$PJRCL,VR,1,')) continue;
      const f = r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',');
      if (f.length !== 9 || !/^[A-Z]{2,4}-\d{2,4}[A-Z]?$/.test(f[3]) || !/^\d{1,3}\.\d{1,3}$/.test(f[5]) || !/^\d{1,3}\.\d{1,3}$/.test(f[6])) continue;
      const key = [r.port, f[3], f[5], f[6]].join('|');
      if (!out.has(key)) out.set(key, { port: r.port ?? null, model: f[3], versions: [f[5], f[6]] });
    }
    return [...out.values()];
  }

  const api = { CHANNEL_RE, readAudioRecord, parseAudioRecord, inferRate, parseOffsetLog, parseStampedLog, parseScreen, parseOldScreen, screenImage,
    parseJrcEvents, jrcEventMeaning, jrcOldEventMeaning, jrcPanelCode, jrcEventLog, parseJrcCheck, parseJrcConfig, vrPort, jrcVersionSentences };
  if (inNode) module.exports = api; else root.VDRJrc = api;
})(typeof self !== 'undefined' ? self : this);
