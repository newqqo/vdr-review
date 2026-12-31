// VDR 核聽工具主程式：選資料夾 → 選時段 → 背景解碼 → 地圖／曲線／船體模擬／逐字稿編輯。
(function () {
'use strict';
// A panel may be in the second window (second.js).
const $ = (id) => document.getElementById(id) || VDRSecond.find(id);
// Only explicit UI leaves use language resources. Never traverse transcript
// text, speaker names, filenames, imported JSON or evidence metadata.
const tr = (key, params) => VDRI18n.t('appui.' + key, params);
const htmlBindings = new Map(), languageRefresh = new Set();
function text(id, key, params = {}, fullKey = false) {
  const node = $(id); node.dataset.i18n = fullKey ? key : 'appui.' + key;
  node.dataset.i18nParams = JSON.stringify(params); htmlBindings.delete(id);
  node.textContent = VDRI18n.t(node.dataset.i18n, params);
}
function rawText(id, value) { const node = $(id); delete node.dataset.i18n; delete node.dataset.i18nParams; htmlBindings.delete(id); node.textContent = value; }
function html(id, render) { const node = $(id); delete node.dataset.i18n; delete node.dataset.i18nParams; htmlBindings.set(id, render); VDRViewUtil.keepFocus(node, () => { node.innerHTML = render(); }); }
const uiError = (key, params = {}) => Object.assign(VDRI18n.error('appui.' + key, params), { uiKey: key, uiParams: params });
const errorText = error => error?.uiKey ? tr(error.uiKey, error.uiParams) : VDRI18n.errorText(error);
// A reason with the file it is about, which not every reason names.
const fileError = (path, error) => { const m = errorText(error); return !path || m.includes(path) ? m : path + tr('sep.colon') + m; };
const firstFiles = files => files.slice(0, 3).map(f => f.path).join(tr('conn.sep')) + (files.length > 3 ? '…' : '');
const language = $('uiLanguage'), locales = ['zh-TW', 'en', 'ja', 'zh-CN'];
/** What html() filled, written anew: in another language, or with its times in another zone. */
function redrawTexts() {
  for (const [id, render] of htmlBindings) {
    const node = $(id), opened = [...node.querySelectorAll('details')].map(details => details.open);
    node.innerHTML = render(); [...node.querySelectorAll('details')].forEach((details, i) => { details.open = opened[i] || false; });
  }
}
function applyLanguage() {
  VDRI18n.apply(document);
  document.title = VDRI18n.t('app.title');
  document.documentElement.lang = { 'zh-TW': 'zh-Hant', en: 'en', ja: 'ja', 'zh-CN': 'zh-Hans' }[VDRI18n.getLocale()] || 'zh-Hant';
  if (language) language.value = VDRI18n.getLocale();
  redrawTexts();
  for (const refresh of languageRefresh) refresh();
}
VDRI18n.onChange(applyLanguage);
// A language the user picked is kept in this browser. Until then the page follows the browser's languages.
let savedLocale = null;
try { const saved = localStorage.getItem('vdrreview:locale'); if (locales.includes(saved)) savedLocale = saved; } catch (_) { /* follow the browser */ }
const browserLanguages = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? [...navigator.languages] : [navigator.language];
VDRI18n.setLocale(savedLocale || VDRI18n.browserLocale(browserLanguages)); applyLanguage();
if (language) language.onchange = () => {
  if (!locales.includes(language.value)) return;
  VDRI18n.setLocale(language.value);
  try { localStorage.setItem('vdrreview:locale', language.value); } catch (_) { /* preferences may be unavailable */ }
};
$('sourceNotice').hidden = true;
// 夜間配色：只換畫面顏色，偏好存在瀏覽器。Drawn views follow through the same refresh as a language change.
if (typeof VDRNight !== 'undefined') { // from the page's head; absent where only this script runs, as in the build comparison
  const button = $('nightMode'), show = () => button.setAttribute('aria-pressed', String(VDRNight.isOn()));
  button.onclick = () => { VDRNight.set(!VDRNight.isOn()); show(); VDRI18n.refresh(); };
  show();
}
// The manual opens offline in the interface language. Keep the original "zh" edition for Traditional Chinese.
const manualUrls = {};
$('openManual').onclick = () => {
  const locale = VDRI18n.getLocale(), written = locale === 'zh-TW' ? 'zh' : locale;
  manualUrls[written] ||= URL.createObjectURL(new Blob([MANUAL[written]], { type: 'text/html;charset=utf-8' }));
  window.open(manualUrls[written], 'vdr-manual')?.focus();
};
// Lightweight sheets never replace the focused editing nodes underneath.
const sheets = [...document.querySelectorAll('#about, .edfoot > details')];
document.addEventListener('click', e => {
  for (const d of sheets) {
    if (!d.open || d.contains(e.target)) continue;
    if (d.id === 'importOptions' && $('srtImportPanel')?.hidden === false) continue;
    d.open = false;
  }
});
$('buildinfo').textContent = `v${BUILD_INFO.version} · git ${BUILD_INFO.commit} · ${BUILD_INFO.built_at.slice(0, 16).replace('T', ' ')} UTC`;
let TZ = 8 * 3600; // 當地時區（秒）
/** @type {VDRFolderState} */
const S = { cls: null, csv: null, csvNames: [], csvSources: [], charts: [] };
let activeEditor = null, activeLanguageRefresh = null;
VDRUpdate.init({ $, version: BUILD_INFO.version, isDirty: () => !!activeEditor?.dirty() });

const { esc, pad, queryMs, dateTime: fmtDTAt } = VDRViewUtil;
const fmtDT = ms => fmtDTAt(ms, TZ), fmtClock = utcSec => VDRViewUtil.clockTime(utcSec, TZ);
function parseDT(s) { return ReviewState.parseDateTime(s, TZ); }
// Operating notes sit under one collapsed ⓘ in every tool.
const infoNote = text => '<details class="info"><summary>' + esc(VDRI18n.t('ui.noteToggle')) + '</summary><p class="note">' + esc(text) + '</p></details>';
// 資料來源名稱：JRC 埠號；FURUNO c＝序列埠、d＝網路感測器；a＝類比輸入，用設定裡的名稱（inputs.js）。
const inputName = (p) => S.inputs?.analog.find(a => a.key === p)?.name;
const sourceLabel = (p) => p == null ? tr('streams.noSource') : typeof p === 'number' ? tr('streams.port', { number: p })
  : /^c\d+$/.test(p) ? tr('streams.serial', { number: p.slice(1) }) : /^d\d+$/.test(p) ? tr('streams.lan', { number: p.slice(1) }) : inputName(p) || tr('streams.other', { source: p });
// 螢幕畫面的名稱：JRC 依畫面自帶的來源（Xband.1 → 雷達 1（X 波段），ECDIS.2 → ECDIS 2）。
// FURUNO、.vee 的畫面也可能附 VDRI 標記的 Source，說得出是 ECDIS 或哪個波段的雷達時照它標；
// 沒標或看不懂的，FURUNO 依成員編號（radar0_… → 雷達 1），NVR-9000、.vee、HLD-B 依畫面編號（畫面 S1）。
// JCY-1800／1850 只錄一台雷達的畫面（接兩台時依設定或主雷達是否發射切換），檔內不標示是哪一台，所以只稱「雷達」。
const SOURCE_ECDIS = /^ECDIS[ ._-]?(\d{1,2})$/i, SOURCE_RADAR = /^([XS])-?band[ ._-]?(\d{1,2})$/i;
function screenSourceLabel(source) {
  const s = String(source || '').trim(), ecdis = SOURCE_ECDIS.exec(s), radar = SOURCE_RADAR.exec(s);
  return ecdis ? tr('screen.ecdis', { number: +ecdis[1] }) : radar ? tr('screen.radar', { number: +radar[2], band: radar[1].toUpperCase() }) : '';
}
function screenLabel(f) {
  if (f.vendor !== 'jrc') {
    const named = screenSourceLabel(f.source);
    if (named) return named;
    if (f.vendor === 'dm100' || f.vendor === 'vee' || f.vendor === 'hldb') return tr('screen.dm100Unit', { unit: f.member });
    return tr('radar.unit', { number: +(/^radar(\d+)/.exec(f.member) || [, 0])[1] + 1 });
  }
  if (f.legacy) return tr('screen.radarLegacy');
  const number = (/\.(\d+)$/.exec(f.source || '') || [, f.member.slice(1)])[1];
  return f.band === 'E' ? tr('screen.ecdis', { number }) : tr('screen.radar', { number, band: f.band });
}
// 聲道名稱：JCY-1800／1850（G.726 分鐘檔）依安裝指南 7ZPJD0387C 第 12.5 節，一個麥克風聲道混 3 支麥克風、VHF 聲道收 3 台
// （A1＝MIC 1–3、A2＝MIC 4–6、A3＝MIC 7–9、C1＝VHF 1–3；每分鐘 315 kB／180 kB 正是 G.726 分鐘檔的大小）。
// JCY-1900（AAC）依 JRC 播放軟體 CYC-826 使用說明書 8.4 節的轉檔說明：A1＝MIC CH1、CH2 混音…A6＝MIC CH11、CH12，C1＝VHF CH1、CH2，C2＝VHF CH3、CH4。
// 有設定檔時附上各輸入設定的位置或型號，未啟用的註明。
// FURUNO 依錄音裡的設定：M1＝MIC 1、V1＝VHF 1，另附設定的麥克風位置。
const chInputs = (ch) => {
  const n = +ch.slice(1), size = S.cls?.audio?.[ch]?.[0]?.codec === 'g726' ? 3 : 2;
  return Array.from({ length: size }, (_, i) => size * (n - 1) + i + 1);
};
// 選單與波形只放短名稱（例：A1（MIC 1–3，14 kHz））；JRC 設定檔裡各輸入的位置或型號另由 chPlaces 給，放在提示與資料清單。
// bare: the code and the inputs only, without positions or rate (narrow places such as the waveform panel, #78).
// .vee: the name and state in the recorder settings, known once a window is loaded.
const infoPlace = (info) => [info.position, info.enabled === false ? tr('channel.off') : ''].filter(Boolean).join(' ');
// 錄音裡有寫是麥克風還是 VHF 時，另以「駕駛台」「無線電」稱呼；位置寫的是別的艙間的麥克風不稱駕駛台。
const ELSEWHERE = /\bE\.?\/?R\b|\bE\.?C\.?R\b|\bC\.?C\.?R\b|engine|cargo|steering gear|機艙|機控|貨控|舵機|機関|荷役/i;
const chKind = (ch) => {
  const info = S.cls?.channelInfo?.[ch], kind = info ? info.kind : ch[0] === 'C' ? 'VHF' : 'MIC';
  return kind === 'VHF' ? tr('channel.radio') : kind === 'MIC' && !ELSEWHERE.test(chPlaces(ch)) ? tr('channel.bridge') : '';
};
/** @param {string} ch @param {number} [rate] @param {boolean} [full] with the places of all inputs behind it @param {boolean} [bare] @param {string} [where] written before the inputs */
const chLabel = (ch, rate, full = false, bare = false, where = '') => {
  const info = S.cls?.channelInfo?.[ch], rateText = rate ? tr('channel.rate', { rate: rate / 1000 }) : '';
  const channel = [ch, bare ? '' : chKind(ch)].filter(Boolean).join(' ');
  if (info) {
    // The place comes first: the channel list is narrow and cuts off the end. "Audio 1" says no more than A1, so a place replaces it.
    const place = bare ? '' : infoPlace(info);
    const input = info.mixed ? tr(bare ? 'channel.mixedInputs' : 'channel.mixed', { kind: info.kind, first: info.inputs?.[0], last: info.inputs?.[info.inputs.length - 1] })
      : place && info.kind === 'Audio' ? '' : info.kind + ' ' + info.number;
    return tr('channel.info', { channel, list: [place, input].filter(Boolean).join(tr('channel.sep')), rate: rateText });
  }
  const nums = chInputs(ch), kind = ch[0] === 'C' ? 'VHF' : 'MIC', label = tr('channel.label', { channel, kind: [where, kind].filter(Boolean).join(tr('channel.sep')), first: nums[0], last: nums[nums.length - 1], rate: rateText });
  const places = full ? chPlaces(ch) : '';
  return places ? label + tr('channel.positions', { list: places }) : label;
};
/** The inputs of a JRC channel that its settings name, with their numbers. */
const chWired = (ch) => chInputs(ch).map((k) => [k, S.jrcConfig?.inputs?.[(ch[0] === 'C' ? 'V' : 'M') + k]]).filter(([, x]) => x);
const wiredPlace = (x) => [x.location, x.comment].filter(Boolean).join(' ');
const chPlaces = (ch) => {
  if (S.cls?.channelInfo?.[ch]) return infoPlace(S.cls.channelInfo[ch]);
  return chWired(ch).map(([k, x]) => tr('channel.input', { kind: ch[0] === 'C' ? 'VHF' : 'MIC', number: k,
    place: x.enabled === false ? tr('channel.off') : [wiredPlace(x), x.model].filter(Boolean).join(' ') || '—' })).join(tr('channel.listSep'));
};
// 選單裡 JRC 的聲道也先寫麥克風裝在哪裡（FURUNO、.vee 本來就是），未啟用的輸入不寫；其他地方與匯出的名稱不變。
// In the channel menu a JRC channel says where its inputs are, as the other makers' do. Names elsewhere and in exports stay as they were.
const chWhere = (ch) => S.cls?.channelInfo?.[ch] ? '' : [...new Set(chWired(ch).filter(([, x]) => x.enabled !== false).map(([, x]) => wiredPlace(x)))].filter(Boolean).join(tr('channel.listSep'));
const fmtDur = s => VDRViewUtil.duration(s, tr), fmtOffset = s => VDRViewUtil.difference(s, tr);
// 句內日期是 GPS 週數翻轉（早 1024 週的整數倍）時，顯示與判斷都用扣除後的差。
const clockRest = (u, s) => u.rollover_weeks ? +(s - u.rollover_weeks * 604800).toFixed(3) : s;
const CLOCK_WARN_S = 2;
const errHTML = (m) => '<span class="err">' + esc(m) + '</span>';
// 設定裡的來源名稱｜設備；JCY-1900 設定為未啟用的另外註明（依目前語言）。
const confText = (c) => [[c.name, c.off ? tr('channel.off') : ''].filter(Boolean).join(' '), c.equipment].filter(Boolean).join('｜');

// Codec names as shown: the stored codec ids are lower-case words without dots.
const codecName = (c) => ({ g7221: 'G.722.1', g726: 'G.726' })[c] || String(c).toUpperCase();

// What the first page and every view are given: texts, names and times as the page writes them. The time zone can change, so it is a function.
const page = { $, tr, esc, html, text, rawText, errorText, fileError, firstFiles, uiError, infoNote, fmtDT, fmtDTAt, fmtClock, sourceLabel, screenLabel, confText, chLabel, chInputs, tz: () => TZ };

// ---------- 1. 選資料夾、2. 事故時間 → 載入時段（start.js） ----------
const workerLimit = VDRJobs.capacity();
const { warmAudio, decodeChannel, mix } = VDRJobs.audio({ source: WORKER_SRC, limit: workerLimit, uiError, target: window });
const blockJobs = () => VDRJobs.blocks(INTEGRITY_WORKER_SRC, workerLimit, sha256);
const start = VDRStart.create({ ...page, S, parseDT, setTz: seconds => { TZ = seconds; }, zoneChanged: aisFollowsZone, redrawTexts, codecName, blockJobs, warmAudio, knownAs, periodSet: () => readAhead(), readShips });
languageRefresh.add(start.lock);

// 海圖圖層：使用者自選的 SHP 版 ZIP，只在本機解析；僅供參考，不是航行用海圖。
// The areas in the package of aids to navigation have no names and many follow the frames of the charts, so they are listed apart, last, and start switched off.
const chartFrames = (layer) => layer.kind === 'lights' && layer.geometry === 'polygon';
function chartName(layer) {
  return layer.kind === 'other' ? layer.name : tr(chartFrames(layer) ? 'chart.frames' : 'chart.' + layer.kind);
}
async function readCharts(files) {
  const layers = [], failed = [];
  for (const f of files) {
    try { for (const layer of await VDRCharts.parseChartZip(new Uint8Array(await f.arrayBuffer()), f.name, failed)) layers.push(layer); }
    catch (err) { failed.push({ name: f.name, err }); }
  }
  return { layers: layers.sort((a, b) => Number(chartFrames(a)) - Number(chartFrames(b))), failed };
}
function chartSummary(layers, failed) {
  const dates = [...new Set(layers.map((l) => l.date).filter(Boolean))].sort();
  const counts = new Map();
  for (const l of layers) counts.set(chartName(l), (counts.get(chartName(l)) || 0) + l.features.length);
  return [...counts].map(([layer, count]) => '<span class="ok">' + esc(tr('chart.loaded', { layer, count: count.toLocaleString() })) + '</span>').join('<br>')
    + (dates.length ? '<br>' + esc(tr('chart.dates', { dates: dates.join(tr('sep.list')) })) : '')
    + failed.map((x) => '<br>' + errHTML(fileError(x.name, x.err))).join('');
}
$('fchartBtn').onclick = () => $('fchart').click();
$('fchartAddBtn').onclick = $('layerChartsBtn').onclick = () => $('fchartAdd').click();
// The charts chosen on the first page. `chosen` and `taken`: the last choice, and the last one whose charts are used; `read`: the last choice being read.
/** @type {{ chosen: number, taken: number, read: Promise<void> | null, layers: any[] }} */
const startCharts = { chosen: 0, taken: 0, read: null, layers: [] };
$('fchart').onchange = (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (files.length) startCharts.read = takeCharts(files, ++startCharts.chosen, startCharts.read);
  return startCharts.read;
};
/** Of two choices the later one counts, whichever is read first; where none of its files can be read, the earlier one stays. So does what was added on the map meanwhile. */
async function takeCharts(files, choice, earlier) {
  const box = $('chartsum'); box.hidden = false; box.setAttribute('aria-busy', 'true'); text('chartsum', 'chart.reading');
  const { layers, failed } = await readCharts(files);
  if (!layers.length) await earlier;
  else if (choice > startCharts.taken) {
    const before = startCharts.layers, kept = S.charts.filter((c) => !before.includes(c)), added = layers.filter((l) => !kept.some((c) => c.file === l.file));
    startCharts.taken = choice; startCharts.layers = added;
    S.charts = added.concat(kept); S.addCharts?.(added, before);
  }
  if (choice !== startCharts.chosen) return;   // the page speaks of the last choice
  box.removeAttribute('aria-busy');
  html('chartsum', () => chartSummary(S.charts, failed));
}
$('fchartAdd').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  clearTimeout(chartNoteTimer);
  text('chartaddsum', 'chart.reading');
  const { layers, failed } = await readCharts(files);
  // The same file chosen again is drawn once; one of the same name with other content takes the place of all its layers.
  const of = (all, file) => all.filter((l) => l.file === file), content = (all) => all.map((l) => l.id + l.content).sort().join();
  const changed = [...new Set(layers.map((l) => l.file))].filter((file) => content(of(S.charts, file)) !== content(of(layers, file)));
  const added = layers.filter((l) => changed.includes(l.file)), replaced = S.charts.filter((c) => changed.includes(c.file));
  S.charts = S.charts.filter((c) => !replaced.includes(c)).concat(added); S.addCharts?.(added, replaced);
  html('chartaddsum', () => chartSummary(layers, failed));
  if (!failed?.length) chartNoteTimer = setTimeout(() => { htmlBindings.delete('chartaddsum'); $('chartaddsum').textContent = ''; }, 10000);
};
let chartNoteTimer;

// 底圖在載入前選好並記住。預設不載入底圖：地圖從一開始就不會下載案件所在區域的圖磚；國土底圖只涵蓋臺灣，要用時再選。
const BASEMAPS = ['photo', 'emap', 'blank'];
function rememberBasemap(key) { $('basemap').value = key; try { localStorage.setItem('vdrreview:basemap', key); } catch (e) { /* ignore */ } }
try { const saved = localStorage.getItem('vdrreview:basemap'); if (BASEMAPS.includes(saved)) $('basemap').value = saved; } catch (e) { /* default */ }
// The note about the network shows only while a basemap that downloads tiles is chosen.
const basemapNote = () => { $('basemapNote').hidden = $('basemap').value === 'blank'; };
$('basemap').onchange = () => { rememberBasemap($('basemap').value); basemapNote(); };
basemapNote();

// 只清案件暫存（逐字稿、設定、講者建議）；語言、版面、底圖等偏好保留。
const CASE_CACHE = /^vdrreview4:|^vdrreview:.+:\d{4}-\d{2}-\d{2}T/;
$('clearCaches').onclick = async () => {
  const keys = [];
  let local = { folders: 0, indexes: 0 }, failed = false;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && CASE_CACHE.test(key)) keys.push(key);
    }
  } catch { failed = true; }
  try { local = await VDRLocal.counts(); } catch { failed = true; }
  const count = keys.length ? keys.filter((k) => !/(_sugg|_refused|_left|_at|_same|:extra|:window)$/.test(k)).length || keys.length : 0, folders = local.folders;
  if (!keys.length && !local.folders && !local.indexes) { text('cachemsg', failed ? 'clearFailed' : 'clearAllNone'); return; }
  if (!confirm(tr('clearAllConfirm', { count, folders }))) return;
  if (activeEditor?.stopCache() === false) failed = true;
  for (const k of keys) {
    try { localStorage.removeItem(k); if (localStorage.getItem(k) != null) failed = true; }
    catch { failed = true; }
  }
  try { await VDRLocal.clearAll(); } catch { failed = true; }
  await start.renderRecent();
  if (failed) { text('cachemsg', 'clearFailed'); return; }
  text('cachemsg', activeEditor ? 'clearAllDoneOpen' : 'clearAllDone', { count, folders });
};

// 精簡顯示：每句一行，一次看到更多句；只存在這台電腦的瀏覽器。
// Until the user chooses, a window 800 px tall or less starts compact (and follows resizing).
const compactList = $('edcompact'), COMPACT_KEY = 'vdrreview:compact';
const shortWindow = typeof matchMedia === 'function' ? matchMedia('(max-height:800px)') : { matches: false, addEventListener() {} };
let compactChoice = null;
try { compactChoice = localStorage.getItem(COMPACT_KEY); } catch (e) { /* ignore */ }
const showCompact = () => $('edlist').classList.toggle('compact', compactList.checked);
const compactDefault = () => { if (compactChoice === null) { compactList.checked = shortWindow.matches; showCompact(); } };
compactList.checked = compactChoice === null ? shortWindow.matches : compactChoice === '1';
compactList.onchange = () => {
  showCompact(); compactChoice = compactList.checked ? '1' : '0';
  try { localStorage.setItem(COMPACT_KEY, compactChoice); } catch (e) { /* ignore */ }
};
// 「還原版面」 forgets the choice and returns to the default for this window.
compactList.resetDefault = () => {
  compactChoice = null;
  try { localStorage.removeItem(COMPACT_KEY); } catch (e) { /* ignore */ }
  compactDefault();
};
shortWindow.addEventListener('change', compactDefault);
showCompact();

// ---------- 3. AIS CSV ----------
// AIS source rules (AIS_MODES, aisTrack, windowTrack, closest) are in view_vessels.js.
// Times without a zone use the zone field. When it changes they are moved; only where some times name a zone and some do not the files are read
// again, so the text of these is kept.
let aisReading = false, aisDue = 0;   // whether files are being read, and when the page has its next turn
/** Reads a table in steps, so that the page can be used meanwhile: null when it is not `wanted` any more. */
async function readAis(text, zone, wanted) {
  const steps = AISCSV.csvSteps(text, zone);
  let step = steps.next();
  for (; !step.done; step = steps.next()) {
    if (performance.now() < aisDue) continue;
    await VDRProject.yieldTask();
    if (!wanted()) return null;
    aisDue = performance.now() + 8;
  }
  return step.value;
}
/** Brings the rows in use to the zone of the page, also when it changes once more meanwhile. False when other files were chosen, which do the same. */
async function aisToZone(wanted) {
  while (S.csv && S.csvZone !== TZ / 3600) {
    const zone = TZ / 3600;
    if (S.csv.zones !== 'both') S.csv = AISCSV.moved(S.csv, S.csvZone - zone);
    else {
      const parsed = [];
      for (const c of S.csvTexts) { const table = await readAis(c.text, zone, () => wanted() && zone === TZ / 3600); if (table) parsed.push(table); else break; }
      if (!wanted()) return false;
      if (parsed.length < S.csvTexts.length) continue;
      S.csv = AISCSV.merge(parsed);
    }
    S.csvZone = zone;
  }
  aisReport();
  return true;
}
/** The page has another zone. Files being read come in the one it has when they are done. */
function aisFollowsZone() {
  if (!S.csv || aisReading || S.csvZone === TZ / 3600) return;
  const selection = S.csvSelection, wanted = () => selection === S.csvSelection;
  if (S.csv.zones !== 'both') { aisToZone(wanted); return; }
  aisReading = true; start.hold(true); text('csvsum', 'reading');
  aisToZone(wanted).finally(() => { if (wanted()) { aisReading = false; start.hold(false); } });
}
/** The files in use, and those of the last selection that could not be read. */
function aisReport() {
  const csv = S.csv, failed = S.csvFailed, files = S.csvNames.length;
  const span = (a, b) => tr('csvSpan', { start: a.slice(0, 16), end: b.slice(a.slice(0, 10) === b.slice(0, 10) ? 11 : 0, 16) });
  S.csvReport = () => [csv ? esc('✓ ' + tr('csvSummary', { files, rows: csv.rows, ships: Object.keys(csv.tracks).length }) + span(fmtDT(csv.first), fmtDT(csv.last))
    + (csv.skipped ? tr('csvSkipped', { count: csv.skipped }) : '') + (csv.conflicts ? tr('csvConflicts', { count: csv.conflicts }) : '') + (csv.missing.length ? tr('csvNoColumn', { fields: csv.missing.join(tr('sep.list')).toUpperCase() }) : '')) : errHTML(tr('csvUnreadable')), ...failed.map((x) => errHTML(fileError(x.name, x.err)))].join('<br>');
  html('csvsum', S.csvReport);
  start.ships(csv ? [csv.first, csv.last] : null);
}
const filesOf = (e) => { const files = [...e.target.files]; e.target.value = ''; return files; };   // so that a file corrected in the meantime can be chosen again
$('fcsvBtn').onclick = () => $('fcsv').click();
$('aisAloneBtn').onclick = () => $('aisAlone').click();
$('fcsv').onchange = $('fcsvAdd').onchange = (e) => readShips(filesOf(e), false);   // the map has its own: a browser opens the file window only for a click in the same window
$('aisAlone').onchange = (e) => readShips(filesOf(e), true);
/** AIS files were chosen or dropped. @param {File[]} files @param {boolean} alone to be opened without a recording */
async function readShips(files, alone) {
  if (!files.length) return;
  if (alone) start.shipsAlone();
  const selection = S.csvSelection = (S.csvSelection || 0) + 1, wanted = () => selection === S.csvSelection;
  aisReading = true; start.hold(true);
  const box = $('csvsum'); box.hidden = false; text('csvsum', 'reading');
  const texts = [], csvSources = [], parsed = [], failed = [], zone = TZ / 3600;
  try {
    for (const f of files) {
      let tables = [], source = null;
      try {
        // One read per file: the recorded hash describes exactly the bytes that are parsed.
        const buf = new Uint8Array(await f.arrayBuffer());
        source = { file: f.name, bytes: buf.byteLength, sha256: await sha256(buf) };
        tables = /\.zip$/i.test(f.name) ? (await AISCSV.unzipCsvs(buf, failed)).map(c => ({ name: f.name + '／' + c.name, text: c.text })) : [{ name: f.name, text: AISCSV.decodeText(buf) }];
      } catch (err) { failed.push({ name: f.name, err }); }
      if (!wanted()) return;
      for (const c of tables) {
        try {
          const table = await readAis(c.text, zone, wanted);
          if (!table) return;
          if (!table.rows) throw uiError('csvNoPosition', { count: table.skipped });
          parsed.push(table); texts.push(c);
          if (!csvSources.includes(source)) csvSources.push(source);
        } catch (err) { failed.push({ name: c.name, err }); }
      }
    }
    S.csvFailed = failed;
    // When none could be read, the tracks loaded before stay.
    if (texts.length) {
      S.csv = AISCSV.merge(parsed); S.csvZone = zone; S.csvTexts = S.csv.zones === 'both' ? texts : null; S.csvNames = texts.map(c => c.name); S.csvSources = csvSources;
    }
    if (!await aisToZone(wanted)) return;
  } finally { if (wanted()) { aisReading = false; start.hold(false); } }
  // Chosen from the map of a loaded recording: put the new tracks on it.
  if ($('loadpane').hidden) { S.addAis?.(); S.csvTexts = null; }
}

// ---------- 4. 載入 ----------
async function sha256(buf) {
  return VDRProject.sha256(buf);
}

const { warmDisplay, hlvDecode } = VDRJobs.displays({ source: HLV_WORKER_SRC, limit: workerLimit, uiError, target: window });

const confirmLayout = () => confirm(tr('confirmLayout'));
/** @param {VDRRecordingFiles} cls @param {string} contents @param {string} identity @param {boolean} remember */
function keptUnder(cls, contents, identity, remember) {
  return cls.furuno?.layout === 'split'
    ? ReviewState.splitIdentity(() => localStorage, contents, identity, remember ? confirmLayout : null)
    : ReviewState.earlierIdentity(() => localStorage, contents, identity, remember);
}
// Preview and load can overlap. Share the two inventories only for this selection,
// never the storage lookup or the confirmation of a split recording's layout.
/** @type {WeakMap<VDRRecordingFiles, Promise<VDRRecordingIds>>} */
const recordingIds = new WeakMap();
/** @param {VDRRecordingFiles} cls @param {boolean} [remember]
 * @param {(done: number, total: number) => void} [onProgress] @returns {Promise<VDRKnownRecording>} */
async function knownAs(cls, remember = false, onProgress) {
  let ids = recordingIds.get(cls);
  if (!ids) {
    ids = VDRLocal.recordingIdentity(cls, sha256, onProgress).then(async identity =>
      ({ identity, contents: await VDRLocal.recordingContents(cls, sha256) }));
    recordingIds.set(cls, ids);
    ids.catch(() => recordingIds.delete(cls));
  }
  const { identity, contents } = await ids;
  return { identity, contents, recording: keptUnder(cls, contents, identity, remember) };
}

/** The longest period read before it is asked for: a day, which an export of a whole day exceeds by some moments. What is read of it stays in memory meanwhile. */
const AHEAD_MS = 25 * 3600000;
/**
 * Reads what the main screen needs of the sentences and pictures of a period. Nothing is shown, stored or kept for the page here: it also runs while the period can still be changed.
 * @param {{ cls: VDRRecordingFiles, W0: number, W1: number, kept: VDRScreenIndex | null, wanted: () => void, unread: (error: any) => void, show: (key: string, part?: { done: number, total: number }) => void }} what
 *   cls: the files, hashed; W0, W1: the period in UTC ms; kept: the pictures read before; wanted: throws when the reading no longer is;
 *   unread: hears of what the main screen opens without, and throws when the reading is given up for it; show: how far it is
 */
async function readPeriod({ cls, W0, W1, kept, wanted, unread: without, show }) {
  let pictures = null;
  /** @type {any} */
  const read = {}, blocks = blockJobs(), pause = () => { wanted(); return VDRProject.yieldTask(); };
  try {
    const recs = []; read.logSources = [];
    const unreadLogs = [];
    // Include the entire allowed clock adjustment, plus 10 min of alert history.
    const guard = 70 * 60000;
    const inScope = (l) => l.start < W1 + guard && l.start + 60000 > W0 - guard;
    const logs = cls.logs.filter(inScope);
    // FURUNO：每個 15 秒區塊讀一次，同時取 NMEA（serial）、雷達畫面的頭與數位輸入狀態（sporadic）。
    // 沒有算過雜湊（不在錄音識別碼內）的區塊不讀。
    const extras = cls.furuno ? { radar: [], charts: [], digital: [], analog: [], alarms: [], alarmSkipped: 0, serialSkipped: 0, errors: [], unverified: 0, sporadicRead: 0 } : null;
    const sources = cls.furuno ? cls.furunoBlocks.filter(inScope) : logs;
    const addFuruno = (r, l) => {
      for (const x of r.records) recs.push(x);
      for (const f of r.radar) extras.radar.push({ ...f, path: f.path || l.path, block: l.block, blockId: l.blockId, blockStart: l.start });
      extras.charts.push(...r.charts);
      if (r.digital) { extras.digital.push(...r.digital); extras.analog.push(...r.analog); extras.sporadicRead++; }
      for (const a of r.alarms) extras.alarms.push(a);
      extras.alarmSkipped += r.alarmSkipped;
      extras.serialSkipped += r.serialSkipped || 0;
      for (const e of r.errors) extras.errors.push({ ...e, path: l.path });
    };
    for await (const { item, result } of VDRSources.navigationFiles(sources, { sha256, blocks, uiError })) {
      wanted();
      if (!result) { extras.unverified++; continue; }
      if (extras) addFuruno(result.r, item);
      else for (const x of result.r) recs.push(x);
      if (result.source) read.logSources.push(result.source);
      if (result.unread) unreadLogs.push(result.unread);
    }
    // What could not be read, each file once: an empty log is known since the folder was read. The sentences of a period are those of the corrected time (`offset` s), the sound is not.
    const early = cls.unread || [], unread = [...early, ...unreadLogs.filter(f => !early.some(e => e.path === f.path))];
    read.unreadWithin = (from, to, offset) => unread.filter(f => { const by = f.sentences ? offset * 1000 : 0; return f.start < to + by && f.until > from + by; });
    read.veeDiagnostics = await VDRSources.diagnostics((cls.veeDiagnostics || []).filter(inScope), sha256);
    read.screens = null;
    if (!cls.furuno && (cls.screens?.length || cls.screenTexts?.length)) {
      const x = await VDRSources.screens({
        files: cls.screens || [], texts: cls.screenTexts || [], from: W0 - guard, to: W1 + guard,
        kept, sha256, unread: without, openPool: () => VDRJobs.integrity(INTEGRITY_WORKER_SRC, workerLimit),
        progress(done, total) {
          wanted();   // every reader stops at its next picture
          if (done % 25 && done !== total) return;
          show('readScreens', { done, total });
        }
      });
      read.screens = x.screens; pictures = x.read;
    }
    read.extras = extras;
    const checks = new Uint8Array(recs.length); await VDR.markCut(recs, checks, pause);
    const whole = checks.includes(2) ? recs.filter((_, i) => !checks[i]) : recs;   // for those that do not read `checks`
    const nav = await VDR.navSeries(recs, pause, checks), ais = await VDR.decodeAis(recs, pause, checks, !!cls.vee);
    read.aisTexts = ais.texts; read.fixChanges = [...nav.fixChanges, ...ais.fixChanges];
    // .vee 的設定要先讀：舵令的校正與舵機泵各欄位的意思，寫在錄音自帶的顯示版面裡。
    let veeConfig = null, veeConfigError = null;
    if (cls.veeSettings?.length) {
      try {
        veeConfig = await VDRVee.readInventory(cls.veeSettings, sha256);
        read.veeAudio = veeConfig.audio;
      }
      catch (e) { if (e.i18nKey === 'core.stream.hashMismatch') throw e; without(e); veeConfigError = e; }
    }
    const steering = veeConfig?.steering || null;
    const serials = (cls.hldb || cls.dm100 || cls.itu)?.config?.serials || [], bells = VDR.bellPorts(serials);
    read.conning = await VDR.conningSeries(recs, pause, checks, steering, bells); read.raw = await VDR.sourceIndex(recs, pause);
    if (nav.otherHeadings.length) read.conning.values.instrumentHeading = [...(read.conning.values.instrumentHeading || []), ...nav.otherHeadings];
    // 類比輸入與 HLD-B、Danelec 的接點；舵角、舵令、轉速只在錄音沒有標準句子時，才拿換算後的輸入補上。
    read.inputs = extras ? { analog: VDRInputs.voltages(extras.analog, cls.furuno.analog_configs) }
      : cls.hldb?.config ? await VDRInputs.transducers(whole, cls.hldb.config.sensors, VDR.checksumOk, pause)
        : veeConfig?.contacts ? await VDRInputs.points(whole, veeConfig.contacts, VDR.checksumOk, pause, VDR.hasEngineReport) : null;
    // Switches that carry their name in the sentence; contacts named by HLD-B or Danelec settings are not listed a second time.
    const contacts = extras ? [] : read.inputs?.digital || [];
    const switches = await VDRInputs.switches(whole, VDR.checksumOk, name => VDR.isBellStep(name) || contacts.some(c => c.input === name), pause, r => VDR.hasEngineReport(r.s) || !!read.inputs?.used?.has(r));
    // The settings may name the input: that says more than the address in the sentence.
    for (const d of switches?.digital || []) d.category = serials.find(s => s.port === d.port)?.name || d.category;
    if (switches) read.inputs = read.inputs ? { ...read.inputs, switches } : switches;
    if (read.inputs) VDRInputs.fill(read.conning.values, read.inputs.analog);
    // 資料流清單：實際收到的句子（只統計），FURUNO 另讀第一個區塊的設定列出各輸入。設定讀不出來只在清單註明，不影響核聽；雜湊不符照樣停止。
    // With ROR sentences in the recording the scaled input is not used, so it is not listed as used either.
    const used = steering && { ...steering, order: read.conning.values.order[0]?.tag === 'PDANA' ? steering.order : null,
      registers: (steering.registers || []).filter(x => read.conning.values[x.kind][0]?.tag === 'PMTMRDRM') };
    read.streams = { nmea: await VDR.streamSummary(recs, pause, checks, used, bells), steering: used, scope: [W0 - guard, W1 + guard], blocks: sources.length, config: null, configError: null,
      aisCoverage: ais.coverage, shoreTimes: ais.shoreTimes, versions: cls.furuno ? [] : VDR.jrcVersionSentences(recs) };
    read.jrcConfig = null;
    if (cls.furuno) {
      try { read.streams.config = await VDRFuruno.readInventory(cls.furuno.config_block, sha256); }
      catch (e) { if (e.i18nKey === 'core.stream.hashMismatch') throw e; without(e); read.streams.configError = e; }
    } else if (cls.veeSettings?.length) {
      read.streams.config = veeConfig; read.streams.configError = veeConfigError;
      for (const o of read.streams.nmea) if (read.inputs?.ports.has(o.port)) o.uses.push('inputs');
    } else if (cls.hldb) {
      // HLD-B：設定檔 [Serials] 的串口名稱（S1… ＝ Log 的序列埠 1…），以及 [Channel-N] 的感測器表。
      const c = cls.hldb.config;
      const sensors = (type) => c.sensors.filter((x) => x.type === type).map((x) => ({ id: x.number, name: x.name, category: '', unit: x.unit, input: 'XDR ' + x.id, scale: x.curve }));
      if (c) read.streams.config = { nmea: c.serials.map((x) => ({ key: x.port, port: x.port, name: x.name, equipment: x.sentences.join(',') })), digital: sensors('DI'), analog: sensors('AI') };
      for (const o of read.streams.nmea) if (read.inputs?.ports.has(o.port)) o.uses.push('inputs');
    } else if (cls.dm100) {
      // NVR-9000 式分檔匯出：設定檔 Standard 的串口名稱與設備（CH## ＝ com）。只用來標示名稱。
      const c = cls.dm100.config;
      if (c) read.streams.config = { nmea: c.serials.map((x) => ({ key: x.port, port: x.port, name: x.name, equipment: x.equipment })) };
    } else if (cls.itu) {
      // 每分鐘資料夾的匯出：sys.ini [comX] 的 comid（mNN.txt 的 NN）與設定的句型。只用來標示名稱。
      const c = cls.itu.config;
      if (c) read.streams.config = { nmea: c.serials.map((x) => ({ key: x.port, port: x.port, name: x.name, off: x.off, equipment: x.sentences.join(',') })) };
    } else if (cls.config) {
      // JCY-1900 的 init/vdrinfo.dat、JCY-1800／1850 的 Init/SysInfo.dat：匯出當時的設定，只用來標示聲道位置與感測器名稱；讀不出來就不標示，不影響核聽。
      try {
        const c = cls.config, buf = await c.file.arrayBuffer(), r = /** @type {any} */ (VDR.parseJrcConfig(new Uint8Array(buf), c.path));
        read.jrcConfig = { ...r, path: c.path, bytes: buf.byteLength, sha256: await sha256(buf) };
        // JCY-1800／1850 的 NSK（艏向、航速）沒有埠號，只在找得到唯一一個 VDR 自己送出該句型的埠時才標名稱。
        const nsk = (r.nsk || []).filter((x) => x.equipment || x.model).map((x) => ({ ...x, port: VDR.vrPort(recs, x.sentence) })).filter((x) => x.port != null);
        read.streams.config = { nmea: [...r.sensors.map((x) => ({ key: String(x.id), port: x.id, name: x.equipment, off: x.enabled === false, equipment: x.model })),
          ...nsk.map((x) => ({ key: String(x.port), port: x.port, name: x.equipment, off: x.enabled === false, equipment: [x.model, tr('streams.nsk', { channel: x.channel })].filter(Boolean).join(' ') }))] };
      } catch (e) { without(e); read.streams.configError = e; }
    }
    for (const o of read.streams.nmea) if (switches?.ports.has(o.port) && !o.uses.includes('inputs')) o.uses.push('inputs');
    // JRC 的 event/event###.evt：VDR 自己的事件紀錄。每檔最多 1 萬筆（約 400 kB），全部讀完才知道載入開始時哪些狀況仍在發生；
    // 讀不出來的檔只在資料流清單註明，不影響核聽。
    read.jrcEvents = null;
    if (!cls.furuno && cls.events?.length) {
      const parsed = [], files = [], errors = [];
      for (const f of cls.events) {
        try {
          const buf = await f.file.arrayBuffer(), r = VDR.parseJrcEvents(new Uint8Array(buf), f.path);
          const digest = await sha256(buf);
          for (const event of /** @type {any[]} */ (r.records)) event.file = f.path;
          parsed.push(r); files.push({ file: f.path, bytes: buf.byteLength, sha256: digest, records: r.records.length });
        } catch (e) { without(e); errors.push({ path: f.path, error: e }); }
      }
      read.jrcEvents = { parsed, files, errors };
    }
    // JCY-1900 的 test/<時間>/OP_<時間>.dat：在 VDR 操作面板做資料檢查並儲存時留下的判定（每檔幾百 bytes）。讀不出來的檔只在資料流清單註明。
    read.jrcChecks = null;
    if (!cls.furuno && cls.checks?.length) {
      const items = [], errors = [];
      for (const f of cls.checks) {
        try {
          const buf = await f.file.arrayBuffer();
          items.push({ ...VDR.parseJrcCheck(new Uint8Array(buf), f.path), file: f.path, bytes: buf.byteLength, sha256: await sha256(buf) });
        } catch (e) { without(e); errors.push({ path: f.path, error: e }); }
      }
      read.jrcChecks = { items: items.sort((a, b) => a.t - b.t), errors };
    }
    recs.length = 0;   // each part has what it needs of the sentences; the functions made here would keep the list for as long as the tool is open
    return { ...read, nav, ais, pictures, first: sources.flatMap(l => l.members || l).find(l => (l.block || l).file?.size) };   // `read` stays with the functions made here: what is needed only once is not in it
  } finally { blocks.close(); }
}
/** @typedef {{ of: any[], failed: boolean, result: Promise<any> | null, show: (...said: any[]) => void, follow: (f: (...said: any[]) => void) => void, stop: () => void }} VDRPeriodReading */
let now = /** @type {VDRPeriodReading | null} */ (null), soon = 0;
/** Begins to read a period, when "Load" is pressed or before; the reading before it is no longer wanted. `follow` hears how far it is from then on. @param {any[]} of the files, the period and the language @returns {VDRPeriodReading} */
function reading(of) {
  const [cls, W0, W1] = of;
  let stopped = false, said = /** @type {any[]} */ (['hashStart']), tell = /** @type {((...said: any[]) => void) | null} */ (null);
  const wanted = () => { if (stopped) throw new Error('overtaken'); };
  // Ahead, it is given up at the first file that cannot be read: the disk may be there again when "Load" is pressed, and then all of it is read anew.
  const unread = error => { if (!tell && ['core.fileLost', 'core.furuno.read'].includes(VDRI18n.lostFile(error).i18nKey)) throw error; };
  now?.stop();
  const run = now = /** @type {VDRPeriodReading} */ ({ of, failed: false, show(...words) { said = words; tell?.(...words); }, follow(f) { tell = f; f(...said); }, stop() { stopped = true; } });
  run.result = (async () => {
    // Another period needs the same hashes, another recording does not.
    await knownAs(cls, false, (done, total) => { if (S.cls !== cls) throw new Error('overtaken'); now?.show('hashProgress', { done, total }); });
    wanted(); run.show('readNavigation');
    return readPeriod({ cls, W0, W1, kept: S.indexScreens, wanted, unread, show: (key, part) => { wanted(); run.show(key, part); } });
  })();
  run.result.catch(() => { run.failed = true; });   // whoever waits for it is told; what failed ahead is tried once more
  return run;
}
/** What was begun ahead, when it is this very period. @param {any[]} of */
const begun = of => now && !now.failed && now.of.every((x, i) => x === of[i]) ? now : null;
/** The period in the form was filled in or changed, or there is none now: what it needs is read while the form is being looked at. */
function readAhead() {
  if (S.loading) return;   // what is being loaded is not called off
  const period = S.cls && start.period(), of = period && [S.cls, ...period, VDRI18n.getLocale()];
  if (of && begun(of)) return;
  clearTimeout(soon); now?.stop(); now = null;
  if (of && period[1] - period[0] <= AHEAD_MS) soon = setTimeout(() => reading(of), 300);
}

$('loadbtn').onclick = async () => {
  const chosen = start.begin();
  if (!chosen) return;
  if (!S.cls) {
    try { VDRShips.open({ ...page, S, ...chosen, parseDT, BASEMAPS, rememberBasemap, chartName, chartFrames, languageRefresh }); start.loaded(); S.csvTexts = null; }
    catch (err) { start.failed(err); console.error(err); }
    return;
  }
  const { W0, W1 } = chosen, bar = $('loadbar'), of = [S.cls, W0, W1, VDRI18n.getLocale()], ahead = begun(of), run = ahead || reading(of);
  clearTimeout(soon);
  try {
    run.follow((key, part) => {
      text('loadmsg', key, part);
      if (part?.done) bar.style.width = (part.done / part.total * (key === 'hashProgress' ? 25 : 100)).toFixed(1) + '%';
    });
    const ids = await knownAs(S.cls, true);
    const identified = Object.assign(S, { identity: ids.identity, contents: ids.contents, keptAs: ids.recording });
    // Keep the index and the window for next time. Failure to remember never stops the review.
    // The screen pass adds only the optional screen table to this same
    // inventory. Build the path entries once, without delaying input.
    const index = S.indexKey ? await VDRLocal.indexFiles(S.cls) : null;
    // It is written only with something new in it: with the screens of a long recording it is many megabytes.
    if (index && (S.indexReuse?.identity !== S.keptAs || S.indexReuse?.files !== Object.keys(index).length)) VDRLocal.saveIndex(S.indexKey, { identity: S.keptAs, files: index }, Date.now()).catch(() => {});
    start.remember(S.keptAs);
    const { nav, ais, pictures, first, veeAudio, ...read } = await run.result; now = run.result = null;
    // What was read ahead opens only while its files are there, as when they are read now.
    if (ahead && first) await (first.block || first).file.slice(0, 1).arrayBuffer().catch(e => { throw VDRI18n.lostFile(e, first.path); });
    Object.assign(S, read, { digitalMarks: [], eventMarks: [] });
    if (veeAudio) VDRVee.nameChannels(S.cls.channelInfo, veeAudio);
    if (index && pictures && Object.keys(pictures).length > S.screens.reused) {
      // Other windows of the same folder keep their entries, up to a bound on browser storage.
      const merged = { ...S.indexScreens, ...pictures };
      S.indexScreens = Object.keys(merged).length <= VDRLocal.MAX_INDEXED_SCREENS ? merged : pictures;
      VDRLocal.saveIndex(S.indexKey, { identity: S.keptAs, files: index, screens: S.indexScreens }, Date.now()).catch(() => {});
    }
    text('loadmsg', 'timeline');
    if (S.cls.furuno) VDRFuruno.readWith(blockJobs().run);   // its blocks are unpacked in the background while listening too
    const store = await VDRStream.createStoreAsync({ audio: S.cls.audio, W0, W1, decodeAudio: decodeChannel,
      decoderLimit: workerLimit, cacheLongRecords: true,
      onUpdate: (ch, c, range) => S.refresh?.(ch, range) });
    if (!Object.keys(store.channels).length) throw uiError('noReadableAudio');
    S.skippedChannels = Object.keys(S.cls.audio).sort().filter(ch => !store.channels[ch]); // recorded, but not in this period
    await startMain({ ...chosen, nav, ais, CHS: store.channels, store }, identified);
    start.loaded(); S.csvTexts = null;
    if (S.extras) S.extras.digital.length = S.extras.analog.length = 0;   // the inputs panel has its own lists of them
    bar.style.width = '100%'; text('loadmsg', 'complete');
  } catch (err) {
    recordingIds.delete(S.cls);
    S.identity = S.contents = null; start.failed(err); console.error(err);
  }
};

// ---------- 主畫面 ----------
/** @param {any} loaded the period (W0, W1) and the time of the accident (incident, null when not given) in UTC ms, the name of the case as typed, and what was read of it
 * @param {VDRLoadedFolder} S the same folder as on the start page, now identified */
async function startMain({ W0, W1, incident, name, nav, ais, CHS, store }, S) {
  $('loadpane').hidden = true; $('mainpane').hidden = false;
  document.body.classList.add('reviewing');
  const T0 = W0 / 1000, DUR = (W1 - W0) / 1000;
  const ownM = ais.ownMmsi;
  const ownSt = ownM ? ais.statics[ownM] : null;
  const NAME = (name || (ownSt && ownSt.name) || 'VDR').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_');
  // 無本船 MMSI 時以來源分鐘檔雜湊區分，避免不同船都叫 VDR 而接上同一份進度。
  const SHIP = ownM || NAME, DAY = fmtDT(W0).slice(0, 10);
  const KEY = ReviewState.copyKey(() => localStorage, S.keptAs, DAY);
  let editor = null;
  let exportHistory = [];
  // The case name used by saved work and exports stays separate from the ship's own AIS reports.
  const ownInfo = ais.ownIdentity, heading = name ? NAME : ownInfo?.name || 'VDR';
  function sessionTitle() {
    const start = fmtDT(W0), end = fmtDT(W1), zone = (TZ >= 0 ? '+' : '') + TZ / 3600;
    document.title = tr('documentTitle', { name: heading });
    rawText('sessioninfo', heading + ' · ' + start + ' – ' + (end.startsWith(DAY) ? end.slice(11) : end));
    $('sessioninfo').title = tr('sourceTitle', { start, end, zone, identity: S.identity });
    rawText('sessionName', tr('session.exportName') + ' · ' + NAME);
    rawText('sessionTime', tr('session.period') + ' · ' + start + ' – ' + end + ' UTC' + zone);
    $('ownShip').hidden = $('sessionShip').hidden = !ownInfo;
    if (ownInfo) {
      const shipLine = (vessel) => [tr(ownInfo.conflict ? 'session.conflict' : 'session.own'), vessel,
        ownInfo.mmsi && 'MMSI ' + ownInfo.mmsi, ownInfo.imo && 'IMO ' + ownInfo.imo].filter(Boolean).join(' · ');
      rawText('ownShip', shipLine(ownInfo.name !== heading && ownInfo.name));
      rawText('sessionShip', shipLine(ownInfo.name));
    }
  }
  sessionTitle();
  const legacy = []; // 舊版依時段起點分開存：vdrreview:<船>:<ISO>
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i), m = k && /^vdrreview:(.+):(\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/.exec(k);
      if (m && m[1] === SHIP && fmtDT(Date.parse(m[2])).slice(0, 10) === DAY) legacy.push({ key: k, t0: Date.parse(m[2]) / 1000 });
    }
  } catch (e) { /* ignore */ }
  // ---- 錄音的時鐘（view_clock.js）：錄音檔的時間依檔名推定，校正後才是實際時間 ----
  const clock = VDRClock.create({ $, tr, text, rawText, fmtDT, parseDT, W0, W1, player: () => au, fields: ['exportStart', 'exportEnd'],
    before: () => notes.settle(), moved: clockMoved,
    arrived: () => $('edcompose').focus({ preventScroll: true }) }); // the next key plays or types
  const { now: tNow, start: reviewStart, end: reviewEnd, goTo: seekReport } = clock;
  /** The clock was corrected by so many seconds: everything placed by the corrected time follows. @param {boolean} quiet while a case file is read, which goes on to set the rest */
  function clockMoved(seconds, quiet) {
    refreshEventWindow();
    S.refreshDigitalWindow?.(reviewStart(), reviewEnd());
    refreshOwnLine(); seek.draw(); renderStreams(); coverage.render();
    if (quiet) return;
    refreshCandidates(); otherChanged(true); notes.read(); recalc();
    saveExtra(); renderDataStatus(); if (editor) { editor.clockMoved(seconds); editor.render(); } renderSeq();
  }
  const em = $('editmode');
  try { em.checked = localStorage.getItem('vdrreview:editmode') === '1'; } catch { em.checked = false; }
  document.body.classList.toggle('editing', em.checked);
  em.onchange = () => { document.body.classList.toggle('editing', em.checked); try { localStorage.setItem('vdrreview:editmode', em.checked ? '1' : '0'); } catch (e) { /* ignore */ } };

  const { ownReports, ownAge, own, ownAt } = VDRVesselsView.ownTrack({
    vdo: ais.ownFixes, gps: nav.fixes, changes: S.fixChanges, from: W0, to: W1,
  });
  // The hull model interpolates positions on both sides of a second, so its heading may come from the nearest
  // report up to 3 s either way (1.6.0 used ±2 whole seconds). The ship-state panel still uses past reports only.
  const ownHdgAt = (sec) => VDR.navNearestAt(nav, 'hdg', sec * 1000, 3000)?.value ?? null;
  // Speed and course over ground at the playhead, for the vector on the map.
  const ownValue = (key, ms) => VDR.navSampleAt(nav, key, ms)?.value ?? null;
  const ownMotion = (sec) => { const ms = queryMs(sec); return { sog: ownValue('sog', ms), cog: ownValue('cog', ms) }; };

  // What every view module (view_*.js, export_wav.js) receives. Values that change while reviewing are functions.
  const view = { ...page, S, CHS, W0, W1, T0, DUR, NAME, incident, ofs: clock.offset, ofsBasis: clock.basis, timeAt: clock.at, placeOf: clock.place, reviewStart, reviewEnd, tNow, queryMs, seekReport,
    playBefore, editor: () => editor, saveExtra, reveal: id => layout.reveal(id) };

  // ---- 事件筆記與「記下此刻」（view_notes.js）----
  const notes = VDRNotes.create({ ...view, player: () => au, channel: () => sel.value, changed: () => { saveExtra(); draw(tNow()); queueSeq(); } });

  const ownMid = own.length ? own[Math.floor(own.length / 2)] : [0, 22.6, 120.3];
  // ---- 候選對方船與船體模擬（view_vessels.js）----
  const vessels = VDRVesselsView.create({ ...view, ais, ownM, ownSt, own, ownHdgAt,
    afterModel: () => { resetGhosts(); drawOtherStatic(); tick(); aisNote(); } });
  const { osel, names, aisSources, usedSource, refreshCandidates, candidateLabels, otherChanged, dims, recalc, renderSetSummary, hAt } = vessels;

  // 事件標記與設定（存瀏覽器；也隨編輯檔匯出）
  const radarClock = $('radarClock');
  // A size that cannot be one is left out: it must never stand in the way of saving the transcript.
  const sizes = who => ['A', 'B', 'C', 'D'].map(k => { const v = $(who + k).value; return v !== '' && +v >= 0 && +v <= 10000 ? +v : null; });
  // Up to 1.77 a side of 0 was saved as nothing: where AIS says 0 it is that.
  const putSizes = (who, saved, said) => VDRVesselsView.sides(saved, said).forEach((v, i) => { $(who + 'ABCD'[i]).value = v ?? ''; });
  const extra = {
    notes: notes.from,
    get: () => ({ radar_clock: radarClock.value, events: notes.text(), note_duration_ms: W1 - W0, other: osel.value, ais_source: $('aisSource').value, fixed: $('fixed').checked, time_offset_s: clock.offset(), time_offset_basis: clock.basis(),
                  own_dims: sizes('o'), other_dims: sizes('t'), transcription_exports: exportHistory }),
    set: (input, origin = {}) => {
      const x = { ...defaultExtra, ...input };
      setRadarClock(x.radar_clock);
      exportHistory = Array.isArray(x.transcription_exports) ? x.transcription_exports.slice(-100) : [];
      $('aisSource').value = VDRVesselsView.AIS_MODES.includes(x.ais_source) ? x.ais_source : 'vdr-first';
      if (x.time_offset_s != null) clock.set(+x.time_offset_s || 0, x.time_offset_basis || '', true);
      if (x.events != null) $('events').value = notes.from(x, origin);
      refreshCandidates(x.other);
      otherChanged();
      if (x.fixed != null) $('fixed').checked = x.fixed;
      if (x.own_dims) putSizes('o', x.own_dims, ownSt);
      if (x.other_dims) putSizes('t', x.other_dims, ais.statics[osel.value]);
      notes.read(); recalc(); renderDataStatus(); renderSeq();
    },
  };
  function saveExtra(changed = true) { if (changed && editor) editor.changed(); }
  const defaultExtra = extra.get();
  // A nearby AIS target is not automatically the investigated vessel. User selects it.

  // Clicking a target on the map or in the target table selects it as the other vessel, as the list in the navigation tab does.
  const chooseOther = (m) => { if (osel.value !== m && vessels.choose(m)) osel.dispatchEvent(new Event('change')); };

  // ---- 地圖（view_map.js）----
  const mapView = VDRMapView.create({ ...view, ownM, own, ownAt, ownMid, ownHdgAt, ownMotion, BASEMAPS, rememberBasemap, chartName, chartFrames,
    osel, names, aisSources, stations: ais.stations, otherTrack: vessels.otherTrack, dims, samples: vessels.samples, hAt, chooseOther });
  const { map, ownMarker, drawMap, drawOtherStatic, refreshOwnLine, mapLabels, tileSt, resetGhosts } = mapView;

  // A recording without other vessels' AIS (many VDRs were never connected to it) offers the import on the map.
  let aisNoteKey = null;
  function aisNote() {
    const none = !Object.keys(aisSources.vdr).length && !Object.keys(aisSources.gatehouse).length;
    const key = none ? S.csvReport || 'none' : '';
    if (key === aisNoteKey) return;
    aisNoteKey = key; $('aisNote').hidden = !none;
    if (none) html('aisNote', () => esc(tr('map.noAis')) + ' <button type="button" class="linkbtn">' + esc(tr('map.addAis')) + '</button>' + (S.csvReport ? '<br>' + S.csvReport() : ''));
  }
  $('aisNote').onclick = (e) => { if (e.target.closest('button')) $('fcsvAdd').click(); };
  S.addAis = () => { vessels.importNames(); refreshCandidates(); otherChanged(true); recalc(); mapView.ownHistory(); };

  // ---- 音訊 ----
  const sel = $('ch'); sel.innerHTML = '';
  const optionText = (o) => { const rate = CHS[o.value]?.rate; o.textContent = chLabel(o.value, rate, false, false, chWhere(o.value)); o.title = chLabel(o.value, rate, true); };
  const selTitle = () => { sel.title = sel.selectedOptions[0]?.title || ''; };
  for (const k of Object.keys(CHS)) { const o = document.createElement('option'); o.value = k; optionText(o); sel.appendChild(o); }
  selTitle();
  // Several channels at once are chosen elsewhere: the last row of the menu, which cannot be chosen, says where.
  const together = document.createElement('optgroup'), togetherText = () => { together.label = tr('hearTogether'); };
  if (Object.keys(CHS).length > 1) { togetherText(); sel.appendChild(together); }
  const au = VDRPlayer.create({ element: $('au'), store, channel: sel.value, mix, status: (value, meta) => {
    if (meta?.key && meta.paramKeys) html('playstatus', () => esc(VDRI18n.errorText({ i18nKey: meta.key, i18nParams: meta.params, i18nParamKeys: meta.paramKeys })));
    else if (meta?.key) text('playstatus', meta.key, meta.params, true); else rawText('playstatus', value);
  } });
  // The player changes first: between two listeners of a choice made by hand the browser runs what was put off, so whatever
  // shows the channels heard has to come after it.
  sel.addEventListener('change', setCh);
  const sound = VDRSoundView.create({ ...view, au, sel });
  window.__vdrReview = { store, player: au, channels: CHS, W0, W1, map, ship: ownMarker };
  // Waveform look-ahead is limited to the visible rows/window. A new view
  // cancels obsolete analysis instead of queuing the whole recording.
  let waveformRequest = null;
  let mediaFrame = null;
  let statusChanged = false, gapsChanged = false, coverChanged = false;
  // Combine paints for records finishing in the same frame and flush before
  // reporting that the waveform is ready.
  function flushMedia() {
    if (mediaFrame === null) return;
    cancelAnimationFrame(mediaFrame); mediaFrame = null;
    if (statusChanged) renderDataStatus();
    editor?.refreshMedia?.();
    if (gapsChanged) seek.draw();
    if (coverChanged) coverage.render();
    statusChanged = gapsChanged = coverChanged = false;
  }
  function requestWaveforms(channels, start, end) {
    const names = [...new Set(channels)].filter(ch => CHS[ch]).sort();
    const a = Math.max(0, start), b = Math.min(DUR, end);
    if (!names.length || !Number.isFinite(a) || !Number.isFinite(b) || b <= a) return Promise.resolve(null);
    const key = names.join(',') + ':' + a + ':' + b;
    if (waveformRequest?.key === key) return waveformRequest.promise;
    waveformRequest?.controller.abort();
    const controller = new AbortController();
    const promise = store.ensureEnvelopes(names, a, b, { signal: controller.signal }).finally(flushMedia);
    waveformRequest = { key, controller, promise };
    return promise;
  }
  window.addEventListener('pagehide', () => { waveformRequest?.controller.abort(); });
  function setCh() { au.setChannel(sel.value).catch(e => { html('playstatus', () => esc(tr('switchFailed', { message: errorText(e) }))); }); }
  sel.addEventListener('change', selTitle);
  const elapsed = s => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = Math.floor(s % 60); return (h ? pad(h) + ':' : '') + pad(m) + ':' + pad(sec); };
  function playerControls() { rawText('playbtn', (au.paused ? '▶ ' : '⏸ ') + VDRI18n.t(au.paused ? 'action.play' : 'action.pause')); $('radarPlay').textContent = au.paused ? '▶' : '⏸'; $('seek').value = au.currentTime; $('playelapsed').textContent = $('seek').title = elapsed(au.currentTime) + ' / ' + elapsed(DUR); }
  // Pausing with the mouse while typing keeps the line open, like Esc does.
  $('playbtn').onmousedown = (e) => e.preventDefault();
  const play = () => au.play().catch(e => { rawText('playstatus', errorText(e)); });
  // The clock also clamps to the start of the loaded recording. Keep the current speed and mix.
  function playBefore(ms) {
    editor.continuous();
    seekReport(ms - 10000);
    if (au.paused) play();
  }
  $('playbtn').onclick = () => { if (au.paused) play(); else au.pause(); };
  // ---- 進度條與總覽（view_seek.js）----
  const seek = VDRSeek.create({ ...view, au, sel, play, moved: playerControls });
  // The player always sends timeupdate on a jump. Only listeners that need the reason for the jump
  // (such as the editor) also need seeked, which the native audio element may repeat.
  for (const ev of ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata']) au.addEventListener(ev, playerControls);
  $('exportStart').value = fmtDT(W0); $('exportEnd').value = fmtDT(W1);
  playerControls();

  // ---- 操船資料（view_conning.js）----
  for (const id of ['conningGauges', 'conningRudder', 'conningList', 'movePick', 'ownValue', 'ownSide', 'moveList', 'moveStatus', 'movesMissing', 'eventList', 'eventCount']) { htmlBindings.delete(id); $(id).textContent = ''; }
  const conning = VDRConningView.create({ ...view, nav });
  const { tick: conningTick } = conning;

  // ---- 曲線（view_plot.js）----
  const plot = VDRPlotView.create({ ...view, nav, au, noteMarkers: notes.marks, samples: vessels.samples, tick, navNear: (t, k) => near(t, k), hAt,
    conningRows: conning.rows, lever: code => conning.coded('lever', code) });
  const { draw } = plot;
  const values = VDRValues.create({ ...view, nav, ownReports, ownAge, lanes: plot.windowLanes });
  // Round only floating-point noise at the microsecond scale. Do not include future reports.
  function near(t, k) { return VDR.navAt(nav, k, queryMs(t)); }
  function navigationLabels(t, s) {
    $('clock').textContent = fmtClock(t);
    // Keep the date in step with the large clock's displayed tenth of a second.
    const day = fmtDT(Math.round(t * 10) * 100).slice(0, 10) + ' ' + VDRReport.zoneName(TZ / 3600);
    if ($('clockDate').textContent !== day) $('clockDate').textContent = day;
    clock.tick(t);
    const f = (k, n) => { const r = near(t, k); return n + ' ' + (r ? r[0].toFixed(1) + (r[1] ? tr('navOffset', { seconds: (r[1] > 0 ? '+' : '') + r[1] }) : '') : '—'); };
    $('vsog').textContent = VDR.goesAstern(nav, queryMs(t)) ? tr('now.astern', { value: f('sog', 'SOG') }) : f('sog', 'SOG'); $('vstw').textContent = f('stw', 'STW'); $('vhdg').textContent = f('hdg', 'HDG');
    $('dist').classList.toggle('none', s?.[4] == null);
    const distance = s && s[4] != null ? (s[4] <= 0.05 ? tr('hullOverlap') : tr('hullApprox', { distance: s[4].toFixed(0) })) : '—';
    rawText('dist', tr('hullDistance', { distance: s?.[4] != null && s[6] ? tr('hullByCog', { distance }) : distance }));
  }
  // ---- 雷達與 ECDIS 畫面（view_radar.js）----
  const radar = VDRRadarView.create({ ...view, au, htmlBindings, framesByMember: VDRSources.framesByMember, warmDisplay, hlvDecode, sha256 });
  const { tick: radarTick, setClock: setRadarClock } = radar;

  // ---- 數位與類比輸入（view_digital.js）----
  const digital = VDRDigitalView.create(view);
  const { tick: digitalTick } = digital;

  // ---- 原始句子（view_raw.js）----
  const raw = VDRRawView.create(view);
  const { tick: rawTick } = raw;

  const analyse = (channels, start, end, signal) => store.ensureEnvelopes(channels, start, end, { signal }).finally(flushMedia);
  // ---- 找操船動作（view_moves.js）：聲音只分析候選時段，和波形共用同一份分析結果 ----
  const moves = VDRMoves.create({ ...view, nav, conningRows: conning.rows, conningTick, lever: code => conning.coded('lever', code), timeLink: raw.timeLink, clockMs: raw.clockMs,
    activity: ch => VHF[ch] || [], analyse });

  // ---- 警報與事件、事件序列（view_events.js）----
  const events = VDREventsView.create({ ...view, au, coded: conning.coded, pumpText: conning.pumpText, digital, timeLink: raw.timeLink, clockMs: raw.clockMs, noteMarkers: notes.marks, shipAt: ms => ship.briefAt(ms) });
  const { refreshWindow: refreshEventWindow, renderSeq, queueSeq, tick: eventTick, investigationEventsCsv } = events;

  // ---- 當下船況（view_ship.js）----
  const targets = VDRTargets.create({ ...view, au, ais, ownValue, own, ownReports, ownAge, ownHdgAt, dims, names, aisSources, osel, chooseOther });
  const ship = VDRShipView.create({ ...view, nav, ownReports, ownAge, conningRows: conning.rows, conningValue: conning.value, showTelegraph: moves.showTelegraph, showAlerts: events.showAlerts });
  const { tick: shipTick, shipState } = ship;


  /** Updates one panel; an error in it is reported and leaves the others running. */
  const alone = (show, ...given) => { try { return show(...given); } catch (e) { queueMicrotask(() => { throw e; }); } };
  const panels = [draw, radarTick, digitalTick, conningTick, moves.tick, targets.tick, eventTick, rawTick, shipTick];
  function tick() {
    const t = tNow(), hulls = alone(drawMap, t);
    alone(navigationLabels, t, hulls);
    for (const show of panels) alone(show, t);
  }
  let lastUpdate = 0;
  const updatePlayback = () => { lastUpdate = performance.now(); tick(); };
  au.addEventListener('timeupdate', updatePlayback);
  setInterval(() => { if (!au.paused && performance.now() - lastUpdate >= 240) updatePlayback(); }, 250);
  // Step buttons only nudge the playhead, so a line being typed stays open and keeps focus.
  document.querySelectorAll('[data-j]').forEach((b) => {
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { if (editor) editor.nudge(Number(b.dataset.j)); else au.currentTime = Math.max(0, au.currentTime + Number(b.dataset.j)); };
  });
  // A message beside the clock goes away after eight seconds.
  const playNote = $('playstatus');
  let noteTimer = 0;
  new MutationObserver(() => {
    playNote.title = playNote.textContent; playNote.classList.remove('past');
    clearTimeout(noteTimer); noteTimer = setTimeout(() => playNote.classList.add('past'), 8000);
  }).observe(playNote, { childList: true, characterData: true, subtree: true });
  // An error nobody foresaw: its panel may have stopped at an earlier time, which must not look like the present.
  // What browsers report about their own work carries no error.
  window.addEventListener('error', e => { if (e.error) text('playstatus', 'playback.fault', {}, true); });

  // ---- 資料流清單與本聲道資料狀況（view_streams.js）----
  const { renderStreams, renderDataStatus, versionInfo } = VDRStreamsView.create({ ...view, nav, sel, codecName, fmtDur, fmtOffset, clockRest, CLOCK_WARN_S,
    named: events.named, inputConf: events.inputConf, screenFrameInfo: events.screenFrameInfo,
    checkSummary: events.checkSummary, checkItem: events.checkItem });
  $('datast').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) au.currentTime = Math.max(0, +b.dataset.t - 1); });
  sel.addEventListener('change', renderDataStatus); sel.addEventListener('change', seek.draw);
  au.addEventListener('mixchange', seek.draw);
  osel.onchange = () => { otherChanged(); saveExtra(); recalc(); };
  // The sizes come from the vessel, not from the source of its positions: those corrected by hand stay while it stays the same one.
  $('aisSource').onchange = () => { const before = osel.value; refreshCandidates(); otherChanged(osel.value === before); saveExtra(); recalc(); };
  $('fixed').onchange = () => { saveExtra(); recalc(); };
  $('recalc').onclick = () => { saveExtra(); recalc(); };
  for (const p of ['o', 't']) for (const k of ['A', 'B', 'C', 'D']) $(p + k).onchange = () => saveExtra();

  // ---- 各來源錄到的時段（view_coverage.js）----
  const coverage = VDRCoverage.create({ ...view, au, nav, ais, radarUnits: radar.units, fmtDur, seekTicks: VDRSeek.ticks });

  // Progress, "downloaded" and "canceled" lie over the panels below the player, so that no button moves; the last two go after
  // a while. Errors stay and have a row of their own.
  const exported = $('exportstatus');
  // The answer to these is in the transcript panel: an earlier failure must not seem to be about them.
  for (const id of ['exportCopy', 'exCopy', 'exSheet', 'exCsv', 'exSrt']) $(id).addEventListener('click', () => { if ($('exportCancel').hidden) rawText('exportstatus', ''); });
  let exportedTimer = 0;
  new MutationObserver(() => {
    clearTimeout(exportedTimer);
    if (/\.(?:exportReady|asrReady|asrSkipped|videoReady|exportCancelled)$/.test(exported.dataset.i18n || '')) exportedTimer = setTimeout(() => rawText('exportstatus', ''), 12000);
  }).observe(exported, { childList: true, characterData: true, subtree: true });

  // ---- 匯出的起訖與聲道（export_range.js）----
  const exportRange = VDRExportRange.create({ ...view, au, sel, parseDT: clock.read });

  // ---- 匯出聲道 WAV ＋ 來源清單（export_wav.js）----
  /** @param {string} name @param {string} [key] */
  const downloaded = (name, key) => editor?.downloaded(name, key);
  const { downloadArchive, bundleEntries, bundleFits, exportClip } = VDRExportWav.create({ ...view, au, decodeChannel, decoderLimit: workerLimit, range: exportRange, downloaded,
    subtitles: (ch, start, end) => editor?.subtitles(ch, (start - W0) / 1000, (end - W0) / 1000),
    radarClock, radarUnits: radar.units, osel, usedSource, versionInfo,
    exportHistory: () => exportHistory, setExportHistory: list => { exportHistory = list; } });

  // ---- 匯出影片（export_video.js）----
  VDRExportVideo.create({ ...view, au, store, radar, nav, ownReports, ownAge, osel, targetRows: targets.rows, shipItems: ship.items, range: exportRange, downloadArchive, downloaded });

  // ---- 逐字稿 ----
  // VHF is the editor's legacy map name; activity candidates now cover every
  // channel. Unknown/missing samples break candidates instead of implying quiet.
  const VHF = {}, ENV = {};
  for (const [k, c] of Object.entries(CHS)) ENV[k] = c.env;
  function refreshActivity(ch, changed) {
    for (const k of ch ? [ch] : Object.keys(CHS)) {
      const c = CHS[k];
      if (c) VHF[k] = c.decoder?.length === 0 ? [] : DSP.segments(c.env, 64, 1.5, 0.5, c.envKnown, VHF[k], changed);
    }
  }
  refreshActivity();
  notes.read(); otherChanged(); recalc();
  renderDataStatus(); renderStreams();
  const coverageInfo = {};
  function updateCoverage(ch) {
    for (const k of ch ? [ch] : Object.keys(CHS)) {
      const qa = CHS[k].qa;
      coverageInfo[k] = { gaps_s: qa.gaps, overlaps_s: qa.overlaps, rejected_files: qa.bad.length,
        pending_records: qa.pending_records, indexed_only: qa.indexedOnly };
    }
  }
  updateCoverage();
  activeEditor?.disposeI18n?.();
  // Leaving the page stops an export that is not finished: that is asked first, as with work that is not saved.
  const exporting = () => !$('exportCancel').hidden;
  $('changeSource').onclick = () => {
    const lost = [exporting() && 'changeSourceExport', editor?.dirty() && (editor.caching() ? 'changeSourceUnsaved' : 'changeSourceLost')].filter(Boolean);
    if (lost.length && !confirm(lost.map(key => tr(key)).join('\n'))) return;
    editor?.leave(); location.reload();
  };
  activeEditor = editor = Editor.init({ au, sel, channels: Object.keys(CHS), T0, LT: TZ, ENV, ENVR: DSP.ENV_RATE, VHF, KEY, NAME, orderedIntervals: true,
    channelShort: ch => chLabel(ch, 0, false, true), channelKind: chKind,
    investigationEventsCsv, unresolvedNotes: notes.unresolved, incident,
    recordingId: S.identity, contentId: S.contents, keptAs: S.keptAs, confirmLayout: S.cls.furuno?.layout === 'split' ? confirmLayout : null,
    bundleEntries, bundleFits, downloadArchive, exportClip, exportRange, wav: (ch) => CHS[ch], extra, defaultExtra, exports: (list) => list ? (exportHistory = list) : exportHistory, forgetLocal: async ids => { for (const id of ids) await VDRLocal.forgetRecording(id); await start.renderRecent(); },
    caseFile: { get: () => VDRLocal.caseFile(KEY), keep: (handle, mark) => VDRLocal.rememberCase(KEY, { identity: S.keptAs, handle, mark }, Date.now()).catch(() => {}) }, ofs: clock.offset, legacy, dur: DUR, gaps: (ch) => (CHS[ch] ? CHS[ch].qa.gaps : []), pending: ch => CHS[ch]?.qa.pending_records || 0, envKnown: ch => CHS[ch]?.envKnown, tones: ch => CHS[ch]?.tones, coverage: coverageInfo,
    requestWaveforms, analyse, exporting, channelLabels: ch => chLabel(ch),
    shipState, channelDetails: ch => [chPlaces(ch), CHS[ch]?.rate ? tr('channel.rateOnly', { rate: CHS[ch].rate / 1000 }) : ''].filter(Boolean).join(tr('channel.listSep')), onChange: () => { seek.draw(); queueSeq(); plot.transcriptChanged(); } });
  // After the editor has saved the last position, ignore late reads from a page that cannot return.
  window.addEventListener('pagehide', e => { if (!e.persisted) au.destroy(); });
  const layout = VDRLayout.init($, () => { radar.arrange(); radarTick(tNow()); }, () => editor.refreshMedia());
  // Keep the activity bands and exportable coverage synchronous.
  S.refresh = (ch, changed) => {
    // The status describes only the selected channel. Of the audio data,
    // only its gaps affect the overview. refreshQA replaces the gap array
    // when boundaries change. Selection and cue edits redraw independently.
    const other = coverageInfo[ch].gaps_s !== CHS[ch].qa.gaps;
    if (other) coverChanged = true;
    if (ch === sel.value) {
      statusChanged = true;
      if (other) gapsChanged = true;
    }
    updateCoverage(ch);
    if (changed) refreshActivity(ch, changed);
    if (mediaFrame === null) mediaFrame = requestAnimationFrame(flushMedia);
  };
  // With an accident time the playing begins there, unless this browser knows where the last visit stopped.
  if (incident != null && incident >= reviewStart() && incident <= reviewEnd()) seekReport(incident);
  editor.goBack();
  await au.ready.catch(() => {}); // the player says why it cannot read the first minute, and playing tries again
  renderDataStatus(); tick(); seek.draw(); queueSeq();
  const refreshMainLanguage = () => {
    sessionTitle(); candidateLabels(); mapLabels(true); tileSt(); clock.refreshLanguage(); seek.draw();
    for (const option of sel.options) if (option !== together) optionText(option);
    togetherText(); selTitle(); exportRange.refreshLanguage();
    playerControls(); renderSetSummary(); renderDataStatus();
    const now = tNow(); navigationLabels(now, hAt(now)); digitalTick(now); conningTick(now); moves.tick(now); events.refreshLanguage(now); rawTick(now); ship.refreshLanguage(now);
    radar.refreshLanguage(); plot.refreshLanguage();
    mapView.refreshStatus();
    sound.refreshLanguage(); targets.refreshLanguage(now); values.refreshLanguage();
  };
  if (activeLanguageRefresh) languageRefresh.delete(activeLanguageRefresh);
  activeLanguageRefresh = refreshMainLanguage; languageRefresh.add(refreshMainLanguage);
  window.addEventListener('pagehide', e => { if (!e.persisted) languageRefresh.delete(refreshMainLanguage); });
}
})();
