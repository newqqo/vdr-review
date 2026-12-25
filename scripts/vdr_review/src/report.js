// @ts-check
// A local review sheet. No scripts, embedded media, links or network resources.
(function (/** @type {any} */ root) {
'use strict';
const I = typeof module !== 'undefined' && module.exports ? require('./i18n_ui.js') : root.VDRI18n;
const H = typeof module !== 'undefined' && module.exports ? require('./heard.js') : root.VDRHeard;
const messages = {
  title: ['航行資料核聽表','Voyage audio review','航海音声確認表','航行数据核听表'],
  sheet: ['核聽表.html','review_sheet.html','音声確認表.html','核听表.html'],
  events: ['完整事件序列.csv','all_events.csv','全イベント一覧.csv','完整事件序列.csv'],
  handoff: [
    '核聽表 HTML 可離線開啟及列印。完整事件 CSV 不套用畫面篩選。SHA256SUMS.txt 列出其他每個成員的 SHA-256，請用可信管道另存清單後核對。清單本身不證明來源或真實性。',
    'Open the HTML transcript offline to print it. The event CSV includes all categories. SHA256SUMS.txt covers every other file. Keep a separate trusted copy for comparison. The list alone does not prove authenticity.',
    '印刷用の HTML はオフラインで開けます。イベント CSV は全分類を含みます。SHA256SUMS.txt は他の全ファイルを対象とします。照合用の控えは別に保管してください。一覧のみで真正性は証明できません。',
    '核听表 HTML 可离线打开及打印。完整事件 CSV 不套用界面筛选。SHA256SUMS.txt 列出其他每个文件的 SHA-256，请通过可信渠道另存清单后核对。清单本身不能证明来源或真实性。'
  ],
  scope: ['本時段全部聲道','All channels in this window','この区間の全チャンネル','本时段全部声道'],
  raw: ['錄音時間 UTC','Source UTC','録音時刻 UTC','录音时间 UTC'],
  local: ['顯示時間','Display time','表示時刻','显示时间'],
  offset: ['校正量','Offset','補正量','校正量'],
  basis: ['校時依據','Clock reference','補正根拠','校时依据'],
  noClock: ['未套用校時，請獨立核對時鐘。','No correction applied. Check the clock independently.','時刻補正なし。時計を別途確認してください。','未应用校时，请独立核对时钟。'],
  checkClock: ['未填校時依據','Missing clock reference','補正根拠なし','未填校时依据'],
  total: ['時段內句數','Cues in range','区間内の発話','时段内句数'],
  open: ['待確認','To confirm','要確認','待确认'],
  unclear: ['聽不清楚','Unclear','聞き取り困難','听不清楚'],
  timing: ['起訖待確認','Timing pending','開始・終了要確認','起止待确认'],
  source: ['聲道','Channel','チャンネル','声道'],
  excluded: ['另有 {n} 句在時段外或聲道未載入，請查閱案件主檔。','The case file contains additional cues outside this window or on unloaded channels ({n}).','区間外または未読込の音声に属する発話が {n} 件あります。案件ファイルをご確認ください。','另有 {n} 句在时段外或声道未加载，请查阅案件主档。'],
  boundaries: ['跨界句保留完整原文及起訖，音訊只含所選時段。','Boundary cues keep their full text and times. Audio covers only the selected window.','区間をまたぐ発話は全文と元の時刻を表示します。音声は選択区間のみです。','跨界句保留完整原文及起止，音频只含所选时段。'],
  unresolved: ['筆記時間未定位，請查第 {lines} 行。','Unresolved note times on lines {lines}.','時刻を特定できないメモの行番号 {lines}。','笔记时间未定位，请查看第 {lines} 行。'],
  gaps: ['缺段數','Gaps','欠損区間','缺段数'],
  rejected: ['讀取失敗','Read errors','読込失敗','读取失败'],
  pending: ['未解碼檔','Not decoded','未復号','未解码文件'],
  auditNote: ['表中為核聽時的讀取狀態。未解碼的區間仍待確認，補零無法證明現場靜音。','Playback status at review time. Undecoded intervals remain uncertain. Zero fill cannot establish silence.','確認時点の読込状況です。未復号区間は未確認です。ゼロ補完は無音の証明になりません。','表中是核听时的读取状态。未解码的区间仍待确认，补零无法证明现场静音。'],
  withWav: ['（附 WAV）','(with WAV)','（WAV 付き）','（附 WAV）'],
  pack: ['成果包的 WAV：{wav}；字幕：{srt}。案件主檔、全部聲道核聽表及完整事件序列可能含敏感資料，交付前請核對範圍。','In the package: WAV {wav}; subtitles {srt}. Check the case file, all-channel transcript and unfiltered events for sensitive content before sharing.','成果物の WAV：{wav}、字幕：{srt}。案件ファイル、全チャンネルの確認表と全イベントには機微情報が含まれ得ます。共有範囲をご確認ください。','成果包的 WAV：{wav}；字幕：{srt}。案件主档、全部声道核听表及完整事件序列可能含敏感数据，交付前请核对范围。'],
  reviewNote: ['本表供核聽與校稿，時間及講者仍需對照原始紀錄。','Working transcript. Check times and speakers against the originals.','確認作業用です。時刻と話者は原記録と照合してください。','本表供核听与校稿，时间及说话人仍需对照原始记录。'],
  id: ['錄音識別碼','Recording ID','録音識別子','录音识别码'],
  speaker: ['聲道／講者','Channel / speaker','チャンネル・話者','声道／说话人'],
  cue: ['聽寫內容','Transcript','発話内容','听写内容'],
  status: ['標注','Marks','注記','标注'],
  overlap: ['疊話','Overlap','同時発話','叠话'],
  repetition: ['覆誦來源待確認','Readback source pending','復唱元を要確認','复诵来源待确认'],
  readback: ['覆誦 {line}','Readback of {line}','{line} の復唱','复诵 {line}'],
  gap: ['涉及缺段','Includes a gap','欠損あり','涉及缺段'],
  outside: ['跨出時段','Across boundary','区間をまたぐ','跨出时段'],
  unknown: ['講者未註記','Speaker unassigned','話者未指定','说话人未标注'],
  empty: ['本時段尚無逐字稿。','No cues in this window.','この区間に発話記録はありません。','本时段尚无逐字稿。'],
  generated: ['產生時間 UTC','Generated UTC','作成時刻 UTC','生成时间 UTC'],
  when: ['時間','Time','時刻','时间'],
  words: ['錄音內容','Recorded speech','録音内容','录音内容'],
  remarks: ['備註','Remarks','備考','备注'],
  said: ['{speaker}：{text}','{speaker}: {text}','{speaker}：{text}','{speaker}：{text}'],
  mark: ['〔{mark}〕',' [{mark}]','〔{mark}〕','〔{mark}〕'],
  audio: ['WAV：聲道 {ch}。WAV 與字幕的 0 秒＝顯示時間 {time}','WAV: channel {ch}. WAV and subtitles: 0 s = display time {time}','WAV：チャンネル {ch}。WAV と字幕の 0 秒＝表示時刻 {time}','WAV：声道 {ch}。WAV 与字幕的 0 秒＝显示时间 {time}'],
  noWav: ['{ch} 沒有 WAV：{reason}','No WAV for {ch}: {reason}','{ch} の WAV なし：{reason}','{ch} 没有 WAV：{reason}'],
  clocks: ['顯示時間已加校正量。核聽表 CSV 的「檔名推定日期時間」未加，「校正後日期時間」已加。','Display time includes the offset. In the transcript CSV, "Date/time inferred from filename" does not include it and "Corrected date/time" does.','表示時刻は補正量を含みます。聴取表 CSV の「ファイル名から推定した日時」は含まず、「補正後の日時」は含みます。','显示时间已加校正量。核听表 CSV 的「文件名推定日期时间」未加，「校正后日期时间」已加。'],
  zero: ['補零樣本數','Zero-filled samples','ゼロ補完サンプル数','补零样本数']
};
for (const [i, locale] of ['zh-TW','en','ja','zh-CN'].entries()) {
  I.addMessages(locale, Object.fromEntries(Object.entries(messages).map(([key, values]) => ['report.' + key, values[i]])));
}
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => {
  const s = String(value ?? '');
  return /[&<>"']/.test(s) ? s.replace(/[&<>"']/g, c => entities[c]) : s;
};
// Less than 0.1 s missing at either end is the rounding of the chosen period, as in the check of the recording.
const realGaps = (/** @type {number[][]} */ gaps, /** @type {number} */ duration) => gaps.filter(([a, b]) => b - a >= 0.1 || a > 0 && b < duration);
// Coverage gaps from a store are ordered and non-overlapping. Test the
// first gap ending strictly after the cue starts. A handoff can also be
// built from a saved project, whose gap list may lack those properties.
function gapTest(gaps) {
  const scan = c => gaps.some(([lo, hi]) => c.start < hi && c.end > lo);
  if (!Array.isArray(gaps) || gaps.length < 8) return scan;
  let end = -Infinity;
  for (const pair of gaps) {
    if (!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]) ||
        pair[0] < end || pair[1] < pair[0]) return scan;
    end = pair[1];
  }
  return c => {
    let lo = 0, hi = gaps.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (gaps[m][1] <= c.start) lo = m + 1;
      else hi = m;
    }
    return lo < gaps.length && c.start < gaps[lo][1] && c.end > gaps[lo][0];
  };
}
// The number of each line within its channel, as on the screen, and how a line names the one it reads back.
const numbered = state => new Map(Object.entries(state).flatMap(([ch, list]) => list.map((c, i) => [c.id, { ch, n: i + 1 }])));
function readbackOf(c, ch, places) {
  const source = c.repOf && places.get(c.repOf);
  return source ? (source.ch === ch ? '' : source.ch + ' ') + '#' + source.n : '';
}
/** What a line still asks or is, in words: the sheet and the CSV say the same. @param {any} c @param {string} readback */
function flags(c, readback, locale = I.getLocale()) {
  const text = (key, params) => I.t('report.' + key, params, locale), list = H.mark(c) ? [I.t('review.' + H.mark(c), {}, locale)] : [];
  if (c.timing_review) list.push(text('timing'));
  if (c.repetition_review) list.push(text('repetition'));
  if (c.repOf) list.push(text('readback', { line: readback }));
  return list;
}
/** The marks behind the words where there is only text: subtitles and the video. @param {any} c */
const marks = c => [c.timing_review && I.t('review.timingPending'), H.mark(c) && I.t('review.' + H.mark(c))]
  .map(mark => mark ? I.t('report.mark', { mark }) : '').join('');
const instant = ms => new Date(Math.round(ms)).toISOString().slice(0, 23).replace('T', ' ');
function zoneName(hours) {
  const value = Math.round(Math.abs(hours) * 3600), pad = x => String(x).padStart(2, '0');
  return 'UTC' + (hours < 0 ? '−' : '+') + pad(Math.floor(value / 3600)) + ':' + pad(Math.floor(value / 60) % 60)
    + (value % 60 ? ':' + pad(value % 60) : '');
}
function summarize(project, options) {
  const locale = I.getLocale(), text = (key, params) => I.t('report.' + key, params, locale);
  const start = Date.parse(project.t0_utc), duration = options.duration;
  const correction = project.extra?.time_offset_s || 0, zone = project.tz_hours || 0;
  const shift = (zone * 3600 + correction) * 1000;
  const counts = [], rows = [];
  let excluded = 0, pending = 0, timing = 0, unclear = 0;
  const channels = new Set(options.channels);
  for (const [key, list] of Object.entries(project.state)) if (!channels.has(key)) excluded += list.length;
  const places = numbered(project.state);
  for (const ch of channels) {
    const qa = project.coverage?.[ch] || {}, gaps = qa.gaps_s || [];
    const missing = realGaps(gaps, duration);
    const info = { ch, total: 0, pending: 0, unclear: 0, gaps: qa.gaps_s && missing.length, decode: qa.pending_records, errors: qa.rejected_files };
    for (const c of project.state[ch] || []) {
      if (c.end <= 0 || c.start >= duration) { excluded++; continue; }
      const open = H.open(c);
      info.total++;
      if (open) { info.pending++; pending++; }
      if (c.timing_review) timing++;
      if (H.mark(c) === 'unclear') { info.unclear++; unclear++; }
      rows.push({ ch, c, open, gaps: missing, n: places.get(c.id).n, readback: readbackOf(c, ch, places) });
    }
    counts.push(info);
  }
  return { project, options, locale, text, start, duration, correction, zone, shift, counts, rows, excluded, pending, timing, unclear };
}
/** What the reader of the package needs first, as text: the window in both clocks, the correction, and where the sound begins. */
const list = (/** @type {string[]} */ names, /** @type {string} */ locale) => names.join(locale === 'en' ? ', ' : '、');
/** The first lines of the notes in the package. sounds: the channels whose WAV is beside them; missing: those left out, with the error. */
function facts(s, /** @type {string[]} */ sounds, /** @type {{ channel: string, error: any }[]} */ missing = []) {
  const { text: t, locale, project, start, duration, shift, correction, zone } = s, zoned = zoneName(zone);
  const span = delta => instant(start + delta) + ' – ' + instant(start + duration * 1000 + delta);
  const line = (key, value) => t('said', { speaker: t(key), text: value });
  return [line('id', project.recording_id), line('raw', span(0)), line('local', span(shift) + ' ' + zoned),
    line('offset', (correction > 0 ? '+' : '') + correction + ' s'),
    ...correction ? [line('basis', project.extra.time_offset_basis || t('checkClock')), t('clocks')] : [t('noClock')],
    t('audio', { ch: list(sounds, locale), time: instant(start + shift) + ' ' + zoned }),
    ...missing.map(({ channel, error }) => t('noWav', { ch: channel, reason: I.errorText(error) }))].join('\r\n') + '\r\n';
}
/** sounds: the channels whose WAV goes with it; subtitles: those with subtitles in the package, given where it is shown before exporting. */
function overview(s, /** @type {string[]} */ sounds = [], /** @type {string[] | null} */ subtitles = null) {
  const interactive = !!subtitles, { text: t, locale, project, rows, counts, shift, correction, start, duration, zone, options } = s;
  const label = key => esc(t(key)), line = (key, value) => '<div><b>' + label(key) + '</b>　' + esc(value) + '</div>';
  const metric = (key, n) => '<div' + (key === 'open' && n ? ' class="pending"' : '') + '>' + label(key) + '<strong>' + n + '</strong></div>';
  const warn = msg => '<p class="audit-warn">' + esc(msg) + '</p>';
  const interval = (key, delta, zoneText = '') => '<div class="audit-range"><b>' + label(key) + '</b>'
    + '　<span class="audit-interval"><time>' + instant(start + delta) + '</time><span class="audit-dash"> – </span><time>'
    + instant(start + duration * 1000 + delta) + '</time></span>' + zoneText + '</div>';
  const notes = (s.excluded ? warn(t('excluded', { n: s.excluded })) : '')
    + (rows.some(({c}) => c.start < 0 || c.end > duration) ? warn(t('boundaries')) : '')
    + (options.unresolved?.length ? warn(t('unresolved', { lines: options.unresolved.slice(0, 24).join(', ') + (options.unresolved.length > 24 ? ' …' : '') })) : '')
    + (subtitles ? warn(t('pack', { wav: list(sounds, locale), srt: list(subtitles, locale) || '—' })) : '');
  return '<div class="audit-metrics">' + metric('total', rows.length) + metric('open', s.pending) + metric('unclear', s.unclear) + metric('timing', s.timing) + '</div>'
    + '<div class="audit-info">' + interval('raw', 0) + interval('local', shift, ' ' + zoneName(zone))
    + line('offset', (correction > 0 ? '+' : '') + correction + ' s')
    + (correction ? line('basis', project.extra.time_offset_basis || t('checkClock')) : esc(t('noClock'))) + '</div>'
    + (interactive ? notes : '') // in the dialog before the channels: ten of them fill the screen
    + '<div class="audit-scroll"><table class="audit-table"><thead><tr>' + ['source','total','open','unclear','gaps','pending','rejected']
      .map(k => '<th scope="col">' + label(k) + '</th>').join('') + '</tr></thead><tbody>'
    // A bold row says in words why it is bold: on paper there is nothing else to explain it.
    + counts.map(r => '<tr' + (sounds.includes(r.ch) ? ' class="picked"' : '') + '><th scope="row">' + esc(r.ch)
      + (sounds.includes(r.ch) ? ' <span class="picked-tag">' + esc(t('withWav')) + '</span>' : '') + '</th>'
      + [r.total,r.pending,r.unclear,r.gaps,r.decode,r.errors].map(n => '<td>' + esc(n ?? '—') + '</td>').join('') + '</tr>').join('')
    + '</tbody></table></div><p class="audit-info">' + label('auditNote') + '</p>' + (interactive ? '' : notes);
}

const styles = [
  '@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{margin:0 auto;padding:24px;max-width:1280px;color:#192f35;background:white;font:14px/1.48 "Noto Sans TC","Microsoft JhengHei",sans-serif;overflow-wrap:anywhere}',
  'header{border-top:5px solid #176c6b;border-bottom:1px solid #bed1cd;padding:10px 0;margin-bottom:14px}h1{font-size:25px;margin:0}small,.audit-info{color:#445d61}.id{font:12px/1.5 Consolas,monospace}',
  '.audit-metrics{display:flex;gap:22px}.audit-metrics div{flex:1;border-bottom:2px solid #659a93;padding:3px 0}.audit-metrics strong{float:right;font:600 18px Consolas,monospace}.pending,.audit-warn{color:#8a450e}.audit-warn{border-left:3px solid #b67032;padding-left:10px}',
  '.audit-info,p{margin:8px 0}.audit-table{font-size:13px}.audit-table td{text-align:center}.picked{color:#125c5b;font-weight:bold}.picked-tag{font-weight:normal;font-size:12px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{padding:6px;border-bottom:1px solid #cbd9d8;vertical-align:top}thead th{background:#e7efee}tbody th{font-weight:500}',
  '.cues th{font-size:13px;text-align:left}.cues th:nth-child(-n+2){width:20%}.cues th:nth-child(3){width:14%}.cues th:last-child{width:15%}.cues td:first-child,.cues td:nth-child(2){font:12px/1.5 Consolas,monospace}.speech{white-space:pre-wrap}.cues tr:nth-child(even){background:#f7f9f9}tr{break-inside:avoid}thead{display:table-header-group}h2{font-size:17px;break-after:avoid}',
  '@media print{body{padding:0;font-size:10pt}.audit-table,.cues th,.cues td:first-child,.cues td:nth-child(2){font-size:9pt}th,td{padding:3px}header{break-inside:avoid}tbody tr{page-break-inside:avoid}}'
].join('\n');
// Stable order for simultaneous speakers. Do not reorder the editor's cue arrays.
const inOrder = rows => rows.slice().sort((a,b) => a.c.start - b.c.start || a.c.end - b.c.end || a.c.id - b.c.id);
// Times for the first column of a pasted table. Whole seconds as the player shows them, so cut off, not rounded.
// The date is in the heading unless there are two.
function stamps(/** @type {number[]} */ times, /** @type {number} */ zone) {
  const locale = I.getLocale(), colon = locale === 'en' ? [' (', ')'] : ['（', '）'];
  const all = times.map(ms => new Date(Math.floor(Math.round(ms) / 1000) * 1000).toISOString().slice(0, 19).replace('T', ' '));
  const day = all.every(v => v.slice(0, 10) === all[0].slice(0, 10)) && all.length ? all[0].slice(0, 10) + ' ' : '';
  return { head: I.t('report.when', {}, locale) + colon[0] + day + zoneName(zone) + colon[1], at: day ? all.map(v => v.slice(11)) : all };
}
/** What a spreadsheet would not leave as it is written: a formula, 005 (a course), 1-2 or 10:30 (a date, a time), a long number. @param {string} v */
const changes = v => /^\s*(?:[=+@-]|(?:0\d[\d.]*|\d+(?:[-/:]\d+)+|\d{12,})\s*$)/.test(v);
/** Text that a spreadsheet would take for a formula gets an apostrophe before it. @param {string} v */
const asText = v => /^\s*[=+@-]/.test(v) ? "'" + v : v;
/** A cell of a CSV file, in quotes. A number stays a number. @param {any} v */
function csvCell(v) {
  const x = typeof v === 'string' ? asText(v) : String(v ?? '');
  return '"' + (x.includes('"') ? x.replace(/"/g, '""') : x) + '"';
}
// A table to paste into a document: HTML for Word and Excel, tabs for anything else. The first column stays on one line.
function grid(/** @type {string[]} */ head, /** @type {string[][]} */ rows) {
  // As text, so that Excel neither turns the times into dates nor takes a line that begins with = for a formula.
  const cell = (/** @type {string} */ tag, /** @type {string} */ value, more = '') => '<' + tag + ' style="border:1px solid #000;padding:2px 6px;vertical-align:top;text-align:left;mso-number-format:\'\\@\';' + more + '">'
    + esc(value).replace(/\r?\n/g, '<br style="mso-data-placement:same-cell">') + '</' + tag + '>';
  const html = '<meta charset="utf-8"><table style="border-collapse:collapse"><thead><tr>' + head.map(v => cell('th', v)).join('') + '</tr></thead><tbody>'
    + rows.map(r => '<tr>' + r.map((v, i) => cell('td', v, i ? '' : 'white-space:nowrap')).join('') + '</tr>').join('') + '</tbody></table>';
  // Pasted without the formatting, only a leading apostrophe keeps a cell text; the review CSV does the same.
  const plain = (/** @type {string} */ v) => { const x = asText(v); return /["\t\r\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
  return { count: rows.length, html, text: [head, ...rows].map(r => r.map(plain).join('\t')).join('\r\n') + '\r\n' };
}
// The transcript as a table to paste: time, who said what, remarks.
function table(s) {
  const { text: t, locale, start, shift } = s;
  const lines = inOrder(s.rows.filter(({ c }) => c.text?.trim() || H.mark(c))), many = new Set(lines.map(r => r.ch)).size > 1;
  const times = stamps(lines.map(({ c }) => start + c.start * 1000 + shift), s.zone);
  const tests = new Map();
  const rows = lines.map(({ ch, c, gaps }, i) => {
    if (!tests.has(gaps)) tests.set(gaps, gapTest(gaps));
    const notes = [many && ch, H.mark(c) && I.t('review.' + H.mark(c), {}, locale), (c.repOf || c.repetition_review) && I.t('ui.readback', {}, locale), c.ovl && t('overlap'),
      c.timing_review && t('timing'), tests.get(gaps)(c) && t('gap')].filter(Boolean);
    const said = (c.text || '').trim();
    return [times.at[i], c.spk ? t('said', { speaker: c.spk, text: said }) : said, notes.join(locale === 'en' ? ', ' : '、')];
  });
  return grid([times.head, t('words'), t('remarks')], rows);
}
/** receipts: of the WAV files in the same package. */
function printable(s, /** @type {any[]} */ receipts = []) {
  const { project, text: t, locale, rows, start, shift, duration, options } = s;
  const build = project.tool_build || {}, label = key => esc(t(key));
  const range = (c, delta) => instant(start + c.start * 1000 + delta) + '<br>' + instant(start + c.end * 1000 + delta);
  const title = label('title') + ' · ' + esc(options.name);
  const header = '<!doctype html><html lang="' + esc(locale) + '"><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><style>' + styles + '</style></head><body>'
    + '<header><small>VDR　' + esc(build.version) + '　' + esc(build.commit) + '　·　' + label('generated') + ' ' + esc(project.saved_at) + '</small>'
    + '<h1>' + title + '</h1><div class="id">' + label('id') + '　' + esc(project.recording_id) + '</div></header>'
    + overview(s, receipts.map(r => r.channel))
    + receipts.map(r => '<div class="id">WAV　' + esc(r.channel) + '　' + label('zero') + '　' + esc(r.zero_filled_samples) + '　SHA-256　' + esc(r.output_wav_sha256) + '</div>').join('')
    + '<p>' + label('reviewNote') + '</p><h2>' + label('scope') + ' · ' + zoneName(s.zone) + '</h2>';
  if (!rows.length) return header + '<p>' + label('empty') + '</p></body></html>';
  const columns = ['raw','local','speaker','cue','status'].map(k => '<th scope="col">' + label(k) + '</th>').join('');
  const ordered = inOrder(rows);
  const tests = new Map();
  const body = ordered.map(({ch,c,open,gaps,n,readback}) => {
    const said = flags(c, readback, locale);
    if (c.ovl) said.push(t('overlap'));
    if (c.start < 0 || c.end > duration) said.push(t('outside'));
    if (!tests.has(gaps)) tests.set(gaps, gapTest(gaps));
    if (tests.get(gaps)(c)) said.push(t('gap'));
    return '<tr><td>' + range(c, 0) + '</td><td>' + range(c, shift) + '</td><td><b>' + esc(ch) + '</b> · #' + esc(n)
      + '<br>' + esc(c.spk || t('unknown')) + '</td><td class="speech">' + esc(c.text) + '</td><td' + (open ? ' class="pending"' : '') + '>'
      + said.map(esc).join('<br>') + '</td></tr>';
  }).join('');
  return header + '<table class="cues"><thead><tr>' + columns + '</tr></thead><tbody>' + body + '</tbody></table></body></html>';
}
const api = { summarize, facts, overview, printable, table, grid, changes, csvCell, stamps, zoneName, realGaps, gapTest, numbered, readbackOf, flags, marks };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VDRReport = api;
})(typeof self !== 'undefined' ? self : this);
