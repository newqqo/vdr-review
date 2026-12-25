// @ts-check
// 警報與事件、JCY-1900 事件紀錄與資料檢查，以及把它們和聽寫句子、數位輸入、事件筆記依時間排成一張的事件序列（可匯出 CSV）。
// Alarms and events, the JCY-1900 event log and data checks, and the event sequence that merges them
// with transcript lines, digital-input changes and notes (exported as CSV).
const VDREventsView = (() => {
'use strict';
/**
 * Builds the event panel for the review window; refreshWindow() after a clock correction, renderSeq() after edits.
 * @param {VDRViewContext & { au: any, coded: (group: string, code: string) => string, pumpText: (state: any) => string, digital: { rows: () => any[], text: () => any, origin?: (row: any) => string, source?: (row: any) => string },
 *   timeLink: (ms: number, label: string, withPlayback?: boolean) => string, clockMs: (ms: number) => string, noteMarkers: () => any[], shipAt: (ms: number) => { label: string, value: string }[] }} deps
 */
function create(deps) {
  const { $, tr, esc, html, text, errorText, fmtDT, fmtDTAt, fmtClock, sourceLabel, screenLabel, confText, chInputs, S, CHS, W0, NAME, tz, ofs, ofsBasis,
    reviewStart, reviewEnd, tNow, queryMs, seekReport, editor, au, coded, pumpText, digital, timeLink, clockMs, noteMarkers, shipAt } = deps;
  const { PAGE_ROWS, pageStart, lastT, wholeSecond, lasting, ONE_REPORT, steadyGap, download, toClipboard } = VDRViewUtil;
  const pageControls = (offset, count) => VDRViewUtil.pageControls(offset, count, tr, esc);
  // ---- 警報與事件：俥鐘與操舵模式的變化、各設備的警報（ALR、ALF、ALA、FIR、WAT）、一般事件（EVE）、FURUNO VDR 自身警報 ----
  // 只列載入時段內的變化；點時間跳過去。
  const vdrAlarms = [], vdrPrev = new Map();
  for (const a of [...(S.extras?.alarms || [])].sort((x, y) => x.t - y.t)) {
    const key = [a.id, a.instance, a.follows || ''].join();
    vdrAlarms.push({ ...a, kind: 'vdr', port: null, talker: '', prev: vdrPrev.get(key) || null });
    vdrPrev.set(key, { state: a.state });
  }
  const rawEvents = [...(S.conning?.rawEvents || []), ...(S.aisTexts || []), ...(S.fixChanges || []), ...vdrAlarms].sort((a, b) => a.t - b.t);
  let eventRows = [], jrcRows = [];
  let standing = /** @type {{ event: any, known: boolean }[]} */ ([]);
  // 俥鐘每次變更：這個位置維持多久；兩筆回報相隔較久時，是在哪兩筆之間變更的。操作時才送的俥鐘，收到的時間就是變更的時間。
  // For each change of a telegraph: how long the position stayed, and that it was made between two reports lying apart.
  // A telegraph that reports only when it is moved gives the time of the move itself.
  const bells = /** @type {Map<any, { held: number | null, between: boolean }>} */ (new Map());
  const telegraph = /** @type {any[]} */ (S.conning?.values?.telegraph || []), telegraphId = x => [x.port, x.talker, x.order, x.engine].join('|');
  const reports = /** @type {Map<string, number[]>} */ (new Map()), ordered = /** @type {Map<string, { from: number, to: number, lever: string }[]>} */ (new Map()), engineOf = x => x.port + '|' + x.engine;
  for (const x of telegraph) {
    const id = telegraphId(x), times = reports.get(id);
    if (times) times.push(x.t); else reports.set(id, [x.t]);
    if (x.order !== 'O') continue;
    // What was ordered on each telegraph, one step after the other.
    const steps = ordered.get(engineOf(x)) || [], last = steps[steps.length - 1];
    if (last?.lever === x.lever) continue;
    if (last) last.to = x.t; else ordered.set(engineOf(x), steps);
    steps.push({ from: x.t, to: Infinity, lever: x.lever });
  }
  const asOrdered = (e, until) => !!ordered.get(engineOf(e))?.some(o => o.lever === e.lever && o.from < until && o.to > e.t);
  const steady = new Set([...reports].filter(([, times]) => steadyGap(times)).map(([id]) => id));
  // ---- JRC 的 VDR 事件紀錄（event.evt）：代碼沒有公開，意義依同一份錄音比對推定（見 jrc.js jrcEventMeaning、jrcOldEventMeaning）。JCY-1900 對不上的只列代碼，JCY-1800／1850 對不上的不列。
  // 載入開始時仍在發生的列在開始時間；VDR 開機時會把沒接的輸入與畫面也記成中斷，所以只列設定中啟用的輸入、有錄到的畫面與麥克風。
  const jrcLog = S.jrcEvents, jrcConf = S.jrcConfig, clockSet = Date.UTC(2001, 0, 1);
  const hex = (v, n) => v.toString(16).toUpperCase().padStart(n, '0');
  const jrcCode = (r) => tr('jrclog.code', { code: hex(r.cat, 1) + '-' + hex(r.code, 2) + '-' + hex(r.param, r.param > 0xffff ? 8 : 4) });
  const named = (name) => name ? tr('jrclog.name', { name }) : '';
  const micName = (n) => {
    const ch = Object.keys(S.cls.audio).find((c) => c[0] === 'A' && chInputs(c).includes(n)) || '', x = jrcConf?.inputs?.['M' + n];
    return 'MIC ' + n + named([ch, x && x.enabled !== false ? [x.location, x.comment].filter(Boolean).join(' ') : ''].filter(Boolean).join('・'));
  };
  const inputConf = (n) => (S.streams?.config?.nmea || []).find((c) => c.port === n) || null;
  // An alert of a FURUNO recorder about an input without data: name the port and the equipment in the settings.
  // VR-3000 (operator's manual OME-44370, 3.2): 300 + serial port 1-72. VR-7000 (OME-44850-X, 3.4): 412300 + n, or 3003 with
  // instance n + 1; n 1-16 are serial ports, 17-80 LAN sensors 1-64. The titles of 412800 + n hold the equipment already.
  const lostInput = (a) => {
    let port = '';
    if (a.split) { if (/^Alarm\b/i.test(a.category) && /^3\d\d$/.test(a.value)) port = lostPort(+a.value - 300, 72); }
    else if (a.kind === 'vdr' || (S.cls.furuno && a.talker === 'VR')) port = lostPort(+a.id === 3003 ? +a.instance - 1 : +a.id - 412300, 16);
    const conf = port && (S.streams?.config?.nmea || []).find((c) => c.key === port);
    return port && named([sourceLabel(port), conf ? confText(conf) : ''].filter(Boolean).join(tr('conn.sep')));
  };
  const lostPort = (n, serial) => n >= 1 && n <= serial ? 'c' + n : serial === 16 && n > 16 && n <= 80 ? 'd' + (n - 16) : '';
  // The event captions and stream list use the first frame in input order,
  // independent of the time/receive sort chosen in the screen viewer.
  const screenFrameInfo = new Map();
  for (const f of S.screens?.frames || []) {
    const info = screenFrameInfo.get(f.member);
    if (info) info.count++;
    else screenFrameInfo.set(f.member, { first: f, count: 1 });
  }
  const screenFrame = unit => screenFrameInfo.get(unit)?.first || null;
  // JCY-1800／1850：手冊的 CH 1–32 是 Log 的埠 0–31；CH 33、34 是 NSK 的艏向與航速，不在埠號表裡。
  const nskConf = (n) => (jrcConf?.nsk || []).find((x) => x.channel === n) || null;
  const channelName = (n) => n > 32 ? tr('jrclog.input.' + (n === 33 ? 'heading' : 'speed'), { name: named([nskConf(n)?.equipment, nskConf(n)?.model].filter(Boolean).join('｜')) })
    : tr('jrclog.input.serial', { number: n, name: named([sourceLabel(n - 1), inputConf(n - 1) ? confText(inputConf(n - 1)) : ''].filter(Boolean).join(tr('conn.sep'))) });
  const PLAIN_SOURCE = { 41: 'GPS', 42: 'AIS', 51: 'ECDIS', 68: 'NAV-I/F', 70: 'NSK NCT-27' };
  const panelSource = (p) => p.channel ? ['CH ' + p.channel, inputConf(p.channel - 1)?.name].filter(Boolean).join(' ')
    : PLAIN_SOURCE[p.source] || (p.source >= 60 && p.source <= 63 ? tr('jrclog.source.dsc', { number: p.source - 59 })
      : p.source >= 64 && p.source <= 67 ? tr('jrclog.source.adc', { number: p.source - 63 }) : tr('jrclog.source.s' + p.source));
  const panelText = (p) => p ? tr('jrclog.err.' + p.error, { number: p.number, source: p.channel || p.source ? panelSource(p) : '' }) : '';
  const jrcSubject = (m) => m.kind === 'micTest' ? tr('jrclog.micTest', { mic: micName(m.number) })
    : m.kind === 'input' ? channelName(m.number)
    : m.kind === 'radar' ? tr('jrclog.radar', { number: m.number })
    : m.kind === 'mains' ? tr('jrclog.mains')
    : m.kind === 'panel' ? tr('jrclog.panel', { code: m.code4, name: named(panelText(m.panel)) })
    : m.kind === 'screen' ? tr('jrclog.screen', { unit: m.unit, name: named(screenFrame(m.unit) ? screenLabel(screenFrame(m.unit)) : '') })
    : m.kind === 'alert' ? (m.subject === 'mic' ? tr('jrclog.alert.mic', { mic: micName(m.number) })
      : m.subject === 'input' ? tr('jrclog.alert.input', { number: m.number, name: named(inputConf(m.number) ? confText(inputConf(m.number)) : '') })
      : tr('jrclog.alert.' + m.subject))
    : m.kind === 'info' ? tr('jrclog.info.other')
    : m.kind === 'power' ? tr('jrclog.power')
    : tr('jrclog.unknown');
  const jrcState = (st) => st ? tr('jrclog.state.' + st) : '—';
  const openShown = (o) => {
    if (o.kind === 'input') return !jrcConf ? o.since >= clockSet : o.number > 32 ? !!nskConf(o.number)?.enabled : !!inputConf(o.number - 1) && !inputConf(o.number - 1).off;
    if (o.kind === 'radar') return S.screens ? !!screenFrame('R1') : o.since >= clockSet;
    if (o.kind === 'mains') return o.since >= clockSet;
    if (o.kind === 'micTest' || (o.kind === 'alert' && o.subject === 'mic')) return jrcConf?.inputs ? !!jrcConf.inputs['M' + o.number] && jrcConf.inputs['M' + o.number].enabled !== false : o.since >= clockSet;
    if (o.kind === 'alert' && o.subject === 'input') return jrcConf ? !!inputConf(o.number) && !inputConf(o.number).off : o.since >= clockSet;
    if (o.kind === 'screen') return S.screens ? !!screenFrame(o.unit) : o.since >= clockSet;
    return o.kind === 'alert' && o.subject !== 'other' && o.since >= clockSet;
  };
  // 開機那串紀錄（jrc.js 標 boot）多半是狀態重整：只留有變化、且屬於載入開始時也會列出的輸入、畫面與麥克風的；其餘收合，筆數記在啟動那列。
  const OPEN_STATES = new Set(['raised', 'stopped', 'fail']);
  const bootHidden = (r) => r.boot != null && (r.kind === 'unknown' || r.state === r.prev || (!OPEN_STATES.has(r.state) && !OPEN_STATES.has(r.prev)) || !openShown({ ...r, since: r.t }));
  const bootCount = new Map();
  const powerOn = (r) => {
    const off = r.prev === 'off' && r.prevSince >= clockSet && r.t >= r.prevSince ? (r.t - r.prevSince) / 60000 : null;
    return [jrcState('on'), off == null ? (r.prev === 'on' && !r.old ? tr('jrclog.noStop') : '') : off < 120 ? tr('jrclog.offForMin', { minutes: Math.round(off) }) : tr('jrclog.offForHours', { hours: (off / 60).toFixed(1) }),
      bootCount.get(r.t) ? tr('jrclog.bootHidden', { count: bootCount.get(r.t) }) : ''].filter(Boolean).join('');
  };
  // ---- JCY-1900 資料檢查（test/…/OP_….dat）：總表 1＝全部良好、3＝有未判定項目（手冊 4.6 的黃色；實例只在有項目沒判定時出現），其他照原數字；各項 1＝良好。
  const CHECK_RESULT = { 0: 'none', 1: 'good', 3: 'partial' };
  const checkResult = (v) => CHECK_RESULT[v] ? tr('jrccheck.result.' + CHECK_RESULT[v]) : tr('jrccheck.code', { code: v });
  const MEDIUM = { 0x101: 'fixed', 0x201: 'float', 0x301: 'long' };
  const mediumName = (id) => tr('jrccheck.medium.' + (MEDIUM[id] || 'other'), { id: id.toString(16).padStart(4, '0') });
  const vhfName = (n) => {
    const ch = Object.keys(S.cls.audio).find((c) => c[0] === 'C' && chInputs(c).includes(n)) || '', x = jrcConf?.inputs?.['V' + n];
    return tr('jrccheck.item.vhf', { number: n, name: named([ch, x && x.enabled !== false ? [x.location, x.comment].filter(Boolean).join(' ') : ''].filter(Boolean).join('・')) });
  };
  const checkItem = (i) => tr('jrccheck.itemLine', { result: i.result === 1 ? tr('jrccheck.good') : tr('jrccheck.code', { code: i.result }),
    name: i.kind === 'sensor' ? tr('jrccheck.item.sensor', { port: i.id, name: named(inputConf(i.id) ? confText(inputConf(i.id)) : '') })
      : i.kind === 'image' ? tr('jrccheck.item.image', { unit: i.id, name: named(screenFrame(i.id) ? screenLabel(screenFrame(i.id)) : '') })
      : i.kind === 'mic' ? micName(+i.id.slice(1)) : i.kind === 'vhf' ? vhfName(+i.id.slice(1))
      : i.kind === 'micTest' ? tr('jrccheck.item.micTest', { mic: micName(+i.id.slice(1)) })
      : tr('jrccheck.medium', { name: mediumName(i.id), recorded: i.recorded, required: i.required }) });
  const checkSummary = (c) => {
    const part = (key, kinds) => {
      const s = c.summary?.[key], items = c.items.filter((i) => kinds.includes(i.kind));
      return items.length || s?.result ? tr('jrccheck.part.' + key, { result: s ? checkResult(s.result) : '—', good: items.filter((i) => i.result === 1).length, count: items.length }) : '';
    };
    const media = c.items.filter((i) => i.kind === 'medium');
    return [part('sensor', ['sensor']), part('image', ['image']), part('audio', ['mic', 'vhf']), part('micTest', ['micTest']),
      media.length ? tr('jrccheck.part.medium', { result: c.summary ? checkResult(c.summary.medium.result) : '—',
        list: media.map((i) => tr('jrccheck.medium', { name: mediumName(i.id), recorded: i.recorded, required: i.required })).join(tr('conn.sep')) }) : ''].filter(Boolean).join(tr('jrccheck.sep'));
  };
  function refreshEventWindow() {
    const start = reviewStart(), end = reviewEnd();
    eventRows = VDR.eventsInWindow(rawEvents, start, end);
    standing = VDR.standingAt(rawEvents, S.conning, start, end);
    // A position stays until that lever is next moved, or to the end of the period. An answer says so where that step was not ordered: otherwise the order does.
    const moved = new Map();
    bells.clear();
    for (const e of [...eventRows].reverse()) {
      if (e.kind !== 'etl') continue;
      const move = e.prev?.lever !== e.lever, until = moved.get(e.key) ?? end;
      bells.set(e, { held: move && (e.order === 'O' || !asOrdered(e, until)) ? until - e.t : null, between: e.t - e.old > ONE_REPORT && steady.has(telegraphId(e)) });
      if (move) moved.set(e.key, e.t);
    }
    S.eventMarks = eventRows.map(e => e.t);
    // The overview bar draws telegraph and steering changes apart from alarms and other events, and names each mark.
    S.eventMarkGroups = eventRows.map(e => seqGroup(e) === 'conn' ? 'conn' : 'alert');
    S.eventMarkText = (i) => markText(eventRows[i]);
    jrcRows = (S.jrcChecks?.items || []).filter(c => c.t >= start && c.t <= end)
      .map(c => ({ t: c.t, origin: 'jrcCheck', source: c.file, cells: () => [tr('jrccheck.saved'), '', '', checkSummary(c)] }));
    if (!jrcLog) return;
    Object.assign(jrcLog, VDR.jrcEventLog(jrcLog.parsed, start, end));
    bootCount.clear();
    for (const o of jrcLog.open.filter(openShown)) {
      // This row describes state at the window boundary, not a new alarm.
      jrcRows.push({ t: start, origin: 'jrcPrior', source: o.file, cells: () => [jrcSubject(o), jrcCode(o), '— → ',
        tr(o.since >= clockSet ? 'jrclog.since' : 'jrclog.sinceUnset', { state: jrcState(o.state), since: fmtDT(o.since) })] });
    }
    for (const r of jrcLog.rows) {
      if (bootHidden(r)) { bootCount.set(r.boot, (bootCount.get(r.boot) || 0) + 1); continue; }
      jrcRows.push({ t: r.t, origin: 'jrcLog', source: r.file, cells: () => [jrcSubject(r), jrcCode(r), (r.key && !(r.old && r.kind === 'power' && r.prev === r.state) ? jrcState(r.prev) : '—') + ' → ',
        r.kind === 'power' && r.state === 'on' ? powerOn(r) : jrcState(r.state) + (r.old && r.state === 'off' ? tr('jrclog.batteryEnd') : '')] });
    }
  }
  refreshEventWindow();
  const pick = (prefix, code, known) => code === '' ? '—' : known.includes(code) ? tr(prefix + code) : code;
  const pair = (...parts) => parts.filter((x) => x && x !== '—').join(tr('conn.sep')) || '—';
  const sourceOf = (e) => [e.talker, e.port != null ? '(' + e.port + ')' : ''].filter(Boolean).join(' ');
  const standardText = (std) => tr('event.std.n' + std.text);
  /** The alerts of a list, each with the title its device gave it in ALF, or else the meaning of a standard number. One name for the same alert at several instances. */
  function alertList(list, e) {
    const groups = [];
    for (const item of list) {
      const [, maker, id] = /^(?:(\S+) )?([^/]*)/.exec(item), std = VDR.standardAlert(maker, id), last = groups[groups.length - 1];
      const name = S.conning?.alertTitles?.get(VDR.alertTitleKey(e, item)) || (std ? tr('event.alertStandard', { priority: tr('event.priority.' + std.priority), name: standardText(std) }) : '');
      if (last && last.name === name) last.items.push(item); else groups.push({ name, items: [item] });
    }
    return groups.map((g) => g.name ? tr('event.alertNamed', { items: g.items.join(tr('sep.and')), name: g.name }) : g.items.join(tr('conn.sep'))).join(tr('conn.sep'));
  }
  function alertCode(e) {
    const std = VDR.standardAlert(e.maker, e.id, e.priority), code = VDR.alertItem(e.maker, e.id, e.instance);
    return !e.id ? '' : std ? tr('event.alertMeaning', { code, name: standardText(std) }) : tr('event.alertCode', { code });
  }
  const priority = (code) => pick('event.priority.', code, ['E', 'A', 'W', 'C']);
  /** How many detectors, points or doors a section message counts. */
  const places = (s) => s.count == null ? '' : tr('event.places', { count: s.count });
  const STATE = {
    alr: (s) => pair(pick('event.alr.', s.cond, ['A', 'V']), pick('event.ack.', s.ack, ['A', 'V'])),
    // The priority stands beside the text; it is said here when it changed, as when a warning nobody acknowledged became an alarm.
    alf: (s, e) => pair(pick('event.alf.', s.state, ['V', 'S', 'A', 'O', 'U', 'N']), e.prev && e.prev.priority !== e.priority && priority(s.priority)),
    ala: (s) => pair(pick('event.ala.', s.cond, ['N', 'H', 'J', 'L', 'K', 'X']), pick('event.ack.', s.ack, ['A', 'V'])),
    fir: (s) => pair(pick('event.fir.', s.cond, ['A', 'V', 'X']), places(s), pick('event.ack.', s.ack, ['A', 'V'])),
    wat: (s) => pair(s.cond && tr('event.code', { code: s.cond }), places(s), s.ack && tr('event.code', { code: s.ack })),
    dor: (s) => pair(pick('event.dor.', s.cond, ['O', 'C', 'S', 'F', 'X']), places(s), s.ack === '' ? '' : pick('event.dorSwitch.', s.ack, ['O', 'C'])),
    alc: (s, e) => s.list.length ? alertList(s.list, e) : tr('event.alcNone'),
    steer: (s) => coded('mode', s.mode) || '—',
    pump: (s) => pumpText(s),
    // The position in control stands beside the order; it is said here when it changed.
    etl: (s, e) => { const lever = [coded('lever', s.lever), coded('sub', s.sub)].filter(Boolean).join(tr('conn.sep')) || '—'; return e.prev && (e.prev.loc ?? e.loc) !== e.loc && s.loc ? tr('conn.at', { value: lever, place: coded('loc', s.loc) }) : lever; },
    fix: (s) => tr('fix.' + s.state),
    vdr: (s) => s.state || '—' };
  function eventCells(e, zone = tz()) {
    const join = (...xs) => xs.filter(Boolean).join(' ');
    if (e.kind === 'eve' || e.kind === 'txt') return [tr('event.kind.' + e.kind) + ' ' + sourceOf(e), join(e.tag, e.text), e.every ? tr('event.regular', { seconds: Math.round(e.every / 1000), count: e.count, until: fmtDTAt(e.last, zone) })
      : e.count > 1 ? tr('event.repeated', { count: e.count, until: fmtDTAt(e.last, zone) }) : ''];
    if (e.kind === 'ais') return [tr('event.kind.ais') + ' ' + sourceOf(e), join('MMSI', e.tag, e.text), e.count > 1 ? tr('event.repeated', { count: e.count, until: fmtDTAt(e.last, zone) }) : ''];
    let item, content;
    if (e.kind === 'etl') { item = tr('conn.row.telegraph') + ' ' + sourceOf(e); content = [tr(e.order === 'O' ? 'event.order' : 'event.answer'), coded('loc', e.loc), e.engine ? tr('conn.engine', { number: e.engine }) : ''].filter(Boolean).join(tr('conn.sep')); }
    else if (e.kind === 'steer') { item = tr('conn.row.steer'); content = sourceOf(e); }
    else if (e.kind === 'fix') { item = tr('event.kind.fix'); content = join(sourceOf(e), e.sentence); }
    else if (e.kind === 'pump') { item = tr('conn.row.pump', { id: e.id }); content = sourceOf(e); }
    else if (e.kind === 'vdr') { item = tr('event.kind.vdr'); content = join((e.split ? e.category + '｜' : '') + e.text + lostInput(e), e.priority && '[' + e.priority + ']'); }
    else if (e.kind === 'alf') { item = tr('event.kind.alert') + ' ' + sourceOf(e); content = join(e.text + lostInput(e), '[' + pair(priority(e.priority), e.category && tr('event.category', { category: e.category }), alertCode(e)) + ']', e.more && '— ' + e.more); }
    else if (e.kind === 'ala') { item = tr('event.kind.alert') + ' ' + sourceOf(e); content = join(e.system + e.sub, e.instance, e.alarm, e.text); }
    else if (e.kind === 'alc') { item = tr('event.kind.alc') + ' ' + sourceOf(e); content = tr('event.alcFormat'); }
    else if (e.kind === 'fir' || e.kind === 'wat' || e.kind === 'dor') { item = tr('event.kind.' + e.kind) + ' ' + sourceOf(e); content = join(e.where, e.text); }
    else { item = tr('event.kind.alert') + ' ' + sourceOf(e); content = join(e.id, e.text); }
    const to = (STATE[e.kind] ? STATE[e.kind](e, e) : '—') + (e.late ? ' (' + tr('digital.orEarlier') + ')' : '');
    // An alarm that stopped coming and comes again: when it was last received.
    const from = e.heard ? tr('event.silent', { time: fmtDTAt(e.heard, zone) }) : e.prev ? STATE[e.kind](e.prev, e) : e.kind === 'etl' ? tr('event.first') : '—';
    return [item, content || '—', from + ' → ', to];
  }
  /** What changed, without a state before that is not known. @param {any[]} c cells of a row */
  function changeText(c) { return c.length > 3 && c[3] && c[3] !== '—' ? (c[2] && !c[2].startsWith('—') ? c[2] : '') + c[3] : c.length === 3 ? c[2] : ''; }
  /** One line for a mark on the overview bar, in the words of the Events tab: item, content and change. */
  function markText(e) {
    if (!e) return '';
    const c = eventCells(e), change = changeText(c);
    return [c[0], c[1] && c[1] !== '—' ? c[1] : ''].filter(Boolean).join(tr('seq.markSep')) + (change ? tr('seq.markChange', { change }) : '');
  }
  // ---- 事件序列：上面的警報與事件，加上聽寫句子、數位輸入變化與事件筆記，依時間排成一張表 ----
  // 只有聽寫句子和錨定錄音的筆記套用校正。儀器、外部觀測及原廠紀錄保持原時間。
  const SEQ_GROUPS = ['cue', 'conn', 'alert', 'vdrlog', 'door', 'text', 'digital', 'note'];
  let seqOffset = 0;
  // A function declaration, not a const: the event window (and the overview marks) are computed before this line runs.
  // A pump that starts or stops belongs to the conning changes, unless it has an alarm or had one.
  function seqGroup(e) { const kind = e.kind === 'pump' && !e.alarms.length && !e.prev?.alarms.length ? 'steer' : e.kind;
    return kind === 'etl' || kind === 'steer' ? 'conn' : kind === 'dor' ? 'door' : kind === 'eve' || kind === 'txt' || kind === 'ais' ? 'text' : 'alert'; }
  const seqOff = new Set((() => { try { return JSON.parse(localStorage.getItem('vdrreview:seqOff') || '[]').filter((g) => SEQ_GROUPS.includes(g)); } catch (e) { return []; } })());
  let seqRows = [], seqShown = [], seqCur = -2, seqTimer = 0, seqUser = 0, seqAt = NaN;
  // Recorder and digital records only change on a new review window.
  // Their cells remain live so a language change still translates them.
  let recordingRows;
  function buildSeq() {
    const digitalRows = digital.rows(), digitalText = digital.text();
    if (!recordingRows || recordingRows.events !== eventRows || recordingRows.jrc !== jrcRows ||
        recordingRows.digital !== digitalRows || recordingRows.digitalText !== digitalText) {
      const rowOf = e => {
        const alarm = e.kind === 'vdr';
        const source = alarm ? ['FURUNO', e.id, e.instance].filter(Boolean).join(' ')
          : sourceOf({ talker: (e.talker || '') + (e.kind === 'steer' ? 'HTD' : e.kind === 'pump' ? e.tag : e.kind === 'ais' || e.kind === 'fix' ? e.sentence : e.kind.toUpperCase()), port: e.port });
        return { t: e.t, group: seqGroup(e), event: e, origin: alarm ? 'furunoAlarm' : 'nmea', source, cells: zone => eventCells(e, zone), ...(e.kind === 'etl' ? { bell: bells.get(e) } : {}) };
      };
      // What already stood when the period began is a state, not a new event: it has the time of the start and says so.
      const rows = /** @type {any[]} */ ([...standing.map(({ event, known }) => ({ ...rowOf(event), t: reviewStart(), origin: 'prior', cells: zone => {
        const c = eventCells(event, zone);
        return [c[0], c[1], '— → ', known ? tr('jrclog.since', { state: c[3], since: fmtDTAt(event.t, zone ?? tz()) }) : tr('event.standing', { state: c[3] })];
      } })), ...eventRows.map(rowOf)]);
      for (const r of jrcRows) rows.push({ ...r, group: 'vdrlog' });
      if (digitalText) for (const r of digitalRows) rows.push({ t: r.time, group: 'digital', origin: digital.origin?.(r) ?? 'digital',
        source: digital.source?.(r) ?? 'Digital ' + r.id, cells: () => digitalText(r) });
      recordingRows = { events: eventRows, jrc: jrcRows, digital: digitalRows, digitalText,
        rows: rows.filter(r => Number.isFinite(r.t)).sort((a, b) => a.t - b.t) };
    }
    const rows = [];
    const cues = editor()?.state() || {};
    for (const ch of Object.keys(cues).sort()) for (const c of cues[ch] || []) {
      if (!c.text && !c.spk && !VDRHeard.mark(c)) continue;
      rows.push({ t: Math.round(W0 + (ofs() + c.start) * 1000), recordingMs: Math.round(W0 + c.start * 1000),
        group: 'cue', origin: 'cue', source: ch, cells: () => [[ch, c.spk].filter(Boolean).join(' '), c.text || '', '', VDRHeard.mark(c) && VDRI18n.t('review.' + VDRHeard.mark(c))] });
    }
    for (const [, , label, note] of noteMarkers()) rows.push({ t: Math.round(note.t), recordingMs: note.recordingMs,
      group: 'note', origin: note.recordingMs == null ? 'fixedNote' : 'audioNote', line: note.line, cells: () => [tr('seq.noteItem'), label, ''] });
    const base = recordingRows.rows, added = rows.filter(r => Number.isFinite(r.t)).sort((a, b) => a.t - b.t);
    // Keep the original stable order on a tie. Recorder rows precede
    // transcripts, which in turn precede notes at the same millisecond.
    if (!added.length) return base;
    if (!base.length) return added;
    const result = new Array(base.length + added.length);
    let i = 0, j = 0;
    for (let k = 0; k < result.length; k++)
      result[k] = j === added.length || (i < base.length && base[i].t <= added[j].t) ? base[i++] : added[j++];
    return result;
  }
  const seqCells = (r, zone) => { const c = r.cells(zone); return c.length > 3 ? c : [c[0], [c[1], c[2]].filter(Boolean).join(' '), '', '']; };
  const counts = new Map();
  // Search: every word must be in the item, content or change as shown, whatever the case or character width.
  // The type is left to the boxes: a search for the telegraph should not list every row of "Telegraph / steering".
  // `seqAlarm`: only the events of this alarm, as the count of an alarm in the table by alarm asks for; the words of alarm 1 are in those of 11 as well.
  let seqWords = [], seqAlarm = /** @type {string | null} */ (null), found = counts;
  // Fold only the complete Chinese word for telegraph. Its individual characters occur in unrelated words.
  const telegraphWord = /[俥車车][鐘鍾钟]/g;
  const plain = text => text.normalize('NFKC').toLowerCase();
  let seqMark;
  function matches(text) { const found = plain(text); return seqWords.every(word => word.test(found)); }
  function searchSeq(query, alarm = null) {
    const patterns = plain(query).split(/\s+/).filter(Boolean).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(telegraphWord, telegraphWord.source));
    seqWords = patterns.map(word => new RegExp(word));
    seqMark = patterns.length ? new RegExp('(' + patterns.join('|') + ')', 'gi') : null;
    seqAlarm = alarm;
  }
  function filterSeq() {
    let rows = seqRows;
    found = counts;
    if (seqWords.length) {
      const seen = seqAlarm == null ? null : alarms.seen(seqAlarm);
      found = new Map();
      rows = rows.filter(r => {
        if (seen ? !seen.has(r.event) : !matches(seqCells(r).join(' '))) return false;
        found.set(r.group, (found.get(r.group) || 0) + 1);
        return true;
      });
    }
    seqShown = seqOff.size ? rows.filter(r => !seqOff.has(r.group)) : rows;
  }
  /** Escaped text with the searched words marked. */
  function marked(text) {
    if (!seqMark) return esc(text);
    return text.split(seqMark).map((part, i) => i % 2 ? '<mark>' + esc(part) + '</mark>' : esc(part)).join('');
  }
  /** Beside a change of the telegraph: between which reports it was made, and how long the position stayed. */
  function bellText({ event: { old, t }, bell }) {
    const at = ms => fmtClock(wholeSecond(ms / 1000)).slice(0, 8);
    return [bell.between && tr('event.between', { from: at(old), to: at(t) }), bell.held != null && tr('moves.held', { time: lasting(bell.held, tr) })].filter(Boolean).join(tr('conn.sep'));
  }
  /** Short enough to stay on one line: the column takes the room it needs, and rows stay one line high. */
  const brief = text => { let n = 0; for (const c of text) n += c > '\u2e7f' ? 2 : 1; return n <= 30; };
  function seqHTML() {
    seqCur = -2;
    const chips = SEQ_GROUPS.filter((g) => counts.get(g)).map((g) => '<label class="chip seqchip"><input type="checkbox" data-g="' + g + '"' + (seqOff.has(g) ? '' : ' checked') + '> '
      + esc(tr(g === 'cue' ? 'seq.group.transcript' : 'seq.group.' + g)) + ' <span class="note">' + (found.get(g) || 0) + '</span></label>').join('');
    seqOffset = pageStart(seqOffset, seqShown.length);
    const body = seqShown.slice(seqOffset, seqOffset + PAGE_ROWS).map((r, pos) => { const c = seqCells(r), i = pos + seqOffset, more = r.bell ? bellText(r) : '';
      return '<tr data-i="' + i + '" class="g-' + r.group + '"><td title="' + esc(tr('seq.origin.' + r.origin) + ' · ' + new Date(r.t).toISOString()) + '">' + timeLink(r.t, clockMs(r.t), true) + '</td><td>' + esc(tr(r.group === 'cue' ? 'seq.group.transcript' : 'seq.group.' + r.group))
        + '</td>' + (c[0] && !c[1] ? '<td colspan="2">' + marked(c[0]) : '<td>' + marked(c[0]) + '</td><td>' + marked(c[1])) + '</td><td' + (brief((c[2] || '') + (c[3] || '') + more) ? ' class="brief"' : '') + '>' + (c[2] ? marked(c[2]) : '') + (c[3] ? '<b>' + marked(c[3]) + '</b>' : '') + (more && ' <span class="note">' + esc(more) + '</span>') + '</td></tr>'; }).join('');
    return (S.extras?.alarmSkipped ? '<p class="warn">' + esc(tr('event.alarmSkipped', { count: S.extras.alarmSkipped })) + '</p>' : '')
      + '<div class="bar seqbar">' + chips + '<details class="info"><summary>' + esc(VDRI18n.t('ui.noteToggle')) + '</summary><p class="note">'
        + esc(tr('seq.note')) + ' ' + esc(tr('event.note')) + (jrcRows.length ? ' ' + esc(tr('event.noteJrcLog')) : '') + '</p></details></div>'
      + pageControls(seqOffset, seqShown.length)
      + (seqShown.length ? '<div class="seqwrap"><table class="streams digital events"><thead><tr><th>' + [tr('digital.col.time'), tr('seq.col.group'), tr('event.col.item'), tr('event.col.content'), tr('seq.col.change')].map(esc).join('</th><th>')
          + '</th></tr></thead><tbody>' + body + '</tbody></table></div>'
        : '<p class="note">' + esc(tr(alarmWords && search.value === alarmWords && !seqOff.has('alert') ? 'alarms.earlier' : 'seq.empty')) + '</p>');
  }
  let csvRuns = false;   // a CSV of the list is being written
  function drawSeq() { $('seqCopy').disabled = !byAlarm && !seqShown.length; $('seqCsv').disabled = csvRuns || $('seqCopy').disabled; html('eventList', seqHTML); if (byAlarm) alarms.render(); }
  function renderSeq() {
    clearTimeout(seqTimer);
    seqRows = buildSeq();
    counts.clear();
    for (const r of seqRows) counts.set(r.group, (counts.get(r.group) || 0) + 1);
    alarms.refreshWindow();
    filterSeq();
    html('eventCount', () => { $('eventCount').title = tr('event.count', { count: seqRows.length }); return esc(String(seqRows.length)); });
    $('eventBy').hidden = !alarms.any();
    if (byAlarm && !alarms.any()) showBy(false); else drawSeq();
    eventTick(tNow());
  }
  /** The list by time, or one row for each alarm. */
  function showBy(alarm) {
    byAlarm = alarm;
    if (alarm && alarmWords && search.value === alarmWords) { search.value = ''; searchSeq(''); }
    for (const b of $('eventBy').querySelectorAll('button')) b.setAttribute('aria-pressed', String((b.dataset.by === 'alarm') === alarm));
    $('eventList').hidden = alarm; $('alarmList').hidden = $('alarmNowChip').hidden = !alarm;
    seqCur = -2;
    filterSeq(); drawSeq(); eventTick(tNow());
  }
  function queueSeq() { clearTimeout(seqTimer); seqTimer = setTimeout(renderSeq, 300); }
  // 目前那一列標色，並在表內捲到看得到的位置；使用者剛自己捲過表或換了頁就先不動，除非是暫停中跳到別的時間。
  function eventTick(t) {
    if (!$('eventDetails').open) return;
    if (byAlarm) { alarms.tick(t); return; }
    if (!seqShown.length) return;
    const i = lastT(seqShown, queryMs(t)), jumped = au.paused && t !== seqAt, follow = jumped || Date.now() - seqUser > 4000;
    seqAt = t;
    if (i === seqCur && (i < 0 || (i >= seqOffset && i < seqOffset + PAGE_ROWS))) return;
    if ((jumped || !au.paused) && i >= 0 && (i < seqOffset || i >= seqOffset + PAGE_ROWS) && follow) {
      seqOffset = pageStart(i, seqShown.length);
      drawSeq();
    }
    seqCur = i;
    const list = $('eventList'), row = list.querySelector('tr[data-i="' + i + '"]'), wrap = list.querySelector('.seqwrap');
    list.querySelectorAll('tr.cur').forEach((x) => x.classList.remove('cur'));
    if (!row) return;
    row.classList.add('cur');
    const head = wrap?.querySelector('thead')?.offsetHeight || 0;
    if (wrap && follow && (row.offsetTop < wrap.scrollTop + head || row.offsetTop + row.offsetHeight > wrap.scrollTop + wrap.clientHeight)) {
      // Start with a whole row right under the column names, and the current one no lower than a third of the way down.
      let first = row;
      while (first.previousElementSibling && row.offsetTop - first.previousElementSibling.offsetTop <= (wrap.clientHeight - head) / 3) first = first.previousElementSibling;
      wrap.scrollTop = first.offsetTop - head;
    }
  }
  function sequenceCsv(rows, defer = false) {
    const q = VDRReport.csvCell, line = values => values.map(q).join(',');
    const lines = [line([tr('seq.col.dateTime', { zone: (tz() >= 0 ? '+' : '') + tz() / 3600 }), tr('seq.col.group'),
      tr('event.col.item'), tr('event.col.content'), tr('seq.col.from'), tr('seq.col.to'), tr('seq.col.utc'),
      tr('seq.col.recordingUtc'), tr('seq.col.origin'), tr('seq.col.source'), tr('seq.col.offset'), tr('seq.col.basis'),
      tr('seq.col.held'), tr('seq.col.old', { zone: (tz() >= 0 ? '+' : '') + tz() / 3600 })])];
    // Scope translated and CSV-quoted constants to this export. A later
    // file can use a different locale or clock correction.
    const groups = new Map(), origins = new Map();
    function label(cache, prefix, key) {
      let value = cache.get(key);
      if (value === undefined) { value = q(tr(prefix + key)); cache.set(key, value); }
      return value;
    }
    const correction = q(ofs()) + ',' + q(ofsBasis());
    // Freeze editable cues and JRC boot summaries before yielding. Later
    // batches read only recording rows, with the captured time zone and
    // message locale. Keep invalid-date errors at the
    // original call site, before a bundle starts any audio work.
    const split = defer && rows.length >= 1024 && !rows.some(r =>
      Math.abs(r.t) > 8640000000000000 || (Number.isFinite(r.recordingMs) && Math.abs(r.recordingMs) > 8640000000000000));
    const fixed = split && rows.map(r => r.group === 'cue' || r.group === 'vdrlog' ? seqCells(r) : null);
    // With its zone the time stays text: a spreadsheet shows a time with milliseconds as minutes and seconds only.
    const zone = tz(), named = ' UTC' + (zone >= 0 ? '+' : '') + zone / 3600;
    let time = NaN, utc, local;
    function append(from, end) {
      for (let i = from; i < end; i++) {
        const r = rows[i], c = (fixed && fixed[i]) || seqCells(r, zone), anchored = Number.isFinite(r.recordingMs);
        if (r.t !== time) {
          time = r.t; utc = new Date(time).toISOString(); local = q((split ? fmtDTAt(time, zone) : fmtDT(time)) + named);
        }
        const audio = !anchored ? '' : r.t === r.recordingMs ? utc : new Date(r.recordingMs).toISOString();
        lines.push([local, label(groups, 'seq.group.', r.group), q(c[0]), q(c[1]), q(c[2].replace(/\s*→\s*$/, '')), q(c[3]),
          q(utc), q(audio), label(origins, 'seq.origin.', r.origin), q(r.line ? tr('seq.noteLine', { line: r.line }) : r.source),
          anchored ? correction : '"",""', q(r.bell?.held == null ? '' : (r.bell.held / 1000).toFixed(3)), q(r.bell && r.event.old != null ? fmtDTAt(r.event.old, zone) + named : '')].join(','));
      }
    }
    if (!split) { append(0, rows.length); return lines.join('\r\n'); }
    const locale = VDRI18n.getLocale();
    return async (check = VDRProject.yieldTask, asFile = false) => {
      const chunks = [];
      let due = performance.now() + 7;
      for (let i = 0; i < rows.length; i += 256) {
        const end = Math.min(rows.length, i + 256);
        VDRI18n.withMessageLocale(locale, () => append(i, end));
        if (asFile) {
          // Encode between rows. The first chunk includes the BOM and header.
          chunks.push(new Blob([(i ? '\r\n' : '\uFEFF') + lines.join('\r\n')]));
          lines.length = 0;
        }
        if (end < rows.length && performance.now() >= due) { await check(); due = performance.now() + 7; }
      }
      return asFile ? new Blob(chunks, { type: 'text/csv' }) : lines.join('\r\n');
    };
  }
  function investigationEventsCsv(defer = false) {
    // Capture edits immediately, even during the UI debounce. Do not mutate
    // filters, pagination or playback position when creating a handoff.
    return sequenceCsv(buildSeq(), defer);
  }
  /** A page shows nothing of a download by itself: the file is named beside the play bar. @param {string} name @param {Blob} blob */
  const save = (name, blob) => { download(name, blob); text('playstatus', 'radar.saved', { file: name }); };
  function exportSeq() {
    const name = NAME + tr('seq.csvSuffix'), csv = sequenceCsv(seqShown, true);
    if (typeof csv === 'function') return csv(VDRProject.yieldTask, true).then(file => save(name, /** @type {Blob} */ (file)));
    save(name, new Blob(['\uFEFF' + csv], { type: 'text/csv' }));
  }
  $('eventList').onclick = (e) => {
    const step = e.target.closest('[data-step]');
    if (step) {
      seqOffset = pageStart(seqOffset + +step.dataset.step * PAGE_ROWS, seqShown.length);
      seqUser = Date.now(); drawSeq(); eventTick(tNow()); return;
    }
    const b = e.target.closest('[data-t], [data-play-before]'); if (!b) return;
    // A line of the transcript is gone to in order to hear it: on its own channel, unless that is already heard.
    const row = seqShown[+b.closest('tr')?.dataset.i], channel = $('ch');
    if (row?.group === 'cue' && CHS[row.source] && channel.value !== row.source && !au.mix?.extra?.includes(row.source)) { channel.value = row.source; channel.dispatchEvent(new Event('change')); }
    if (b.dataset.playBefore != null) deps.playBefore(+b.dataset.playBefore);
    else seekReport(+b.dataset.t);
  };
  // One file at a time: a long list takes a while, and is drawn anew meanwhile.
  $('seqCsv').onclick = async () => {
    clearTimeout(seqTimer); csvRuns = $('seqCsv').disabled = true;
    try {
      renderSeq();
      if (byAlarm) save(alarms.name(), new Blob(['\uFEFF' + alarms.csv()], { type: 'text/csv' })); else await exportSeq();
    } catch (e) { text('playstatus', 'values.failed', { message: errorText(e) }); }
    finally { csvRuns = false; $('seqCsv').disabled = $('seqCopy').disabled; }
  };
  // ---- 複製表格：目前列出的列，每列附當時的船況（和播放列下方同一份），貼進報告 ----
  // The rows listed now, each with the ship's state at that time, to paste into a report. A longer list is better as a CSV.
  const COPY_ROWS = 2000;
  /** @param {any[]} rows */
  function sequenceTable(rows) {
    const times = VDRReport.stamps(rows.map(r => r.t + tz() * 1000), tz() / 3600);
    const ship = rows.map(r => shipAt(r.t)), known = (ship[0] || []).map((x, i) => i).filter(i => ship.some(s => s[i].value !== '—'));
    return VDRReport.grid([times.head, tr('event.col.item'), tr('event.col.content'), ...known.map(i => ship[0][i].label)], rows.map((r, k) => {
      const c = r.cells(), what = c[1] && c[1] !== '—' ? c[1] : '', change = changeText(c);
      return [times.at[k], c[0], what && change ? what + tr('seq.markChange', { change }) : what || change || '', ...known.map(i => ship[k][i].value)];
    }));
  }
  $('seqCopy').onclick = async () => {
    clearTimeout(seqTimer); renderSeq();
    if (!byAlarm && seqShown.length > COPY_ROWS) { text('playstatus', 'seq.copyLong', { count: seqShown.length, max: COPY_ROWS }); return; }
    try {
      const table = byAlarm ? alarms.copy() : sequenceTable(seqShown);
      await toClipboard(table, $('seqCopy').ownerDocument);
      text('playstatus', 'seq.copied', { count: table.count });
    } catch (e) { text('playstatus', 'seq.copyFailed', { message: errorText(e) }); }
  };
  $('eventBy').onclick = (e) => { const b = e.target.closest('[data-by]'); if (b) showBy(b.dataset.by === 'alarm'); };
  $('eventList').onchange = (e) => {
    const g = e.target.dataset?.g; if (!g) return;
    seqOffset = 0; seqUser = Date.now();
    if (e.target.checked) seqOff.delete(g); else seqOff.add(g);
    filterSeq();
    try { localStorage.setItem('vdrreview:seqOff', JSON.stringify([...seqOff])); } catch (err) { /* ignore */ }
    drawSeq(); eventTick(tNow());
  };
  const showFound = () => { filterSeq(); drawSeq(); eventTick(tNow()); };
  const search = $('seqSearch');
  let searchTimer = 0;
  search.value = '';
  search.oninput = () => {
    // The words count at once, so an export right after typing matches the box; the table follows when typing pauses.
    searchSeq(search.value); seqOffset = 0; seqUser = Date.now();
    clearTimeout(searchTimer); searchTimer = setTimeout(showFound, 150);
  };
  for (const kind of ['wheel', 'pointerdown', 'touchmove', 'keydown']) $('eventList').addEventListener(kind, e => { if (e.target.closest?.('.seqwrap')) seqUser = Date.now(); }, { capture: true, passive: true });
  $('eventDetails').ontoggle = () => { seqCur = -2; eventTick(tNow()); };
  // ---- 依警報：每種警報一列（view_alarms.js）----
  const alarms = VDRAlarmsView.create({ ...deps, events: rawEvents, eventCells, matches, marked,
    showEvents: (words, name) => { search.value = alarmWords = words; searchSeq(words, name); seqOff.delete('alert'); showBy(false); } });
  // The words that a count in the table by alarm put into the search box: back at the table, all alarms are listed again.
  let byAlarm = false, alarmWords = '';
  $('eventDetails').hidden = false;
  renderSeq();
  // The ship-state strip's alert count opens the alarms that are active now.
  const showAlerts = () => { seqOff.delete('alert'); search.value = ''; searchSeq(''); alarms.showActive(); renderSeq(); if (alarms.any()) showBy(true); };
  // After a language change: search the new wording, then mark the current row again.
  const refreshLanguage = (t) => { if (seqWords.length) { filterSeq(); drawSeq(); } seqCur = -2; eventTick(t); };
  return { refreshWindow: refreshEventWindow, renderSeq, queueSeq, tick: eventTick, refreshLanguage, showAlerts, investigationEventsCsv,
    named, inputConf, screenFrameInfo, checkSummary, checkItem };
}
return { create };
})();
