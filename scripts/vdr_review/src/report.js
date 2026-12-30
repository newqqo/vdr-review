// @ts-check
// A local review sheet. No scripts, embedded media, links or network resources.
(function (/** @type {any} */ root) {
'use strict';
const I = typeof module !== 'undefined' && module.exports ? require('./i18n_ui.js') : root.VDRI18n;
const H = typeof module !== 'undefined' && module.exports ? require('./heard.js') : root.VDRHeard;
/** @type {typeof import('./speakers.js')} */
const SPEAKERS = typeof module !== 'undefined' && module.exports ? require('./speakers.js') : root.VDRSpeakers;
const { eventNotes, leavesRecording } = typeof module !== 'undefined' && module.exports ? require('./review_state.js') : root.ReviewState;
const messages = {
  title: ['航行資料核聽表','Voyage audio review','航海音声確認表','航行数据核听表'],
  sheet: ['核聽表.html','review_sheet.html','音声確認表.html','核听表.html'],
  events: ['完整事件序列.csv','all_events.csv','全イベント一覧.csv','完整事件序列.csv'],
  handoff: [
    '核聽表 HTML 可離線開啟及列印。完整事件 CSV 不套用畫面篩選。SHA256SUMS.txt 列出其他每個成員的 SHA-256，請用可信管道另存清單後核對。清單本身不證明來源或真實性。',
    'The HTML transcript opens and prints offline. The event CSV includes all categories. SHA256SUMS.txt covers every other file. Keep a separate trusted copy of the list for comparison. The list alone proves neither source nor authenticity.',
    '印刷用の HTML はオフラインで開けます。イベント CSV は全分類を含みます。SHA256SUMS.txt は他の全ファイルを対象とします。照合用の控えは別に保管してください。一覧のみで真正性は証明できません。',
    '核听表 HTML 可离线打开及打印。完整事件 CSV 不套用界面筛选。SHA256SUMS.txt 列出其他每个文件的 SHA-256，请通过可信渠道另存清单后核对。清单本身不能证明来源或真实性。'
  ],
  scope: ['本表列出本時段全部聲道的句子。','This sheet lists the lines of all channels in this period.','この表はこの区間の全チャンネルの発話を示します。','本表列出本时段全部声道的句子。'],
  raw: ['錄音時間 UTC','Source UTC','録音時刻 UTC','录音时间 UTC'],
  local: ['顯示時間','Display time','表示時刻','显示时间'],
  offset: ['校正量','Offset','補正量','校正量'],
  basis: ['校時依據','Clock reference','補正根拠','校时依据'],
  noClock: ['未套用校時，請獨立核對時鐘。','No correction applied. Check the clock independently.','時刻補正なし。時計を別途確認してください。','未应用校时，请独立核对时钟。'],
  checkClock: ['未填校時依據','Missing clock reference','補正根拠なし','未填校时依据'],
  total: ['時段內句數','Lines in the period','区間内の発話','时段内句数'],
  open: ['待確認','To confirm','要確認','待确认'],
  unclear: ['聽不清楚','Unclear','聞き取り困難','听不清楚'],
  timing: ['起訖待確認','Timing pending','開始・終了要確認','起止待确认'],
  source: ['聲道','Channel','チャンネル','声道'],
  excluded: ['另有 {n} 句在時段外或聲道未載入，請查閱案件主檔。','Lines outside this period or on channels not loaded: {n}. See the case file.','区間外または読み込んでいないチャンネルの発話が {n} 件あります。案件ファイルをご確認ください。','另有 {n} 句在时段外或声道未加载，请查阅案件主文件。'],
  zipScope: [
    '請確認 ZIP 內容。逐字稿檢查、WAV 和 SRT 只涵蓋已載入的時段與聲道。',
    'Check the ZIP contents. The transcript check, WAV and SRT cover only the loaded period and channels.',
    'ZIP の内容をご確認ください。発話の確認と WAV・SRT は、読み込んだ区間とチャンネルに限られます。',
    '请确认 ZIP 内容。逐字稿检查、WAV 和 SRT 只涵盖已加载的时段与声道。'
  ],
  zipLines: [
    '案件主檔與核聽表 CSV 另含 {n} 句時段外或未載入聲道的逐字稿。事件 CSV 也會列出其中的發言。',
    'The case file and review CSV include extra lines outside the period or on channels not loaded ({n} in total). The event CSV also includes speech from these lines.',
    '案件ファイルと音声確認表 CSV には、区間外または未読込のチャンネルの発話がさらに {n} 件含まれます。イベント CSV にもその発話が載ります。',
    '案件主文件与核听表 CSV 另含 {n} 句时段外或未加载声道的逐字稿。事件 CSV 也会列出其中的发言。'
  ],
  zipNotes: [
    '案件主檔保留全部事件筆記，包含時段外的 {n} 筆。',
    'The case file keeps all event notes, including {n} outside this period.',
    '案件ファイルには区間外の {n} 件を含むすべてのイベントメモが残ります。',
    '案件主文件保留全部事件笔记，包含时段外的 {n} 条。'
  ],
  zipAllNotes: ['案件主檔保留全部事件筆記，包含時間不明的筆記。','The case file keeps all event notes, including those with unclear times.','案件ファイルには日時が不明なものも含め、すべてのイベントメモが残ります。','案件主文件保留全部事件笔记，包含时间不明的笔记。'],
  boundaries: ['跨界句保留完整原文及起訖，音訊只含所選時段。','Lines that cross the start or end of the period keep their full text and times. The sound covers only the period.','区間をまたぐ発話は全文と元の時刻を表示します。音声は選択区間のみです。','跨界句保留完整原文及起止，音频只含所选时段。'],
  left: ['還有 {n} 句待確認。','Lines still to confirm: {n}.','要確認の発話が {n} 件残っています。','还有 {n} 句待确认。'],
  noText: ['{n} 句沒有內容。','Lines without text: {n}.','内容のない発話が {n} 件あります。','{n} 句没有内容。'],
  noSpeaker: ['{n} 句未指定講者。','Lines without a speaker: {n}.','話者未指定の発話が {n} 件あります。','{n} 句未指定说话人。'],
  ready: ['可以交了','Ready to hand over','引き渡せます','可以交了'],
  reference: ['供參考','For reference','参考','供参考'],
  period: ['時段','Period','区間','时段'],
  none: ['無','None','なし','无'],
  unresolved: ['事件筆記第 {lines} 行的日期或時間無法確認。','Event notes, line {lines}: the date or time is not clear.','イベントメモの {lines} 行目の日時を確認できません。','事件笔记第 {lines} 行的日期或时间无法确认。'],
  gaps: ['缺段數','Gaps','欠損区間','缺段数'],
  rejected: ['讀取失敗','Read errors','読込失敗','读取失败'],
  pending: ['還沒讀的音檔','Sound not read yet','未読込の音声','还没读的音频'],
  unread: ['表中是核聽時的讀取狀態。還沒讀的音檔不影響逐字稿，只是裡面的缺段和讀取失敗還沒查到。','The table shows what had been read at the time of review. Sound not read yet does not affect the transcript. Only its gaps and read errors are not known yet.','表は確認時点の読込状況です。未読込の音声は発話記録に影響しません。その中の欠損と読込失敗がまだ分からないだけです。','表中是核听时的读取状态。还没读的音频不影响逐字稿，只是里面的缺段和读取失败还没查到。'],
  unreadFine: ['還沒讀的音檔不影響逐字稿。','Sound not read yet does not affect the transcript.','未読込の音声は発話記録に影響しません。','还没读的音频不影响逐字稿。'],
  silence: ['缺段在匯出的 WAV 裡是無聲，不代表當時沒有聲音。','Gaps are silent in the exported WAV. That does not mean it was quiet on board.','欠損区間は書き出した WAV では無音です。当時静かだったとは限りません。','缺段在导出的 WAV 里是无声，不代表当时没有声音。'],
  withWav: ['（附 WAV）','(with WAV)','（WAV 付き）','（附 WAV）'],
  reviewNote: ['本表供核聽與校稿，時間及講者仍需對照原始紀錄。','Working transcript. Check times and speakers against the originals.','確認作業用です。時刻と話者は原記録と照合してください。','本表供核听与校稿，时间及说话人仍需对照原始记录。'],
  id: ['錄音識別碼','Recording ID','録音識別子','录音识别码'],
  incident: ['事故 {time}','Incident {time}','事故 {time}','事故 {time}'],
  lines: ['{n} 句','Lines: {n}','{n} 件','{n} 句'],
  linesFrom: ['{n} 句，{span}','Lines: {n}, {span}','{n} 件、{span}','{n} 句，{span}'],
  number: ['編號','No.','番号','编号'],
  speaker: ['講者','Speaker','話者','说话人'],
  cue: ['聽寫內容','Transcript','発話内容','听写内容'],
  note: ['筆記','Note','メモ','笔记'],
  overlap: ['疊話','Overlap','同時発話','重叠发话'],
  repetition: ['覆誦來源待確認','Readback source pending','復唱元を要確認','复诵来源待确认'],
  readback: ['覆誦 {line}','Readback of {line}','{line} の復唱','复诵 {line}'],
  gap: ['涉及缺段','Includes a gap','欠損あり','涉及缺段'],
  outside: ['跨出時段','Across boundary','区間をまたぐ','跨出时段'],
  unknown: ['講者未註記','Speaker unassigned','話者未指定','说话人未标注'],
  empty: ['本時段尚無逐字稿。','No transcript in this period yet.','この区間に発話記録はありません。','本时段尚无逐字稿。'],
  checks: ['資料與檢查','Data and checks','資料と確認','数据与检查'],
  exact: ['各句到毫秒的時間：開始見核聽表 CSV，起訖見案件主檔。','Times of the lines to the millisecond: the start in the transcript CSV, start and end in the case file.','各発話のミリ秒までの時刻：開始は聴取表 CSV、開始と終了は案件ファイルにあります。','各句到毫秒的时间：开始见核听表 CSV，起止见案件主文件。'],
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
/** The marks behind the words where there is only text: subtitles and the video. The video has whole seconds: there the same words read back at once would look typed twice. @param {any} c @param {boolean} [readback] */
const marks = (c, readback) => [c.timing_review && I.t('review.timingPending'), H.mark(c) && I.t('review.' + H.mark(c)), readback && (c.repOf || c.repetition_review) && I.t('ui.readback')]
  .map(mark => mark ? I.t('report.mark', { mark }) : '').join('');
const instant = ms => new Date(Math.round(ms)).toISOString().slice(0, 23).replace('T', ' ');
/** To whole seconds, as the player shows them: cut off, not rounded. @param {number} ms */
const second = ms => new Date(Math.floor(Math.round(ms) / 1000) * 1000).toISOString().slice(0, 19).replace('T', ' ');
const day = (/** @type {string} */ v) => v.slice(0, 10), clock = (/** @type {string} */ v) => v.slice(11);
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
      rows.push({ ch, c, open, gaps: missing });
    }
    counts.push(info);
  }
  /** How a channel is called for the reader, such as "M1 Bridge". @type {(ch: string) => string} */
  const named = options.named || (ch => ch);
  return { project, options, named, locale, text, start, duration, correction, zone, shift, counts, rows, excluded, pending, timing, unclear };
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
/** The channels: their lines, and how much of the sound is missing or was not read. sounds: those whose WAV goes with it. */
function channelTable(s, /** @type {string[]} */ sounds) {
  const { text: t, named } = s, label = key => esc(t(key));
  return '<div class="audit-scroll"><table class="audit-table"><thead><tr>' + ['source','total','open','unclear','gaps','pending','rejected']
      .map(k => '<th scope="col">' + label(k) + '</th>').join('') + '</tr></thead><tbody>'
    // A bold row says in words why it is bold: on paper there is nothing else to explain it.
    + s.counts.map(r => '<tr' + (sounds.includes(r.ch) ? ' class="picked"' : '') + '><th scope="row">' + esc(named(r.ch))
      + (sounds.includes(r.ch) ? ' <span class="picked-tag">' + esc(t('withWav')) + '</span>' : '') + '</th>'
      + [r.total,r.pending,r.unclear,r.gaps,r.decode,r.errors].map(n => '<td>' + esc(n ?? '—') + '</td>').join('') + '</tr>').join('')
    + '</tbody></table></div>';
}
/** The lines of the notes without a clear time, as a sentence. */
function undated({ text: t, options: { unresolved } }) {
  return unresolved?.length ? t('unresolved', { lines: unresolved.slice(0, 24).join(', ') + (unresolved.length > 24 ? ' …' : '') }) : '';
}
/** The period in display time, to whole seconds. */
function period({ start, duration, shift, zone }) {
  const [from, to] = [0, duration].map(x => second(start + x * 1000 + shift));
  return from + ' – ' + (day(to) === day(from) ? clock(to) : to) + ' ' + zoneName(zone);
}
/** Use the sheet's clock for both the notes on it and the ones that go only in the case file. */
function noteTimes(s) {
  const { project, duration, correction, zone } = s, from = s.start + correction * 1000, to = from + duration * 1000;
  const text = project.extra?.events || '', read = eventNotes(text, from, to, zone * 3600, correction * 1000);
  return { from, to, text, read };
}
/** The extra material in the ZIP, checked before recording the case as handed over. */
function zipScope(s) {
  const { text: t, excluded } = s, extra = [];
  if (excluded) extra.push(t('zipLines', { n: excluded }));
  if (s.project.extra?.events) {
    const { from, to, read } = noteTimes(s), n = read.rows.filter(r => r.t < from || r.t > to).length;
    if (n) extra.push(t('zipNotes', { n }));
    else if (read.unresolved.length) extra.push(t('zipAllNotes'));
  }
  return extra;
}
/** The check before handing over: what is still to do or, with nothing left, that it is ready; below, what is only good to know. sounds: the channels whose WAV is in the package. */
function check(s, /** @type {string[]} */ sounds = [], scope = zipScope(s)) {
  const { text: t, locale, project, rows, counts, correction } = s, count = (/** @type {(c: any) => boolean} */ test) => rows.filter(({ c }) => test(c)).length;
  // A line nobody can make out may have no words.
  const wordless = count(c => !c.text?.trim() && H.mark(c) !== 'unclear'), nameless = count(c => SPEAKERS.rank(c) < 2);
  const left = [scope.length && t('zipScope'), ...scope, !rows.length && t('empty'), s.pending && t('left', { n: s.pending }),
    wordless && t('noText', { n: wordless }), nameless && t('noSpeaker', { n: nameless }), undated(s)].filter(Boolean);
  const line = (/** @type {string} */ name, /** @type {string} */ value) => '<p><b>' + esc(name) + '</b>　' + esc(value) + '</p>', note = (/** @type {string} */ text) => '<p>' + esc(text) + '</p>';
  return (left.length ? '<ul class="audit-state">' + left.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul>' : '<p class="audit-state ready">' + esc(t('ready')) + '</p>')
    + '<div class="audit-more"><h3>' + esc(t('reference')) + '</h3>' + line(t('period'), period(s))
    + line(I.t('ui.calibration', {}, locale), correction ? (correction > 0 ? '+' : '') + correction + ' s · ' + (project.extra.time_offset_basis || t('checkClock')) : t('none'))
    + channelTable(s, sounds) + (counts.some(r => r.decode) ? note(t('unreadFine')) : '') + '</div>';
}
/** The last part of the sheet: the figures, the clocks, the channels and what to know about them. sounds: the channels whose WAV is in the same package. */
function overview(s, /** @type {string[]} */ sounds = []) {
  const { text: t, project, rows, shift, correction, start, duration, zone } = s, notes = undated(s);
  const label = key => esc(t(key)), line = (key, value) => '<div><b>' + label(key) + '</b>　' + esc(value) + '</div>';
  const metric = (key, n) => '<div' + (key === 'open' && n ? ' class="pending"' : '') + '>' + label(key) + '<strong>' + n + '</strong></div>';
  const warn = msg => '<p class="audit-warn">' + esc(msg) + '</p>', info = key => '<p class="audit-info">' + label(key) + '</p>';
  const interval = (key, delta, zoneText = '') => '<div class="audit-range"><b>' + label(key) + '</b>'
    + '　<span class="audit-interval"><time>' + instant(start + delta) + '</time><span class="audit-dash"> – </span><time>'
    + instant(start + duration * 1000 + delta) + '</time></span>' + zoneText + '</div>';
  return '<div class="audit-metrics">' + metric('total', rows.length) + metric('open', s.pending) + metric('unclear', s.unclear) + metric('timing', s.timing) + '</div>'
    + '<div class="audit-info">' + interval('raw', 0) + interval('local', shift, ' ' + zoneName(zone))
    + line('offset', (correction > 0 ? '+' : '') + correction + ' s')
    + (correction ? line('basis', project.extra.time_offset_basis || t('checkClock')) : esc(t('noClock'))) + '</div>'
    + channelTable(s, sounds) + info('unread') + (sounds.length ? info('silence') : '')
    + (s.excluded ? warn(t('excluded', { n: s.excluded })) : '')
    + (rows.some(({c}) => leavesRecording(c.start, c.end, duration)) ? warn(t('boundaries')) : '') + (notes && warn(notes));
}

// For A4 upright. Lines and weights alone carry the meaning, for colours may not be printed.
const styles = [
  '@page{size:A4 portrait;margin:14mm 12mm}*{box-sizing:border-box}body{margin:0 auto;padding:24px;max-width:900px;color:#111;background:white;font:15px/1.45 "Noto Sans TC","Microsoft JhengHei",sans-serif;overflow-wrap:anywhere}',
  'h1{font-size:23px;line-height:1.3;margin:0}.period{margin:4px 0 14px}h2{font-size:17px;margin:24px 0 6px;break-after:avoid}p{margin:6px 0}.id{font-family:Consolas,monospace}',
  'table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{padding:5px 6px;border-bottom:1px solid #999;vertical-align:baseline;text-align:left;font-size:.9em;font-weight:normal}thead{display:table-header-group}thead th{border-bottom:2px solid #222;font-weight:bold}tr{break-inside:avoid}',
  // Room for 9999, two times, the longest heading of the channel and most speakers; the words get the rest, and on a phone the page scrolls sideways.
  '.cues th:nth-child(1){width:3.4em}.cues th:nth-child(2){width:9.6em}.cues th:nth-child(3){width:6em}.cues th:nth-child(4),.cues th:nth-child(6){width:7em}.notes th:first-child{width:5.6em}@media screen{.cues{min-width:680px}}',
  '.speech{font-size:1em;white-space:pre-wrap}.pending{font-weight:bold}.day{break-after:avoid}.day th{font-weight:bold;padding-top:12px}.cues td,.notes td{font-variant-numeric:tabular-nums}',
  '.checks{font-size:13px}.audit-metrics{display:flex;flex-wrap:wrap;gap:4px 28px}.audit-metrics strong{margin-left:8px}.audit-info{margin:8px 0}.audit-table th+th,.audit-table td{text-align:center}.picked th{font-weight:bold}.picked-tag{font-weight:normal}.audit-warn{border-left:3px solid #222;padding-left:10px}',
  '@media print{body{padding:0;max-width:none;font-size:10.5pt}.checks{font-size:9pt}}'
].join('\n');
// Stable order for simultaneous speakers. Do not reorder the editor's cue arrays.
const inOrder = rows => rows.slice().sort((a,b) => a.c.start - b.c.start || a.c.end - b.c.end || a.c.id - b.c.id);
// Times for the first column of a pasted table. The date is in the heading unless there are two.
function stamps(/** @type {number[]} */ times, /** @type {number} */ zone) {
  const locale = I.getLocale(), colon = locale === 'en' ? [' (', ')'] : ['（', '）'];
  const all = times.map(second);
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
/** Whether a line has words, or a mark that says why not. @param {{ c: any }} row */
const filled = ({ c }) => !!(c.text?.trim() || H.mark(c));
// The transcript as a table to paste: time, who said what, remarks.
function table(s) {
  const { text: t, locale, start, shift, named } = s;
  const lines = inOrder(s.rows.filter(filled)), many = new Set(lines.map(r => r.ch)).size > 1;
  const times = stamps(lines.map(({ c }) => start + c.start * 1000 + shift), s.zone);
  const tests = new Map();
  const rows = lines.map(({ ch, c, gaps }, i) => {
    if (!tests.has(gaps)) tests.set(gaps, gapTest(gaps));
    const notes = [many && named(ch), H.mark(c) && I.t('review.' + H.mark(c), {}, locale), (c.repOf || c.repetition_review) && I.t('ui.readback', {}, locale), c.ovl && t('overlap'),
      c.timing_review && t('timing'), tests.get(gaps)(c) && t('gap')].filter(Boolean);
    const said = (c.text || '').trim();
    return [times.at[i], c.spk ? t('said', { speaker: c.spk, text: said }) : said, notes.join(locale === 'en' ? ', ' : '、')];
  });
  return grid([times.head, t('words'), t('remarks')], rows);
}
/** What the notes field holds of this period, in order of time. A line without a time goes on with the note above it; one whose time is not clear stands last. */
function notesIn(s) {
  const { from, to, text, read } = noteTimes(s);
  const timed = new Map(read.rows.map(r => [r.line, r])), notes = /** @type {{ t: number, words: string }[]} */ ([]);
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const note = timed.get(i + 1), last = notes.at(-1);
    if (note) notes.push({ t: note.t, words: note.label });
    else if (!line.trim()) continue;
    else if (last && !read.unresolved.includes(i + 1)) last.words += '\n' + line.trim();
    else notes.push({ t: Infinity, words: line.trim() });
  }
  return notes.filter(({ t }) => t === Infinity || t >= from && t <= to).sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0);
}
/** The sheet for the reader: what was said, then the notes, and last what the numbers rest on. receipts: of the WAV files in the same package. */
function printable(s, /** @type {any[]} */ receipts = []) {
  const { project, text: t, locale, start, shift, duration, zone, options, named } = s;
  const build = project.tool_build || {}, label = key => esc(t(key)), title = label('title') + ' · ' + esc(options.name);
  const at = (/** @type {number} */ x) => second(start + x * 1000 + shift);
  const lines = inOrder(s.rows), numbers = new Map(lines.map(({ c }, i) => [c.id, i + 1])), places = numbered(project.state);
  const notes = notesIn(s).map(({ t: ms, words }) => ({ at: ms === Infinity ? '' : second(ms + zone * 3600000), words }));
  // The date stands above when all is one day, otherwise in a row of its own wherever it changes.
  const [first, last] = [at(0), at(duration)];
  const oneDay = [last, ...lines.map(({ c }) => at(c.start)), ...notes.map(n => n.at || first)].every(v => day(v) === day(first));
  // After the period the accident, and from when to when something was typed: the rest may not have been listened to.
  const short = (/** @type {string} */ v) => oneDay && day(v) === day(first) ? clock(v) : v, head = /** @type {string[]} */ ([]);
  if (options.incident != null) head.push(t('incident', { time: short(second(options.incident + zone * 3600000)) }));
  if (lines.length) {
    const from = at(lines[0].c.start), to = at(lines.reduce((end, { c }) => Math.max(end, c.end), 0));
    head.push(t('linesFrom', { n: lines.length, span: short(from) + (short(from) === from ? ' – ' : '–') + (day(to) === day(from) ? clock(to) : to) }));
  } else head.push(t('lines', { n: 0 }));
  const listing = (/** @type {string} */ name, /** @type {string[]} */ heads, /** @type {{ at: string, cells: string }[]} */ items) => {
    let now = oneDay ? day(first) : '';
    return '<table class="' + name + '"><thead><tr>' + heads.map(key => '<th scope="col">' + label(key) + '</th>').join('') + '</tr></thead><tbody>'
      + items.map(item => {
        const date = day(item.at), change = date && date !== now ? '<tr class="day"><th colspan="' + heads.length + '">' + (now = date) + '</th></tr>' : '';
        return change + '<tr>' + item.cells + '</tr>';
      }).join('') + '</tbody></table>';
  };
  /** The line read back: by its number here or, when it is not on the sheet, by its channel and time. @param {any} c */
  const source = c => {
    if (numbers.has(c.repOf)) return '#' + numbers.get(c.repOf);
    const from = places.get(c.repOf);
    if (!from) return '';
    const said = at(project.state[from.ch][from.n - 1].start);
    return named(from.ch) + ' ' + (day(said) === day(at(c.start)) ? clock(said) : said);
  };
  const tests = new Map();
  const spoken = lines.map(({ ch, c, open, gaps }, i) => {
    const said = flags(c, source(c), locale), from = at(c.start);
    if (c.ovl) said.push(t('overlap'));
    if (leavesRecording(c.start, c.end, duration)) said.push(t('outside'));
    if (!tests.has(gaps)) tests.set(gaps, gapTest(gaps));
    if (tests.get(gaps)(c)) said.push(t('gap'));
    return { at: from, cells: '<td>' + (i + 1) + '</td><td>' + clock(from) + '–' + clock(at(c.end)) + '</td><td>' + esc(named(ch)) + '</td><td>' + esc(c.spk || t('unknown'))
      + '</td><td class="speech">' + esc(c.text) + '</td><td' + (open ? ' class="pending"' : '') + '>' + said.map(esc).join('<br>') + '</td>' };
  });
  const paragraph = (/** @type {string} */ html, name = '') => '<p' + (name && ' class="' + name + '"') + '>' + html + '</p>';
  return '<!doctype html><html lang="' + esc(locale) + '"><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><style>' + styles + '</style></head><body>'
    + '<h1>' + title + '</h1>' + paragraph(period(s) + '<br>' + esc(head.join(' · ')), 'period')
    + (lines.length ? listing('cues', ['number', 'when', 'source', 'speaker', 'cue', 'remarks'], spoken) : paragraph(label('empty')))
    + (notes.length ? '<h2>' + esc(I.t('ui.eventNotes', {}, locale)) + '</h2>' + listing('notes', ['when', 'note'], notes.map(n => ({ at: n.at, cells: '<td>' + clock(n.at) + '</td><td class="speech">' + esc(n.words) + '</td>' }))) : '')
    + '<h2>' + label('checks') + '</h2><div class="checks">' + paragraph(label('scope')) + paragraph(label('id') + '　' + esc(project.recording_id), 'id')
    + overview(s, receipts.map(r => r.channel))
    + receipts.map(r => paragraph('WAV　' + esc(named(r.channel)) + '　' + label('zero') + '　' + esc(r.zero_filled_samples) + '　SHA-256　' + esc(r.output_wav_sha256), 'id')).join('')
    + paragraph(label('exact')) + paragraph(label('reviewNote'))
    + paragraph('VDR　' + esc(build.version) + '　' + esc(build.commit) + '　·　' + label('generated') + ' ' + esc(project.saved_at)) + '</div></body></html>';
}
const api = { summarize, facts, zipScope, check, overview, printable, filled, table, grid, changes, csvCell, stamps, zoneName, realGaps, gapTest, numbered, readbackOf, flags, marks };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VDRReport = api;
})(typeof self !== 'undefined' ? self : this);
