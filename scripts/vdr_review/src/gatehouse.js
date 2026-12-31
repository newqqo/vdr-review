// 讀取 AIS 航跡 CSV（GateHouse aisWeb「CSV Raw Data Export」或本系統分析CSV），亦可直接讀其下載的 ZIP。
// 依欄名辨識，回傳 {tracks:{mmsi:[[tMs,lat,lon,sog,cog,hdg|null]]}, names:{mmsi:name}, ships:{mmsi:{imo,callsign,type,A,B,C,D}}, stations, rows, skipped, missing, zones}
// ships：船自己報的資料，常在沒有船位的列（訊息 5、24）。stations：不是船的發送者，{base|sar|aid:{mmsi:{track}}}。
// zones：時間依哪個時區。own＝檔裡寫明，page＝都沒寫、依頁面的時區，both＝有的寫有的沒寫。
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const I18N = node ? require('./i18n_core.js') : root.VDRI18n;
  const coreError = (key, params) => I18N.error('core.' + key, params);
  const COLS = {
    time: ['base station time stamp', 'timestamp_utc', 'timestamp_cst', 'timestamp', 'time', 'datetime', '時間'],
    mmsi: ['mmsi'],
    name: ['ship name', 'name', 'vessel name', '船名'],
    lat: ['latitude', 'lat', '緯度'],
    lon: ['longitude', 'lon', 'lng', '經度'],
    sog: ['speed over ground', 'sog_knots', 'sog', 'speed'],
    cog: ['course over ground', 'cog_deg', 'cog', 'course'],
    hdg: ['heading', 'heading_deg', 'hdg', 'true heading'],
    kind: ['ais message id', 'message id'],
    imo: ['imo', 'imo number'],
    callsign: ['callsign', 'call sign'],
    type: ['type of ship and cargo'],
    A: ['size a'], B: ['size b'], C: ['size c'], D: ['size d'],
  };
  // Messages that no ship sends (ITU-R M.1371): base stations, search and rescue aircraft, aids to navigation.
  const STATIONS = { 4: 'base', 9: 'sar', 21: 'aid' };
  // A long-range report (message 27) gives the place to a tenth of a minute, so it lies up to 200 m off. It counts where a ship sent nothing better for the three minutes between two of them.
  const LONG_RANGE = '27', LONG_RANGE_MS = 180000;
  // The same message can stand in a file again with the time of another base station, some seconds later.
  const LATE_MS = 30000, UNDER_WAY = 0.5;
  // The unit in brackets after a name. Knots and degrees are what is read; other speeds are turned into knots, and a column in any other unit is not known.
  const KNOTS = { kn: 1, kt: 1, kts: 1, knot: 1, knots: 1, '節': 1, '节': 1, 'ノット': 1, 'm/s': 3.6 / 1.852, mps: 3.6 / 1.852, 'km/h': 1 / 1.852, kmh: 1 / 1.852, kph: 1 / 1.852 };
  const DEGREES = { deg: 1, degree: 1, degrees: 1, '°': 1, '度': 1 };
  /** Where a column stands and what its values are multiplied by. */
  function column(head, k) {
    const units = k === 'sog' ? KNOTS : ['lat', 'lon', 'cog', 'hdg'].includes(k) ? DEGREES : {};
    for (let i = 0; i < head.length; i++) {
      const m = head[i].length > 100 ? null : /^(.*?)\s*[([（]\s*([^)\]）]*?)\s*[)\]）]$/.exec(head[i]);
      if (COLS[k].includes(head[i])) return [i, 1];
      if (m && COLS[k].includes(m[1]) && Object.hasOwn(units, m[2])) return [i, units[m[2]]];
    }
    return [-1, 1];
  }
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
  /** Minutes east of UTC of a name, or of an offset as in +08, +0800 and UTC+08:00; null when it is neither. */
  function zoneMinutes(text) {
    const named = TZ[text.toUpperCase()];
    if (named !== undefined) return named * 60;
    const m = /^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(text), minutes = m ? +m[2] * 60 + +(m[3] || 0) : 0;
    return !m || +(m[3] || 0) > 59 || minutes > 840 ? null : m[1] === '-' ? -minutes : minutes;
  }
  /** @param {string} s @param {number | { hours: number, named: boolean, unnamed: boolean }} byDefault the zone of a time that names none; an object also learns whether times name theirs */
  function parseTime(s, byDefault) {
    s = String(s || '').trim();
    const zone = (text) => {
      if (typeof byDefault === 'number') return text ? zoneMinutes(text) : byDefault * 60;
      if (text) { const own = zoneMinutes(text); byDefault.named ||= own != null; return own; }
      byDefault.unnamed = true; return byDefault.hours * 60;
    };
    let m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))? ?([A-Za-z+-][A-Za-z\d:+-]*)?$/.exec(s);
    if (m) {
      const tz = zone(m[8]), month = MON[m[2].toLowerCase()];
      return tz == null || month == null ? null : calendarTime(+m[3], month, +m[1], +m[4], +m[5], +m[6], m[7], tz);
    }
    m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ](\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))? ?([A-Za-z+-][A-Za-z\d:+-]*)?$/.exec(s);
    const tz = m && zone(m[8]);
    return tz == null ? null : calendarTime(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], m[7], tz);
  }

  function parseCsvText(text, defaultTzHours = 8) {
    const steps = csvSteps(text, defaultTzHours);
    for (;;) { const row = steps.next(); if (row.done) return row.value; }
  }
  const byTime = (a, b) => a[0] - b[0];
  /** Reports in order of time, those of one second by what they say, so that the order of the files does not matter. What is missing comes first. */
  function inOrder(a, b) {
    for (let i = 0; i < a.length; i++) { const d = (a[i] ?? -1) - (b[i] ?? -1); if (d) return d; }
    return 0;
  }
  const samePlace = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2], sameMotion = (a, b) => a[3] === b[3] && a[4] === b[4] && a[5] === b[5];
  /** AIS gives speed and course in tenths: nearer than half of one, two values are the same, written differently. */
  const HALF = 0.05;
  /** Reports of a ship for one second and place that do not say the same become one: the fullest of them, with what it lacks from the others. True when two of them contradict each other. @param {any[]} row the one that is kept @param {any[][]} others */
  function together(row, others) {
    const lacks = (r) => MOTION.reduce((n, _, i) => n + (r[3 + i] == null ? 1 : 0), 0), all = [row.slice(), ...others].sort((a, b) => lacks(a) - lacks(b) || inOrder(b, a));
    let differ = false;
    for (let i = 3; i < 6; i++) {
      const values = all.map((r) => r[i]).filter((v) => v != null);
      row[i] = values[0] ?? null;
      if (values.some((v) => Math.abs(v - values[0]) >= HALF)) differ = true;
    }
    return differ;
  }
  /**
   * Notes what a ship said of one thing. What she said last counts, wherever it stands; of two answers for one second it is always the same one, and `differ` tells of it.
   * @param {Record<string, Record<string, { t: number, value: any, differ: boolean }>>} said @param {string} mmsi @param {string} key @param {number} t @param {any} value @param {boolean} [differ]
   */
  function tell(said, mmsi, key, t, value, differ = false) {
    const all = said[mmsi] ||= Object.create(null), old = all[key];
    if (!old) { all[key] = { t, value, differ }; return; }
    if (t < old.t) return;
    if (t > old.t) { old.t = t; old.value = value; old.differ = differ; return; }
    const more = Array.isArray(value) ? inOrder(value, old.value) : value === old.value ? 0 : value > old.value ? 1 : -1;
    if (more > 0) old.value = value;
    if (more || differ) old.differ = true;
  }
  /** The names of the ships, and what else they said about themselves. */
  function particulars(said) {
    const names = Object.create(null), ships = Object.create(null);
    for (const [mmsi, all] of Object.entries(said)) for (const [key, { value }] of Object.entries(all)) {
      if (key === 'name') { names[mmsi] = value; continue; }
      const ship = ships[mmsi] ||= {};
      if (key === 'size') [ship.A, ship.B, ship.C, ship.D] = value; else ship[key] = value;
    }
    return { names, ships };
  }
  /** The long-range reports of a ship that have no other report near them. Both lists in order of time. */
  function alone(rough, track) {
    let i = 0;
    return rough.filter((r) => {
      while (i < track.length && track[i][0] <= r[0]) i++;
      return !(i && r[0] - track[i - 1][0] < LONG_RANGE_MS) && !(i < track.length && track[i][0] - r[0] < LONG_RANGE_MS);
    });
  }
  /** Without the messages that came a second time: a ship under way is never at one place again with the same speed, course and heading. One at rest is. */
  function once(track) {
    const out = [];
    for (const r of track) {
      let i = r[3] >= UNDER_WAY ? out.length - 1 : -1;
      while (i >= 0 && r[0] - out[i][0] <= LATE_MS && (out[i][1] !== r[1] || out[i][2] !== r[2] || out[i][3] !== r[3] || out[i][4] !== r[4] || out[i][5] !== r[5])) i--;
      if (i < 0 || r[0] - out[i][0] > LATE_MS) out.push(r);
    }
    return out;
  }
  /** Reports in order of time, without the copies of one: each fills in what the others lack. `differ` hears of a report whose copies contradict each other. @param {any[][]} all @param {(row: any[]) => void} differ */
  function single(all, differ) {
    const track = [];
    all.sort(inOrder);
    for (let i = 0, end = 0; i < all.length; i = end) {
      let same = true, row = all[i];
      for (end = i + 1; end < all.length && samePlace(row, all[end]); end++) same &&= sameMotion(row, all[end]);
      if (!same) { row = row.slice(); if (together(row, all.slice(i + 1, end))) differ(row); }
      track.push(row);
    }
    return track;
  }
  /** The reports of stations in order of time, one for a second. @param {Record<string, Record<string, { track: any[][] }>>} stations @param {Set<string>} conflicts */
  function settle(stations, conflicts) {
    for (const all of Object.values(stations)) for (const [m, one] of Object.entries(all)) one.track = single(one.track, (row) => conflicts.add(m + '|' + row[0])).filter((r, i, a) => !i || a[i - 1][0] !== r[0]);
  }
  const noStations = () => ({ base: Object.create(null), sar: Object.create(null), aid: Object.create(null) });
  const MOTION = ['sog', 'cog', 'hdg'];
  function* csvSteps(text, hours) {
    const defaultTzHours = { hours, named: false, unnamed: false };   // says afterwards which kinds of times there were
    const rows = csvRows(text.replace(/^﻿/, '')), first = rows.next().value;
    if (!first) throw coreError('gatehouse.empty');
    const head = first.map((h) => h.trim().toLowerCase());
    const idx = {}, unit = {};
    for (const k of Object.keys(COLS)) [idx[k], unit[k]] = column(head, k);
    for (const k of ['time', 'mmsi', 'lat', 'lon'])
      if (idx[k] < 0) throw coreError('gatehouse.column', { field: COLS[k][0], headers: first.join(', ') });
    // These two headings name the zone of times that carry none themselves.
    const zone = { timestamp_utc: 0, timestamp_cst: 8 }[head[idx.time]] ?? defaultTzHours;
    const tracks = Object.create(null), rough = Object.create(null), said = Object.create(null), stations = noStations(), reports = new Map(), others = new Map(), copies = new Map();
    let skipped = 0;
    const num = (r, k) => {
      if (idx[k] < 0 || r[idx[k]] == null) return null;
      const v = r[idx[k]].trim();
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) return null;
      const n = Number(v); return Number.isFinite(n) ? n : null;
    };
    /** What a ship says about herself in this row. */
    const say = (mmsi, r, t) => {
      const name = r[idx.name]?.trim(), callsign = r[idx.callsign]?.trim();
      if (name) tell(said, mmsi, 'name', t, name);
      if (callsign) tell(said, mmsi, 'callsign', t, callsign);
      if (r[idx.imo] && num(r, 'imo') > 0) tell(said, mmsi, 'imo', t, num(r, 'imo'));
      if (r[idx.type] && num(r, 'type') > 0) tell(said, mmsi, 'type', t, num(r, 'type'));
      if (r[idx.A]) {
        // A size of which one of the four is missing is none.
        const size = ['A', 'B', 'C', 'D'].map((k) => num(r, k));
        if (size.every((v) => v != null) && size.some((v) => v > 0)) tell(said, mmsi, 'size', t, size);
      }
    };
    const title = first[idx.time];
    let count = 0, stamp = null, t = null;
    for (const r of rows) {
      if (++count % 2048 === 0) yield;
      // Many rows in a row carry the same second: its text is read once.
      if (r[idx.time] !== stamp) t = parseTime(stamp = r[idx.time], zone);
      const mmsi = String(r[idx.mmsi] || '').trim();
      // Files put together have the headings again in between; the number 0 is nobody's.
      if (!Number.isFinite(t) || !mmsi || /^0+$/.test(mmsi)) { if (stamp !== title) skipped++; continue; }
      const lat = num(r, 'lat'), lon = num(r, 'lon');
      if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        // Name, size and callsign come in messages of their own, without a position.
        if (r[idx.lat]?.trim() === '' && r[idx.lon]?.trim() === '') say(mmsi, r, t); else skipped++;
        continue;
      }
      const kind = r[idx.kind]?.trim();
      let hdg = num(r, 'hdg'), sog = num(r, 'sog'), cog = num(r, 'cog');
      if (sog != null && unit.sog !== 1) sog = Math.round(sog * unit.sog * 100) / 100;
      if (hdg != null && (hdg < 0 || hdg >= 360)) hdg = null;
      if (sog != null && (sog < 0 || sog >= (kind === '9' ? 1023 : 102.3))) sog = null; // AIS 102.3 = speed unavailable; an aircraft gives whole knots, up to 1022.
      if (cog != null && (cog < 0 || cog >= 360)) cog = null;
      // Without the kind of message a station on the coast is known by its number, 00 and seven digits, whose zeros an export can drop.
      const station = idx.kind < 0 ? /^(00)?\d{7}$/.test(mmsi) && 'base' : STATIONS[kind];
      if (station) { (stations[station][mmsi] ||= { track: [] }).track.push(station === 'sar' ? [t, lat, lon, null, sog, cog] : [t, lat, lon]); continue; }
      say(mmsi, r, t);
      // GateHouse 同一則訊息常由多個基地臺重複收錄：同船、同時刻、同位置只留一筆。
      // A long-range message is a report of its own, in whole knots and degrees.
      const row = [t, lat, lon, sog, cog, hdg], who = kind === LONG_RANGE ? mmsi + '|' + kind : mmsi;
      let ship = reports.get(who);
      if (!ship) reports.set(who, ship = new Map());
      let first = ship.get(t);
      if (!first) ship.set(t, row);
      else {
        if (!samePlace(first, row)) {
          // Another place in the same second is rare: only these are kept as text.
          const key = who + '|' + t + '|' + lat + '|' + lon;
          first = others.get(key);
          if (!first) others.set(key, row);
        }
        if (first) {
          if (!sameMotion(first, row)) { const all = copies.get(first); if (all) all.rows.push(row); else copies.set(first, { mmsi, rows: [row] }); }
          continue;
        }
      }
      ((kind === LONG_RANGE ? rough : tracks)[mmsi] ||= []).push(row);
    }
    let n = 0;
    const conflicts = new Set();   // the ship and second of reports that contradict each other
    for (const [row, { mmsi, rows }] of copies) if (together(row, rows)) conflicts.add(mmsi + '|' + row[0]);
    for (const k of Object.keys(tracks)) tracks[k].sort(byTime);
    for (const k of Object.keys(rough)) { const some = alone(rough[k].sort(byTime), tracks[k] || []); if (some.length) tracks[k] = (tracks[k] || []).concat(some).sort(byTime); }
    for (const k of Object.keys(tracks)) n += (tracks[k] = once(tracks[k])).length;
    // A piece of a text keeps the whole text in memory, here tens of megabytes: the names are put together anew.
    for (const { name } of Object.values(said)) if (name) name.value = [...name.value].join('');
    settle(stations, conflicts);
    return { tracks, ...particulars(said), said, stations, rows: n, skipped, conflicts, missing: MOTION.filter((k) => idx[k] < 0), zones: !defaultTzHours.unnamed ? 'own' : defaultTzHours.named ? 'both' : 'page' };
  }

  /** Whether bytes are UTF-8 rather than Big5: a few odd bytes do not change the reading of the rest, so the one with fewer errors is taken. */
  function isUtf8(bytes) { return wholeUtf8(bytes) !== null || fewerErrors(bytes); }
  /** The text of bytes that are UTF-8 without an error, otherwise null. */
  function wholeUtf8(bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (_) { return null; }
  }
  function fewerErrors(bytes) {
    // An error needs a byte that is not ASCII. Only those are decoded, with the byte after each, which Big5 can take as the second half of a character.
    const odd = new Uint8Array(bytes.length);
    let n = 0, before = false;
    for (let i = 0; i < bytes.length; i++) { const b = bytes[i]; if (b > 127 || before) odd[n++] = b; before = b > 127; }
    const errors = (label) => new TextDecoder(label).decode(odd.subarray(0, n)).split('\uFFFD').length;
    return errors('utf-8') <= errors('big5');
  }
  /** Text of a file or a name in a ZIP: UTF-8, otherwise Big5, as older Windows programs in Taiwan write. */
  function decodeText(bytes, utf8 = bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    return (utf8 ? null : wholeUtf8(bytes)) ?? new TextDecoder(utf8 || fewerErrors(bytes) ? 'utf-8' : 'big5').decode(bytes);
  }
  const crc32 = (bytes) => (node ? require('./project.js') : root.VDRProject).crc32(bytes);

  /** Unpacks one file of a ZIP, no further than the size written for it. Null when it holds more or is damaged. */
  async function inflate(data, size) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
    let n = 0, at = 0;
    try {
      for (let r = await stream.read(); !r.done; r = await stream.read()) {
        if ((n += r.value.length) > size) { await stream.cancel(); return null; }
        parts.push(r.value);
      }
    } catch (_) { return null; }
    const out = new Uint8Array(n);
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  }
  const UNPACKED = 1e9;   // bytes of all files read from one ZIP, those of the ZIPs in it included
  // 最小 ZIP 讀取（stored／deflate），取出名稱符合 keep 的檔案。
  // The view starts at the array's own offset, so a slice of a larger buffer reads correctly.
  // A damaged file stops the reading, or is listed in `failed` when that is given. The files macOS adds to a ZIP are left out.
  async function unzipEntries(buf, keep = () => true, failed = null, room = { left: UNPACKED }) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw coreError('gatehouse.zip');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const out = [];
    for (let k = 0; k < count; k++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw coreError('gatehouse.directory');
      const method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), size = method === 0 ? csize : dv.getUint32(p + 24, true);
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
        if (size > room.left) throw coreError('gatehouse.tooLarge', { name });
        room.left -= size;
        const data = u8.subarray(start, start + csize), bytes = method === 0 ? data : await inflate(data, size);
        if (!bytes || crc32(bytes) !== crc) throw coreError('gatehouse.damaged', { name });
        out.push({ name, bytes, crc });
      } catch (err) { if (!failed) throw err; failed.push({ name, err }); }
    }
    return out;
  }
  /** As unzipEntries, also from a ZIP inside the ZIP, one level deep. Files that can hold data and are not read are listed in `failed`. */
  async function unzipNested(buf, keep, failed = null, room = { left: UNPACKED }) {
    const others = [], wanted = (path, deeper) => (name) => {
      if (keep(name) || deeper && /\.zip$/i.test(name)) return true;
      if (/\.(txt|xlsx?|km[lz]|geojson|gpkg|zip)$/i.test(name)) others.push(path + name);
      return false;
    };
    const files = [];
    for (const e of await unzipEntries(buf, wanted('', true), failed, room)) {
      if (keep(e.name)) { files.push(e); continue; }
      const inside = [];
      try { for (const x of await unzipEntries(e.bytes, wanted(e.name + '/', false), failed && inside, room)) files.push({ ...x, name: e.name + '/' + x.name }); }
      catch (err) { if (!failed) throw err; failed.push({ name: e.name, err }); }
      for (const x of inside) failed.push({ ...x, name: e.name + '/' + x.name });
    }
    return { files, others: others.map((name) => ({ name, err: coreError('gatehouse.notRead', { name }) })) };
  }
  /** Whether a ZIP names a table in its directory. That stands at the end of the file, and only such a file is read whole. @param {Blob} file */
  const namesTable = async (file) => /\.csv/i.test(new TextDecoder('latin1').decode(await file.slice(-66000).arrayBuffer()));
  async function unzipCsvs(buf, failed = null) {
    const before = failed?.length, { files, others } = await unzipNested(buf, (name) => /\.csv$/i.test(name), failed), none = !files.length && failed?.length === before;
    failed?.push(...others);
    if (none) throw coreError('gatehouse.noCsv');
    return files.map((e) => ({ name: e.name, text: decodeText(e.bytes) }));
  }

  /** The files as one, whichever comes first. `conflicts`: how many reports are there more than once and do not agree. */
  function merge(results) {
    const tracks = Object.create(null), said = Object.create(null), stations = noStations(), conflicts = new Set();
    let rows = 0, skipped = 0;
    for (const r of results) {
      skipped += r.skipped;
      for (const key of r.conflicts || []) conflicts.add(key);
      for (const [m, all] of Object.entries(r.said || {})) for (const [key, { t, value, differ }] of Object.entries(all)) tell(said, m, key, t, value, differ);
      for (const [kind, all] of Object.entries(r.stations || {})) for (const [m, one] of Object.entries(all)) { const track = (stations[kind][m] ||= { track: [] }).track; for (const p of one.track) track.push(p); }
      // Append one at a time: spreading a long export into push() exceeds the engine's argument limit.
      for (const [m, arr] of Object.entries(r.tracks)) { const track = (tracks[m] ||= []); for (const p of arr) track.push(p); }
    }
    // Every report stays: two ships can send one MMSI and a fast craft can do more than 60 knots, so what a track holds is judged where it is used.
    let first = Infinity, last = -Infinity;
    for (const k of Object.keys(tracks)) {
      const track = tracks[k] = single(tracks[k], (row) => conflicts.add(k + '|' + row[0]));   // the same report in two files counts once
      rows += track.length;
      first = Math.min(first, track[0][0]); last = Math.max(last, track.at(-1)[0]);
    }
    for (const [m, all] of Object.entries(said)) for (const { t, differ } of Object.values(all)) if (differ) conflicts.add(m + '|' + t);
    settle(stations, conflicts);
    return { tracks, ...particulars(said), stations, rows, skipped, conflicts: conflicts.size, first, last, missing: MOTION.filter((k) => results.some((r) => r.missing?.includes(k))), zones: results.every((r) => r.zones === results[0].zones) ? results[0]?.zones : 'both' };
  }
  /** The same files when the zone of the page is `hours` further west than the one they were read in: as if they were read again, for `zones` 'own' or 'page'. */
  function moved(csv, hours) {
    if (csv.zones === 'own') return csv;
    const ms = hours * 3600000, tracks = Object.create(null), stations = noStations(), later = (track) => track.map((row) => { row = row.slice(); row[0] += ms; return row; });
    for (const [m, track] of Object.entries(csv.tracks)) tracks[m] = later(track);
    for (const [kind, all] of Object.entries(csv.stations)) for (const [m, one] of Object.entries(all)) stations[kind][m] = { track: later(one.track) };
    return { ...csv, tracks, stations, first: csv.first + ms, last: csv.last + ms };
  }

  const api = { parseCsvText, csvSteps, parseTime, unzipEntries, unzipNested, unzipCsvs, namesTable, isUtf8, decodeText, merge, moved, splitCsv };
  if (node) module.exports = api;
  else root.AISCSV = api;
})(typeof self !== 'undefined' ? self : this);
