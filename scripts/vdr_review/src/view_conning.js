// @ts-check
// 操船資料：舵角、操舵模式、俥鐘、側推器、轉速、轉向率、風、水深，依 IEC 61162-1 解讀各儀器送給 VDR 的句子。
// Conning values as the instruments sent them to the VDR (IEC 61162-1); nothing here is computed by the tool, except
// raw inputs converted with the scale in the recording itself: the rudder order of a .vee display layout, and the
// rudder, order and speed inputs of FURUNO and HLD-B (inputs.js), used where the recording has no RSA, ROR or RPM.
const VDRConningView = (() => {
'use strict';
const node = typeof module !== 'undefined' && module.exports;
const { lastT, written, bearing, toSide, signed, sourceNames, paired, telegraphKey, ago } = node ? require('./view_util.js') : VDRViewUtil;
/**
 * The rows of the panel, each with its label and its value at a moment, and the words for codes and pumps. Needs no page.
 * @param {Record<string, any[]>} CV the values of conning.js by kind
 * @param {Pick<VDRViewContext, 'tr' | 'sourceLabel'>} names
 */
function rowsOf(CV, { tr, sourceLabel }) {
  // ---- 操船資料（舵、俥鐘、側推器、轉向率、風、水深）：各儀器送給 VDR 的數值，依 IEC 61162-1 解讀，不是本工具計算 ----
  // 顯示播放位置當下或之前最近的一筆；超過一段時間沒有新資料就註明幾秒前。
  const CODES = {
    lever: ['00', '01', '02', '03', '04', '05', '11', '12', '13', '14', '15'], sub: ['20', '30', '40'], loc: ['B', 'P', 'S', 'C', 'E', 'W'],
    mode: ['M', 'S', 'H', 'T', 'R', 'O'], unit: ['M', 'N', 'K', 'S'] };
  const coded = (group, code) => code === '' || code == null ? '' : CODES[group].includes(code) ? tr('conn.' + group + '.' + (/^\d/.test(code) ? 'c' : '') + code) : code;
  // Each series is already ordered by receive time. Index it once so a quiet
  // instrument cannot disappear behind thousands of reports from a busy one.
  function byInstrument(list, key) {
    const groups = new Map();
    for (const report of list || []) {
      const id = key(report);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(report);
    }
    return groups;
  }
  const latest = (list, ms) => list?.[lastT(list, ms)] ?? null;
  const ended = (x, ms) => x?.lost <= ms;   // its instrument has said since that it has no valid value
  // The age of a report as the exports write it. The screen passes its own words for it (ago, view_util.js) to every value it asks for.
  const inSeconds = (age, tr) => tr('conn.age', { seconds: Math.round(age / 1000) });
  const agedValue = (value, report, ms, words, limit = 10) =>
    report && !ended(report, ms) && Math.round((ms - report.t) / 1000) > limit ? value + ' ' + words(ms - report.t, tr) : value;
  /** One instrument at a moment: its latest report in words, "—" once it has said that it has none, null before the first. */
  const held = (list, text, limit) => ms => { const x = latest(list, ms); return x && [x, ended(x, ms) ? '—' : text(x), limit]; };
  const side = (v, unit) => v == null ? '—' : toSide(tr, v, unit);
  const at = (value, place) => place ? tr('conn.at', { value, place }) : value;
  const deg3 = (v) => String(Math.round(v) % 360).padStart(3, '0') + '°';
  const conningRows = [];
  const conningRow = (key, label, value) => conningRows.push({ key, label, value });
  // The sign of a calibrated input was set on board, so it is shown as recorded and named no side.
  // Of two rudders the one without a valid angle keeps its place: the other alone would be read as the only one.
  const rudderText = reports => {
    const two = reports.some(x => x.stbd != null && x.portSide != null);
    return x => x.signed ? signed(x.stbd, '°') : two ? tr('conn.twoRudders', { stbd: side(x.stbd, '°'), port: side(x.portSide, '°') }) : side(x.stbd ?? x.portSide, '°');
  };
  // A value from an input is named after it, also when it is the only one.
  const fromInput = (key, list) => () => list?.[0]?.signed ? tr('conn.of', { label: tr(key), which: sourceLabel(list[0].port) }) : tr(key);
  // 兩個以上的輸入都送舵角時，船況列與逐字稿把各輸入都列出並註明來源，不替使用者挑一路。
  // 實例：自動舵那一路整段停在同一值，只有舵角感測器那一路在動；只顯示最新一筆會在兩者之間跳。
  const rudderName = sourceNames(CV.rudder, sourceLabel);
  const rudders = [...byInstrument(CV.rudder, x => x.port + '|' + x.talker).values()]
    .sort((a, b) => (a[0].port + '|' + a[0].talker).localeCompare(b[0].port + '|' + b[0].talker, 'en', { numeric: true })).map(reports => ({ which: () => rudderName(reports[0]), value: held(reports, rudderText(reports)) }));
  /** Every one of `each` with its source and age in one value. `brief`: the strip under the player has room for the values only; its tooltip and the panel name the sources. */
  const everyOne = (each, brief = false) => (ms, words) => {
    const xs = each.map(({ which, value }) => ({ which, v: value(ms, words) })).filter(x => x.v);
    if (!xs.length) return null;
    const reports = xs.map(x => x.v[0]);
    return [reports.reduce((a, b) => (a.t > b.t ? a : b)), xs.map(({ which, v }) => agedValue(at(v[1], which()), v[0], ms, words, v[2])).join(' · '), Infinity, reports,
      ...(brief ? [xs.map(({ v }) => agedValue(v[1], v[0], ms, words, v[2])).join(' · ')] : [])];
  };
  if (rudders.length) conningRow('rudder', rudders.length < 2 ? fromInput('conn.row.rudder', CV.rudder) : () => tr('conn.row.rudder'), rudders.length < 2 ? rudders[0].value : everyOne(rudders, true));
  if (rudders.length > 1) conningRows.at(-1).each = rudders;
  /**
   * A row for every instrument that sends the same thing, in the panel; one row when no two do. The latest of two instruments
   * would jump between their values, so where there is one value for all it names every one. `same` says which reports are the same thing: the reference of a wind or a depth.
   */
  const instrumentRows = (key, label, list, value, same = () => '') => {
    const id = x => x.port + '|' + x.talker, sources = byInstrument(list, id), counted = new Map();
    for (const rows of sources.values()) for (const kind of new Set(rows.map(same))) counted.set(kind, (counted.get(kind) || 0) + 1);
    if (![...counted.values()].some(n => n > 1)) { conningRow(key, label, value(list)); return; }
    const first = [...sources.values()].map(rows => rows[0]), shared = x => first.some(y => y !== x && y.port === x.port);
    const each = first.sort((a, b) => String(a.port).localeCompare(String(b.port), 'en', { numeric: true }) || a.talker.localeCompare(b.talker))
      .map(x => ({ which: () => sourceLabel(x.port) + (shared(x) ? ' ' + x.talker : ''), value: value(sources.get(id(x))) }));
    conningRow(key, label, everyOne(each));
    conningRows.at(-1).each = each;
  };
  if (CV.order?.length) instrumentRows('order', new Set(CV.order.map(x => x.port + '|' + x.talker)).size < 2 ? fromInput('conn.row.order', CV.order) : () => tr('conn.row.order'), CV.order, list => { const text = rudderText(list); return held(list, x => at(text(x), coded('loc', x.loc))); });
  const magnetic = x => x.ref ? ' ' + x.ref : '';   // said only where it is not true north
  if (CV.steer?.length) instrumentRows('steer', () => tr('conn.row.steer'), CV.steer, list => held(list, x => [coded('mode', x.mode), x.heading != null && /^[SH]$/.test(x.mode) ? tr('conn.setHeading', { value: bearing(x.heading) + '°' + magnetic(x) }) : '',
      x.track != null && x.mode === 'T' ? tr('conn.setTrack', { value: bearing(x.track) + '°' + magnetic(x) }) : ''].filter(Boolean).join(' · '), 120));
  // 舵機泵：錄音自帶版面說明的狀態（.vee 的 $PRMS），每台一列。警報名稱照版面原文。
  const pumpText = (x) => [tr(x.run ? 'conn.pump.run' : 'conn.pump.stop'), x.toPort ? tr('conn.pump.toPort') : '', x.toStbd ? tr('conn.pump.toStbd') : '',
    x.alarms.length ? tr('conn.pump.alarms', { list: x.alarms.join(tr('conn.sep')) }) : ''].filter(Boolean).join(' · ');
  for (const [id, reports] of [...byInstrument(CV.pump, x => x.port + '|' + x.id)].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))) {
    conningRow('pump' + id, () => tr('conn.row.pump', { id: reports[0].id }), (ms) => { const x = latest(reports, ms); return x && [x, pumpText(x)]; });
  }
  // The order and the answer. On screen the value stands once when both are the same; exports always write both.
  const orderAnswer = (order, answer) => tr('conn.orderAnswer', { order, answer });
  const orderAnswerShown = (order, answer) => order === answer && order !== '—' ? tr('conn.orderAnswerSame', { value: order }) : null;
  const lever = (x) => x ? at([coded('lever', x.lever), coded('sub', x.sub)].filter(Boolean).join(tr('conn.sep')) || '—', x.place == null ? coded('loc', x.loc) : '') : '—';
  // 俥鐘：每個來源、每部主機各一列。雙軸船常是兩個來源各自報「主機 0」，不能合在一起；同一個輸入有兩座俥鐘時，再依發送端代碼分開。
  const bell = telegraphKey(CV.telegraph), telegrams = byInstrument(CV.telegraph, bell);
  const telegraphs = [...telegrams.values()].map(rows => rows[0])
    .sort((a, b) => String(a.port).localeCompare(String(b.port), 'en', { numeric: true }) || a.engine - b.engine || (a.place || '').localeCompare(b.place || ''));
  const manyPorts = new Set(telegraphs.map((x) => x.port)).size > 1;
  for (const k of telegraphs) {
    const signals = byInstrument(telegrams.get(bell(k)), x => x.order);
    const two = telegraphs.some(y => y !== k && y.port === k.port && y.engine === k.engine && y.place === k.place);
    const which = () => [manyPorts ? k.port : '', k.engine || !manyPorts && telegraphs.some(y => y.engine !== k.engine) ? tr('conn.engine', { number: k.engine }) : '', two ? k.talker : '', coded('loc', k.place)].filter(Boolean).join(tr('conn.sep'));
    conningRow('telegraph' + bell(k), () => which() ? tr('conn.row.telegraphOf', { which: which() }) : tr('conn.row.telegraph'), (ms, words) => {
      const o = latest(signals.get('O'), ms), a = latest(signals.get('A'), ms);
      if (!o && !a) return null;
      const order = agedValue(lever(o), o, ms, words, 120), answer = agedValue(lever(a), a, ms, words, 120);
      // A report can itself lack a lever position. Only a missing report gets "no record".
      const together = orderAnswerShown(order, answer);
      let shown = together;
      if (!o || !a) shown = orderAnswer(o ? order : tr('conn.noRecord'), a ? answer : tr('conn.noRecord'));
      // Receipt times only. A previous answer beside a new order can look like its reply.
      else if (a.t < o.t && order !== answer) shown = tr('conn.earlierAnswer', { order, answer });
      return [o && a ? (o.t > a.t ? o : a) : o || a, orderAnswer(order, answer), Infinity, { order: o, answer: a }, shown, together]; });
  }
  // A side thruster's pitch, or its speed where it has no pitch: negative is port, positive starboard, as in the maker's player.
  // The direction of an azimuth thruster is its angle, so there the sign stays a sign.
  const push = (x, v, digits, unit) => x.az != null ? written(v, digits) + unit : toSide(tr, v, unit, digits);
  const thrust = (x) => x ? [x.value != null ? signed(x.value, '') : '', x.pitch != null ? tr('conn.pitch', { value: push(x, x.pitch, 1, x.pitchUnit === 'D' ? '°' : '%') }) : '',
    x.rpm != null ? tr('conn.rpm', { value: (x.pitch == null ? push(x, x.rpm, 0, x.rpmUnit === 'P' ? '%' : ' rpm') : written(x.rpm, 0) + (x.rpmUnit === 'P' ? '%' : ' rpm')) }) : '',
    x.az != null ? tr('conn.azimuth', { value: deg3(x.az) }) : ''].filter(Boolean).join(' ') || '—' : '—';
  // Two thrusters can have the same number on two inputs.
  const thrusterKey = paired(CV.thruster, x => String(x.n), x => x.kind, x => x.port + '|' + x.talker), thrusterName = sourceNames(CV.thruster, sourceLabel);
  for (const [id, reports] of [...byInstrument(CV.thruster, thrusterKey)].sort((a, b) => a[1][0].n - b[1][0].n || a[0].localeCompare(b[0], 'en', { numeric: true }))) {
    const signals = byInstrument(reports, x => x.kind), label = () => tr('conn.row.thruster', { number: reports[0].n });
    conningRow('thruster' + id, () => id === String(reports[0].n) ? label() : tr('conn.of', { label: label(), which: thrusterName(reports[0]) }), (ms, words) => {
      const [o, r] = ['order', 'response'].map(kind => latest(signals.get(kind), ms)).map(x => ended(x, ms) ? null : x);
      if (!o && !r) return null;
      const order = agedValue(at(thrust(o), o && coded('loc', o.loc)), o, ms, words), answer = agedValue(thrust(r), r, ms, words);
      return [o && r ? (o.t > r.t ? o : r) : o || r, orderAnswer(order, answer), Infinity, undefined, orderAnswerShown(order, answer)]; });
  }
  // 轉速（RPM）與推進遙控指令（PRC）：每個來源、每部主機或軸各一列；只有一列且編號 0 時不另註編號。同一個輸入有兩台送同一個編號時，再依發送端代碼分開。
  const groups = (index, id) => [...index.values()].map(rows => rows[0])
    .sort((a, b) => String(a.port).localeCompare(String(b.port), 'en', { numeric: true }) || id(a).localeCompare(id(b), 'en', { numeric: true }));
  const rpmId = paired(CV.rpm, x => x.port + '|' + x.source + '|' + x.n, () => '', x => x.talker), rpmIndex = byInstrument(CV.rpm, rpmId);
  const rpmKeys = groups(rpmIndex, rpmId), rpmPorts = new Set(rpmKeys.map((x) => x.port)).size > 1;
  for (const k of rpmKeys) {
    const reports = rpmIndex.get(rpmId(k)), label = () => tr('conn.row.rpm' + k.source);
    const others = rpmKeys.filter(y => y !== k && y.port === k.port && y.source === k.source), numbered = k.n || others.some(y => y.n !== k.n), talker = others.some(y => y.n === k.n) ? k.talker : '';
    // XDR 的轉速：代號照句子，錄音自帶版面有標名稱的一併引用；從數值看得出哪個是指令時註明是推定。
    const which = () => k.source === 'I' ? sourceLabel(k.port) : k.source === 'X' ? [rpmPorts ? k.port : '', k.name ? tr('conn.layoutName', { id: k.n, name: k.name }) : k.n, k.role ? tr('conn.role.' + k.role) : '', talker].filter(Boolean).join(tr('conn.sep')) : [rpmPorts ? k.port : '', numbered ? tr(k.source === 'S' ? 'conn.shaft' : 'conn.engine', { number: k.n }) : '', talker].filter(Boolean).join(tr('conn.sep'));
    conningRow('rpm' + rpmId(k), () => which() ? tr('conn.of', { label: label(), which: which() }) : label(),
      held(reports, x => x.invalid != null ? tr('conn.invalid', { value: x.invalid }) : [x.rpm != null ? written(x.rpm) + ' rpm' : '', x.pitch != null ? tr('conn.pitch', { value: written(x.pitch) + '%' }) : ''].filter(Boolean).join(' ')));
  }
  const prcId = paired(CV.prc, x => x.port + '|' + x.n, () => '', x => x.talker), prcIndex = byInstrument(CV.prc, prcId);
  const prcKeys = groups(prcIndex, prcId), prcPorts = new Set(prcKeys.map((x) => x.port)).size > 1;
  for (const k of prcKeys) {
    const reports = prcIndex.get(prcId(k)), others = prcKeys.filter(y => y !== k && y.port === k.port), numbered = k.n || others.some(y => y.n !== k.n);
    const which = () => [prcPorts ? k.port : '', numbered ? tr('conn.engine', { number: k.n }) : '', others.some(y => y.n === k.n) ? k.talker : ''].filter(Boolean).join(tr('conn.sep'));
    conningRow('prc' + prcId(k), () => which() ? tr('conn.of', { label: tr('conn.row.prc'), which: which() }) : tr('conn.row.prc'),
      held(reports, x => at([x.lever != null ? tr('conn.lever', { value: written(x.lever, 0) + '%' }) : '',
        x.rpm != null ? tr('conn.rpm', { value: x.rpmUnit === 'P' ? written(x.rpm, 0) + '%' : written(x.rpm) + ' rpm' }) : '',
        x.pitch != null ? tr('conn.pitch', { value: written(x.pitch) + (x.pitchUnit === 'D' ? '°' : '%') }) : ''].filter(Boolean).join(' ') || '—', coded('loc', x.loc))));
  }
  if (CV.rot?.length) instrumentRows('rot', () => tr('conn.row.rot'), CV.rot, list => held(list, x => side(x.rot, tr('conn.perMinute'))));
  /** The latest report of every reference in the list, in this order, as far as its instrument still has a value. */
  const eachRef = (list, refs, text) => { const index = byInstrument(list, x => x.ref), rows = refs.filter(ref => index.has(ref)).map(ref => index.get(ref));
    return (ms, words) => {
      const all = rows.map(l => latest(l, ms)).filter(Boolean);
      return all.length ? [all.reduce((a, b) => (a.t > b.t ? a : b)), all.filter(x => !ended(x, ms)).map(x => agedValue(text(x), x, ms, words)).join(' · ') || '—', Infinity] : null;
    }; };
  if (CV.wind?.length) instrumentRows('wind', () => tr('conn.row.wind'), CV.wind, list => eachRef(list, ['R', 'T', 'N'],
    x => tr('conn.wind.' + x.ref, { angle: deg3(x.angle), speed: x.speed.toFixed(1) + ' ' + coded('unit', x.unit) })), x => x.ref);
  // 水深依基準分開：換能器下（DPT、DBT）、龍骨下（DBK）、水面下（DBS），有幾種列幾種，各自註明多久前。
  if (CV.depth?.length) instrumentRows('depth', () => tr('conn.row.depth'), CV.depth, list => eachRef(list, ['T', 'K', 'S'], x => tr('conn.depth.' + x.ref, { value: x.m.toFixed(1) })), x => x.ref);
  // 計程儀（VBW）、航程（VLW）與各儀器自己報的艏向：每個來源、每種基準各一列，不取代地圖上的船位、艏向或速度。
  function detailRows(key, reports, group, label, format) {
    for (const [id, rows] of byInstrument(reports, group)) {
      const first = rows[0];
      conningRow(key + '|' + id, () => tr('conn.of', { label: label(first), which: sourceLabel(first.port) }), held(rows, format(rows)));
    }
  }
  detailRows('instrumentHeading', CV.instrumentHeading, x => [x.port, x.talker, x.type, x.ref].join('|'),
    x => tr('conn.instrumentHeading', { source: x.talker + x.type }), () => x => bearing(x.heading) + '° ' + x.ref);
  // 同一個輸入有兩台時才在名稱後加發送端代碼。
  const logName = (list, key) => x => tr(key) + (list.some(y => y.port === x.port && y.talker !== x.talker) ? ' ' + x.talker : '');
  // 對水、對地各自列出這台儀器送過的項目：縱向寫前進或後退，橫移寫左或右；當下無效的寫「—」。
  const speedParts = [v => +v.toFixed(1) ? tr(v < 0 ? 'conn.speed.astern' : 'conn.speed.ahead', { value: Math.abs(v).toFixed(1) }) : '0.0',
    v => tr('conn.speed.sideways', { value: side(v, '') }), v => tr('conn.speed.stern', { value: side(v, '') })];
  detailRows('speedLog', CV.speedLog, x => [x.port, x.talker].join('|'), logName(CV.speedLog, 'conn.row.speedLog'), rows => {
    const sent = ['water', 'ground'].map(basis => ({ basis, parts: [0, 1, 2].filter(i => rows.some(x => x[basis][i] != null)) })).filter(x => x.parts.length);
    return x => sent.map(({ basis, parts }) => tr('conn.speed.' + basis, { list: x[basis].some(v => v != null)
      ? parts.map(i => i || x[basis][0] != null ? speedParts[i](x[basis][i]) : '—').join(tr('conn.sep')) : '—' })).join(' · ');
  });
  detailRows('distanceLog', CV.distanceLog, x => [x.port, x.talker].join('|'), logName(CV.distanceLog, 'conn.row.distanceLog'),
    () => x => tr('conn.distanceLog', { water: x.water, waterReset: x.waterReset, ground: x.ground, groundReset: x.groundReset }));
  // 最近一筆的數值與「幾秒前」（超過該列的期限才註明）；沒有資料回 null。
  const conningValue = (row, ms, words = inSeconds) => {
    const v = row.value(ms, words);
    if (!v) return null;
    const age = ended(v[0], ms) ? 0 : ms - v[0].t;
    return { report: v[3] || v[0], text: v[1], shown: v[4] || v[1], together: v[5], age: Math.round(age / 1000) > (v[2] || 10) ? words(age, tr) : '' };
  };
  // 兩個來源同時送同一種資料時，面板各列一列。
  const panelRows = conningRows.flatMap(row => row.each ? row.each.map(({ which, value }) => ({ ...row, label: () => tr('conn.of', { label: row.label(), which: which() }), value })) : [row]);
  return { rows: conningRows, panelRows, value: conningValue, coded, pumpText };
}
/**
 * Builds the conning rows; tick(t) shows the latest report at or before t.
 * @param {VDRViewContext & { nav?: any }} deps `nav`: merged navigation data (nmea.js navSeries)
 */
function create(deps) {
  const { $, tr, esc, html, sourceLabel, S, queryMs, tNow, nav } = deps;
  const CV = S.conning?.values || {}, { rows: conningRows, panelRows, value: conningValue, coded, pumpText } = rowsOf(CV, deps);
  function conningHTML(ms) {
    return panelRows.map((row) => {
      const v = conningValue(row, ms, ago), bell = row.key.startsWith('telegraph');
      const value = v ? esc(v.shown) + (v.age ? ' <span class="note">' + esc(v.age) + '</span>' : '') : bell ? esc(tr('conn.noRecord')) : '—';
      return '<div class="row"' + (bell ? ' data-k="' + esc(row.key) + '"' : '') + '><div class="k">' + esc(row.label()) + '</div><div>' + value + '</div></div>';
    }).join('');
  }
  // 圖示（view_gauges.js）和文字列同一筆資料；面板打開時才畫。
  const gauges = VDRGauges.create({ values: CV, tr, esc, sourceLabel, lastT, rowLabel: key => conningRows.find(r => r.key === key)?.label() ?? key });
  let conningLast = '';
  const pictures = [{ id: 'conningGauges', draw: gauges.main, last: '' }, { id: 'conningRudder', draw: gauges.rudder, last: '' }];
  function conningTick(t) {
    if (!conningRows.length || !panel.open) return;   // opening the panel draws the current moment
    const h = conningHTML(queryMs(t));
    if (h !== conningLast) { conningLast = h; html('conningList', () => conningHTML(queryMs(tNow()))); }
    for (const p of pictures) {
      const now = p.draw(queryMs(t));
      if (now !== p.last) { p.last = now; html(p.id, () => p.draw(queryMs(tNow()))); }
    }
  }
  const panel = $('conningDetails');
  // A sudden loss of speed and an own condition can be looked for with the speed alone (view_moves.js).
  panel.hidden = !conningRows.length && !nav?.series.some(x => x.sog != null || x.stw != null);
  panel.ontoggle = () => conningTick(tNow());
  return { tick: conningTick, rows: conningRows, value: conningValue, coded, pumpText };
}
return { create, rowsOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = VDRConningView;
