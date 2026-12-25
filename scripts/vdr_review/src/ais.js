// @ts-check
// AIS 訊息（!--VDM、!--VDO）的解碼：接起分段的句子、讀六位元的欄位，得到各船的船位、船名與尺寸，岸台、助航設施、搜救飛機、安全訊息，以及本船。
// How an AIS message (!--VDM, !--VDO) is decoded: the parts of a message are joined and its six-bit fields read, which gives the positions, names and
// sizes of the vessels, the base stations, aids to navigation and rescue aircraft, the safety messages, and the own ship.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  /** @type {typeof import('./nmea.js')} */
  const Nmea = inNode ? require('./nmea.js') : root.VDRNmea;
  const { strictUtc, recordChecksum, fields, collectSeries, timeCheck, fixChanges } = Nmea;

  // Each validated symbol carries six bits. Read only the requested field,
  // keeping at most 30 significant bits even for unaligned longitude/MMSI.
  function symbol(payload, i) {
    const x = payload.charCodeAt(i) - 48;
    return x > 40 ? x - 8 : x;
  }
  function U(b, a, n) {
    let p = Math.floor(a / 6), left = 6 - a % 6;
    let value = symbol(b.payload, p++) & ((1 << left) - 1);
    if (n <= left) return value >>> (left - n);
    for (n -= left; n >= 6; n -= 6) value = (value << 6) | symbol(b.payload, p++);
    return n ? (value << n) | (symbol(b.payload, p) >>> (6 - n)) : value;
  }
  const I = (b, a, n) => { const v = U(b, a, n); return v >= 2 ** (n - 1) ? v - 2 ** n : v; };
  const TXT = '@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_ !"#$%&\'()*+,-./0123456789:;<=>?';
  const T = (b, a, n) => { let o = ''; for (let k = 0; k + 6 <= n && a + k + 6 <= b.length; k += 6) o += TXT[U(b, a + k, 6)]; return o.replace(/@+$/, '').trim(); };
  // A name, a call sign or a destination ends at the first @: what stands behind it is left over from another one.
  const NAME = (b, a, n) => T(b, a, n).replace(/@.*$/, '').trim();
  /** Where a position report has its fields, for class A and class B. */
  const REPORT = { A: { speed: 50, lon: 61, course: 116, heading: 128, second: 137 }, B: { speed: 46, lon: 57, course: 112, heading: 124, second: 133 } };
  // The same report again, on a second input or from a relay, says where the ship was and not where she is: the first one counts. It is told
  // by the running second in it (0 to 59), which comes round only after a minute; a report without one can be a new one from a ship that lies still.
  const SAME_REPORT_MS = 30000;
  /** The reports of one ship in time order, each once. @param {any[][]} rows with the second at the end @param {Set<any[]>} repeated takes the others */
  function once(rows, repeated) {
    rows.sort((a, c) => a[0] - c[0]);
    let from = 0;
    return rows.filter((row, i) => {
      while (row[0] - rows[from][0] > SAME_REPORT_MS) from++;
      for (let j = i - 1; row[7] < 60 && j >= from; j--) {
        const x = rows[j];
        if (x[1] === row[1] && x[2] === row[2] && x[7] === row[7] && x[3] === row[3] && x[4] === row[4] && x[5] === row[5] && x[6] === row[6] && !repeated.has(x)) { repeated.add(row); return false; }
      }
      return true;
    });
  }

  // Count complete groups by the six-bit type before applying any field
  // validity checks. One VDM/VDO line need not be one message or one fix.
  const AIS_LAYOUT = { 1: 'A', 2: 'A', 3: 'A', 4: 'base', 5: 'static', 9: 'sar', 12: 'text', 14: 'text', 18: 'B', 19: 'B', 21: 'aid', 24: 'parts' };
  // Aids to navigation, base stations and search and rescue aircraft are not vessels: they are kept apart from
  // `positions`, so they are never offered as the other vessel. Rows: aid [t, lat, lon, off position or null],
  // base [t, lat, lon], sar [t, lat, lon, altitude m, SOG, COG]. `texts` are the safety messages (types 12 and 14).
  // `details` holds what a vessel says about itself besides its name and size: IMO number, ship type code, and every
  // change of destination as [t, text].
  // `shoreTimes` compares VDR time with the UTC that each base station broadcasts, a clock outside the ship: the same
  // figures as timeCheck, and `direct` when the station says it takes UTC directly (synchronization state 0 of
  // ITU-R M.1371). Without that its time may be anything (in one export: a day out, spread over a minute). The message
  // carries whole seconds. A repeated message (repeat indicator above 0) is late and does not count.
  const mmsi9 = (value) => String(value).padStart(9, '0');
  // Only vessel VDO reports identify the own ship. The shared target tables also accept
  // VDM, including reports with the same number. A disagreement stays unresolved.
  const consistent = (before, value) => before === null || (before && value && before !== value) ? null : before || value;
  // 回傳 {positions:{mmsi:[[tMs,lat,lon,sog,cog,hdg|null,own]]}, statics:{mmsi:{name,callsign,A,B,C,D,own}}, ownMmsi}
  function decodeAis(records, pause, checks, inventory = false) {
    return collectSeries(aisSteps(records, checks, inventory), pause);
  }
  function* aisSteps(records, checks, inventory) {
    const coverage = inventory ? { total: 0, raw: 0, rawTypes: {} } : null;
    const pos = {}, st = {}, parts = new Map(), ownFixes = [], ownRows = [], ownStates = [];
    const stations = { aid: {}, base: {}, sar: {} }, texts = [], details = {};
    const shore = new Map();
    const ownCount = {};
    let ownId = '', ownName = '', ownImo = 0;
    function identify(id, name = '', imo = 0) {
      ownId = consistent(ownId, id);
      if (name) ownName = consistent(ownName, name);
      if (imo >= 1000000 && imo <= 9999999) ownImo = consistent(ownImo, imo);
    }
    let count = 0;
    for (const r of records) {
      if (++count % 2048 === 0) yield;
      if (!Number.isFinite(r.t) || typeof r.s !== 'string' || !/^!..VD[MO],/.test(r.s) || !recordChecksum(r.s, checks, count)) continue;
      const own = r.s.slice(3, 6) === 'VDO';
      const f = fields(r.s);
      if (f.length < 7) continue;
      const total = +f[1], num = +f[2], seq = f[3], payload = f[5], fill = +(f[6] || 0);
      if (!Number.isInteger(total) || total < 1 || total > 9 || !Number.isInteger(num) || num < 1 || num > total
          || !Number.isInteger(fill) || fill < 0 || fill > 5 || (num < total && fill !== 0)
          // Some receivers close a message that fills its sentence with an empty last part.
          || !payload && !(num > 1 && num === total) || !/^[0-W`-w]*$/.test(payload)) continue;
      let message = payload, padding = fill;
      if (total > 1) {
        const key = seq + '|' + f[4] + '|' + own + '|' + (r.port ?? '');
        let g = parts.get(key);
        if (!g || g.total !== total || Math.abs(r.t - g.t) > 10000 || num === 1) g = { total, t: r.t, pieces: {} };
        g.pieces[num] = [payload, fill];
        parts.set(key, g);
        if (Object.keys(g.pieces).length < total) continue;
        parts.delete(key);
        // Exactly 'total' distinct keys in 1..total. Only the final piece
        // may have fill bits, even when that piece arrived out of order.
        message = '';
        for (let k = 1; k <= total; k++) message += g.pieces[k][0];
        padding = g.pieces[total][1];
      }
      const b = { payload: message, length: message.length * 6 - padding };
      if (b.length < 38) continue;
      const mt = U(b, 0, 6), layout = AIS_LAYOUT[mt];
      if (coverage) {
        coverage.total++;
        if (!layout) {
          coverage.raw++;
          coverage.rawTypes[mt] = (coverage.rawTypes[mt] || 0) + 1;
        }
      }
      const mmsi = String(U(b, 8, 30));
      if (+mmsi < 1 || +mmsi > 999999999) continue;
      if (own) ownCount[mmsi] = (ownCount[mmsi] || 0) + 1;
      if (mt === 4 && !own && b.length >= 168 && U(b, 6, 2) === 0) {
        const utc = strictUtc(U(b, 38, 14), U(b, 52, 4), U(b, 56, 5), U(b, 61, 5), U(b, 66, 6), U(b, 72, 6));
        if (utc != null) {
          const id = mmsi9(mmsi), one = shore.get(id) || { direct: [], other: [] };
          shore.set(id, one);
          one[U(b, 149, 2) === 0 ? 'direct' : 'other'].push([r.t, r.t - utc]);
        }
      }
      if ((layout === 'A' || layout === 'B') && b.length >= 168) {
        const at = REPORT[layout], lon = I(b, at.lon, 28) / 600000, lat = I(b, at.lon + 28, 27) / 600000, hd = U(b, at.heading, 9);
        const speed = U(b, at.speed, 10), course = U(b, at.course, 12), second = U(b, at.second, 6), known = Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        // 時間欄 61 手動輸入、62 推算、63 定位設備不可用；沒有船位（經緯度 181／91）就是無定位。
        const state = !known ? 'none' : { 61: 'manual', 62: 'estimated', 63: 'none' }[second] || 'ok';
        const row = known ? [r.t, lat, lon, speed === 1023 ? null : speed / 10, course >= 3600 ? null : course / 10, hd >= 360 ? null : hd, own, second] : null;
        if (row) (pos[mmsi] ||= []).push(row);
        if (own) ownStates.push({ mmsi, t: r.t, port: r.port, talker: r.s.slice(1, 3), sentence: 'VDO', state });
        if (own && row) { ownRows.push(row); ownFixes.push({ mmsi, t: r.t, lat, lon, port: r.port, tag: r.s.slice(1, 6), ...(state !== 'ok' ? { fix: state } : {}) }); }
        if (own && (mt !== 19 || b.length >= 312)) identify(mmsi, mt === 19 ? NAME(b, 143, 120) : '');
        // The long report of a class B ship also says who she is. What it leaves empty is kept from message 24.
        if (mt === 19 && b.length >= 301) {
          const d = st[mmsi] ||= { own }, name = NAME(b, 143, 120), kind = U(b, 263, 8), size = { A: U(b, 271, 9), B: U(b, 280, 9), C: U(b, 289, 6), D: U(b, 295, 6) };
          if (name) d.name = name;
          if (size.A || size.B || size.C || size.D) Object.assign(d, size);
          if (kind) (details[mmsi] ||= {}).type = kind;
        }
      } else if (layout === 'static' && b.length >= 420) {
        st[mmsi] = Object.assign(st[mmsi] || {}, { name: NAME(b, 112, 120), callsign: NAME(b, 70, 42), A: U(b, 240, 9), B: U(b, 249, 9), C: U(b, 258, 6), D: U(b, 264, 6), own });
        const more = details[mmsi] ||= {}, imo = U(b, 40, 30), kind = U(b, 232, 8), destination = NAME(b, 302, 120);
        if (own) identify(mmsi, st[mmsi].name, imo);
        if (imo) more.imo = imo;
        if (kind) more.type = kind;
        const said = more.destinations ||= [];
        if (said.length ? said[said.length - 1][1] !== destination : destination) said.push([r.t, destination]);
      } else if (layout === 'parts' && b.length >= 160) {
        const d = st[mmsi] ||= { own };
        if (U(b, 38, 2) === 0) {
          d.name = NAME(b, 40, 120);
          if (own) identify(mmsi, d.name);
        } else if (U(b, 38, 2) === 1 && b.length >= 168) {
          if (own) identify(mmsi);
          d.callsign = NAME(b, 90, 42);
          // 母船的附屬艇（MMSI 98 開頭）在這一段送的是母船的 MMSI，不是尺寸。
          if (!/^98/.test(mmsi9(mmsi))) Object.assign(d, { A: U(b, 132, 9), B: U(b, 141, 9), C: U(b, 150, 6), D: U(b, 156, 6) });
          const kind = U(b, 40, 8);
          if (kind) (details[mmsi] ||= {}).type = kind;
        }
      } else if (layout === 'text' && b.length >= (mt === 12 ? 72 : 40)) {
        texts.push({ t: r.t, talker: r.s.slice(1, 3), port: r.port, kind: 'ais', sentence: r.s.slice(3, 6),
          tag: mmsi9(mmsi) + (mt === 12 ? ' → ' + mmsi9(U(b, 40, 30)) : ''), text: T(b, mt === 12 ? 72 : 40, b.length), prev: null });
      } else if (!own && (layout === 'base' || layout === 'sar') && b.length >= 134 || !own && layout === 'aid' && b.length >= 219) {
        const at = layout === 'base' ? 79 : layout === 'sar' ? 61 : 164;
        const lon = I(b, at, 28) / 600000, lat = I(b, at + 28, 27) / 600000;
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          const one = stations[layout][mmsi9(mmsi)] ||= { track: [] };
          if (layout === 'aid') {
            // A name longer than 20 characters continues after the fixed part. The off-position flag counts only with a valid second.
            const name = NAME(b, 43, 120), rest = NAME(b, 272, b.length - 272);
            Object.assign(one, { type: U(b, 38, 5), name: rest ? name + (name.length < 20 ? ' ' : '') + rest : name, virtual: b.length >= 270 && U(b, 269, 1) === 1 });
            one.track.push([r.t, lat, lon, b.length >= 260 && U(b, 253, 6) < 60 ? U(b, 259, 1) === 1 : null]);
          } else if (layout === 'base') one.track.push([r.t, lat, lon]);
          else {
            const altitude = U(b, 38, 12), speed = U(b, 50, 10), course = U(b, 116, 12);
            one.track.push([r.t, lat, lon, altitude === 4095 ? null : altitude, speed === 1023 ? null : speed, course >= 3600 ? null : course / 10]);
          }
        }
      }
    }
    /** @type {Set<any[]>} */
    const repeated = new Set();
    for (const k of Object.keys(pos)) { pos[k] = once(pos[k], repeated); for (const row of pos[k]) row.length = 7; }   // the second has done its work
    for (const kind of Object.values(stations)) for (const one of Object.values(kind)) one.track.sort((a, c) => a[0] - c[0]);
    /** @type {any[]} */
    const shoreTimes = [];
    for (const [mmsi, { direct, other }] of shore) shoreTimes.push({ mmsi, direct: direct.length > 0, ...(yield* timeCheck(direct.length ? direct : other)) });
    // The reference is the first one: direct, a right date before one with a GPS week rollover, then the most messages.
    shoreTimes.sort((a, b) => +b.direct - +a.direct || +!!a.rollover_weeks - +!!b.rollover_weeks || b.n - a.n || (a.mmsi < b.mmsi ? -1 : 1));
    const ownMmsi = Object.entries(ownCount).sort((a, c) => c[1] - a[1])[0]?.[0] || null;
    const ownIdentity = ownId === '' ? null : ownId === null ? { conflict: true } :
      { mmsi: mmsi9(ownId), name: ownName || '', imo: ownImo || 0, conflict: ownName === null || ownImo === null };
    return { positions: pos, statics: st, details, stations, shoreTimes, texts, ownMmsi, ownIdentity, ownFixes: ownFixes.filter((r, i) => r.mmsi === ownMmsi && !repeated.has(ownRows[i])).sort((a, b) => a.t - b.t),
      fixChanges: fixChanges(ownStates.filter(r => r.mmsi === ownMmsi).map(({ mmsi, ...r }) => r)),
      ...(coverage ? { coverage } : {}) };
  }

  const api = { decodeAis };
  if (inNode) module.exports = api; else root.VDRAis = api;
})(typeof self !== 'undefined' ? self : this);
