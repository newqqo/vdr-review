// @ts-check
// 讀 NMEA 句子共用的部分：檢查碼、欄位、數值、經緯度、句內的時間與 VDR 時鐘的核對，以及本船的船位、艏向、航向、航速各用哪一台設備（navSeries、navAt）。
// 每種格式讀出的紀錄都是 [{ t, port, s }]：VDR 收到時間（UTC 毫秒）、來源、原句。
// What everything that reads NMEA sentences shares: checksum, fields, numbers, positions, the time inside a sentence and the recorder's clock
// against it; and the own ship's position, heading, course and speed, each from one device (navSeries, navAt).
// The records of every format are [{ t, port, s }]: receive time (UTC ms), input, sentence.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;

  // Date.UTC 會把 2/30、24:00 等正規化到另一日，不能用來默認修正證據時標。
  // Valid dates often repeat for an entire log. Cache only the last
  // checked midnight. Sub-day offsets are integral and exact throughout
  // the accepted range of years. Always validate the time independently.
  let lastYear, lastMonth, lastDate, midnight;
  function strictUtc(year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
    if (![year, month, day, hour, minute, second, ms].every(Number.isInteger)
        || year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31
        || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59 || ms < 0 || ms > 999) return null;
    if (year !== lastYear || month !== lastMonth || day !== lastDate) {
      const t = Date.UTC(year, month - 1, day), d = new Date(t);
      if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
      lastYear = year; lastMonth = month; lastDate = day; midnight = t;
    }
    return midnight + ((hour * 60 + minute) * 60 + second) * 1000 + ms;
  }

  function hexDigit(c) {
    if (c >= 48 && c <= 57) return c - 48;
    c |= 32;
    return c >= 97 && c <= 102 ? c - 87 : -1;
  }
  function checksumOk(s) {
    const star = s.lastIndexOf('*');
    if (star < 0) return true;
    if (star + 3 !== s.length) return false;
    const hi = hexDigit(s.charCodeAt(star + 1)), lo = hexDigit(s.charCodeAt(star + 2));
    if (hi < 0 || lo < 0) return false;
    let x = 0;
    for (let k = 1; k < star; k++) x ^= s.charCodeAt(k);
    return x === hi * 16 + lo;
  }
  // The page makes several passes over one immutable list. Only its final
  // summary reuses these results, indexed by the original input position
  // including rejected records. Zero means the sentence still needs checking.
  function recordChecksum(s, checks, count) {
    const valid = checks?.[count - 1] !== 2 && checksumOk(s);
    if (checks) checks[count - 1] = valid ? 1 : 2;
    return valid;
  }
  // 有些設備從不送檢查碼，所以沒有檢查碼的句子照收；但同一來源的同一種句子前後都有，偏偏這一句沒有，就是被截斷了，最後一個數值不完整。
  /** Marks as wrong, before anything reads them, single sentences without a checksum between others of the same input, talker and type that have one:
   * a device sends it or does not.
   * @param {{ port?: any, s: any }[]} records @param {Uint8Array} checks as recordChecksum writes them */
  function* cutSteps(records, checks) {
    // The last sentence of each source that has some without: it had a checksum, it had none, or the place of the first one without.
    const WITH = -1, WITHOUT = -2, last = /** @type {Map<string, number>} */ (new Map()), of = (/** @type {any} */ r) => r.port + '|' + r.s.slice(0, 6);
    const sent = (/** @type {string} */ s) => s.charCodeAt(s.length - 3) === 42 || s.includes('*');
    for (let i = 0; i < records.length; i++) {
      if (i % 8192 === 8191) yield;
      const s = records[i].s;
      if (typeof s === 'string' && s.length > 6 && !sent(s)) last.set(of(records[i]), WITHOUT);
    }
    if (!last.size) return;
    for (let i = 0; i < records.length; i++) {
      if (i % 8192 === 8191) yield;
      const s = records[i].s, key = typeof s === 'string' && s.length > 6 ? of(records[i]) : '', before = last.get(key);
      if (before === undefined) continue;
      if (!sent(s)) { last.set(key, before === WITH ? i : WITHOUT); continue; }
      if (before >= 0) checks[before] = 2;
      last.set(key, WITH);
    }
    for (const i of last.values()) if (i >= 0) checks[i] = 2;   // the recording ends with it
  }
  const markCut = (/** @type {any[]} */ records, /** @type {Uint8Array} */ checks, /** @type {any} */ pause = undefined) => collectSeries(cutSteps(records, checks), pause);
  function fields(s) {
    const star = s.indexOf('*');
    return (star < 0 ? s : s.slice(0, star)).split(',');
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
  function finiteField(value, min, max) {
    if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
    const n = +value;
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }

  // 來源的排列：編號依大小，其他依前綴再依尾端的數字（a2 在 a10 之前），沒有來源的最後。
  /** @type {(p: any) => [string, number]} */
  const portOrder = (p) => p == null ? ['~', 0] : typeof p === 'number' ? ['', p] : [String(p).replace(/\d+$/, ''), +(/\d+$/.exec(String(p)) || [0])[0]];
  const byPort = (a, b) => { const x = portOrder(a), y = portOrder(b); return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]; };

  // Standalone parsers are synchronous. The page can instead advance the
  // same iterator in short tasks, retaining all cross-record state (notably
  // multipart AIS, alarm history and same-time sentence order).
  function collectSeries(steps, yieldTask) {
    if (typeof yieldTask !== 'function') {
      for (;;) { const next = steps.next(); if (next.done) return next.value; }
    }
    return (async () => {
      let due = performance.now() + 8;
      for (;;) {
        const next = steps.next();
        if (next.done) return next.value;
        if (performance.now() < due) continue;
        await yieldTask();
        due = performance.now() + 8;
      }
    })();
  }

  const REMEMBERED = 4096;
  /**
   * What a sentence says by itself, worked out once while it keeps coming: most are sent again every second for hours. Where
   * fewer than half come again (positions, AIS) each is worked out, with another try now and then.
   * @template T @param {(s: string) => T} read its result is shared by all equal sentences
   * @param {(s: string) => T} [single] in place of `read` where few come again @returns {(s: string) => T}
   */
  function remembered(read, single = read) {
    const known = new Map();
    let again = 0, rest = 0;
    return s => {
      if (rest) { rest--; return single(s); }
      let x = known.get(s);
      if (x !== undefined) { again++; return x; }
      if (known.size === REMEMBERED) { if (again < REMEMBERED) rest = 10 * REMEMBERED; known.clear(); again = 0; }
      known.set(s, x = read(s));
      return x;
    };
  }

  // ---- 本船的船位、艏向、航向與航速 ----
  /** An item that sends no more for this long counts as silent: the fix of a positioning device, an alarm. */
  const ALERT_STALE_MS = 600000;
  const navMode = (mode) => !mode || /^[ADEFMPRS]+$/.test(mode);
  // 定位設備自己報的狀態：ok 衛星定位、none 無定位、estimated 推算、manual 手動輸入、simulator 模擬。沒有寫的回 null。
  const MODE_STATE = { N: 'none', E: 'estimated', M: 'manual', S: 'simulator' }, GUESSED = /^(?:estimated|manual|simulator)$/;
  function fixState(type, f) {
    if (type === 'GGA') return { 0: 'none', 1: 'ok', 2: 'ok', 3: 'ok', 4: 'ok', 5: 'ok', 6: 'estimated', 7: 'manual', 8: 'simulator' }[f[6]] ?? null;
    // GNS 每個衛星系統一個字母，有一個在定位就算定位；RMC 的狀態欄 V 是資料無效。
    if (type === 'GNS') return !/^[ADEFMNPRS]+$/.test(f[6] || '') ? null : /[ADFPR]/.test(f[6]) ? 'ok' : MODE_STATE[/[EMS]/.exec(f[6])?.[0] || 'N'];
    if (type === 'RMC') return MODE_STATE[f[12]] || (f[2] === 'A' ? 'ok' : f[2] === 'V' ? 'none' : null);
    return null;
  }
  /**
   * The changes in what each positioning device says of its own position, in time order. The first one only when it is no satellite fix.
   * A device that sends several sentences is judged by one of them, so that a difference between two is not taken for a change.
   * @param {{ t: number, port: any, talker: string, sentence: string, state: string }[]} reports
   */
  function fixChanges(reports) {
    const kinds = new Map(), out = [];
    for (const r of [...reports].sort((a, b) => a.t - b.t)) {
      const source = JSON.stringify([r.port, satellite(r.talker) ? 'GN' : r.talker]), own = kinds.get(source) || new Map();
      kinds.set(source, own);
      const log = own.get(r.sentence);
      if (!log) { own.set(r.sentence, { list: [{ ...r, quiet: [] }], seen: r.t, repeats: false }); continue; }
      const last = log.list[log.list.length - 1], same = last.state === r.state;
      if (r.t - log.seen > ALERT_STALE_MS) last.quiet.push({ from: log.seen, to: r.t, repeats: log.repeats });
      else if (same) log.repeats = true;
      if (!same) log.list.push({ ...r, quiet: [] });
      log.seen = r.t;
    }
    for (const own of kinds.values()) {
      const { list, seen, repeats } = own.get('GGA') || own.get('GNS') || [...own.values()][0];
      list[list.length - 1].quiet.push({ from: seen, to: Infinity, repeats });
      list.forEach((r, i) => { if (i || r.state !== 'ok') out.push({ ...r, kind: 'fix', prev: i ? { state: list[i - 1].state } : null }); });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  /**
   * A position is held for some seconds when nothing newer comes, but not once its own device reports no fix: `lost` on the last
   * position before gives that time.
   * @param {any[]} reports own positions in time order @param {any[]} changes of the positioning devices (fixChanges)
   */
  function markLost(reports, changes) {
    const device = (port, talker) => JSON.stringify([port, satellite(talker) ? 'GN' : talker]);
    for (const c of changes) {
      if (c.state !== 'none') continue;
      let lo = 0, hi = reports.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (reports[m].t <= c.t) lo = m + 1; else hi = m; }
      const p = reports[lo - 1];
      if (p && p.t < c.t && !(p.lost <= c.t) && device(p.port, p.tag.slice(0, 2)) === device(c.port, c.talker)) p.lost = c.t;
    }
    return reports;
  }
  const NAV_TYPES = new Set(['GGA','GNS','RMC','VTG','HDT','THS','VBW','VHW','ZDA']);

  // 同一種數值常有兩台設備在送（衛星定位與計程儀的對地航速、電羅經與衛星羅經的艏向、兩台衛星定位的船位），讀數差一點，
  // 混在一起會每秒來回跳。所以每種數值只用一台：先看設備種類（發送端代碼），同類再依輸入埠順序；
  // 用的那台超過 NAV_HOLD 沒有資料才換下一台，恢復後換回來。只看當時已收到的句子，不往後看。
  // 對水航速另有一層：VBW 有方向（後退為負），VHW 只有大小，夾進來後退就成了前進。所以有方向的一律在前（同一台輪流送也一樣，送得慢也一樣），
  // 超過 SIGN_HOLD 都沒有才用沒有方向的。推算、手動輸入或模擬的船位與航速，別台還有衛星定位時不用；沒有註明的，要衛星定位設備送的才算有衛星定位，
  // 電子海圖等設備可能只是把推算的船位轉送出來。
  const NAV_HOLD = 6000, SIGN_HOLD = 120000;
  const satellite = (talker) => /^(?:G[ABILNPQ]|BD)$/.test(talker), speedLog = (talker) => /^V[DMW]$/.test(talker);
  const overGround = (talker) => satellite(talker) ? 0 : speedLog(talker) ? 2 : 1;
  const NAV_PREFER = { position: overGround, sog: overGround, cog: overGround, stw: (talker) => speedLog(talker) ? 0 : 1,
    // 電羅經（HE、HN）；衛星羅經、計程儀、自動操舵儀（AG、AP）與磁羅經（HC）轉送的在最後。
    hdg: (talker) => /^H[EN]$/.test(talker) ? 0 : satellite(talker) || speedLog(talker) || /^(?:A[GP]|HC)$/.test(talker) ? 2 : 1 };
  /**
   * Which reports to use when several devices send the same quantity: their places in `ts`, in time order. Null means all, already in order.
   * @param {number[]} ts @param {number[]} from the device of each report, as a place in `devices`
   * @param {number[]} doubt 2: estimated, typed in or simulated; 1: from a device that is no satellite receiver and does not say; 0: any other
   * @param {{ port: any, talker: string, plain?: boolean }[]} devices plain: its speed without a direction @param {(talker: string) => number} prefer
   * @returns {{ kept: number[] | null, first: number }}
   */
  function oneDevice(ts, from, doubt, devices, prefer) {
    const sorted = !ts.some((x, i) => i && x < ts[i - 1]), alone = from.every(id => id === from[0]);
    if (sorted && alone) return { kept: null, first: from[0] };
    const order = ts.map((_, i) => i);
    if (!sorted) order.sort((a, b) => ts[a] - ts[b] || a - b);
    if (alone) return { kept: order, first: from[0] };
    const times = new Map();
    for (const i of order) { const list = times.get(from[i]); if (list) list.push(ts[i]); else times.set(from[i], [ts[i]]); }
    // 平常就隔 NAV_HOLD 以上才送一次的設備排在後面，否則每次都要等它逾時，數值又會來回換。
    const slow = (list) => { const gaps = Float64Array.from({ length: list.length - 1 }, (_, i) => list[i + 1] - list[i]).sort(); return !gaps.length || gaps[Math.floor(gaps.length * .75)] > NAV_HOLD; };
    const ranked = [...times].map(([id, list]) => ({ id, plain: Number(!!devices[id].plain), slow: Number(slow(list)), kind: prefer(devices[id].talker) }))
      .sort((a, b) => a.plain - b.plain || a.slow - b.slow || a.kind - b.kind || byPort(devices[a.id].port, devices[b.id].port) || a.id - b.id);
    // When each device was last heard with a report of at most so much doubt.
    const place = new Map(ranked.map((x, i) => [x.id, i])), start = ts[order[0]], last = [0, 1, 2].map(() => new Float64Array(ranked.length).fill(-Infinity));
    const heard = (i, t) => { for (let n = doubt[i]; n < 3; n++) last[n][place.get(from[i])] = t; };
    // 錄音開頭幾秒內就會收到的設備，不先用別台墊檔，免得第一秒就換一次。
    for (const i of order) { if (ts[i] - start > NAV_HOLD) break; heard(i, start); }
    const kept = order.filter(i => {
      const own = place.get(from[i]), guess = doubt[i] === 2, hold = k => (guess ? ranked[k].slow : ranked[own].plain > ranked[k].plain) ? SIGN_HOLD : NAV_HOLD;
      heard(i, ts[i]);
      // 前面的設備有資料就用它；它在推算時，只有確定的衛星定位才換過去。推算的也讓給後面設備確定的衛星定位。
      for (let k = 0; k < (guess ? ranked.length : own); k++) if (k !== own && ts[i] - last[k > own ? 0 : doubt[i] ? 2 : 1][k] <= hold(k)) return false;
      return true;
    });
    return { kept, first: ranked[0].id };
  }

  /** The device most reports come from: the first in the order may have given estimates only. @param {number[]} from */
  function mostOf(from) {
    const count = new Map();
    for (const id of from) count.set(id, (count.get(id) || 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0][0];
  }

  /**
   * How far the positions of the other devices lie from those of the device in use, in metres. Each is compared with
   * the device in use at its own receive time, between two of its positions at most 10 s apart.
   * @param {{ t: number, lat: number, lon: number, port: any, tag: string }[]} fixes @param {number[]} from Device of each fix.
   * @param {number} main Device in use.
   * @returns {{ port: any, tag: string, main: { port: any, tag: string }, n: number, median: number, high: number, max: number, at: number }[]}
   */
  function positionChecks(fixes, from, main) {
    const byDevice = new Map();
    fixes.forEach((f, i) => { const list = byDevice.get(from[i]); if (list) list.push(f); else byDevice.set(from[i], [f]); });
    for (const list of byDevice.values()) list.sort((a, b) => a.t - b.t);
    const own = byDevice.get(main), out = [];
    for (const [id, list] of byDevice) {
      if (id === main) continue;
      const found = [];
      let k = 0, at = 0, max = -1;
      for (const f of list) {
        while (k < own.length && own[k].t <= f.t) k++;
        const a = own[k - 1], b = own[k];
        if (!a || !(b || a.t === f.t) || b && b.t - a.t > 10000) continue;
        const q = b ? (f.t - a.t) / (b.t - a.t) : 0, turn = (/** @type {number} */ d) => d - 360 * Math.round(d / 360);
        const lat = b ? a.lat + (b.lat - a.lat) * q : a.lat, lon = b ? a.lon + turn(b.lon - a.lon) * q : a.lon;
        const metres = Math.hypot(f.lat - lat, turn(f.lon - lon) * Math.cos(lat * Math.PI / 180)) * 60 * 1852;
        found.push(metres);
        if (metres > max) { max = metres; at = f.t; }
      }
      if (!found.length) continue;
      const sorted = Float64Array.from(found).sort(), part = (/** @type {number} */ p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
      out.push({ port: list[0].port, tag: list[0].tag, main: { port: own[0].port, tag: own[0].tag }, n: sorted.length, median: part(.5), high: part(.95), max, at });
    }
    return out;
  }

  // 逐秒航行資料：{utc（秒）, lat, lon, sog, cog, hdg, stw}；同秒多筆取最後一筆（畫圖與航跡用）。
  // points：艏向、對地航向、對地與對水速度的每一筆原值與收到時間（依時間排序），給「播放位置當下」的數字用（見 navAt）。
  function navSeries(records, pause, checks) { return collectSeries(navSteps(records, checks), pause); }
  function* navSteps(records, checks) {
    const by = new Map();
    const zda = [], devices = [];
    // 每一筆的時間、數值、來源與句名、設備，以及是不是衛星定位（oneDevice 的 doubt）。
    const raw = { position: [[], [], [], [], []], hdg: [[], [], [], [], []], cog: [[], [], [], [], []], sog: [[], [], [], [], []], stw: [[], [], [], [], []] };
    const states = [];
    const get = (t) => { const k = Math.floor(t / 1000); let o = by.get(k); if (!o) { o = { utc: k }; by.set(k, o); } return o; };
    const read = remembered(s => {
      const f = fields(s), type = f[0].slice(3), talker = f[0].slice(1, 3), values = /** @type {[string, any, boolean][]} */ ([]);
      let z = null;
      const push = (key, value, plain = false) => { values.push([key, value, plain]); };
      const assign = (key, value, min, max, plain = false) => {
        const n = finiteField(value, min, max);
        if (n != null) push(key, n, plain);
      };
      // 有設備把正北寫成 360.0。
      const direction = (key, value) => { const n = finiteField(value, 0, 360); if (n != null) push(key, n % 360); };
      const fix = (i) => {
        const lat = nmeaLatLon(f[i], f[i + 1], 'S'), lon = nmeaLatLon(f[i + 2], f[i + 3], 'W');
        if (lat != null && lon != null) push('position', { lat, lon });
      };
      const state = fixState(type, f), mode = type === 'RMC' ? f[12] : type === 'VTG' ? f[9] : 'A';   // the others say it in another way or need none
      const doubt = GUESSED.test(state || MODE_STATE[mode] || '') ? 2 : mode || satellite(talker) ? 0 : 1;
      if (type === 'GGA' && /^[1-8]$/.test(f[6] || '')) fix(2);
      else if (type === 'GNS' && state && state !== 'none') fix(2);
      else if (type === 'RMC' && f[2] === 'A' && navMode(f[12])) { fix(3); assign('sog', f[7], 0, 200); direction('cog', f[8]); }
      else if (type === 'VTG' && navMode(f[9])) { if (f[2] === 'T') direction('cog', f[1]); if (f[6] === 'N') assign('sog', f[5], 0, 200); }
      else if (type === 'HDT' && f[2] === 'T') direction('hdg', f[1]);
      else if (type === 'THS' && f[2] === 'A') direction('hdg', f[1]);
      else if (type === 'VBW' && f[3] === 'A') assign('stw', f[1], -200, 200);
      else if (type === 'VHW' && f[6] === 'N') assign('stw', f[5], 0, 200, true);
      else if (type === 'ZDA' && f[1] && f[4]) {
        const tm = /^(\d{2})(\d{2})(\d{2})(?:\.(\d+))?$/.exec(f[1]);
        if (tm && /^\d{4}$/.test(f[4]) && /^\d{1,2}$/.test(f[2]) && /^\d{1,2}$/.test(f[3])) z = strictUtc(+f[4], +f[3], +f[2], +tm[1], +tm[2], +tm[3], +((tm[4] || '').padEnd(3, '0').slice(0, 3)));
      }
      // 一台多系統接收機會用 GN、GP、GL 等代碼送不同句子，同一個埠上的算同一台。
      return { tag: f[0].slice(1), type, talker, device: satellite(talker) ? 'GN' : talker, state, doubt, values, z };
    });
    let count = 0;
    for (const r of records) {
      if (++count % 2048 === 0) yield;
      if (!Number.isFinite(r.t) || typeof r.s !== 'string' || r.s[0] !== '$' || !NAV_TYPES.has(r.s.slice(3, 6)) || !recordChecksum(r.s, checks, count)) continue;
      const { t, port } = r, x = read(r.s), { state } = x;
      if (state) states.push({ t, port, talker: x.talker, sentence: x.type, state });
      if (x.z != null) zda.push((t - x.z) / 1000);
      for (const [key, value, plain] of x.values) {
        // 每台占兩格，第二格是它沒有方向的航速。sent：它送的各種句子，每種一份，數值就不必留著整筆紀錄。
        let id = devices.findIndex(d => d.port === port && d.talker === x.device);
        if (id < 0) id = devices.push({ port, talker: x.device, sent: {} }, { port, talker: x.device, plain: true }) - 2;
        const list = raw[key];
        list[0].push(t); list[1].push(key === 'position' ? { t, ...value, port, tag: x.tag, ...(state && state !== 'ok' ? { fix: state } : {}) } : value);
        list[2].push(devices[id].sent[x.tag] ||= { port, tag: x.tag }); list[3].push(plain ? id + 1 : id); list[4].push(x.doubt);
      }
    }
    const points = {};
    let fixes = [], otherHeadings = [], positions = [];
    for (const [key, [ts, vs, reports, from, guessed]] of Object.entries(raw)) {
      yield;
      const { kept, first } = oneDevice(ts, from, guessed, devices, NAV_PREFER[key]), used = kept && kept.length < ts.length ? new Uint8Array(ts.length) : null;
      if (used) for (const i of kept) used[i] = 1;
      // 同秒多筆取輸入順序的最後一筆。
      for (let i = 0; i < ts.length; i++) {
        if (used && !used[i]) continue;
        const o = get(ts[i]);
        if (key === 'position') { o.lat = vs[i].lat; o.lon = vs[i].lon; } else o[key] = vs[i];
      }
      if (key === 'position') {
        fixes = kept ? kept.map(i => vs[i]) : vs;
        if (used) positions = positionChecks(vs, from, mostOf(kept.map(i => from[i])));
        continue;
      }
      points[key] = kept ? { t: Float64Array.from(kept, i => ts[i]), v: Float64Array.from(kept, i => vs[i]), reports: kept.map(i => reports[i]) }
        : { t: new Float64Array(ts), v: new Float64Array(vs), reports };
      // 沒被採用的艏向另外列在「操船」，兩台羅經的差別看得到。
      if (key === 'hdg' && used) otherHeadings = ts.map((t, i) => ({ t, port: reports[i].port, talker: reports[i].tag.slice(0, 2), type: reports[i].tag.slice(2), ref: 'T', heading: vs[i] }))
        .filter((_, i) => from[i] !== first).sort((a, b) => a.t - b.t);
    }
    const series = [...by.values()].sort((a, b) => a.utc - b.utc);
    return { series, zdaOffsets: zda, points, fixes, fixChanges: fixChanges(states), otherHeadings, positions };
  }

  // Evidence queries only use reports already received at the requested instant.
  /** How many of these times there are up to a moment. */
  function upTo(times, ms) {
    let lo = 0, hi = times.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] <= ms) lo = m + 1; else hi = m; }
    return lo;
  }
  function navSampleAt(nav, key, ms, windowMs = 6000) {
    const p = nav && nav.points && nav.points[key];
    if (!p || !p.t.length || !Number.isFinite(ms)) return null;
    const lo = upTo(p.t, ms);
    if (!lo || ms - p.t[lo - 1] > windowMs) return null;
    const r = p.reports?.[lo - 1];
    return { t: p.t[lo - 1], value: p.v[lo - 1], port: r?.port, tag: r?.tag };
  }
  /** Whether the ship goes astern over the ground: half a knot or more of the speed is against her heading. Less is the scatter of the positions. */
  function goesAstern(nav, ms) {
    const [sog, cog, hdg] = ['sog', 'cog', 'hdg'].map(key => navSampleAt(nav, key, ms)?.value);
    return sog * Math.cos((cog - hdg) * Math.PI / 180) <= -.5;
  }
  // Nearest report on either side, for models that already interpolate between reports (the map hull and
  // hull distance). The ship-state panel must keep using navSampleAt, which never looks ahead.
  function navNearestAt(nav, key, ms, windowMs) {
    const p = nav && nav.points && nav.points[key];
    if (!p || !p.t.length || !Number.isFinite(ms)) return null;
    const lo = upTo(p.t, ms);
    const before = lo ? ms - p.t[lo - 1] : Infinity, after = lo < p.t.length ? p.t[lo] - ms : Infinity;
    const i = before <= after ? lo - 1 : lo;
    if (Math.min(before, after) > windowMs) return null;
    const r = p.reports?.[i];
    return { t: p.t[i], value: p.v[i], port: r?.port, tag: r?.tag };
  }
  function navAt(nav, key, ms, windowMs = 6000) {
    const sample = navSampleAt(nav, key, ms, windowMs);
    if (!sample) return null;
    const age = ms - sample.t;
    return [sample.value, age < 1500 ? 0 : -Math.floor(age / 1000)];
  }

  // ---- 句內的時間與 VDR 的時鐘 ----
  // 句內的 UTC（衛星定位的時間）。RMC、ZDA 有日期；GGA、GNS、GLL 只有時分秒，日期取最接近 VDR 時間的那一天。
  // RMC、GLL 要有效（A），GGA、GNS 要有定位。看不懂或檢查碼不符的不算。
  const TIME_TYPES = new Set(['RMC', 'ZDA', 'GGA', 'GNS', 'GLL']);
  function sentenceUtc(s, t, valid = checksumOk(s)) {
    const type = s.slice(3, 6);
    if (!TIME_TYPES.has(type) || !valid) return null;
    const f = s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',');
    const at = type === 'GLL' ? 5 : 1, tm = /^(\d{2})(\d{2})(\d{2})(?:\.(\d{1,3})\d*)?$/.exec(f[at] || '');
    if (!tm) return null;
    const ms = +((tm[4] || '').padEnd(3, '0')), hms = [+tm[1], +tm[2], +tm[3], ms];
    if (type === 'RMC') {
      if (f[2] !== 'A' || !/^\d{6}$/.test(f[9] || '')) return null;
      const yy = +f[9].slice(4, 6);
      return strictUtc(yy < 80 ? 2000 + yy : 1900 + yy, +f[9].slice(2, 4), +f[9].slice(0, 2), ...hms);
    }
    if (type === 'ZDA') return /^\d{4}$/.test(f[4] || '') && /^\d{1,2}$/.test(f[2] || '') && /^\d{1,2}$/.test(f[3] || '') ? strictUtc(+f[4], +f[3], +f[2], ...hms) : null;
    if (type === 'GLL' && f[6] !== 'A') return null;
    if (type === 'GGA' && !/^[1-8]$/.test(f[6] || '')) return null;
    if (type === 'GNS' && !/[ADFPR]/.test(f[6] || '')) return null;
    const day = new Date(t), x = strictUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), ...hms);
    if (x == null) return null;
    return [x - 86400000, x, x + 86400000].reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a);
  }
  // VDR 時間減句內 UTC（秒）：句內是定位當時的時間，所以含設備與傳輸的延遲；只作核對 VDR 時鐘的參考，不自動校時。
  // 跳動：前 30 句與後 30 句的中位數相差超過 CLOCK_STEP_S 秒，且跳動那一句已是新的差值，記一次（最多 20 次）。
  // 實例：JRC 匯出中 VDR 時間與 GPS 句子的差中途跳了約 2 秒，約一小時後又跳回；
  // 另一份匯出的 ZDA 有幾秒偏了 1 秒又回來，窗口太短（5 句）會誤報，所以取 30 句。
  // VDR 時間只到整秒時（resolution_s 1），差值以 1 秒為單位，時鐘慢慢漂移跨過半秒時會在相鄰兩值間來回翻；
  // 所以門檻再加 1 秒，1 秒以內的變化不列為跳動（實例：Danelec 匯出的差在約 7 小時內從 +8 秒漂到 +9 秒）。
  // GPS 週數翻轉：舊型接收機的週數計數器（10 位元）歸零後，句內日期早 1024 週（約 19.6 年），時分秒仍正確。
  // 中位數離 1024 週的整數倍不到一天就記下週數（rollover_weeks）與扣除後的差（rest_s）；實例：FURUNO 匯出一個序列埠的
  // ZDA 早了恰好 1024 週，扣除後與同來源 GGA 只差 0.2 秒。
  const CLOCK_STEP_S = 0.9, TIME_ORDER = { RMC: 0, ZDA: 1, GNS: 2, GGA: 3, GLL: 4 }, ROLLOVER_S = 1024 * 7 * 86400;
  function* timeCheck(list) {
    list.sort((a, b) => a[0] - b[0]);
    const v = new Float64Array(list.length);
    for (let i = 0; i < v.length; i++) v[i] = list[i][1];
    v.sort();
    const q = (p) => +(v[Math.min(v.length - 1, Math.floor(p * v.length))] / 1000).toFixed(3);
    const window = new Float64Array(30), steps = [];
    function med(first) {
      for (let k = 0; k < 30; k++) window[k] = list[first + k][1];
      return window.sort()[15];
    }
    const whole = list.every((x) => x[0] % 1000 === 0), limit = (CLOCK_STEP_S + (whole ? 1 : 0)) * 1000;
    // Neither window median can lie outside the full observed range.
    const possible = v[v.length - 1] - v[0] > limit;
    for (let i = 30; possible && i + 30 <= list.length && steps.length < 20; i++) {
      if (i % 2048 === 0) yield;
      const before = med(i - 30);
      if (Math.abs(list[i][1] - before) <= limit) continue;
      const after = med(i);
      if (Math.abs(after - before) > limit) {
        steps.push({ t: list[i][0], delta_s: +((after - before) / 1000).toFixed(2) }); i += 29;
      }
    }
    const out = { n: v.length, median_s: q(0.5), p05_s: q(0.05), p95_s: q(0.95), steps, ...(whole ? { resolution_s: 1 } : {}) }, k = Math.round(out.median_s / ROLLOVER_S);
    if (k >= 1 && Math.abs(out.median_s - k * ROLLOVER_S) <= 86400) Object.assign(out, { rollover_weeks: 1024 * k, rest_s: +(out.median_s - k * ROLLOVER_S).toFixed(3) });
    return out;
  }

  const api = { strictUtc, checksumOk, recordChecksum, markCut, fields, finiteField, satellite, byPort, collectSeries, remembered, ALERT_STALE_MS, fixChanges, markLost,
    navSeries, navSampleAt, navNearestAt, navAt, goesAstern, TIME_TYPES, TIME_ORDER, sentenceUtc, timeCheck };
  if (inNode) module.exports = api; else root.VDRNmea = api;
})(typeof self !== 'undefined' ? self : this);
