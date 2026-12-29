// @ts-check
// 資料流清單與本聲道資料狀況：每個來源收到什麼、本工具用了哪些（沒解讀的也列出）、時鐘核對、VDR 機型與軟體版本、缺段與異常檔。
// Stream list (what each source sent and what the tool used, clock checks, VDR versions) and the data status of the selected channel.
const VDRStreamsView = (() => {
'use strict';
/**
 * Returns renderStreams() and renderDataStatus(), and versionInfo() for the export receipt.
 * @param {VDRViewContext & { nav: any, sel: any, codecName: (codec: string) => string, fmtDur: (s: number) => string, fmtOffset: (s: number) => string,
 *   clockRest: (u: any, s: number) => number, CLOCK_WARN_S: number, named: (name: string) => string, inputConf: (port: any) => any,
 *   screenFrameInfo: Map<string, { first: any, count: number }>, checkSummary: (c: any) => string, checkItem: (i: any) => string }} deps
 */
function create(deps) {
  const { $, tr, esc, html, errorText, fileError, firstFiles, infoNote, fmtDT, fmtClock, sourceLabel, screenLabel, confText, chLabel, S, CHS, W0, W1, timeAt, ofs, reveal, nav, seekReport, reviewStart, reviewEnd,
    sel, codecName, fmtDur, fmtOffset, clockRest, CLOCK_WARN_S, named, inputConf, screenFrameInfo, checkSummary, checkItem } = deps;
  // A time within the period is a button that goes there.
  const jumpTime = (/** @type {number} */ at) => at >= reviewStart() && at < reviewEnd()
    ? '<button type="button" class="etime" data-jump="' + at + '">' + esc(fmtDT(at).slice(11, 19)) + '</button>' : esc(fmtDT(at).slice(0, 19));
  // Positions of the other devices against the one in use, with the time of the greatest difference.
  const positionLines = () => {
    if (!nav.positions?.length) return '';
    const name = (/** @type {any} */ d) => sourceLabel(d.port) + ' ' + d.tag, m = (/** @type {number} */ v) => v.toFixed(v < 9.95 ? 1 : 0);
    return '<h3>' + esc(tr('streams.positions')) + '</h3><ul>' + nav.positions.map((/** @type {any} */ p) => '<li>'
      + esc(tr('streams.positionLine', { other: name(p), main: name(p.main), median: m(p.median), high: m(p.high), max: m(p.max), count: p.n })) + ' '
      + jumpTime(p.at) + '</li>').join('') + '</ul>';
  };
  // ---- 岸台時間：AIS 岸台廣播自己的 UTC（第 4 型），是船外的時間。不是直接取得 UTC 的岸台只列出，不作參考。----
  // 岸台參考是清單的第一座直接取得 UTC 的岸台（ais.js 已排好）。岸台的日期也可能早 1024 週，和 GPS 句子一樣扣除後再比。
  const shoreRef = () => S.streams?.shoreTimes?.find((/** @type {any} */ u) => u.direct);
  const shoreRest = () => { const u = shoreRef(); return u ? clockRest(u, u.median_s) : null; };
  // GPS 句子差很多，岸台卻差不多：不準的是那個 GPS 來源，不是 VDR 時鐘（實例：一份 NVR-9000 匯出的 GPS 句子晚了 8 秒，岸台只差 1 秒）。
  const shoreAgrees = (/** @type {number} */ rest) => { const shore = shoreRest(); return shore != null && Math.abs(shore) <= CLOCK_WARN_S && Math.abs(rest) > CLOCK_WARN_S; };
  const shoreLines = () => {
    const list = S.streams?.shoreTimes || [];
    if (!list.length) return '';
    return '<h3>' + esc(tr('streams.shore')) + '</h3><table class="streams"><thead><tr><th>' + [tr('map.station.base'), tr('streams.shoreDiff'), tr('streams.shoreMiddle'), tr('streams.shoreCount'), tr('streams.shoreSync')].map(esc).join('</th><th>')
      + '</th></tr></thead><tbody>' + list.slice(0, 100).map((/** @type {any} */ u) => '<tr' + (u.direct ? '' : ' class="note"') + '><td>' + esc(u.mmsi) + '</td><td>'
        + (u.direct && Math.abs(clockRest(u, u.median_s)) > CLOCK_WARN_S ? '<span class="warn">' + esc(fmtOffset(clockRest(u, u.median_s))) + '</span>' : esc(fmtOffset(clockRest(u, u.median_s))))
        + (u.rollover_weeks ? '<small class="note">' + esc(tr('streams.clockRolloverShort', { weeks: u.rollover_weeks })) + '</small>' : '') + '</td><td>'
        + esc(tr('streams.shoreRange', { low: fmtOffset(clockRest(u, u.p05_s)), high: fmtOffset(clockRest(u, u.p95_s)) })) + '</td><td>' + u.n + '</td><td>' + esc(tr(u.direct ? 'streams.shoreDirect' : 'streams.shoreIndirect')) + '</td></tr>').join('') + '</tbody></table>';
  };
  $('streamList').onclick = (/** @type {any} */ e) => { const b = e.target.closest('[data-jump]'); if (b) seekReport(+b.dataset.jump); };
  // ---- VDR 機型與軟體版本：JCY-1900 設定檔的各單元軟體日期、JRC 設備自己送出的 $PJRCL 版本句（序號不取）、FURUNO 第一個區塊的版本檔。
  const versionLines = () => {
    const conf = S.streams?.config, out = [];
    if (S.cls.vee && conf?.veeVersions) out.push(tr('streams.veeVersions', conf.veeVersions));
    if (S.cls.furuno) { if (conf?.versions?.length) out.push(tr('streams.furunoVersions', { list: conf.versions.map((v) => v.name + ' ' + v.value).join(tr('conn.sep')) })); return out; }
    if (S.jrcConfig) out.push(S.jrcConfig.software?.length ? tr('streams.jrcSoftware', { model: S.jrcConfig.model, list: S.jrcConfig.software.map((s) => s.unit + ' ' + new Date(s.date).toISOString().slice(0, 10)).join(tr('conn.sep')) })
      : tr('streams.vdrModel', { model: S.jrcConfig.model }));
    for (const v of S.streams?.versions || []) out.push(tr('streams.versionSentence', { source: sourceLabel(v.port), name: named(v.port != null && inputConf(v.port) ? confText(inputConf(v.port)) : ''), model: v.model, versions: v.versions.join(tr('sep.slash')) }));
    return out;
  };
  const versionInfo = () => {
    const conf = S.streams?.config;
    if (S.cls.furuno) return conf?.versions?.length ? { furuno: conf.versions, note: 'Parameters of the vdr_version and vlc*_version members of the first block, as recorded.' } : null;
    if (!S.jrcConfig?.software?.length && !S.streams?.versions?.length) return null;
    return { model: S.jrcConfig?.model ?? null, software_dates: (S.jrcConfig?.software || []).map((s) => ({ unit: s.unit, date: new Date(s.date).toISOString().slice(0, 10) })),
      version_sentences: S.streams?.versions || [],
      note: 'software_dates: SoftDate.<unit> entries of vdr_system_dynamic.conf in init/vdrinfo.dat (settings at export; nothing else in that file is read). version_sentences: model and the two version fields of $PJRCL,VR,1 sentences sent by JRC equipment on that port; the last field (a serial number) is never read out.' };
  };
  // ---- 本聲道資料狀況（缺漏／重疊／異常檔）----
  // ---- 資料流清單：每個資料來源收到什麼、本工具用了哪些；沒解讀的也列出來，不讓人以為不存在 ----
  // 時鐘核對的提醒。句內時間是定位時刻，通常一秒內送到 VDR：
  // 差超過 CLOCK_WARN_S 秒時，同來源另有一種句子沒差那麼多＝兩種句子互相矛盾（實例：同一 GP 來源 GGA 與 ZDA 恰差 30 秒）；
  // 都差那麼多＝先確認 VDR 時鐘。差值中途跳動的另外列出時間。
  function clockWarnings(o) {
    const rest = (u) => clockRest(u, u.median_s), source = sourceLabel(o.port);
    const off = o.utc.filter((u) => Math.abs(rest(u)) > CLOCK_WARN_S), fine = o.utc.find((u) => Math.abs(rest(u)) <= CLOCK_WARN_S);
    const p = (key, v) => '<p class="warn">' + esc(tr(key, { source, ...v })) + '</p>';
    return o.utc.filter((u) => u.rollover_weeks).map((u) => p('streams.clockRollover', { type: u.type, weeks: u.rollover_weeks, offset: fmtOffset(rest(u)) })).join('')
      + (fine ? off.map((u) => p('streams.clockSplit', { type: u.type, offset: fmtOffset(rest(u)), other: fine.type, otherOffset: fmtOffset(rest(fine)) })).join('')
      : off.length ? p(shoreAgrees(rest(off[0])) ? 'streams.clockShore' : 'streams.clockWarn', { type: off[0].type, offset: fmtOffset(rest(off[0])), shore: fmtOffset(shoreRest() ?? 0) }) : '')
      + o.utc.filter((u) => u.steps.length).map((u) => p('streams.clockStep', { type: u.type, count: u.steps.length,
        list: u.steps.slice(0, 5).map((x) => fmtDT(x.t).slice(0, 19) + ' ' + fmtOffset(x.delta_s)).join(tr('conn.sep')) + (u.steps.length > 5 ? ' …' : '') })).join('');
  }
  function renderStreams() {
    const st = S.streams, fu = S.cls.furuno, conf = st?.config;
    if (!st || !$('streamList')) return;
    // 錄音時間校正面板：列出 GPS 句子的參考值（RMC、ZDA 優先，再看句數），不自動套用。
    const order = ['RMC', 'ZDA', 'GNS', 'GGA', 'GLL'];
    const ref = st.nmea.flatMap((o) => o.utc.map((u) => ({ port: o.port, ...u })))
      .sort((a, b) => (a.rollover_weeks ? 1 : 0) - (b.rollover_weeks ? 1 : 0) || order.indexOf(a.type) - order.indexOf(b.type) || b.n - a.n)[0];
    const shore = shoreRef(), rest = ref && clockRest(ref, ref.median_s);
    $('tcgps').hidden = !ref && !shore;
    html('tcgps', () => [shore ? tr('streams.shoreRef', { mmsi: shore.mmsi, offset: fmtOffset(shoreRest()), count: shore.n })
      + (shore.rollover_weeks ? tr('streams.gpsRefRollover', { weeks: shore.rollover_weeks }) : '') : '',
      ref ? tr('streams.gpsRef', { source: sourceLabel(ref.port), type: ref.type, offset: fmtOffset(rest), count: ref.n })
      + (ref.rollover_weeks ? tr('streams.gpsRefRollover', { weeks: ref.rollover_weeks }) : '')
      + (st.nmea.some((o) => o.utc.some((u) => u.steps.length)) ? tr('streams.gpsRefSteps') : '') : ''].filter(Boolean).map((x) => '<div>' + esc(x) + '</div>').join('')
      + (ref && shoreAgrees(rest) ? '<div class="warn">' + esc(tr('streams.clockShore', { source: sourceLabel(ref.port), type: ref.type, offset: fmtOffset(rest), shore: fmtOffset(shoreRest()) })) + '</div>' : ''));
    html('streamList', () => {
      const range = (a, b) => { const x = fmtDT(a).slice(0, 19), y = fmtDT(b).slice(0, 19); return x.slice(0, 10) === y.slice(0, 10) ? x + '–' + y.slice(11) : x + '–' + y; };
      const configured = new Map((conf?.nmea || []).map(c => [c.key, c])), seen = new Set(st.nmea.map(o => String(o.port)));
      const limit = 500;
      const limitNote = n => n <= limit ? '' : '<p class="note">' + esc(tr('streams.firstItems', { limit, total: n })) + '</p>';
      // One input may carry several talker variants of the same formatter.
      // Keep the compact row, but make the infrequent types visible too.
      const typeList = (types) => {
        const items = types.slice(0, limit).map(([t, n]) => esc(t) + ' ' + n);
        return items.slice(0, 10).join(' · ') + (items.length > 10
          ? '<details><summary>' + esc(tr('streams.moreTypes', { count: items.length - 10 })) + '</summary>'
            + items.slice(10).join(' · ') + limitNote(types.length) + '</details>' : '');
      };
      const rows = st.nmea.map(o => {
        const c = configured.get(String(o.port)), types = typeList(o.types);
        // Counted one by one: VLW, used only in the form the conning panel reads, the steering sentences and contacts that the layout explains, and XDR with an engine speed or telegraph step.
        const raw = S.cls.vee ? o.types.reduce((n, [t, count]) => n + (VDR.sentenceUses(t).length ? 0 : count), 0) - (o.distance_logs || 0) - (o.layout_steering || 0) - (o.engine_reports || 0) - (S.inputs?.layout ? S.inputs.ports.get(o.port) || 0 : 0) - ((S.inputs?.named ? S.inputs : S.inputs?.switches)?.ports.get(o.port) || 0) : 0;
        const uses = o.uses.length ? o.uses.map(u => tr(u === 'datum' && o.datum?.wgs84 ? 'streams.use.datumWgs84' : 'streams.use.' + u)).join(tr('sep.list')) : tr('streams.use.none');
        return '<tr><td>' + esc(sourceLabel(o.port)) + '</td><td>' + (c ? esc(confText(c)) : fu && conf ? '<span class="warn">' + esc(tr('streams.notConfigured')) + '</span>' : '') + '</td>'
          + '<td>' + types + (o.unrecognized ? ' · <span class="note">' + esc(tr('streams.unrecognized', { count: o.unrecognized })) + '</span>' : '') + (o.bad_checksum ? ' · <span class="warn">' + esc(tr('streams.badChecksum', { count: o.bad_checksum })) + '</span>' : '') + '</td>'
          + '<td>' + esc(range(o.first, o.last)) + o.utc.map((u) => '<br><small class="note">' + esc(tr('streams.clock', { type: u.type, offset: fmtOffset(clockRest(u, u.median_s)),
            low: fmtOffset(clockRest(u, u.p05_s)), high: fmtOffset(clockRest(u, u.p95_s)), count: u.n }) + (u.rollover_weeks ? tr('streams.clockRolloverShort', { weeks: u.rollover_weeks }) : '') + (u.resolution_s ? tr('streams.clockWholeSecond') : '') + (u.steps.length ? ' · ' + tr('streams.clockStepCount', { count: u.steps.length }) : '')) + '</small>').join('') + '</td><td' + (o.uses.length ? ' class="ok"' : ' class="note"') + '>' + esc(uses)
          + (raw ? '<br><small class="note">' + esc(tr('streams.rawOnly', { count: raw })) + '</small>' : '') + '</td></tr>';
      });
      for (const c of conf?.nmea || []) if (!seen.has(c.key)) rows.push('<tr><td>' + esc(sourceLabel(c.port ?? c.key)) + '</td><td>' + esc(confText(c)) + '</td><td colspan="3" class="note">' + esc(tr('streams.noData')) + '</td></tr>');
      // 船位大地基準不是 WGS84 或有偏移量時，地圖上的船位可能偏移，列出來提醒。
      const datumWarn = st.nmea.filter(o => o.datum && !o.datum.wgs84).map(o => '<p class="warn">' + esc(tr('streams.datumWarn', { source: sourceLabel(o.port),
        datum: [...new Set([...o.datum.local, ...o.datum.reference])].filter(Boolean).join(tr('sep.slash')) || '?', offset: o.datum.offset ? tr('streams.datumOffset') : '' })) + '</p>').join('')
        + st.nmea.map(clockWarnings).join('');
      const count = (items) => { const by = new Map(); for (const i of items) by.set(i.category || '—', (by.get(i.category || '—') || 0) + 1); return [...by].map(([k, n]) => esc(k) + ' ' + n).join(tr('sep.list')); };
      const list = (items, line) => items.length ? '<details><summary class="note">' + esc(tr('streams.showItems', { count: items.length })) + '</summary><ul>' + items.slice(0, 500).map(i => '<li>' + line(i) + '</li>').join('') + '</ul></details>' : '';
      // Contacts and analog inputs named in the settings (FURUNO, HLD-B); an analog input without a scale has only its raw reading.
      const inputLists = () => '<h3>' + esc(tr('streams.digital', { count: conf.digital.length })) + '</h3><p>' + (conf.digital.length ? (fu ? count(conf.digital) + ' ' : '') + '<span class="note">' + esc(tr('streams.digitalNote')) + '</span>' : '') + '</p>'
        + list(conf.digital, i => esc([i.id, i.name, i.category, i.input].filter(Boolean).join('｜')))
        + '<h3>' + esc(tr('streams.analog', { count: conf.analog.length })) + '</h3>'
        + list(conf.analog, i => esc([i.id, i.name, i.category, i.unit, i.input, i.scale ? '' : tr('digital.noScale')].filter(Boolean).join('｜')));
      const members = fu ? Object.entries(fu.members || {}).sort((a, b) => a[0].localeCompare(b[0])) : [];
      const ex = S.extras, radarErrors = ex ? ex.errors.filter(e => e.kind === 'radar') : [], sc = S.screens;
      const screenUnits = sc ? [...screenFrameInfo].sort((a, b) => a[0].localeCompare(b[0])) : [];
      const usedMember = (n) => /^audio\d+$/.test(n) ? (Object.values(S.cls.channelInfo || {}).some(c => c.member === n) ? 'audio' : 'inactive') : n === 'serial' ? 'serial' : n === 'configure' ? 'configure'
        : /^radar\d+(?:_\d+)?$/.test(n) && ex?.radar.some(f => f.member === n) ? 'radar' : n === 'sporadic' && ex?.sporadicRead ? 'sporadic'
        : n === 'alarmblock' && ex?.alarms.length ? 'alarms' : /^v(?:dr|lc\w*)_version$/.test(n) ? 'version'
        : /^attachedinfo\d+$/.test(n) ? chartsMember(+n.slice(12)) : null;
      const chartsMember = (n) => { const read = ex?.charts.filter(c => c.input === n) || [];
        return !read.length ? null : read.some(c => c.charts.length) ? 'charts' : 'chartsNone'; };
      // The charts in use on each ECDIS (FURUNO), one row for each change, by the time the VDR received them. An ECDIS whose screen is not recorded has them too.
      // More is read than the period (app.js), so of the changes outside it only the last one before is told: the charts in use as the period begins.
      const chartLines = () => {
        const by = new Map();
        for (const c of [...ex?.charts || []].sort((a, b) => a.time - b.time)) {
          const rows = by.get(c.input) || [], text = VDRViewUtil.chartText(c.charts, tr);
          if (rows.at(-1)?.text !== text) rows.push({ time: c.time, text });
          by.set(c.input, rows);
        }
        const from = reviewStart(), to = reviewEnd(), told = (rows) => rows.filter((r, i) => r.time < to && (rows[i + 1]?.time ?? Infinity) > from);
        const lines = [...by].map(([n, rows]) => [n, told(rows)]).filter(([, rows]) => rows.some(r => r.text)).sort((a, b) => a[0] - b[0]).map(([n, rows]) => {
          const input = conf?.screens?.find(i => i.id === n + 1), recorded = members.some(([m]) => /^radar\d+_(\d+)$/.exec(m)?.[1] === String(n));
          return '<p>' + esc([input?.name, input?.equipment].filter(Boolean).join(' ') || 'attachedinfo' + n) + (recorded ? '' : ' <span class="note">' + esc(tr('streams.chartsNoScreen')) + '</span>') + '</p>'
            + list(rows, r => jumpTime(r.time) + ' ' + esc(r.text || '—'));
        });
        return lines.length ? '<h3>' + esc(tr('streams.charts')) + '</h3>' + lines.join('') : '';
      };
      const other = new Map(), vu = S.cls.vee?.unread, { sizeText } = VDRViewUtil;
      const layout = S.cls.vee?.structure, diagnostics = S.veeDiagnostics || [];
      const displays = S.screens?.veeText || [];
      const tail = layout?.trailer;
      const policy = tail && conf?.explorer?.checksums;
      const configuredChannels = (type, items) => (items || []).map(c =>
        '<li>' + esc([type + ' ' + c.controller + '/' + c.input, confText(c)].filter(Boolean).join(' · ')) + '</li>').join('');
      const logCount = key => (S.logSources || []).reduce((sum, f) => sum + (f[key] || 0), 0);
      const restored = vu && logCount('restored_mwv_starts');
      const extra = vu && logCount('verified_extra_checksums');
      const skipped = vu && logCount('skipped_lines'), incomplete = vu && logCount('incomplete_tail_bytes');
      for (const path of S.cls.skipped || []) { const parts = String(path).split(/[\\/]/), k = parts.length >= 3 && /^\d{8,16}$/.test(parts[parts.length - 2]) ? parts[parts.length - 3] : (parts[parts.length - 2] || '.'); other.set(k, (other.get(k) || 0) + 1); }
      const scope = infoNote(tr('streams.scope', { range: range(st.scope[0], st.scope[1]), files: st.blocks }));
      return ''
        + '<h3>' + esc(tr('streams.audio', { count: Object.keys(CHS).length })) + '</h3><p>' + Object.keys(CHS).map(k => esc(chLabel(k, CHS[k].rate, true))).join(tr('sep.list')) + '</p>'
        + '<h3>' + esc(tr('streams.nmea')) + '</h3>' + (rows.length ? '<table class="streams"><thead><tr><th>' + [tr('streams.col.source'), tr('streams.col.config'), tr('streams.col.sentences'), tr('streams.col.time'), tr('streams.col.use')].map(esc).join('</th><th>') + '</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>' + datumWarn : '<p class="note">' + esc(tr('streams.noNmea')) + '</p>')
        + shoreLines()
        + positionLines()
        + (st.aisCoverage?.raw ? '<details><summary>' + esc(tr('streams.aisRaw', st.aisCoverage)) + '</summary><p>'
          + esc(Object.entries(st.aisCoverage.rawTypes).map(([type, n]) => type + ' × ' + n).join(' · ')) + '</p></details>' : '')
        + (!fu && st.configError ? '<p class="warn">' + esc(tr('streams.configError', { message: errorText(st.configError) })) + '</p>' : !fu && S.jrcConfig ? '<p class="note">' + esc(tr('streams.jrcConfig', { path: S.jrcConfig.path })) + '</p>' : '')
        + (S.cls.hldb?.config?.lines.length ? '<p class="note">' + esc(tr('streams.hldbLines', { list: S.cls.hldb.config.lines.map((l) => 'Line' + l.line + ' ' + l.name).join(tr('conn.sep')) })) + '</p>' : '')
        + (S.cls.itu?.config?.audio.length ? '<p class="note">' + esc(tr('streams.ituAudio', { list: Object.keys(CHS).map((ch) => ch + ' ← '
          + (S.cls.itu.config.audio.filter((a) => a.channel === +ch.slice(1)).map((a) => 'MIC ' + a.input + (a.position ? ' ' + a.position : '') + (a.enabled ? '' : ' ' + tr('streams.ituOff'))).join(tr('conn.sep')) || '—')).join(tr('jrccheck.sep')) })) + '</p>' : '')
        + (S.cls.dm100?.config?.audio.length ? '<p class="note">' + esc(tr('streams.dm100Audio', { channels: Object.keys(CHS).length,
          list: S.cls.dm100.config.audio.map((a) => (a.type ? a.type + ' ' + a.input : tr('streams.dm100Input', { input: a.input })) + (a.position ? ' ' + a.position : '')
            + (a.channel != null ? tr('streams.dm100Channel', { channel: a.channel }) : '') + (a.enabled === false ? ' ' + tr('channel.off') : '')).join(tr('conn.sep')) }))
          + (S.cls.dm100.config.audio.some((a) => a.channel != null) ? esc(tr('streams.dm100ChannelNote')) : '') + '</p>' : '')
        + (versionLines().length ? '<h3>' + esc(tr('streams.versions')) + '</h3><ul>' + versionLines().map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '')
        + (!fu && S.jrcChecks ? '<h3>' + esc(tr('streams.jrcChecks', { count: S.jrcChecks.items.length })) + '</h3>'
          + (S.jrcChecks.items.length ? '<ul>' + [...S.jrcChecks.items].reverse().map((c) => '<li>' + esc(tr('jrccheck.line', { time: fmtDT(c.t).slice(0, 19), summary: checkSummary(c) || '—' }))
            + (c.items.length ? '<details><summary class="note">' + esc(tr('streams.showItems', { count: c.items.length })) + '</summary><p>' + esc(c.items.map(checkItem).join(tr('jrccheck.sep'))) + '</p></details>' : '') + '</li>').join('') + '</ul>'
            + '<p class="note">' + esc(tr('streams.jrcChecksNote')) + '</p>' : '')
          + S.jrcChecks.errors.map((e) => '<p class="warn">' + esc(tr('streams.jrcChecksError', { message: errorText(e.error) })) + '</p>').join('') : '')
        + (!fu && S.jrcEvents ? (S.jrcEvents.files.length ? '<p class="note">' + esc(tr('streams.jrcEvents', { files: S.jrcEvents.files.length, records: S.jrcEvents.records, rows: S.jrcEvents.rows.length }) + (S.jrcEvents.other ? tr('streams.jrcEventsOther', { count: S.jrcEvents.other }) : '')) + '</p>' : '')
          + S.jrcEvents.errors.map((e) => '<p class="warn">' + esc(tr('streams.jrcEventsError', { message: errorText(e.error) })) + '</p>').join('') : '')
        + (S.cls.hldb && conf?.digital?.length + conf?.analog?.length ? inputLists() : '')
        + (fu ? (st.configError ? '<p class="warn">' + esc(tr('streams.configError', { message: errorText(st.configError) })) + '</p>' : conf ? (
          inputLists() + '<h3>' + esc(tr('streams.image', { count: conf.image.length })) + '</h3><p>' + (conf.image.length ? esc(conf.image.map(i => i.name).join(tr('sep.list'))) + ' <span class="note">' + esc(tr('streams.imageNote')) + '</span>' : '') + '</p>'
          ) : '')
          + chartLines()
          + '<h3>' + esc(tr('streams.members')) + '</h3><ul>' + members.map(([n, k]) => { const u = usedMember(n); return '<li>' + esc(n) + tr('sep.colon') + esc(tr('streams.memberBlocks', { count: k })) + ' <span class="' + (u && u !== 'inactive' ? 'ok' : 'note') + '">' + esc(tr('streams.member.' + (u || 'notRead'))) + '</span></li>'; }).join('') + '</ul>'
          + (ex.serialSkipped ? '<p class="warn">' + esc(tr('streams.serialSkipped', { count: ex.serialSkipped })) + '</p>' : '')
          + (radarErrors.length ? '<p class="warn">' + esc(tr('streams.radarErrors', { count: radarErrors.length, message: errorText(radarErrors[0].error) })) + '</p>' : '')
          + (ex?.unverified ? '<p class="warn">' + esc(tr('streams.unverified', { count: ex.unverified })) + '</p>' : '')
          : '')
        + (sc ? '<h3>' + esc(tr('streams.screens', { count: screenUnits.length })) + '</h3><p>' + screenUnits.map(([member, { first, count }]) => esc(tr('streams.screenUnit',
            { label: screenLabel(first), source: [member, first.source].filter(Boolean).join(tr('conn.sep')), count }))).join(tr('sep.list')) + '</p>'
          + (sc.reused ? '<p class="note">' + esc(tr('streams.screensReused', { count: sc.reused, total: sc.files })) + '</p>' : '')
          + (sc.errors.length ? '<p class="warn">' + esc(tr('streams.radarErrors', { count: sc.errors.length, message: errorText(sc.errors[0].error) })) + '</p>' : '') : '')
        + (layout ? '<p>' + esc(tr('veeDirectory', layout)) + '</p>' : '')
        + (layout?.invalid_directories || layout?.crc_failed ? '<p class="warn">' + esc(tr('veeIntegrity', layout)) + '</p>' : '')
        + (tail ? '<p class="' + (tail.crc_failed || tail.disagreements || tail.errors ? 'warn' : 'note') + '">' + esc(tr('veeTable', tail)) + '</p>' : '')
        + (tail && conf?.errors ? '<p class="warn">' + esc(tr('streams.veeConfigErrors', { count: conf.errors })) + '</p>' : '')
        + (tail && (conf?.audio?.length || conf?.image?.length) ? '<details><summary>' + esc(tr('streams.veeConfig')) + '</summary><ul>'
          + configuredChannels('AUD', conf.audio) + configuredChannels('IMG', conf.image) + '</ul></details>' : '')
        + (tail && conf?.explorer ? '<p class="note">' + esc(tr('streams.veeExplorer', conf.explorer)) + '</p>' : '')
        + (st.steering?.order && st.nmea.some(o => o.layout_steering && o.port === st.steering.order.port) ? '<p class="note">' + esc(tr('streams.veeOrder', {
            source: sourceLabel(st.steering.order.port), points: st.steering.order.scale.map(([raw, deg]) => raw + ' = ' + deg + '°').join(tr('conn.sep')) })) + '</p>' : '')
        + (st.steering?.registers || []).map(x => '<p class="note">' + esc(tr(x.kind === 'order' ? 'streams.veeOrder' : 'streams.veeRudder', { source: sourceLabel(x.port) + ' ' + tr('streams.veeRegister', { number: x.register }),
            points: x.scale.map(([raw, deg]) => raw + ' = ' + deg + '°').join(tr('conn.sep')) })) + '</p>').join('')
        + (S.conning?.values.pump?.length ? '<p class="note">' + esc(tr('streams.veePumps', { list: st.steering.pumps.map(p => p.id).join(tr('conn.sep')) })) + '</p>' : '')
        + (S.inputs?.layout ? '<p class="note">' + esc(tr('streams.veeContacts', { count: S.inputs.timeline.size })) + '</p>' : '')
        + (policy ? '<details><summary>' + esc(tr('streams.veePolicy', policy)) + '</summary><ul>'
          + policy.inputs.map(p => '<li>' + esc('Serial.Channel=' + p.input + ' · true=' + p.enabled + ' · false=' + p.disabled)
            + '</li>').join('') + '</ul></details>' : '')
        + (restored ? '<p class="note">' + esc(tr('streams.veeWind', { count: restored })) + '</p>' : '')
        + (extra ? '<p class="note">' + esc(tr('streams.veeExtra', { count: extra })) + '</p>' : '')
        + (skipped || incomplete ? '<p class="note">' + esc(tr('streams.veePartial', { skipped, incomplete })) + '</p>' : '')
        + (diagnostics.length ? '<details><summary>' + esc(tr('streams.veeDiagnostics', { count: diagnostics.length })) + '</summary><ul>'
          + diagnostics.slice(0, limit).map(d => '<li>' + esc(fmtDT(d.t) + ' · ' + d.text) + '</li>').join('') + '</ul>' + limitNote(diagnostics.length) + '</details>' : '')
        + (displays.length ? '<details><summary>' + esc(tr('streams.veeDisplays', { count: displays.length })) + '</summary>'
          + '<p class="note">' + esc(tr('streams.veeTags')) + '</p>'
          + displays.slice(0, limit).map(r => '<details><summary>' + esc([r.unit, r.source, fmtDT(r.at)].filter(Boolean).join(' · '))
            + '</summary><ul>' + Object.entries({ ...r.ndp, ...r.details }).map(([k, v]) =>
              '<li><code>' + esc(k) + '</code> = ' + esc(v) + '</li>').join('') + '</ul></details>').join('') + limitNote(displays.length) + '</details>' : '')
        + (vu ? '<h3>' + esc(tr(layout ? 'streams.veeCoverage' : 'streams.veeUnread')) + '</h3><p' + (vu.unrecognized ? ' class="warn"' : '') + '>' + esc(tr(layout ? 'streams.veeCoverageLine' : 'streams.veeUnreadLine', { known: sizeText(vu.period_head_rest_and_known_blocks),
            padding: sizeText(vu.padding), outside: sizeText(vu.outside_periods), unrecognized: sizeText(vu.unrecognized), places: vu.unrecognized_places,
            read: sizeText(vu.read), share: (100 * vu.read / S.cls.vee.bytes).toFixed(1) + '%' })) + '</p>' : '')
        + (other.size ? '<h3>' + esc(tr('streams.otherFiles')) + '</h3><p>' + [...other].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => esc(tr('streams.otherFolder', { folder: k, count: n }))).join(tr('sep.list')) + '</p>'
          + (!fu && (other.has('event') || other.has('test')) ? '<p class="note">' + esc(tr('streams.otherJrc')) + '</p>' : '') : '') + scope;
    });
  }
  function renderDataStatus() {
    const c = CHS[sel.value], q = c.qa, box = $('datast'), internal = q.internal_gaps || q.gaps, unread = S.unreadWithin(W0, W1, ofs());
    // A few milliseconds at either end are the rounding of the chosen range, not a gap.
    const edges = Math.max(q.start_gap_s || 0, q.end_gap_s || 0) >= 0.1 ? tr('edgeGaps', { start: fmtDur(q.start_gap_s || 0), end: fmtDur(q.end_gap_s || 0) }) : '';
    const alert = $('dataalert');
    if (alert) {
      const edgeAlert = Math.max(q.start_gap_s || 0, q.end_gap_s || 0) >= 1;
      const problems = [edgeAlert ? edges : '', internal.length ? tr('gaps', { count: internal.length }) : '', q.overlaps.length ? tr('overlaps', { count: q.overlaps.length }) : '',
        q.bad.length + unread.length ? tr('badFiles', { count: q.bad.length + unread.length }) : '', S.skippedChannels.length ? tr('omittedCount', { count: S.skippedChannels.length }) : ''].filter(Boolean);
      alert.hidden = !problems.length; alert.textContent = problems.join(' · ');
      alert.onclick = () => reveal('streamDetails');
    }
    const at = s => fmtClock(VDRViewUtil.wholeSecond(timeAt(s))).slice(0, 8), chips = arr => arr.slice(0, 6).map(([a, b]) => '<button class="chip ghost" data-t="' + a + '">' + at(a) + '–' + at(b) + ' (' + esc(fmtDur(b - a)) + ')</button>').join('') + (arr.length > 6 ? esc(tr('moreSegments', { count: arr.length })) : '');
    const omitted = (unread.length ? '<br><span class="warn" title="' + esc(unread.map((/** @type {any} */ f) => fileError(f.path, f.error)).join('\n')) + '">' + esc(tr('unreadFiles', { count: unread.length, list: firstFiles(unread) })) + '</span>' : '')
      + (q.pending_records ? '<br><span class="note">' + esc(tr('pendingRecords', { count: q.pending_records })) + '</span>' : '')
      + (q.repeated_lead_records ? '<br><span class="note">' + esc(tr('repeatedLead', { count: q.repeated_lead_records })) + '</span>' : '') + (S.skippedChannels.length ? '<br><span class="warn">' + esc(tr('omittedChannels', { channels: S.skippedChannels.map(ch => chLabel(ch, 0, false, true)).join(tr('sep.list')) })) + '</span>' : '');
    if (!edges && !internal.length && !q.overlaps.length && !q.bad.length) { box.innerHTML = '<span class="ok">' + esc(tr('noGaps', { count: c.sources.length, codec: codecName(c.codec) })) + '</span>' + omitted; return; }
    box.innerHTML = '<span class="warn">' + esc(tr('dataChannel')) + '</span> ' +
      (edges ? '<span class="note">' + esc(edges) + '</span> ' : '') +
      (internal.length ? esc(tr('gapDetails', { count: internal.length })) + chips(internal) : '') +
      (q.overlaps.length ? ' ' + esc(tr('overlapDetails', { count: q.overlaps.length })) + chips(q.overlaps) : '') +
      (q.bad.length ? ' <span title="' + esc(q.bad.map(b => b.file + ': ' + b.reason).join('\n')) + '">' + esc(tr('rejectedDetails', { count: q.bad.length })) + '</span>' : '') + omitted;
  }
  return { renderStreams, renderDataStatus, versionInfo };
}
return { create };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = VDRStreamsView;
