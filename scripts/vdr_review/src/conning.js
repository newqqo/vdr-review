// @ts-check
// 操船資料與警報：從句子得到舵角、舵令、俥鐘、推進指令、轉速、側推器、轉向率、風與水深，以及俥鐘、操舵模式與警報每次改變的事件（conningSeries）；
// 一段時間內的事件（eventsInWindow）、開始時已在發生的（standingAt），以及每種警報的發生與解除（alarmTable）。
// Conning values and alarms: rudder and order, telegraph, propulsion order, engine and shaft speed, thrusters, rate of turn, wind and depth from the
// sentences, and an event for every change of a telegraph, of the steering mode or of an alarm (conningSeries); the events of a period (eventsInWindow),
// what already stood when it began (standingAt), and when each alarm was raised and cleared (alarmTable).
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  /** @type {typeof import('./nmea.js')} */
  const Nmea = inNode ? require('./nmea.js') : root.VDRNmea;
  const { recordChecksum, finiteField, satellite, collectSeries, remembered, ALERT_STALE_MS } = Nmea;

  // 依公開的 IEC 61162-1（NMEA 0183）欄位定義解讀，不用原廠設定或程式。每筆保留 VDR 收到時間（t）與來源（port）。
  // 數值只取狀態有效（A）的；俥鐘、操舵模式與各種警報只在狀態變化時列為事件（俥鐘第一次收到的、警報第一次出現時正在發生的也列）。
  // 回傳 { values: { rudder, order, steer, telegraph, thruster, rpm, prc, rot, wind, depth }（各依時間排序）, events }。
  // 代碼保留原值（例如俥鐘 '05'），文字由介面依語言對照。
  // alerts：作動中警報數隨時間的變化 [{t, n, stale}]，依每一句 ALR、ALF、ALA、FIR（含重送）推算；
  // stale＝其中超過 ALERT_STALE_MS 沒再收到同一則警報的數目（設備可能已不再送出，不一定仍在發生）。

  /** Ten recorded minutes after `from`: from then on an item that has not been received since counts as silent. A time in which the whole
   *  recording has no data (`holes`) says nothing about it. @param {number} from @param {number[][]} [holes] in time order */
  function quietAfter(from, holes) {
    let at = from + ALERT_STALE_MS;
    for (const [start, end] of holes || []) { if (start > at) break; if (end > from) at += end - Math.max(start, from); }
    return at;
  }
  /** Does a silence mean that the item had stopped, as seen from a period up to endMs? One that goes on beyond it, when the item had been sent
   *  again and again; one that ended by then, when the alarm came back as another occurrence. */
  const quietCounts = (q, endMs) => endMs < q.to ? q.repeats : !!q.heard;
  // Reports within this time are one report: some equipment sends each sentence twice.
  const ONE_REPORT_MS = 2000;
  // A number in the text of an alarm is a reading when it has a decimal point or a unit, or takes more than READING_VALUES different values
  // in the recording; any other belongs to the text ("STAGE 1", "NO.2"). Units that can be another word are left out: "TANK 2C", "NO.1 RPM LOW",
  // "TANK 2 MIN LEVEL". Two alarms taken for one would lose a state.
  const READING_VALUES = 12;
  const READING_UNIT = /^\s*(?:[%°℃℉]|(?:DEG|DEGC|DEGF|BAR|MBAR|KPA|MPA|PSI|KG|KN|KNOTS?|KTS|NM|KM|CM|MM|KHZ|MHZ|PPM)(?![\p{L}\p{N}]))/iu;
  /** Tells the texts of alarms apart without their readings. All texts are added first. `scope`: the item the text belongs to. */
  function alarmTexts() {
    /** @type {Map<string, { known: Map<string, string | null>, values: Map<string, Set<string>[]> }>} */
    const scopes = new Map();
    const parse = text => {
      const numbers = [], shape = text.replace(/\d+(?:\.\d+)*/g, (m, at) => m.includes('.') || READING_UNIT.test(text.slice(at + m.length)) ? ' ' : (numbers.push(m), '\u0001'));
      return { shape, numbers };
    };
    const of = scope => { let x = scopes.get(scope); if (!x) scopes.set(scope, x = { known: new Map(), values: new Map() }); return x; };
    return {
      add(scope, text) {
        const { known, values } = of(scope);
        if (known.has(text)) return;
        known.set(text, null);
        const { shape, numbers } = parse(text), seen = values.get(shape) || numbers.map(() => new Set());
        values.set(shape, seen);
        numbers.forEach((n, i) => { if (seen[i].size <= READING_VALUES) seen[i].add(n); });
      },
      words(scope, text) {
        const { known, values } = of(scope);
        let words = known.get(text);
        if (words == null) {
          const { shape, numbers } = parse(text), seen = values.get(shape);
          let i = 0;
          words = shape.replace(/\u0001/g, () => { const n = numbers[i], many = seen?.[i++].size > READING_VALUES; return many ? ' ' : n; }).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
          known.set(text, words);
        }
        return words;
      },
    };
  }
  /** Field n of a sentence without its checksum, as split gives it, where only one is wanted of very many. */
  function fieldAt(s, n) {
    let from = 0;
    for (; n > 0; n--) { from = s.indexOf(',', from) + 1; if (!from) return ''; }
    const to = s.indexOf(',', from);
    return to >= 0 ? s.slice(from, to) : s.slice(from).replace(/\*[0-9A-Fa-f]{2}$/, '');
  }
  // 分區訊息（S）附動作中的數目：數目是 0 就沒有動作，不論狀態欄寫什麼（實例：火警系統定時送「動作、0 處」）。
  const some = (s) => s.count == null || s.count > 0;
  const ALERT_ON = { pump: (s) => s.alarms.length > 0, alr: (s) => s.cond === 'A', alf: (s) => /^[VSAO]$/.test(s.state), ala: (s) => /^[HJLKX]$/.test(s.cond), fir: (s) => s.cond === 'A' && some(s) };
  /** How many alarms a report says are active: a steering gear pump can have several. */
  const alarmsOn = (kind, state) => kind === 'pump' ? state.alarms.length : ALERT_ON[kind] ? +ALERT_ON[kind](state) : 0;
  const ACTIVE_FIRST = { pump: (s) => s.alarms.length > 0, alr: (s) => s.cond === 'A', alf: (s) => s.state !== 'N', ala: (s) => /^[HJLKX]$/.test(s.cond),
    fir: (s) => /^[AX]$/.test(s.cond) && some(s), wat: (s) => s.cond !== '' && !/^[NV]$/.test(s.cond) && some(s), dor: (s) => /^[OX]$/.test(s.cond) && some(s), alc: (s) => s.list.length > 0 };
  const CONNING_TYPES = new Set(['RSA', 'ROR', 'HTD', 'ETL', 'TRC', 'TRD', 'RPM', 'PRC', 'ROT', 'MWV', 'MWD', 'DPT', 'DBT', 'DBS', 'DBK', 'ALR', 'ALF', 'ALA', 'ALC', 'FIR', 'WAT', 'DOR', 'EVE', 'TXT', 'VBW', 'VHW', 'VLW']);
  // Alert identifiers that every maker shares: IEC 62923-2:2018, Annex A, table A.1. Numbers in one group are the same alert at different
  // priorities, which the last digit gives. From 10000 up a number belongs to its maker; so does any number behind a maker's code.
  const STANDARD_ALERTS = new Map([[1], [4], [7], [11], [14], [3002, 3003], [3005, 3006], [3007, 3008, 3009], [3012, 3013], [3014, 3015, 3016], [3019],
    [3021, 3022, 3023], [3024, 3025, 3026], [3027, 3028], [3031, 3032], [3035, 3036], [3038], [3042, 3043], [3044], [3048], [3052], [3055, 3056],
    [3061, 3062], [3065], [3067], [3071], [3074], [3077, 3078, 3079], [3081], [3084], [3087], [3091], [3094], [3097], [3101], [3104], [3108], [3113],
    [3115, 3116], [3119], [3122, 3123]].flatMap(ids => ids.map(id => [id, ids[0]])));
  /** What a standard alert identifier stands for: the number its text goes by and the priority; null when the number says nothing by itself.
   *  Emergency alarms (below 100) count only when the sentence also gives that priority: older equipment numbered its own alerts from 1. */
  function standardAlert(maker, id, priority) {
    const n = /^\d{1,7}$/.test(id) ? +id : 0, text = maker ? undefined : STANDARD_ALERTS.get(n);
    if (text === undefined || n < 100 && priority !== 'E') return null;
    return { text, priority: n < 100 ? 'E' : 'CAW'[n % 10 % 3] };
  }
  /** An alert in a list, and the key of its title: one device (port and talker) gives an alert the same number in ALF and ALC. */
  const alertItem = (maker, id, instance) => (maker ? maker + ' ' : '') + id + (instance ? '/' + instance : '');
  const alertTitleKey = (e, item) => (e.port ?? '') + '|' + e.talker + '|' + item;
  // 只有錄音自帶版面說明得了的操舵句子（版面內容由 vee_directory.js 的 steeringLayout 讀出，沒有就不解讀）：
  // $PDANA 是類比輸入的原始數值，其中一路是舵令，依版面的兩點校正換算成角度，正值為右；$PRMS 是一台舵機泵的狀態位元。
  // $PMTMRDRM 是 VDR 向舵機控制箱讀來的 Modbus 暫存器，版面的舵角表寫明哪一個是舵角、哪一個是舵令。
  function steeringReport(s, port, layout) {
    const f = s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','), { order, pumps } = layout;
    const scaled = ([[x1, y1], [x2, y2]], raw) => { const angle = y1 + (raw - x1) * (y2 - y1) / (x2 - x1); return Math.abs(angle) <= 90 ? angle : null; };
    if (f[0] === '$PDANA') {
      const raw = order && port === order.port && f[1] === order.group && f.length === 4 + Number(f[3]) ? f[order.field - 1] : '';
      const angle = /^-?\d{1,6}$/.test(raw || '') ? scaled(order.scale, Number(raw)) : null;
      return angle == null ? null : { order: angle };
    }
    if (f[0] === '$PMTMRDRM') {
      const wanted = (layout.registers || []).filter(x => x.port === port), held = wanted.length && f[2] === 'A' ? modbusRegisters(f[1]) : null;
      const angles = held ? wanted.filter(x => x.register <= held.length).map(x => ({ kind: x.kind, name: x.name, angle: scaled(x.scale, held[x.register - 1]) })).filter(x => x.angle != null) : [];
      return angles.length ? { angles } : null;
    }
    const p = f[0] === '$PRMS' && pumps.find(x => x.port === port && x.id === f[3]);
    if (!p) return null;
    const used = [p.run, p.toPort, p.toStbd, ...p.alarms.map(a => a[0])].filter(n => n != null);
    if (!used.every(n => /^[01]$/.test(f[n - 1] || ''))) return null;
    const on = n => n != null && f[n - 1] === '1';
    return { pump: { id: p.id, run: on(p.run), toPort: on(p.toPort), toStbd: on(p.toStbd), alarms: p.alarms.filter(a => on(a[0])).map(a => a[1]) } };
  }
  const isSteeringReport = s => s.startsWith('$PDANA,') || s.startsWith('$PRMS,') || s.startsWith('$PMTMRDRM,');
  // Modbus RTU 的回覆，十六進位：站號、功能（3 或 4 是讀暫存器）、起始位址、個數、位元組數、各暫存器（高位在前）、CRC-16。
  // 版面從 1 編號。實例的起始位址都是 0，其他起點沒有見過，不讀。
  function modbusRegisters(hex) {
    if (!/^(?:[0-9a-f]{2}){9,250}$/i.test(hex || '')) return null;
    const b = Uint8Array.from(hex.match(/../g), x => parseInt(x, 16)), count = b[4] << 8 | b[5];
    let crc = 0xffff;
    for (const x of b) { crc ^= x; for (let i = 0; i < 8; i++) crc = crc & 1 ? crc >> 1 ^ 0xa001 : crc >> 1; }
    if (crc || (b[1] !== 3 && b[1] !== 4) || b[2] || b[3] || !count || b[6] !== 2 * count || b.length !== 9 + 2 * count) return null;
    return Array.from({ length: count }, (_, i) => (b[7 + 2 * i] << 8 | b[8 + 2 * i]) << 16 >> 16);
  }
  // XDR：感測器量測，四欄一組（種類、數值、單位、代號）。只取兩種：種類 T、單位 R 是轉速（rpm），代號由設備自訂，照原樣列；
  // 種類 S 是開關，有一種主機遙控系統每個俥鐘檔位送一個，代號就是檔位（BR＝駕駛台俥令，RE＝回令），1 的那一個是當下的檔位。
  // 前進、後退各五檔和停俥，與 ETL 的代碼一一對應。
  const BELL_STEPS = { STOP: '00', 'AH.D.S': '01', 'AH.S': '02', 'AH.H': '03', 'AH.F': '04', 'AH.NAV': '05', 'AS.D.S': '11', 'AS.S': '12', 'AS.H': '13', 'AS.F': '14', 'AS.MAX': '15' };
  const isBellStep = name => /^(?:BR|RE) /.test(name) && Object.hasOwn(BELL_STEPS, name.slice(3));
  // 有的警報監視系統用 $P?ALR，欄位和標準的 ALR 相同；P 開頭的其他句子是廠商自訂。
  const isAlarm = s => /^\$P.ALR,[^,]*,[^,]*,[AV],[AV],/.test(s);
  // 設備自己的句子，依實例推定（FORMATS.md 有判斷依據）：
  // $RYRCS 主機遙控：（像是轉速指令）、主機轉速、軸轉速、操作位置、狀態、狀態；0800＝離合器接進俥，1000＝接倒俥。檢查碼一律寫 00。
  // $LDXA 舵角指示器：讀檔時已核對總和，只留文字部分；右為正。
  const REMOTE = /^\$RYRCS, *\d{1,4}, *(\d{1,4}), *(\d{1,4}),\d,([0-9A-F]{4}),[0-9A-F]{4}\*00$/, INDICATOR = /^\$LDXA([+-]\d\d\.\d)$/;
  const ownReport = s => s.startsWith('$RYRCS,') ? REMOTE.exec(s) : s.startsWith('$LDXA') ? INDICATOR.exec(s) : null;
  const isEngineReport = s => s.startsWith('XDR,', 3) && (s.includes(',T,') || s.startsWith('XDR,T,', 3) || s.includes(',BR ') || s.includes(',RE '));
  function engineReport(f) {
    const out = [];
    for (let i = 1; i + 3 < f.length; i += 4) {
      const value = f[i + 1].trim(), id = f[i + 3].trim();
      if (f[i] === 'T' && f[i + 2] === 'R' && id) {
        const rpm = finiteField(value, -100000, 100000);
        // 欄位編號從句子名稱算起是 1，和 .vee 版面裡的寫法相同。
        if (rpm != null) out.push({ kind: 'rpm', id, rpm, field: i + 2 });
      } else if (f[i] === 'S' && isBellStep(id) && /^1(?:\.0*)?$/.test(value)) {
        out.push({ kind: 'bell', order: id.startsWith('BR') ? 'O' : 'A', lever: BELL_STEPS[id.slice(3)] });
      }
    }
    return out;
  }
  /** A sentence with an engine speed or a step of the telegraph. @param {string} s */
  const hasEngineReport = s => isEngineReport(s) && engineReport(s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',')).length > 0;
  // 有的主機遙控把 ETL 的檔位代碼放進 XDR，編號 1、2 各一個。句子沒有寫這是俥鐘，所以只讀錄音設定裡名稱是俥鐘的埠；
  // 副俥鐘的代碼沒有記載，不讀。
  // Some engine remote controls put the position codes of ETL into XDR, under the identifiers 1 and 2. The sentence does not say
  // that it is a telegraph: only inputs that the recording's settings call one are read, and no auxiliary telegraph.
  const BELL_CODES = /^\$..XDR,A?,(\d\d),,1,A?,(?:\d,)?(\d\d),,2(?:,A?,(?:\d,)?\d{1,2},,3)?(?:\*|$)/, LEVERS = new Set(Object.values(BELL_STEPS));
  const bellPorts = serials => new Set(serials.filter(x => /TELEG|\bTELE\b/i.test(x.name) && !/\b(?:AUX|SUB|EM)/i.test(x.name)).map(x => x.port));
  const bellCodes = s => { const m = BELL_CODES.exec(s); return m && LEVERS.has(m[1]) && LEVERS.has(m[2]) ? [m[1], m[2]] : null; };
  /** Which of the two is the order: the one that leaves a common position first. The first, unless the second does so more often. */
  function bellOrder(rows) {
    const lead = [0, 0];
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = rows[i], [was, also] = rows[i - 1];
      if (was === also && (a === was) !== (b === was)) lead[a === was ? 1 : 0]++;
    }
    return lead[1] > lead[0] ? 1 : 0;
  }
  // 實例：轉速指令一改變就先送一筆 1639（16 位元的上限 32768 乘 0.05，取整數），下一筆才是新的指令。它不是轉速。
  // 只在同一代號的其他數值都不到它的四分之一時才算無效，免得把真的高速軸也去掉。
  const RPM_LIMIT = 32768 * 0.05;
  function dropOverRange(list) {
    const most = new Map(), key = x => x.port + '\u0001' + x.n, over = x => Math.abs(Math.abs(x.rpm) - RPM_LIMIT) < 1;
    for (const x of list) if (x.source === 'X' && !over(x)) most.set(key(x), Math.max(most.get(key(x)) || 0, Math.abs(x.rpm)));
    for (const x of list) if (x.source === 'X' && over(x) && most.get(key(x)) < RPM_LIMIT / 4) { x.invalid = x.rpm; x.rpm = null; }
  }
  // 一句裡正好兩個轉速時，從數值看哪個是指令：指令先跳到新的值並停在那裡，實際轉速隨後跟上，而且有波動。
  // 每次變動 10% 以上算一步。先到的一方占多數、又明顯比較穩定才標，其餘不標（兩個都是實際轉速、一直定速、變動太少）。
  const ROLE = { step: 0.1, least: 10, gap: 3, followed: 3, leads: 5, ratio: 3, turning: 10 };
  function speedRoles(pairs) {
    const shared = new Map();
    for (const [first] of pairs) for (const x of first) shared.set(x.port + '\u0001' + x.n, (shared.get(x.port + '\u0001' + x.n) || 0) + 1);
    for (const all of pairs) {
      const rows = all.filter(([a, b]) => a.rpm != null && b.rpm != null);
      if (rows.length <= ROLE.turning || all[0].some(x => shared.get(x.port + '\u0001' + x.n) > 1)) continue;
      const most = rows.reduce((m, [a, b]) => Math.max(m, Math.abs(a.rpm), Math.abs(b.rpm)), 0), step = most * ROLE.step;
      if (most < ROLE.least) continue;
      const waits = rows.slice(1).map((x, i) => x[0].t - rows[i][0].t).sort((a, b) => a - b), limit = ROLE.gap * waits[waits.length >> 1];
      const lead = [0, 0], followed = [0, 0], moved = [0, 0], turning = [0, 0];
      for (let i = 1; i < rows.length; i++) {
        if (rows[i][0].t - rows[i - 1][0].t > limit) continue;
        for (const a of [0, 1]) {
          const b = 1 - a, from = rows[i - 1][a].rpm, to = rows[i][a].rpm, there = j => Math.abs(rows[j][b].rpm - to) < Math.abs(rows[j][b].rpm - from);
          if (Math.abs(from) >= step && Math.abs(to) >= step) { turning[a]++; if (from !== to) moved[a]++; }
          if (Math.abs(to - from) < step) continue;
          if (there(i - 1) && there(i)) { lead[b]++; continue; }
          if (there(i - 1) || there(i)) continue;
          for (let j = i + 1; j < rows.length && Math.abs(rows[j][a].rpm - to) < step; j++) if (there(j)) { lead[a]++; followed[a]++; break; }
        }
      }
      const order = [0, 1].find(a => followed[a] >= ROLE.followed && lead[a] >= ROLE.leads && lead[a] >= ROLE.ratio * lead[1 - a]
        && turning[a] >= ROLE.turning && moved[a] * 2 <= turning[a] && moved[a] * 2 <= moved[1 - a]);
      if (order != null) for (const pair of all) { pair[order].role = 'order'; pair[1 - order].role = 'actual'; }
    }
  }
  // 延伸格式的 VLW：對水、對地各有累計與歸零後兩個航程，單位都是海里。欄位數或單位不同的只留在原始句子。
  function distanceLog(f) {
    if (f.length !== 9 || ![2, 4, 6, 8].every(i => f[i] === 'N')) return null;
    const values = [1, 3, 5, 7].map(i => finiteField(f[i], 0, Number.MAX_SAFE_INTEGER));
    if (values.includes(null)) return null;
    const [water, waterReset, ground, groundReset] = values;
    return { water, waterReset, ground, groundReset };
  }
  /**
   * What already stood when the period began, from the records before it: alarms and other states that are listed when first
   * seen active, and the last position of each telegraph. Not one whose source had sent it again and again and then no more.
   * `known` says that the time it began is in the recording.
   * @param {any[]} events in time order @param {{ alertQuiet: Map<string, any[]>, holes: number[][], first: number } | null | undefined} conning
   * @param {number} startMs @param {number} endMs @returns {{ event: any, known: boolean }[]}
   */
  function standingAt(events, conning, startMs, endMs) {
    const last = new Map(), first = conning?.first ?? startMs;
    for (const e of events) {
      if (e.t >= startMs) break;
      if (e.kind === 'etl' || e.kind === 'fix' || ACTIVE_FIRST[e.kind]) last.set(e.key ?? JSON.stringify([e.kind, e.port, satellite(e.talker) ? 'GN' : e.talker, e.sentence]), e);
    }
    const silent = e => (e.quiet || conning?.alertQuiet?.get(e.key) || []).some(q => startMs < q.to && (q.at ?? quietAfter(q.from, conning?.holes)) < startMs && quietCounts(q, endMs));
    return [...last.values()].filter(e => (e.kind === 'etl' || (e.kind === 'fix' ? e.state !== 'ok' : ACTIVE_FIRST[e.kind](e))) && !(e.over <= startMs) && !silent(e))
      .map(event => ({ event, known: !!event.prev || !!event.begun || event.t - first >= 60000 }));
  }
  // Keep raw repetitions so moving the audio clock can change which reports
  // belong to the visible window without losing first/last timestamps.
  function eventsInWindow(events, startMs, endMs) {
    const rows = [], repeated = new Map(), latest = new Map();
    for (const e of events) {
      if (e.t < startMs || e.t > endMs) continue;
      if (e.kind !== 'eve' && e.kind !== 'txt' && e.kind !== 'ais') { rows.push(e); continue; }
      // One radio message often reaches the VDR on two inputs: an AIS text counts as the same one on any of them.
      const key = JSON.stringify(e.kind === 'ais' ? [e.kind, e.tag, e.text] : [e.kind, e.port, e.talker, e.tag, e.text]);
      // "Open", "closed" and "open" again within a minute are three messages: only a message its item sent last is a repetition.
      const item = JSON.stringify(e.kind === 'ais' ? [e.kind, e.tag] : [e.kind, e.port, e.talker, e.tag, e.part || '']);
      const prev = repeated.get(key);
      if (prev && e.t - prev.last <= 60000 && latest.get(item) === prev) { prev.count++; prev.last = e.t; continue; }
      const row = { ...e, count: 1, last: e.t };
      repeated.set(key, row);
      latest.set(item, row);
      rows.push(row);
    }
    return mergeRegular(rows);
  }
  // 有設備每隔固定時間送一次同樣的一般事件或文字訊息，只表示還在運作：同一則連續四次以上、間隔相差不到兩秒的併成一列，
  // every 是間隔（毫秒）。各則分開算，所以輪流重送的兩則（例如左、右舷各一則）各成一列；中間同一來源送了不是固定重送的內容，或間隔變了，就分開。
  const REGULAR_MIN = 4, REGULAR_JITTER_MS = 2000;
  function mergeRegular(rows) {
    /** @type {Map<string, any[]>} */
    const open = new Map(), runs = [], steady = new Set(), gone = new Set(), others = new Map();
    const mine = row => row.kind === 'eve' || row.kind === 'txt', source = row => [row.kind, row.port, row.talker].join('\u0001');
    for (const row of rows) {
      if (!mine(row)) continue;
      const key = [source(row), row.tag, row.text].join('\u0001'), run = open.get(key), last = run?.[run.length - 1];
      if (run && (run.length < 2 || Math.abs(row.t - last.t - (run[1].t - run[0].t)) < REGULAR_JITTER_MS)) { run.push(row); continue; }
      // Where the interval changed, the last one may begin the next stretch, unless the stretch it ends is long enough to be merged.
      const next = run && run.length < REGULAR_MIN ? [last, row] : [row];
      open.set(key, next); runs.push(next);
    }
    const long = runs.filter(run => run.length >= REGULAR_MIN);
    for (const run of long) for (const row of run) steady.add(row);
    // How many messages outside every steady stretch the same source had sent before each row: a stretch is cut where that number changes.
    const before = new Map();
    for (const row of rows) if (mine(row)) { const n = others.get(source(row)) || 0; if (steady.has(row)) before.set(row, n); else others.set(source(row), n + 1); }
    for (const run of long) for (let i = 0, j; i < run.length; i = j) {
      for (j = i + 1; j < run.length && before.get(run[j]) === before.get(run[i]);) j++;
      if (j - i < REGULAR_MIN) continue;
      const first = run[i], last = run[j - 1];
      first.every = (last.t - first.t) / (j - i - 1);
      first.last = last.last;
      for (const row of run.slice(i + 1, j)) { first.count += row.count; gone.add(row); }
    }
    return gone.size ? rows.filter(row => !gone.has(row)) : rows;
  }
  // layout：錄音自帶版面說明的操舵資料（可省略）。bells：以代碼送俥鐘檔位的埠（bellPorts）。
  function conningSeries(records, pause, checks, layout = null, bells = null) { return collectSeries(conningSteps(records, checks, layout, bells), pause); }
  function* conningSteps(records, checks, layout, bells) {
    const /** @type {Record<string, any[]>} */ values = { rudder: [], order: [], steer: [], telegraph: [], thruster: [], rpm: [], prc: [], rot: [], wind: [], depth: [] }, events = [];
    const alfExtra = new Map(), alcParts = new Map(), alertTitles = new Map(), scaledOrder = [], scaledRudder = [], speedPairs = new Map();
    // 有設備把數字補空格到固定寬度。
    const num = (v, min, max) => finiteField(typeof v === 'string' ? v.trim() : v, min, max);
    // 各儀器自己報的艏向（VHW、HTD 的本艏向），和地圖用的艏向、HTD 的設定艏向分開。
    const reportHeading = (base, type, field, ref) => {
      const heading = num(field, 0, 360);
      if (heading != null && (ref === 'T' || ref === 'M')) (values.instrumentHeading ||= []).push({ ...base, type, ref, heading });
    };
    // 儀器自己說沒有有效值（狀態 V，或數值欄空白）：它前一筆數值到這一刻為止，記在那一筆（lost），和船位中斷的記法相同。寫明是別的操作位置送的不算（place）。
    /** @type {Map<string, { t: number, lost?: number, loc?: string }>} */
    const given = new Map();
    const give = (kind, id, report) => { (values[kind] ||= []).push(report); given.set(id, report); };
    const none = (id, t, place = '') => { const x = given.get(id); if (x && !(place && x.loc && x.loc !== place)) x.lost ??= t; };
    const blank = v => typeof v === 'string' && !v.trim();
    const signed = (v, side) => { const n = num(v, 0, 180); return n == null ? null : n === 0 ? 0 : side === 'L' ? -n : side === 'R' ? n : null; };
    // 同一個 key 的狀態變了才記；state 相同（含只是重送）不記。第一次出現：first(state) 為真才記，沒有前一個狀態。
    const items = new Map(), alertDelta = [];
    // Per item: the times over ten minutes in which it was active but not received; until Infinity when nothing came after.
    /** @type {Map<string, { from: number, at: number, to: number, repeats: boolean, heard: boolean }[]>} */
    const alertQuiet = new Map();
    /** @type {number[][]} */
    const holes = [];   // where the recording itself has no sentence for over a minute
    let hole = -1;      // the last one before the sentence being read
    const silence = (key, item, t, heard) => {
      const at = t - item.seen > ALERT_STALE_MS ? quietAfter(item.seen, holes) : t;
      if (at >= t) return false;
      if (!alertQuiet.has(key)) alertQuiet.set(key, []);
      alertQuiet.get(key).push({ from: item.seen, at, to: t, repeats: item.repeats, heard });
      if (item.on) { alertDelta.push([at, 0, item.on]); if (t < Infinity) alertDelta.push([t, 0, -item.on]); }
      return true;
    };
    const again = (item, t) => { if (t - item.turn >= ONE_REPORT_MS) { item.repeats = true; item.turn = t; } item.seen = t; };
    /**
     * A silence of an active alarm means that it had stopped (heard: until when it was received) when it had been sent again and again before,
     * or comes back as it was. Any other change after a silence is the same alarm going on: equipment that sends an alarm only on change.
     * from, begun, seen: for one text of several under a number, the state before it, that its beginning is known, and when the number was received last.
     * old: when a telegraph was last received at the position before; it can have been moved at any time since.
     */
    const change = (key, state, ev, first, { from = null, begun = false, seen = undefined } = {}) => {
      const item = items.get(key), sig = JSON.stringify(state);
      if (item && item.sig === sig && !item.over && ev.t - item.seen <= ALERT_STALE_MS) { again(item, ev.t); return null; }
      const was = item && !item.over ? item : null, on = alarmsOn(ev.kind, state), told = !!was?.on && (was.sig === sig || was.repeats);
      const heard = was?.live && silence(key, was, ev.t, told) && told ? was.seen : null;
      if (on !== (was?.on || 0)) alertDelta.push([ev.t, on - (was?.on || 0), 0]);
      const next = { sig, state, seen: ev.t, turn: ev.t, repeats: !!item?.repeats, on, live: !!ACTIVE_FIRST[ev.kind]?.(state), over: false, event: item?.event };
      items.set(key, next);
      if (was ? was.sig === sig && heard == null : !item && !first?.(state)) return null;
      // Found changed within a minute after the whole recording had stopped: it may have changed at any time in between.
      const late = hole >= 0 && ev.t - holes[hole][1] < 60000 && (seen ?? item?.seen ?? -Infinity) <= holes[hole][0];
      const e = { ...ev, ...state, key, prev: was ? was.state : from, ...(was && ev.kind === 'etl' ? { old: was.seen } : {}), ...(heard == null ? {} : { heard }), ...(begun ? { begun } : {}), ...(late ? { late } : {}) };
      events.push(e); next.event = e;
      return e;
    };
    /** Another text took the place of this one at t: no longer active, though nothing said so. received: until when it is counted. */
    const replaced = (key, item, t) => {
      const silent = silence(key, item, t, item.repeats) && item.repeats;
      Object.assign(item.event, { over: t, received: silent ? item.seen : t });
      alertDelta.push([t, -item.on, 0]);
      Object.assign(item, { on: 0, live: false, over: true });
    };
    const telegraphId = (r, f) => [r.port, f[0], f[2], f[6]].join('\u0001');
    const sorted = [], orders = [], alarms = [];
    let scanned = 0, ordered = true, /** @type {any} */ minute = null;
    const engine = remembered(isEngineReport);
    const minutes = new Map();   // the first and the last sentence of each minute, whatever the order of the inputs
    for (const r of records) {
      if (++scanned % 4096 === 0) yield;
      const m = Math.floor(r.t / 60000);
      if (minute?.m !== m) { minute = minutes.get(m) || { m, from: r.t, to: r.t }; minutes.set(m, minute); }
      if (r.t < minute.from) minute.from = r.t; else if (r.t > minute.to) minute.to = r.t;
      if (Number.isFinite(r.t) && typeof r.s === 'string' && r.s[0] === '$' && (ownReport(r.s) || (r.s[6] === ',' && CONNING_TYPES.has(r.s.slice(3, 6)) || layout && isSteeringReport(r.s) || r.s.startsWith('XDR,', 3) && engine(r.s) || bells?.has(r.port) && bellCodes(r.s)) && recordChecksum(r.s, checks, scanned))) {
        if (sorted.length && sorted[sorted.length - 1].t > r.t) ordered = false;
        sorted.push(r);
        if (r.s.startsWith('ETL,', 3)) orders.push(r);
        else if (r.s.startsWith('ALR,', 3) || r.s.startsWith('ALA,', 3)) alarms.push(r);
      }
    }
    if (!ordered) for (const list of [sorted, orders, alarms]) list.sort((a, b) => a.t - b.t);
    const recorded = [...minutes.values()].filter(x => Number.isFinite(x.m)).sort((a, b) => a.m - b.m), first = recorded[0]?.from ?? Infinity;
    recorded.forEach((x, i) => { if (i && x.from - recorded[i - 1].to > 60000) holes.push([recorded[i - 1].to, x.from]); });
    const texts = alarmTexts(), numbers = new Map(), normals = new Map(), ownNormal = new Set();
    for (const r of alarms) {
      const type = r.s.slice(3, 6), text = fieldAt(r.s, type === 'ALR' ? 5 : 8), normal = type === 'ALR' && !!text.trim() && !ALERT_ON.alr({ cond: fieldAt(r.s, 3) });
      if (!normal && !/\d/.test(text)) continue;
      let id = type + '\u0001' + (r.port ?? '') + '\u0001' + r.s.slice(1, 3);   // as k() below gives it
      for (let i = 2; i <= (type === 'ALR' ? 2 : 5); i++) id += '\u0001' + fieldAt(r.s, i);
      texts.add(id, text);
      if (normal) normals.set(id + '\u0001' + text, [id, text]);
    }
    // The texts that say for themselves, at any time in the recording, that they are normal: no other text of the number says it for them.
    for (const [id, text] of normals.values()) ownNormal.add(id + '\u0001' + texts.words(id, text));
    const bellFirst = new Map([...bells || []].map(port => [port, bellOrder(sorted.filter(r => r.port === port).map(r => bellCodes(r.s)).filter(Boolean))]));
    // 輪流替幾個操作位置各送一筆的俥鐘：中間送過別的位置，一分鐘內又重送原來那個位置的同一格，十次以上。換手操作不會這樣重複。
    const levers = new Map();
    for (const r of orders) {
      const f = r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','), id = telegraphId(r, f), loc = f[5] || '', lever = f[3] + ',' + f[4];
      if (!levers.has(id)) levers.set(id, { turns: 0, loc, places: new Map() });
      const x = levers.get(id), own = x.places.get(loc);
      if (x.loc !== loc && own?.lever === lever && r.t - own.t <= 60000) x.turns++;
      x.loc = loc; x.places.set(loc, { t: r.t, lever });
    }
    const shafts = new Map(), read = remembered(s => {
      const f = s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','), tag = f[0].slice(1);
      return { f, tag, talker: tag.slice(0, 2), type: tag.slice(2) };
    });
    for (const r of sorted) {
      if (++scanned % 2048 === 0) yield;
      while (hole + 1 < holes.length && holes[hole + 1][1] <= r.t) hole++;
      const own = ownReport(r.s);
      if (own) {
        const [, value, shaft, states] = own, base = { t: r.t, port: r.port ?? null, talker: r.s.slice(1, 3) };
        if (!states) { if (Math.abs(+value) <= 90) values.rudder.push({ ...base, stbd: +value, portSide: null, loc: '' }); continue; }
        values.rpm.push({ ...base, source: 'E', n: 0, rpm: +value, pitch: null });
        // Here the sign is ahead or astern, not the direction of rotation: the shaft turns the way the clutch was last engaged, also while it runs down after the clutch lets go. Its speed is
        // measured every few seconds: right after a clutch change the number is still the old one, with the old direction.
        const seen = shafts.get(base.port) || { rpm: -1, way: 0, next: 0 }, clutch = parseInt(states, 16) & 0x1800;
        shafts.set(base.port, seen);
        if (clutch === 0x800) seen.next = 1; else if (clutch === 0x1000) seen.next = -1;
        if (seen.rpm !== +shaft) { seen.rpm = +shaft; seen.way = seen.next; }
        if (!seen.rpm || seen.way) values.rpm.push({ ...base, source: 'S', n: 0, rpm: seen.rpm && seen.rpm * seen.way, pitch: null, ahead: true });
        continue;
      }
      const { f, tag, talker, type } = read(r.s);
      const steering = layout && tag[0] === 'P' ? steeringReport(r.s, r.port, layout) : null;
      if (steering?.order != null) scaledOrder.push({ t: r.t, port: r.port, talker: '', tag, stbd: steering.order, portSide: null, loc: '' });
      // An order gauge that says more than "order" (one case: only from the autopilot) keeps those words beside the value.
      else if (steering?.angles) for (const { kind, name, angle } of steering.angles)
        (kind === 'order' ? scaledOrder : scaledRudder).push({ t: r.t, port: r.port, talker: '', tag, stbd: angle, portSide: null, loc: kind === 'order' && !/^(?:RUDDER )?ORDER$/i.test(name) ? name : '' });
      else if (steering?.pump) {
        const { id, run, alarms } = steering.pump, report = { t: r.t, port: r.port, talker: '', tag };
        (values.pump ||= []).push({ ...report, ...steering.pump });
        change([tag, r.port, id].join('\u0001'), { run, alarms }, { ...report, kind: 'pump', id }, ACTIVE_FIRST.pump);
      }
      if (tag.length !== 5 || tag[0] === 'P' && !isAlarm(r.s)) continue;
      const src = r.port ?? null, base = { t: r.t, port: src, talker };
      const k = (...parts) => [type, src, talker, ...parts].join('\u0001');
      if (type === 'RSA' || type === 'ROR') {
        const a = f[2] === 'A' ? num(f[1], -90, 90) : null, b = f[4] === 'A' ? num(f[3], -90, 90) : null;
        if (a != null || b != null) give(type === 'RSA' ? 'rudder' : 'order', k(), { ...base, stbd: a, portSide: b, loc: type === 'ROR' ? f[5] || '' : '' });
        else if (f[2] === 'V' || f[4] === 'V') none(k(), r.t, type === 'ROR' ? f[5] : '');
      } else if (type === 'HTD') {
        if (f.length === 18) reportHeading(base, type, f[17], f[13]);
        // While the override is in use, the selected mode does not steer the ship: it is steered by hand, past the autopilot.
        const mode = f[1] === 'A' ? 'O' : /^[MSHTR]$/.test(f[4] || '') ? f[4] : null;
        if (!mode) { if (blank(f[4])) none(k(), r.t); continue; }
        give('steer', k(), { ...base, mode, rudder: signed(f[2], f[3]), heading: num(f[10], 0, 360), track: num(f[12], 0, 360), ...(f[13] === 'M' ? { ref: 'M' } : {}) });
        change(k(), { mode }, { ...base, kind: 'steer' });
      } else if (type === 'VHW') {
        if (f.length !== 9) continue;
        if (f[2] === 'T') reportHeading(base, type, f[1], 'T');
        if (f[4] === 'M') reportHeading(base, type, f[3], 'M');
      } else if (type === 'VBW') {
        // 舊版只有前六欄，沒有船艉橫向。
        if (f.length !== 11 && f.length !== 7) continue;
        // 對水、對地的縱向與橫向共用一個有效旗標；船艉橫向各有自己的旗標。
        const speed = (i, status) => f[status] === 'A' ? num(f[i], -200, 200) : null;
        const water = [speed(1, 3), speed(2, 3), speed(7, 8)], ground = [speed(4, 6), speed(5, 6), speed(9, 10)];
        if (water.some(v => v != null) || ground.some(v => v != null)) give('speedLog', k(), { ...base, water, ground });
        else if (f[3] === 'V' || f[6] === 'V') none(k(), r.t);
      } else if (type === 'VLW') {
        const distances = distanceLog(f);
        if (distances) (values.distanceLog ||= []).push({ ...base, ...distances });
      } else if (type === 'ETL') {
        const order = f[2] === 'O' ? 'O' : f[2] === 'A' ? 'A' : null, lever = /^\d{2}$/.test(f[3] || '') ? f[3] : '', sub = /^\d{2}$/.test(f[4] || '') ? f[4] : '';
        if (!order || (!lever && !sub)) continue;
        const engine = /^\d{1,2}$/.test(f[6] || '') ? +f[6] : 0, loc = f[5] || '';
        // 操作權換到別的位置再換回來，仍是同一具俥鐘的下一個動作；只有幾個位置輪流送的設備才各看各的（place）。
        const inTurn = levers.get(telegraphId(r, f)).turns >= 10;
        values.telegraph.push({ ...base, order, lever, sub, loc, engine, ...(inTurn ? { place: loc } : {}) });
        // 有些俥鐘只在操作時才送，第一次收到的就是第一個動作，所以也列。
        change(inTurn ? k(order, engine, loc) : k(order, engine), { lever, sub, loc }, { ...base, kind: 'etl', order, engine }, () => true);
      } else if (type === 'TRC' || type === 'TRD') {
        const n = /^\d{1,2}$/.test(f[1] || '') ? +f[1] : null;
        if (n == null) continue;
        // 有設備只送四欄：編號、空白、數值、狀態 A。沒有寫是轉速或螺距，也沒有單位，照原值列。
        if (f.length === 5 && f[2] === '' && f[4] === 'A') {
          const value = num(f[3], -1000, 1000);
          if (value != null) give('thruster', k(n), { ...base, n, kind: type === 'TRC' ? 'order' : 'response', value, rpm: null, rpmUnit: '', pitch: null, pitchUnit: '', az: null, loc: '' });
          else if (blank(f[3])) none(k(n), r.t);
          continue;
        }
        const rpm = /^[PR]$/.test(f[3] || '') ? num(f[2], -10000, 10000) : null, pitch = /^[PD]$/.test(f[5] || '') ? num(f[4], -1000, 1000) : null, az = num(f[6], 0, 360);
        if (rpm == null && pitch == null && az == null) { if (f.length > 4) none(k(n), r.t, type === 'TRC' ? f[7] : ''); continue; }
        give('thruster', k(n), { ...base, n, kind: type === 'TRC' ? 'order' : 'response', rpm, rpmUnit: rpm == null ? '' : f[3], pitch, pitchUnit: pitch == null ? '' : f[5], az, loc: type === 'TRC' ? f[7] || '' : '' });
      } else if (type === 'RPM') {
        // 轉速：來源 S＝軸、E＝主機；編號 0＝單機或中心線，奇數右舷、偶數左舷。轉速負值是反轉；螺距是最大值的百分比，負值是倒俥。
        const source = /^[SE]$/.test(f[1] || '') ? f[1] : null, n = /^\d{1,2}$/.test(f[2] || '') ? +f[2] : null;
        const rpm = f[5] === 'A' ? num(f[3], -100000, 100000) : null, pitch = f[5] === 'A' ? num(f[4], -1000, 1000) : null;
        if (!source || n == null) continue;
        if (rpm != null || pitch != null) give('rpm', k(source, n), { ...base, source, n, rpm, pitch });
        else if (f[5] === 'V') none(k(source, n), r.t);
      } else if (type === 'PRC') {
        // 推進遙控指令：俥鐘手柄位置（%，負值是倒俥，狀態 A 才用）、轉速指令（P＝%、R＝rpm）、螺距指令（P＝%、D＝度）、操作位置、主機或軸編號。
        const lever = f[2] === 'A' ? num(f[1], -1000, 1000) : null;
        const rpm = /^[PR]$/.test(f[4] || '') ? num(f[3], -100000, 100000) : null, pitch = /^[PD]$/.test(f[6] || '') ? num(f[5], -1000, 1000) : null;
        // 有設備省略操作位置，最後一欄就是主機編號。
        const short = f.length === 8 && /^\d{1,2}$/.test(f[7]), n = short ? +f[7] : /^\d{1,2}$/.test(f[8] || '') ? +f[8] : 0;
        if (lever == null && rpm == null && pitch == null) { if (f[2] === 'V') none(k(n), r.t, short ? '' : f[7]); continue; }
        give('prc', k(n), { ...base, n, lever, rpm, rpmUnit: rpm == null ? '' : f[4], pitch, pitchUnit: pitch == null ? '' : f[6], loc: short ? '' : f[7] || '' });
      } else if (type === 'XDR') {
        const speeds = [], codes = bellFirst.has(src) && bellCodes(r.s);
        const bell = (order, lever) => {
          values.telegraph.push({ ...base, order, lever, sub: '', loc: '', engine: 0 });
          change(k(order), { lever, sub: '' }, { ...base, kind: 'etl', order, engine: 0, loc: '' });
        };
        if (codes) codes.forEach((lever, i) => bell(i === bellFirst.get(src) ? 'O' : 'A', lever));
        for (const x of engineReport(f)) {
          if (x.kind === 'rpm') {
            const name = layout?.speeds?.find(s => s.port === src && s.field === x.field)?.name;
            values.rpm.push({ ...base, source: 'X', n: x.id, rpm: x.rpm, pitch: null, ...(name ? { name } : {}) });
            speeds.push(values.rpm[values.rpm.length - 1]);
          } else bell(x.order, x.lever);
        }
        if (speeds.length === 2 && speeds[0].n !== speeds[1].n) {
          const id = [src, speeds[0].n, speeds[1].n].join('\u0001'), pair = speedPairs.get(id);
          if (pair) pair.push(speeds); else speedPairs.set(id, [speeds]);
        }
      } else if (type === 'ROT') {
        const v = f[2] === 'A' ? num(f[1], -10000, 10000) : null;
        if (v != null) give('rot', k(), { ...base, rot: v }); else if (f[2] === 'V') none(k(), r.t);
      } else if (type === 'MWV') {
        const angle = num(f[1], 0, 360), speed = num(f[3], 0, 500);
        if (f[5] === 'A' && /^[RT]$/.test(f[2] || '') && angle != null && speed != null && /^[KMNS]$/.test(f[4] || '')) give('wind', k(f[2]), { ...base, ref: f[2], angle, speed, unit: f[4] });
        else if (f[5] === 'V') none(k(f[2]), r.t);
      } else if (type === 'MWD') {
        const angle = f[2] === 'T' ? num(f[1], 0, 360) : null, ms = f[8] === 'M' ? num(f[7], 0, 300) : null, kn = f[6] === 'N' ? num(f[5], 0, 500) : null;
        if (angle != null && (ms != null || kn != null)) give('wind', k(), { ...base, ref: 'N', angle, speed: ms ?? kn, unit: ms != null ? 'M' : 'N' });
        else if (blank(f[1]) || blank(f[5]) && blank(f[7])) none(k(), r.t);
      } else if (type === 'DPT') {
        const m = num(f[1], 0, 12000);
        if (m != null) give('depth', k(), { ...base, m, offset: num(f[2], -100, 100), ref: 'T' }); else if (blank(f[1])) none(k(), r.t);
      } else if (type === 'DBT' || type === 'DBS' || type === 'DBK') {
        // 水深的基準：DBT 換能器下、DBK 龍骨下、DBS 水面下；各自一筆，不互相換算。
        const m = f[4] === 'M' ? num(f[3], 0, 12000) : null;
        if (m != null) give('depth', k(), { ...base, m, offset: null, ref: type === 'DBT' ? 'T' : type[2] }); else if (blank(f[3])) none(k(), r.t);
      } else if (type === 'ALR') {
        // 沒有編號的警報只能靠文字分辨。
        const state = { cond: f[3] || '', ack: f[4] || '' }, event = { ...base, kind: 'alr', id: f[2] || '', text: f[5] || '' }, id = k(f[2] || ''), words = texts.words(id, event.text);
        if (!f[2]) { change(k('', words), state, event, ACTIVE_FIRST.alr); continue; }
        // One number can have several texts, one after the other or in turn: each has a state of its own. raised: it was active at some time;
        // normal: it says itself when it is not.
        const number = numbers.get(id) || { texts: new Map(), on: new Set(), last: null, idle: null, seen: undefined }, on = ALERT_ON.alr(state), blank = !event.text.trim(), seen = number.seen;
        numbers.set(id, number);
        number.seen = r.t;
        let one = blank && number.last || number.texts.get(words);
        if (!one) number.texts.set(words, one = { key: k(f[2], words), text: '', raised: false, normal: ownNormal.has(id + '\u0001' + words) });
        if (blank) event.text = one.text; else { one.text = event.text; number.last = one; }
        const own = items.get(one.key);
        // This text again, and another one not since the last time: this one has taken its place.
        if (own && !(blank && !on) && r.t - own.turn >= ONE_REPORT_MS) for (const x of number.on) {
          if (x === one || items.get(x.key).seen >= own.turn) continue;
          replaced(x.key, items.get(x.key), own.turn);
          number.on.delete(x);
        }
        if (on) {
          const fresh = !own || own.over, from = fresh && !number.on.size ? number.idle : null;
          change(one.key, state, event, ACTIVE_FIRST.alr, { from, begun: fresh && !from && (number.on.size > 0 || !!own), seen });
          one.raised = true; number.on.add(one);
          continue;
        }
        // Normal, without a text or with one that never was an alarm ("PUMP OK"): that goes for every text that does not say so itself.
        const cleared = blank ? [...number.on] : one.raised ? [] : [...number.on].filter(x => !x.normal);
        for (const x of cleared) { change(x.key, state, { ...event, text: x.text }, ACTIVE_FIRST.alr, { seen }); number.on.delete(x); }
        if (!cleared.length) { change(one.key, state, event, ACTIVE_FIRST.alr, { from: own?.over ? own.state : null, seen }); number.on.delete(one); }
        if (!number.on.size) number.idle = state;
      } else if (type === 'ALF') {
        // 一則警報可分兩句：第 1 句有狀態，第 2 句只有補充說明。兩句用同一序號、收到時間相差 1 秒內配對（先後都可）。
        const id = k(f[8] || '', f[9] || '', f[10] || ''), seq = k('seq', f[3] || ''), pair = alfExtra.get(seq);
        const near = pair && Math.abs(pair.t - r.t) <= 1000;
        if (f[2] === '1') {
          if (!/^[VSAOUN]$/.test(f[7] || '')) continue;
          // The description belongs to this occurrence: one that is raised anew does not take over that of the last.
          if (near && pair.text) alfExtra.set(id, pair.text);
          else if (ALERT_ON.alf({ state: f[7] }) && !items.get(id)?.on) alfExtra.delete(id);
          if (f[13]) alertTitles.set(alertTitleKey(base, alertItem(f[8] || '', f[9] || '', f[10] || '')), f[13]);
          const e = change(id, { state: f[7], priority: f[6] || '' }, { ...base, kind: 'alf', category: f[5] || '', maker: f[8] || '', id: f[9] || '', instance: f[10] || '', text: f[13] || '', more: alfExtra.get(id) || '' }, ACTIVE_FIRST.alf);
          if (near && pair.text || f[1] === '1') alfExtra.delete(seq); else alfExtra.set(seq, { t: r.t, id, e });
        } else if (f[13]) {
          if (near && pair.id) { alfExtra.set(pair.id, f[13]); if (pair.e) pair.e.more = f[13]; alfExtra.delete(seq); }
          else alfExtra.set(seq, { t: r.t, text: f[13] });
        }
      } else if (type === 'ALA') {
        const id = k(f[2] || '', f[3] || '', f[4] || '', f[5] || '');
        change(id, { cond: f[6] || '', ack: f[7] || '', words: texts.words(id, f[8] || '') },
          { ...base, kind: 'ala', system: f[2] || '', sub: f[3] || '', instance: f[4] || '', alarm: f[5] || '', text: f[8] || '' }, ACTIVE_FIRST.ala);
      } else if (type === 'FIR' || type === 'WAT' || type === 'DOR') {
        // 狀態、確認（門是水密門開關模式）、說明是最後三欄；有些設備省略時間欄，中間的位置欄照原樣列出。
        // 後面多送幾欄的，時間欄在就照標準的位置讀，多的都是說明。
        const timed = /^\d{6}(?:\.\d*)?$/.test(f[2] || ''), n = f.length > 10 && (timed || !f[2]) ? 10 : f.length, middle = f.slice(timed || !f[2] ? 3 : 2, n - 3);
        if (n < 5) continue;
        // 分區訊息（S）的最後一個位置欄是動作中的探測器、水位點或開著的門的數目，是狀態，不是位置。
        const kind = type.toLowerCase(), cond = f[n - 3] || '', section = f[1] === 'S' && cond !== '' && /^\d+$/.test(middle[middle.length - 1] || ''), count = section ? +middle.pop() : undefined;
        // 省略確認欄的設備把說明往前送一欄。
        const words = f.slice(n - 1), early = (f[n - 2] || '').length > 1;
        change(k(f[1] || '', ...middle), { cond, ack: early ? '' : f[n - 2] || '', ...(section ? { count } : {}) },
          { ...base, kind, message: f[1] || '', where: middle.filter(Boolean).join(' '), text: [early ? f[n - 2] : '', ...words].filter(Boolean).join(' ') }, ACTIVE_FIRST[kind]);
      } else if (type === 'EVE') {
        // 有設備在後面多送項目編號與名稱（非隨動操舵的左右各一項）。照原文列出，名稱不同就是不同的事件。
        events.push({ ...base, kind: 'eve', tag: f[2] || '', text: f.slice(3).filter(Boolean).join(' '), prev: null });
      } else if (type === 'TXT') {
        // 文字訊息（例如 AIS 的運作狀態）：每句單獨列，不併多句。
        events.push({ ...base, kind: 'txt', part: f[2] || '', tag: f[3] || '', text: f[4] || '', prev: null });
      } else if (type === 'ALC') {
        // 目前警報清單（定期送）：每筆是製造商代碼、警報代碼、序號、版次，可分數句。收齊才比對，有警報增減才列；
        // 版次不比對，因為有設備每秒加一（實例），清單裡的警報其實沒變。
        const total = +f[1], no = +f[2], count = +f[4], key = k(), entries = [];
        // A single-part, explicitly empty list may retain one blank four-field slot.
        const emptySlot = total === 1 && no === 1 && /^0+$/.test(f[4]) && f.length === 9 &&
          f.slice(5).every(v => v === '') && r.s.indexOf('*') === r.s.length - 3;
        if (!(Number.isInteger(total) && Number.isInteger(no) && no >= 1 && no <= total && Number.isInteger(count) &&
              (f.length === 5 + 4 * count || emptySlot))) { alcParts.delete(key); continue; }
        for (let i = 5; i < 5 + 4 * count; i += 4) entries.push([f[i], f[i + 1], f[i + 2]]);
        const part = no === 1 ? { seq: f[3] || '', entries: [] } : alcParts.get(key);
        if (!part || part.seq !== (f[3] || '') || part.next !== undefined && part.next !== no) { alcParts.delete(key); continue; }
        part.entries.push(...entries); part.next = no + 1;
        if (no < total) { alcParts.set(key, part); continue; }
        alcParts.delete(key);
        change(key, { list: [...new Set(part.entries.map(x => alertItem(...x)))].sort() }, { ...base, kind: 'alc' }, ACTIVE_FIRST.alc);
        // An alert is sent on change, the list again and again: an alert in the list is still there, and repeats when the list does.
        for (const x of part.entries) {
          const id = ['ALF', src, talker, ...x].join('\u0001'), alert = items.get(id);
          if (!alert?.live) continue;
          silence(id, alert, r.t, false);
          alert.seen = r.t; alert.repeats ||= items.get(key).repeats;
        }
      }
    }
    // The standard sentence for a rudder order (ROR) goes first; the scaled input fills in only where there is none.
    if (!values.order.length) values.order = scaledOrder;
    if (!values.rudder.length) values.rudder = scaledRudder;
    dropOverRange(values.rpm);
    speedRoles([...speedPairs.values()]);
    // Every value and event carries its current (already sorted) report time.
    yield;
    for (const [key, item] of items) if (item.live) silence(key, item, Infinity, false);
    alertDelta.sort((a, b) => a[0] - b[0]);
    const alerts = [];
    let n = 0, stale = 0;
    for (const [t, dn, ds] of alertDelta) {
      n += dn; stale += ds;
      if (alerts.length && alerts[alerts.length - 1].t === t) Object.assign(alerts[alerts.length - 1], { n, stale });
      else alerts.push({ t, n, stale });
    }
    return { values, events: eventsInWindow(events, -Infinity, Infinity), rawEvents: events, alerts, alertQuiet, holes, alertTitles, first };
  }
  // 每種警報一筆：從發生到解除算一次；舵機泵的每種警報各一筆。視窗前就在發生的（before：開始有資料後一分鐘內第一次收到時就已在發生也算）
  // 從視窗開始或收到時算起，更晚才第一次收到的當作那時發生，因為有設備只在有警報時才送。解除前錄音就結束的算到視窗結束；
  // 一再重送的警報超過 ALERT_STALE_MS 沒再收到，只算到最後一次收到為止（設備可能已不再送出），之後又收到算另一次。這段時間仍可能在發生：
  // lasts 是到何時才確定沒有。視窗前就沒再收到的不算一次，只留在 spans 供標示此刻發生中，那一筆的 count 可能是 0。
  // acks：確認幾次；waited：最久多久沒有確認，沒確認就解除的算到解除。第一次收到時就已確認的不知道等了多久，不算；沒有確認欄位的警報（舵機泵）為 null。
  function alarmTable(events, conning, startMs, endMs) {
    const alarms = new Map(), first = conning?.first ?? startMs;
    const take = (name, e, on, event) => {
      let alarm = alarms.get(name);
      if (!alarm) alarms.set(name, alarm = { name, key: e.key, spans: [], seen: [] });
      alarm.seen.push(e);
      // One that only comes along with the clearing is no acknowledgment.
      const acknowledged = e.kind === 'alf' ? /^[AO]$/.test(e.state) : e.ack === 'A' && (on || !!e.prev && !ALERT_ON[e.kind](e.prev) && e.prev.ack !== 'A');
      let span = alarm.spans[alarm.spans.length - 1];
      const end = (to, lasts) => { span.open = false; span.to = to; span.lasts = lasts; };
      if (span?.open && e.heard != null) end(e.heard, e.t);
      if (on && !span?.open) alarm.spans.push(span = { from: e.t, to: endMs, lasts: Infinity, open: true, before: !e.prev && !e.begun && e.t - first < 60000, again: e.heard != null, acks: [], event });
      else if (span?.open && !on) end(e.t, e.t);
      if (!span) return;
      if (on && e.kind === 'alf') span.event = event;   // its priority can change
      if ((on || acknowledged) && span.acks[span.acks.length - 1]?.[1] !== acknowledged) span.acks.push([e.t, acknowledged]);
      if (e.over <= endMs) end(e.received, e.over);
    };
    for (const e of events) {
      if (!ALERT_ON[e.kind] || e.t > endMs) continue;
      if (e.kind !== 'pump') take(e.key, e, ALERT_ON[e.kind](e), e);
      else for (const text of new Set([...e.alarms, ...(e.prev?.alarms || [])])) take(e.key + '\u0002' + text, e, e.alarms.includes(text), { ...e, alarms: [text] });
    }
    const rows = [];
    for (const alarm of alarms.values()) {
      const silent = (conning?.alertQuiet?.get(alarm.key) || []).find(q => q.at < endMs && endMs < q.to && quietCounts(q, endMs));
      const spans = alarm.spans.filter(x => x.lasts >= startMs).map(x => {
        const to = x.open && silent ? silent.from : x.to, from = Math.max(x.from, startMs), before = x.before || x.from < startMs;
        let since = NaN, acks = 0;   // unacknowledged since
        const waits = [];
        for (const [i, [t, done]] of x.acks.entries()) {
          if (x.acks[i + 1]?.[0] <= from) continue;
          if (done) { acks++; if (t > from) waits.push((to < x.lasts ? Math.min(t, to) : t) - since); else if (!before && !x.again) waits.push(0); }
          since = done ? NaN : Math.max(t, from);
        }
        if (since <= to) waits.push(to - since);
        return { ...x, from, to: Math.max(from, to), before, counted: to >= startMs, acks, waits };
      });
      if (!spans.length) continue;
      const counted = spans.filter(x => x.counted), last = counted[counted.length - 1], none = spans[0].event.kind === 'pump', waits = counted.flatMap(x => x.waits);
      rows.push({ ...alarm, spans, event: (last || spans[spans.length - 1]).event, count: counted.length, first: counted[0]?.from ?? null, last: last?.from ?? null,
        before: !!counted[0]?.before, open: !!last?.open, total: counted.reduce((sum, x) => sum + x.to - x.from, 0),
        acks: none ? null : counted.reduce((sum, x) => sum + x.acks, 0), waited: none || !waits.length ? null : Math.max(...waits) });
    }
    return rows;
  }
  /** Is the alarm active at ms? One that never cleared stays so. */
  function alarmSpanAt(spans, ms) {
    let lo = 0, hi = spans.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (spans[mid].from <= ms) lo = mid + 1; else hi = mid; }
    const span = spans[lo - 1];
    return !!span && (span.open || ms < span.lasts);
  }

  const api = { conningSeries, eventsInWindow, standingAt, alarmTable, alarmSpanAt, standardAlert, alertItem, alertTitleKey,
    bellPorts, bellCodes, isBellStep, hasEngineReport, isEngineReport, engineReport, INDICATOR, ownReport, isSteeringReport, steeringReport, distanceLog };
  if (inNode) module.exports = api; else root.VDRConning = api;
})(typeof self !== 'undefined' ? self : this);
