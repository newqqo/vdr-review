// 讀取 AIS 航跡 CSV（GateHouse aisWeb「CSV Raw Data Export」或本系統分析CSV），亦可直接讀其下載的 ZIP。
// 依欄名辨識，回傳 {tracks:{mmsi:[[tMs,lat,lon,sog,cog,hdg|null]]}, names:{mmsi:name}, rows, skipped}
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const I18N = node ? require('./i18n_core.js') : root.VDRI18n;
  const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
  const COLS = {
    time: ['base station time stamp', 'timestamp_utc', 'timestamp_cst', 'timestamp', 'time', 'datetime', '時間'],
    mmsi: ['mmsi'],
    name: ['ship name', 'name', 'vessel name', '船名'],
    lat: ['latitude', 'lat', '緯度'],
    lon: ['longitude', 'lon', 'lng', '經度'],
    sog: ['speed over ground', 'sog_knots', 'sog', 'speed'],
    cog: ['course over ground', 'cog_deg', 'cog', 'course'],
    hdg: ['heading', 'heading_deg', 'hdg', 'true heading'],
  };
  const TZ = { UTC: 0, GMT: 0, Z: 0, CST: 8, TST: 8, TWT: 8, HKT: 8, SGT: 8, JST: 9, KST: 9 };
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  /** Where the quoted field that opens at `open` ends, or -1 when that quote is only text, as in a ship name: a closing quote stands
   * before a comma, a line end or the end of the file, and a quote inside a quoted field is written twice. */
  function quoteEnd(text, open, before, width) {
    for (let i = text.indexOf('"', open + 1); i >= 0; i = text.indexOf('"', i + 1)) {
      if (text.charCodeAt(i + 1) === 34) { i++; continue; }
      let p = i + 1;
      while (text.charCodeAt(p) === 32 || text.charCodeAt(p) === 9) p++;
      const c = text.charCodeAt(p);
      if (p < text.length && c !== 44 && c !== 10 && c !== 13) return -1;
      const inside = text.slice(open + 1, i);
      if (width < 5 || !/[\r\n]/.test(inside)) return i;
      // One odd quote in each of two rows: the lines at both ends have all their columns without them.
      const lines = inside.split(/\r\n?|\n/), commas = (line) => line.split(',').length - 1;
      return commas(lines[0]) === width - 1 - before && commas(lines.at(-1)) === before ? -1 : i;
    }
    return -1;
  }
  // Emit a row at a time, each field cut out whole. A quote opens a field only at its start.
  function* csvRows(text) {
    const n = text.length;
    let row = [], width = 0;
    for (let i = 0; i <= n;) {
      let at = i, field = '', c = 0;
      while (text.charCodeAt(at) === 32 || text.charCodeAt(at) === 9) at++;
      const end = text.charCodeAt(at) === 34 ? quoteEnd(text, at, row.length, width) : -1;
      if (end >= 0) { field = text.slice(i, at) + text.slice(at + 1, end).replaceAll('""', '"'); i = at = end + 1; }
      for (; at < n; at++) { c = text.charCodeAt(at); if (c === 44 || c === 10 || c === 13) break; }
      row.push(field + text.slice(i, at));
      i = at + 1;
      if (at < n && c === 44) continue;
      if (at < n && c === 13 && text.charCodeAt(i) === 10) i++;
      if (row.length > 1 || row[0] !== '') { width ||= row.length; yield row; }
      row = [];
    }
  }
  function splitCsv(text) { return Array.from(csvRows(text)); }

  // 支援 "01 Jan 2026 08:07:02 CST"、ISO（含時區）、"2026-01-01 08:07:02"（視為 defaultTzHours）
  function calendarTime(y, month, d, h, minute, second, fraction, tzMinutes) {
    if (![y, month, d, h, minute, second, tzMinutes].every(Number.isFinite) ||
        y < 100 || y > 9999 || month < 0 || month > 11 || d < 1 || d > 31 ||
        h < 0 || h > 23 || minute < 0 || minute > 59 || second < 0 || second > 59 ||
        Math.abs(tzMinutes) > 840 || !Number.isInteger(tzMinutes)) return null;
    const ms = fraction ? +(fraction + '000').slice(0, 3) : 0;
    const local = Date.UTC(y, month, d, h, minute, second, ms), check = new Date(local);
    // Date.UTC normalizes 30 February and 24:00; those are invalid evidence labels.
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== month || check.getUTCDate() !== d) return null;
    const result = local - tzMinutes * 60000;
    return Number.isFinite(result) ? result : null;
  }
  function parseTime(s, defaultTzHours) {
    s = String(s || '').trim();
    let m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))? ?([A-Za-z]{1,4})?$/.exec(s);
    if (m) {
      const tz = m[8] ? TZ[m[8].toUpperCase()] : defaultTzHours;
      if (tz == null || MON[m[2].toLowerCase()] == null) return null;
      return calendarTime(+m[3], MON[m[2].toLowerCase()], +m[1], +m[4], +m[5], +m[6], m[7], tz * 60);
    }
    m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ](\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(s);
    if (m) {
      let tz = defaultTzHours * 60;
      if (m[8] === 'Z') tz = 0;
      else if (m[8]) {
        const g = /([+-])(\d{2}):?(\d{2})?/.exec(m[8] + '00');   // hours alone, as in +08, are whole hours
        if (+g[3] > 59 || +g[2] > 14 || (+g[2] === 14 && +g[3] !== 0)) return null;
        tz = (g[1] === '-' ? -1 : 1) * (+g[2] * 60 + +g[3]);
      }
      return calendarTime(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], m[7], tz);
    }
    return null;
  }

  function parseCsvText(text, defaultTzHours = 8) {
    const steps = csvSteps(text, defaultTzHours);
    for (;;) { const row = steps.next(); if (row.done) return row.value; }
  }
  function* csvSteps(text, defaultTzHours) {
    const rows = csvRows(text.replace(/^﻿/, '')), first = rows.next().value;
    if (!first) throw coreError('gatehouse.empty');
    const head = first.map((h) => h.trim().toLowerCase());
    const idx = {};
    for (const [k, names] of Object.entries(COLS)) idx[k] = head.findIndex((h) => names.includes(h));
    for (const k of ['time', 'mmsi', 'lat', 'lon'])
      if (idx[k] < 0) throw coreError('gatehouse.column', { field: COLS[k][0], headers: first.join(', ') });
    // These two headings name the zone of times that carry none themselves.
    const zone = { timestamp_utc: 0, timestamp_cst: 8 }[head[idx.time]] ?? defaultTzHours;
    const tracks = Object.create(null), names = Object.create(null), seen = new Set();
    let skipped = 0, n = 0;
    const num = (r, k) => {
      if (idx[k] < 0 || r[idx[k]] == null) return null;
      const v = r[idx[k]].trim();
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) return null;
      const n = Number(v); return Number.isFinite(n) ? n : null;
    };
    let count = 0;
    for (const r of rows) {
      if (++count % 2048 === 0) yield;
      const t = parseTime(r[idx.time], zone), mmsi = String(r[idx.mmsi] || '').trim();
      const lat = num(r, 'lat'), lon = num(r, 'lon');
      if (!Number.isFinite(t) || !mmsi || lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { skipped++; continue; }
      let hdg = num(r, 'hdg'), sog = num(r, 'sog'), cog = num(r, 'cog');
      if (hdg != null && (hdg < 0 || hdg >= 360)) hdg = null;
      if (sog != null && (sog < 0 || sog >= 102.3)) sog = null; // AIS 102.3 = speed unavailable.
      if (cog != null && (cog < 0 || cog >= 360)) cog = null;
      const key = mmsi + '|' + t + '|' + lat + '|' + lon;
      if (seen.has(key)) continue; // GateHouse 同一則訊息常由多個基地臺重複收錄
      seen.add(key);
      (tracks[mmsi] ||= []).push([t, lat, lon, sog, cog, hdg]);
      if (idx.name >= 0 && r[idx.name]) names[mmsi] = r[idx.name].trim();
      n++;
    }
    for (const k of Object.keys(tracks)) tracks[k].sort((a, b) => a[0] - b[0]);
    return { tracks, names, rows: n, skipped };
  }

  /** Text of a file or a name in a ZIP: UTF-8 where the bytes are valid UTF-8 or say so, otherwise Big5, as older Windows programs in Taiwan write. */
  function decodeText(bytes, utf8 = bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    try { return new TextDecoder('utf-8', { fatal: !utf8 }).decode(bytes); } catch (_) { return new TextDecoder('big5').decode(bytes); }
  }
  const crc32 = (bytes) => (node ? require('./project.js') : root.VDRProject).crc32(bytes);

  // 最小 ZIP 讀取（stored／deflate），取出名稱符合 keep 的檔案。
  // The view starts at the array's own offset, so a slice of a larger buffer reads correctly.
  // A damaged file stops the reading, or is listed in `failed` when that is given. The files macOS adds to a ZIP are left out.
  async function unzipEntries(buf, keep = () => true, failed = null) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw coreError('gatehouse.zip');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const out = [];
    for (let k = 0; k < count; k++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw coreError('gatehouse.directory');
      const method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = decodeText(u8.subarray(p + 46, p + 46 + nlen), !!(dv.getUint16(p + 8, true) & 0x800));
      p += 46 + nlen + xlen + clen;
      if (name.endsWith('/') || /(^|\/)(__MACOSX\/|\._)/.test(name) || !keep(name)) continue;
      try {
        if (lho + 30 > u8.length || dv.getUint32(lho, true) !== 0x04034b50) throw coreError('gatehouse.directory');
        const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
        if (start + csize > u8.length) throw coreError('gatehouse.directory');
        if (method !== 0 && method !== 8) throw coreError('gatehouse.compression', { method });
        const data = u8.subarray(start, start + csize);
        const bytes = method === 0 ? data : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()
          .then((b) => new Uint8Array(b), () => null);
        if (!bytes || crc32(bytes) !== crc) throw coreError('gatehouse.damaged', { name });
        out.push({ name, bytes, crc });
      } catch (err) { if (!failed) throw err; failed.push({ name, err }); }
    }
    return out;
  }
  async function unzipCsvs(buf, failed = null) {
    const before = failed?.length, files = await unzipEntries(buf, (name) => /\.csv$/i.test(name), failed);
    if (!files.length && failed?.length === before) throw coreError('gatehouse.noCsv');
    return files.map((e) => ({ name: e.name, text: decodeText(e.bytes) }));
  }

  function merge(results) {
    const tracks = Object.create(null), names = Object.create(null);
    let rows = 0, skipped = 0;
    for (const r of results) {
      rows += r.rows; skipped += r.skipped;
      Object.assign(names, r.names);
      // Append one at a time: spreading a long export into push() exceeds the engine's argument limit.
      for (const [m, arr] of Object.entries(r.tracks)) { const track = (tracks[m] ||= []); for (const p of arr) track.push(p); }
    }
    // Every report stays: two ships can send one MMSI and a fast craft can do more than 60 knots, so what a track holds is judged where it is used.
    let first = Infinity, last = -Infinity;
    for (const k of Object.keys(tracks)) {
      tracks[k].sort((a, b) => a[0] - b[0]);
      const track = tracks[k] = tracks[k].filter((x, i, a) => !i || x[0] !== a[i - 1][0] || x[1] !== a[i - 1][1] || x[2] !== a[i - 1][2]);
      first = Math.min(first, track[0][0]); last = Math.max(last, track.at(-1)[0]);
    }
    return { tracks, names, rows, skipped, first, last };
  }

  // 剔除明顯錯誤船位：保留能串成合理航跡（相鄰保留點隱含速度不超過60節，自報更快的船依其航速）的最多船位。
  // 不以離整體中心多遠判斷：長航程的頭尾本來就離中心很遠。也不只和前一個保留點比，
  // 否則一個保留下來的錯誤點會連帶刪掉其後的正確航跡。
  function dropOutliers(arr) {
    if (arr.length < 3) return arr;
    const rad = Math.PI / 180;
    const dist = (a, b) => {
      const dlon = ((a[2] - b[2] + 540) % 360) - 180; // across the 180° meridian too
      return Math.hypot((a[1] - b[1]) * 111132, dlon * 111320 * Math.cos((a[1] + b[1]) / 2 * rad));
    };
    // 60 knots, or a fifth more than both reports say themselves: some craft are faster.
    const fits = (p, r) => dist(r, p) / Math.max(1, (r[0] - p[0]) / 1000) <= Math.max(31, 0.62 * Math.min(p[3] || 0, r[3] || 0));
    // count[j]：以 j 結尾的最長合理航跡點數。逐一檢查前 CHECKED 個點；更早的點只需記住
    // 點數最多的一個（best），接上前同樣要符合速度，例如航跡中斷很久後重新出現。
    const CHECKED = 200, count = [], from = [];
    let best = -1, end = -1;
    for (let j = 0; j < arr.length; j++) {
      const lo = Math.max(0, j - CHECKED);
      if (lo > 0 && (best < 0 || count[lo - 1] >= count[best])) best = lo - 1;
      count[j] = 1; from[j] = -1;
      // Ties prefer the latest predecessor. Search backwards, replacing
      // only for a strictly longer chain. Once the global maximum fits,
      // no earlier point can improve it (usually the previous point fits).
      for (let i = j - 1; i >= lo; i--) {
        if (count[i] + 1 <= count[j] || !fits(arr[i], arr[j])) continue;
        count[j] = count[i] + 1; from[j] = i;
        if (count[i] === count[end]) break;
      }
      if (best >= 0 && count[best] + 1 > count[j] && fits(arr[best], arr[j])) { count[j] = count[best] + 1; from[j] = best; }
      if (end < 0 || count[j] >= count[end]) end = j;
    }
    const out = [];
    for (let j = end; j >= 0; j = from[j]) out.push(arr[j]);
    return out.reverse();
  }

  const api = { parseCsvText, csvSteps, parseTime, unzipEntries, unzipCsvs, decodeText, merge, splitCsv, dropOutliers };
  if (node) module.exports = api;
  else root.AISCSV = api;
})(typeof self !== 'undefined' ? self : this);
