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
function uiError(key, params = {}) { const error = new Error(tr(key, params)); error.uiKey = key; error.uiParams = params; error.i18nKey = 'appui.' + key; error.i18nParams = params; return error; }
const errorText = error => error?.uiKey ? tr(error.uiKey, error.uiParams) : VDRI18n.errorText(error);
// A reason with the file it is about, which not every reason names.
const fileError = (path, error) => { const m = errorText(error); return !path || m.includes(path) ? m : path + tr('sep.colon') + m; };
// Where no channel has a file for more than half a minute, in order of time, in ms. (A second lost between two files is no news here.)
function silentSpans(audio) {
  const iv = Object.values(audio).flat().map(f => [f.start, f.start + f.duration * 1000]).sort((a, b) => a[0] - b[0]), spans = [];
  let end = iv.length ? iv[0][0] : 0;
  for (const [a, b] of iv) { if (a - end > 30000) spans.push([end, a]); end = Math.max(end, b); }
  return spans;
}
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
// The manual is part of this file: it opens offline and always matches this version. It exists in Chinese and
// English: Chinese for both Chinese interfaces, English otherwise. One tab is reused.
const manualUrls = {};
$('openManual').onclick = () => {
  const written = VDRI18n.getLocale().startsWith('zh') ? 'zh' : 'en';
  manualUrls[written] ||= URL.createObjectURL(new Blob([MANUAL[written]], { type: 'text/html;charset=utf-8' }));
  window.open(manualUrls[written], 'vdr-manual')?.focus();
};
// Lightweight sheets never replace the focused editing nodes underneath.
const sheets = [...document.querySelectorAll('#about, .edfoot > details')];
document.addEventListener('click', e => {
  for (const d of sheets) {
    if (!d.open || d.contains(e.target)) continue;
    if (d.id === 'transcriptionFlow' && $('srtImportPanel')?.hidden === false) continue;
    d.open = false;
  }
});
$('buildinfo').textContent = `v${BUILD_INFO.version} · git ${BUILD_INFO.commit} · ${BUILD_INFO.built_at.slice(0, 16).replace('T', ' ')} UTC`;
const pad = (n) => String(n).padStart(2, '0');
let TZ = 8 * 3600; // 當地時區（秒）
/** @type {any} */
const S = { cls: null, csv: null, csvNames: [], csvSources: [], selection: 0, charts: [] };
let activeEditor = null, activeLanguageRefresh = null;
VDRUpdate.init({ $, version: BUILD_INFO.version, isDirty: () => !!activeEditor?.dirty() });

function fmtDT(ms) { return fmtDTAt(ms, TZ); }
function fmtDTAt(ms, zone) { const d = new Date(ms + zone * 1000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + (d.getUTCMilliseconds() ? '.' + String(d.getUTCMilliseconds()).padStart(3, '0') : ''); }
function parseDT(s) { return ReviewState.parseDateTime(s, TZ); }
// Operating notes sit under one collapsed ⓘ in every tool.
const infoNote = text => '<details class="info"><summary>' + esc(VDRI18n.t('ui.noteToggle')) + '</summary><p class="note">' + esc(text) + '</p></details>';
// 資料來源名稱：JRC 埠號；FURUNO c＝序列埠、d＝網路感測器；a＝類比輸入，用設定裡的名稱（inputs.js）。
const inputName = (p) => S.inputs?.analog.find(a => a.key === p)?.name;
const sourceLabel = (p) => p == null ? tr('streams.noSource') : typeof p === 'number' ? tr('streams.port', { number: p })
  : /^c\d+$/.test(p) ? tr('streams.serial', { number: p.slice(1) }) : /^d\d+$/.test(p) ? tr('streams.lan', { number: p.slice(1) }) : inputName(p) || tr('streams.other', { source: p });
// 螢幕畫面的名稱：JRC 依畫面自帶的來源（Xband.1 → 雷達 1（X 波段），ECDIS.2 → ECDIS 2）。
// FURUNO、.vee 的畫面也可能附 VDRI 標記的 Source，說得出是 ECDIS 或哪個波段的雷達時照它標；
// 沒標或看不懂的，FURUNO 依成員編號（radar0_… → 雷達 1），DM100、.vee、HLD-B 依畫面編號（畫面 S1）。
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
// 先取到 0.1 秒再拆時分秒，避免 59.96 秒顯示成「:60.0」。
function fmtClock(utcSec) { let d = Math.round((utcSec + TZ) * 10); d = ((d % 864000) + 864000) % 864000; const h = Math.floor(d / 36000), m = Math.floor(d % 36000 / 600), x = d % 600 / 10; return pad(h) + ':' + pad(m) + ':' + x.toFixed(1).padStart(4, '0'); }
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
const chLabel = (ch, rate, full = false, bare = false) => {
  const info = S.cls?.channelInfo?.[ch], rateText = rate ? tr('channel.rate', { rate: rate / 1000 }) : '';
  if (info) {
    // The place comes first: the channel list is narrow and cuts off the end. "Audio 1" says no more than A1, so a place replaces it.
    const place = bare ? '' : infoPlace(info);
    const input = info.mixed ? tr(bare ? 'channel.mixedInputs' : 'channel.mixed', { kind: info.kind, first: info.inputs?.[0], last: info.inputs?.[info.inputs.length - 1] })
      : place && info.kind === 'Audio' ? '' : info.kind + ' ' + info.number;
    return tr('channel.info', { channel: ch, list: [place, input].filter(Boolean).join(tr('channel.sep')), rate: rateText });
  }
  const nums = chInputs(ch), kind = ch[0] === 'C' ? 'VHF' : 'MIC', label = tr('channel.label', { channel: ch, kind, first: nums[0], last: nums[nums.length - 1], rate: rateText });
  const places = full ? chPlaces(ch) : '';
  return places ? label + tr('channel.positions', { list: places }) : label;
};
const chPlaces = (ch) => {
  if (S.cls?.channelInfo?.[ch]) return infoPlace(S.cls.channelInfo[ch]);
  const nums = chInputs(ch), kind = ch[0] === 'C' ? 'VHF' : 'MIC', inputs = S.jrcConfig?.inputs;
  const mine = inputs ? nums.map((k) => [k, inputs[(kind === 'VHF' ? 'V' : 'M') + k]]).filter(([, x]) => x) : [];
  return mine.map(([k, x]) => tr('channel.input', { kind, number: k,
    place: x.enabled === false ? tr('channel.off') : [x.location, x.comment, x.model].filter(Boolean).join(' ') || '—' })).join(tr('channel.listSep'));
};
// Rounded first, so that 119.97 s is 2 minutes and not 1 minute 60 seconds.
const fmtDur = s => { const digits = s < 1 ? 3 : 1, whole = +s.toFixed(digits), days = Math.floor(whole / 86400), rest = whole - days * 86400;
  return (days ? tr('days', { days }) + ' ' : '') + tr(rest >= 60 ? 'duration' : 'seconds', { minutes: Math.floor(rest / 60), seconds: (rest % 60).toFixed(digits) }); };
// 有正負號的秒差（VDR 時間 − 句內 UTC）；一分鐘以上用分秒。
const fmtOffset = s => { const a = Math.abs(s), sign = s < 0 ? '−' : s > 0 ? '+' : '';
  return sign + (a >= 60 ? fmtDur(a) : tr('seconds', { seconds: a.toFixed(2) })); };
// 句內日期是 GPS 週數翻轉（早 1024 週的整數倍）時，顯示與判斷都用扣除後的差。
const clockRest = (u, s) => u.rollover_weeks ? +(s - u.rollover_weeks * 604800).toFixed(3) : s;
const CLOCK_WARN_S = 2;
const errHTML = (m) => '<span class="err">' + esc(m) + '</span>';
// 設定裡的來源名稱｜設備；JCY-1900 設定為未啟用的另外註明（依目前語言）。
const confText = (c) => [[c.name, c.off ? tr('channel.off') : ''].filter(Boolean).join(' '), c.equipment].filter(Boolean).join('｜');

// ---------- 1. 選資料夾 ----------
// Real buttons open the hidden pickers, so Tab, Enter and Space reach the first step.
// Chrome and Edge can remember a chosen folder (a read permission kept in this browser), so the next visit
// reopens it with one click. Other browsers use the folder input, which cannot be remembered.
$('fdirBtn').onclick = () => { if (VDRLocal.canRemember()) pickFolder(); else $('fdir').click(); };
$('fcsvBtn').onclick = () => $('fcsv').click();
$('fchartBtn').onclick = () => $('fchart').click();
$('fchartAddBtn').onclick = $('layerChartsBtn').onclick = () => $('fchartAdd').click();
$('fdir').onchange = (e) => selectEntries(e.target.files, { fromInput: true });
// Inputs of step 2, kept with a remembered folder so continuing restores the same window.
const WINDOW_INPUTS = ['tz', 'evtdate', 'evt', 'span', 'wstart', 'wend', 'cname'];
// What is typed while the folder is still being read, or while one of its recordings is to be chosen, stays as it is afterwards.
const typedEarly = new Set(), reading = () => $('dirsum').hasAttribute('aria-busy') || !!S.sources && !S.cls;
for (const id of WINDOW_INPUTS) $(id).addEventListener('input', () => { if (reading()) for (const x of id === 'wstart' || id === 'wend' ? [id, 'evt'] : [id]) typedEarly.add(x); });
const windowInputs = () => Object.fromEntries(WINDOW_INPUTS.map((id) => [id, $(id).value]));
function restoreZone(saved) {
  const zone = typeof saved.tz === 'string' && !typedEarly.has('tz') ? typedZone(saved.tz) : null;
  if (zone != null) { $('tz').value = saved.tz; TZ = Math.round(zone * 3600); zoneSign(); }
}
function restoreWindow(saved) {
  restoreZone(saved);
  for (const id of WINDOW_INPUTS.slice(1)) if (!typedEarly.has(id) && typeof saved[id] === 'string' && saved[id].length <= 200) $(id).value = saved[id];
  // Another zone was typed meanwhile: the period that was kept is still the same one.
  const zone = typedEarly.has('tz') ? typedZone(String(saved.tz)) : null;
  if (zone != null) for (const id of ['wstart', 'wend']) if (!typedEarly.has(id)) { const t = ReviewState.parseDateTime($(id).value, zone * 3600); if (t != null) $(id).value = fmtDT(t); }
  setWindowFromEvent();
}
// The index of every recording and log file, kept so an unchanged folder is not read in full again.
// Codec names as shown: the stored codec ids are lower-case words without dots.
const codecName = (c) => ({ g7221: 'G.722.1', g726: 'G.726' })[c] || String(c).toUpperCase();
async function indexFiles(cls) {
  const files = {}, pause = VDRProject.createYieldPoint();
  for (const [channel, arr] of Object.entries(cls.audio)) for (const f of arr) {
    const wait = pause(); if (wait) await wait;
    files[f.path] = f.furunoBlock ? { sha256: f.sha256, furuno: f.furunoBlock }
      : f.codec === 'aac' ? { sha256: f.sha256, aac: { channel, start: f.start, rate: f.rate, duration: f.duration, frames: f.frames, recordedTimestamp: f.recordedTimestamp } } : { sha256: f.sha256 };
  }
  for (const l of cls.logs) {
    const wait = pause(); if (wait) await wait;
    files[l.path] = l.furunoBlock ? { sha256: l.sha256, furuno: l.furunoBlock } : { sha256: l.sha256 };
  }
  // FURUNO per-stream export: every content file (also configure, radar, sporadic, alarmblock) keeps its check result and hash.
  // HLD-B: every recording and NMEA file keeps its MD5 (checked against digest.txt) and, for audio, its rate and sample count.
  // DM100-style export: every recording keeps its sample rate, sample count and where its last MPEG frame is.
  // Danelec .vee: one entry for the whole file, holding where each 15-second period's sections are and their SHA-256.
  for (const kind of ['furuno', 'hldb', 'dm100', 'vee', 'itu']) for (const f of cls[kind + 'Files'] || []) {
    const wait = pause(); if (wait) await wait;
    if (kind === 'vee') files[f.path] = { vee: f.info };
    else if (f.sha256) files[f.path] = { sha256: f.sha256, [kind]: f.info };
  }
  return files;
}
// Screen details kept in the folder index. A tampered or older entry is read again instead.
const MAX_INDEXED_SCREENS = 50000;
function validScreenEntry(v) {
  const r = v && v.frame;
  return !!r && typeof r === 'object' && /^[0-9a-f]{64}$/.test(v.sha256 || '') && Number.isFinite(v.size) && Number.isFinite(v.modified)
    && Number.isFinite(r.recv) && (r.time === null || Number.isFinite(r.time)) && r.image && Number.isInteger(r.image.offset)
    && Number.isInteger(r.image.length) && r.image.offset >= 0 && r.image.length > 0 && r.image.offset + r.image.length <= v.size
    && typeof r.unit === 'string' && Array.isArray(r.charts) && typeof r.source === 'string' && typeof r.location === 'string';
}
async function selectEntries(files, { selection = ++S.selection, folderId = null, restore = null, fresh = false, fromInput = false, source = null } = {}) {
  const before = reading();
  S.cls = null; S.cover = null; S.identity = S.contents = null; S.canLoad = false; S.jrcConfig = null; S.sources = null; $('loadbtn').disabled = true;
  S.entries = fromInput ? (files.length ? null : []) : files; S.folderId = folderId; S.indexKey = null; S.indexReuse = null; S.indexScreens = null; S.indexError = null;
  const box = $('dirsum'); box.hidden = false;
  if (!files.length) { box.removeAttribute('aria-busy'); text('dirsum', 'noFiles'); return; }
  if (!before) typedEarly.clear();
  box.setAttribute('aria-busy', 'true'); // until the summary below is final
  if (restore) restoreZone(restore);
  text('dirsum', 'indexingFiles', { count: files.length });
  if (fromInput) {
    // On a local File, even size and lastModified can block on disk I/O.
    // Keep one snapshot in picker order and let the page handle a new choice.
    const entries = [];
    let started = performance.now();
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      entries.push({ path: f.webkitRelativePath || f.name, file: f, size: f.size, modified: f.lastModified });
      if (i + 1 < files.length && performance.now() - started >= 8) {
        await VDRProject.yieldTask();
        if (selection !== S.selection) return;
        started = performance.now();
      }
    }
    S.entries = files = entries;
  }
  // A folder can hold several recordings: ships, exports or recorders. With more than one that has audio,
  // open the one asked for (a remembered choice) or list them; record folders without audio are left out.
  const found = await VDR.findSources(files);
  if (selection !== S.selection) return;
  const playable = found.filter((s) => s.audio);
  if (found.length > 1 && playable.length) {
    const chosen = playable.length === 1 ? playable[0] : playable.find((s) => s.key === source);
    if (playable.length > 1) S.sources = { all: files, list: playable, found, chosen: chosen?.key ?? null, folderId, remembered: source, restore };
    if (!chosen) { showSources(); return; }
    if (restore && playable.length > 1 && chosen.key !== source) restore = null;
    S.entries = files = VDR.sourceEntries(files, found, chosen);
    if (folderId && playable.length > 1) VDRLocal.updateFolder(folderId, { source: chosen.key }).catch(() => {});
  }
  // Reused only when every recording and log file has the same path, size and modified time and the tool
  // version is the same. Remembering is a convenience: if browser storage fails, the folder is read in full.
  let cached = null;
  try {
    // Building a large key yields to user input. A newer selection owns
    // the index slot as soon as it starts, even while walking its folders.
    const key = await VDRLocal.folderKey(files, BUILD_INFO.version, sha256, VDR.recognizedPath);
    if (selection !== S.selection) return;
    S.indexKey = key;
    if (key && !fresh && VDRLocal.available()) cached = await VDRLocal.getIndex(key, Date.now());
  }
  catch (e) { cached = null; }
  if (selection !== S.selection) return;
  // The saved object is already keyed by path. Resolve entries on demand
  // during the yielding index pass instead of building another whole Map.
  const known = cached ? { get(path) {
    if (!Object.prototype.hasOwnProperty.call(cached.files, path)) return;
    const v = cached.files[path];
    if (v.furuno || v.hldb || v.dm100 || v.vee || v.itu) return v;
    if (v.aac) return { ...v.aac, sha256: v.sha256 };
  } } : null;
  const dirbar = $('dirbar'), showProgress = (done, total) => {
    if (selection !== S.selection || S.indexError || (done % 10 && done !== total)) return;
    $('dirprog').hidden = false; dirbar.style.width = (done / total * 100).toFixed(1) + '%';
    text('dirsum', 'indexingProgress', { done, total, percent: Math.floor(done / total * 100) });
  };
  const jobs = blockJobs();
  try { const cls = await VDR.indexEntries(files, showProgress, { hash: sha256, known, run: jobs.run }); if (selection !== S.selection) return; S.cls = cls; }
  catch (err) {
    if (selection !== S.selection) return;
    // Several record folders, none with audio: say what is there rather than "several recordings".
    if (found.length > 1 && !playable.length) { await showNoAudio(files, selection); return; }
    S.indexError = err; $('dirprog').hidden = true; box.removeAttribute('aria-busy'); html('dirsum', () => sourceLine() + esc(fileError(S.indexError.path, S.indexError)));
    return;
  } finally { jobs.close(); }
  $('dirprog').hidden = true;
  if (cached && (!S.cls.vee || S.cls.vee.reused_index)) {
    for (const f of [...Object.values(S.cls.audio).flat(), ...S.cls.logs]) {
      const hash = cached.files[f.path]?.sha256;
      if (!f.sha256 && /^[0-9a-f]{64}$/.test(hash || '')) f.sha256 = hash;
    }
    S.indexReuse = { files: Object.keys(cached.files).length, computedAt: cached.computedAt };
    S.indexScreens = cached.screens && typeof cached.screens === 'object' ? cached.screens : null;
  }
  const ch = Object.keys(S.cls.audio).sort();
  if (!ch.length) { await showNoAudio(files, selection); return; }
  warmAudio(S.cls.audio);
  const lines = [], probs = [];
  let first = Infinity, last = -Infinity, bad = 0;
  for (const c of ch) {
    const arr = S.cls.audio[c];
    // An AAC record's first decoded frame is codec delay (see stream.js), so its audio ends one frame before start + duration.
    first = Math.min(first, arr[0].start); for (const f of arr) last = Math.max(last, f.start + (f.duration - (f.codec === 'aac' ? 1024 / f.rate : 0)) * 1000);
    try {
      // AAC and FURUNO records were already validated while indexing (or in the kept index); only G.726 needs this read.
      const r = ['aac', 'vorbis', 'pcm', 'ogg', 'mp2', 'speex', 'mp3', 'g7221'].includes(arr[0].codec) && arr[0].rate ? { rate: arr[0].rate, codec: arr[0].codec } : VDR.readAudioRecord(new Uint8Array(await arr[0].file.arrayBuffer()), c);
      if (selection !== S.selection) return;
      arr.rate = r.rate;
      lines.push(() => esc(tr('audioRow', { channel: chLabel(c, r.rate, true), count: arr.length, codec: codecName(r.codec) })));
    } catch (err) {
      if (selection !== S.selection) return;
      bad++;
      probs.push(() => c + ': ' + errorText(err));
      lines.push(() => esc(c) + ': ' + esc(errorText(err)));
    }
  }
  // Times are entered and shown to the millisecond; round outward so the whole recording stays inside (HLD-B starts fall between milliseconds).
  S.cover = [Math.floor(first), Math.ceil(last)];
  const ok = bad < ch.length;
  const logsCount = S.cls.logs.length, unsupportedCount = S.cls.unsupportedLogs.length, fu = S.cls.furuno;
  // Files that are empty or cut short: named here, and their time shows as a gap.
  const unread = S.cls.unread || [], unreadLine = () => unread.length ? '<br><span class="warn">' + esc(tr('unreadFiles', { count: unread.length, list: firstFiles(unread) })) + '</span>' : '';
  for (const f of unread.slice(0, 20)) lines.push(() => esc(fileError(f.path, f.error)));
  // The three longest stretches without sound, in order of time: what to know before a period is chosen.
  const silent = silentSpans(S.cls.audio), longest = [...silent].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0])).slice(0, 3).sort((a, b) => a[0] - b[0]);
  const second = t => fmtDT(Math.round(t / 1000) * 1000), until = (a, b) => second(b).slice(second(a).slice(0, 10) === second(b).slice(0, 10) ? 11 : 0);
  const silentLine = () => silent.length ? '<br><span class="warn">' + esc(tr(silent.length > 3 ? 'silentSpansLongest' : 'silentSpans', { count: silent.length,
    list: longest.map(([a, b]) => tr('sourceDays', { start: second(a), end: until(a, b) })).join(tr('conn.sep')) })) + '</span>' : '';
  // FURUNO: which source this is, and whether its own extraction check files matched.
  const split = fu?.layout === 'split', cl = fu?.check_list;
  const furunoLines = () => !fu ? '' : '<br><span class="ok">' + esc(tr(split ? 'furunoSplitFound' : 'furunoFound', { blocks: fu.blocks })) + '</span>'
    + (cl ? '<br><span class="ok">' + esc(split ? tr(cl.reused_from_index ? 'furunoSplitCheckReused' : 'furunoSplitCheck', { files: cl.files, now: cl.verified_now, reused: cl.reused_from_index })
      : tr(cl.reused_from_index ? 'furunoCheckReused' : 'furunoCheck', { blocks: cl.verified_now, reused: cl.reused_from_index })) + '</span>' : '<br><span class="warn">' + esc(tr('furunoNoCheck')) + '</span>')
    + (split && cl?.listed_absent ? '<br><span class="warn">' + esc(tr('furunoListedAbsent', { count: cl.listed_absent,
      list: Object.entries(cl.listed_absent_by_member).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => k + ' ' + n).join(tr('conn.sep')) })) + '</span>' : '')
    + (split && fu.not_in_track ? '<br><span class="warn">' + esc(tr('furunoNotInTrack', { count: fu.not_in_track })) + '</span>' : '')
    + (fu.check_format && !split ? '<br><span class="note">' + esc(tr('checkStructure', {
      type: fu.check_format === 'list-only' ? tr('checkListOnly') : fu.check_format,
      count: fu.check_list_metadata.length })) + '</span>' : '')
    + (fu.missing_blocks ? '<br><span class="warn">' + esc(tr('furunoMissing', { count: fu.missing_blocks })) + '</span>' : '');
  // FURUNO's own MD5 of a per-stream file covers it only up to the first 0x1A byte; the details say how much it really covers.
  const coverage = () => split && cl?.files_covered_in_part
    ? esc(tr('furunoTextMode', { count: cl.files_covered_in_part, percent: (cl.bytes_covered / cl.bytes * 100).toFixed(1) })) + '<br>' : '';
  // HLD-B: how many hour folders and files, and whether they matched the VDR's own MD5 list (digest.txt).
  const hl = S.cls.hldb, hd = hl?.digest;
  const hldbLines = () => !hl ? '' : '<br><span class="ok">' + esc(tr('hldbFound', { folders: hl.folders, audio: hl.files.audio, nmea: hl.files.nmea })) + '</span>'
    + (hd.files ? '<br><span class="ok">' + esc(tr(hd.reused_from_index ? 'hldbDigestReused' : 'hldbDigest', { files: hd.files, now: hd.verified_now, reused: hd.reused_from_index })) + '</span>' : '')
    + (hd.unchecked_files ? '<br><span class="warn">' + esc(tr('hldbNoDigest', { count: hd.unchecked_files })) + '</span>' : '')
    + (hd.mismatched.length ? '<br><span class="warn">' + esc(tr('hldbMismatch', { count: hd.mismatched.length, list: hd.mismatched.slice(0, 3).join(tr('conn.sep')) })) + '</span>' : '')
    + (hd.unlisted.length ? '<br><span class="warn">' + esc(tr('hldbUnlisted', { count: hd.unlisted.length, list: hd.unlisted.slice(0, 3).join(tr('conn.sep')) })) + '</span>' : '')
    + (hd.listed_absent ? '<br><span class="warn">' + esc(tr('hldbListedAbsent', { count: hd.listed_absent })) + '</span>' : '')
    + (hl.empty_audio.length ? '<br><span class="warn">' + esc(tr('hldbEmpty', { count: hl.empty_audio.length })) + '</span>' : '')
    + (hl.files.screens ? '<br><span class="note">' + esc(tr('hldbScreens', { count: hl.files.screens })) + '</span>' : '');
  // DM100-style export: periods and files; screens are not read.
  const dm = S.cls.dm100;
  const dm100Lines = () => !dm ? '' : '<br><span class="ok">' + esc(tr('dm100Found', { periods: dm.periods, audio: dm.files.audio, nmea: dm.files.nmea,
      codec: dm.codecs.map((c) => c === 'mp2' ? 'MPEG Layer II' : 'Speex').join(tr('sep.slash')) || '—' })) + '</span>'
    + (Object.keys(dm.empty_audio).length ? '<br><span class="warn">' + esc(tr('dm100Empty', { count: Object.values(dm.empty_audio).reduce((a, b) => a + b, 0),
      list: Object.entries(dm.empty_audio).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => k + ' ' + n).join(tr('conn.sep')) })) + '</span>' : '')
    + (dm.files.screens ? '<br><span class="ok">' + esc(tr('dm100Screens', { count: dm.files.screens, units: [...new Set(S.cls.screens.map((f) => f.unit))].sort().join(tr('sep.list')) })) + '</span>' : '');
  // Danelec .vee: periods, channels, screens; damaged periods or sections are counted.
  const vx = S.cls.vee;
  const veeLines = () => !vx ? '' : '<br><span class="ok">' + esc(tr('veeFound', { periods: vx.periods_used, channels: vx.channels.length, screens: vx.screens,
      units: vx.screen_units.join(tr('conn.sep')) || '—' })) + '</span>'
    + (vx.structure ? '<br>' + esc(tr('veeDirectory', vx.structure)) : '')
    + (vx.structure?.trailer && (vx.structure.trailer.errors || vx.structure.trailer.crc_failed || vx.structure.trailer.disagreements)
      ? '<br><span class="warn">' + esc(tr('veeTable', vx.structure.trailer)) + '</span>' : '')
    + (vx.structure?.invalid_directories || vx.structure?.crc_failed ? '<br><span class="warn">' + esc(tr('veeIntegrity', vx.structure)) + '</span>' : '')
    + (vx.bad_periods ? '<br><span class="warn">' + esc(tr('veeBadPeriods', { count: vx.bad_periods })) + '</span>' : '')
    + (vx.bad_sections + vx.broken_audio_sections + vx.broken_nmea_sections ? '<br><span class="warn">' + esc(tr(vx.structure ? 'veeDamage' : 'veeBroken', { count: vx.bad_sections + vx.broken_audio_sections + vx.broken_nmea_sections })) + '</span>' : '')
    + (vx.unread?.unrecognized ? '<br><span class="warn">' + esc(tr('veeUnrecognized', { places: vx.unread.unrecognized_places, size: VDRViewUtil.sizeText(vx.unread.unrecognized) })) + '</span>' : '');
  // Minute folders with G.722.1 audio: folders, files; files that are not audio, short files and PCM copies are counted.
  const ix = S.cls.itu, perCh = (o) => Object.entries(o).filter(([, n]) => n).map(([k, n]) => tr('ituPerChannel', { channel: k, count: n })).join(tr('conn.sep'));
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const ituLines = () => !ix ? '' : '<br><span class="ok">' + esc(tr('ituFound', { minutes: ix.minutes, audio: ix.files.audio, nmea: ix.files.nmea })) + '</span>'
    + (sum(ix.not_audio_files) ? '<br><span class="warn">' + esc(tr('ituNotAudio', { count: sum(ix.not_audio_files), list: perCh(ix.not_audio_files) })) + '</span>' : '')
    + (sum(ix.partly_not_audio_files) ? '<br><span class="warn">' + esc(tr('ituPartly', { count: sum(ix.partly_not_audio_files), blocks: ix.erased_blocks })) + '</span>' : '')
    + (sum(ix.short_files) ? '<br><span class="note">' + esc(tr('ituShort', { count: sum(ix.short_files), list: perCh(ix.short_files) })) + '</span>' : '')
    + (ix.files.pcm_copies ? '<br><span class="note">' + esc(tr('ituPcm', { count: ix.files.pcm_copies })) + '</span>' : '');
  const emptyLogs = S.cls.logs.filter((l) => (l.size ?? l.file?.size) === 0).length;
  const zone = () => (TZ >= 0 ? '+' : '') + TZ / 3600, runs = (ix || vx || dm || hl)?.alignment;
  const timing = () => runs ? tr('recordTimingRuns', { zone: zone(), off: Math.max(0, ...Object.values(runs).flat().map(r => r.max_off_s)).toFixed(2) })
    : fu ? tr('recordTimingFuruno', { zone: zone(), shift: Math.max(...Object.values(fu.alignment).flat().map(r => -r.shift_s), 0).toFixed(2) })
    : tr('recordTiming', { zone: zone() });
  html('dirsum', () => sourceLine() + (ok ? '<span class="ok">' + esc(tr('audioFound', { count: ch.length - bad, start: fmtDT(first), end: fmtDT(last) })) + '</span>' : errHTML(tr('audioUnreadable')))
    + unreadLine() + silentLine() + furunoLines() + hldbLines() + dm100Lines() + veeLines() + ituLines()
    + (S.cls.outsideRoot?.length ? '<br><span class="warn">' + esc(tr('outsideRoot', { count: S.cls.outsideRoot.length })) + '</span>' : '')
    + '<br>' + (logsCount ? '<span class="ok">' + esc(tr('logsFound')) + '</span>' : '<span class="warn">' + esc(tr(unsupportedCount ? 'logsUnsupported' : 'logsAbsent', { count: unsupportedCount })) + '</span>')
    + (emptyLogs ? '<br><span class="warn">' + esc(tr('logsEmpty', { count: emptyLogs })) + '</span>' : '')
    + (probs.length ? '<br><span class="warn">⚠ ' + esc(probs.map(read => read()).join('; ')) + '</span>' : '')
    + (S.indexReuse ? '<br><span class="note">' + esc(tr('indexReused', { count: S.indexReuse.files, date: fmtDT(S.indexReuse.computedAt) })) + '</span> <button type="button" id="indexFresh" class="ghost">' + esc(tr('indexFresh')) + '</button>' : '')
    + (restore ? '<br><span class="note">' + esc(tr('windowRestored')) + '</span>' : '')
    + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + lines.map(line => line()).join('<br>') + '<br>' + coverage() + esc(timing()) + '</details>');
  const whole = { evtdate: recordingDay(), wstart: fmtDT(first), wend: fmtDT(last) };
  for (const [id, value] of Object.entries(whole)) if (!typedEarly.has(id)) $(id).value = value;
  setWindowFromEvent();
  if (restore) restoreWindow(restore);
  S.canLoad = ok; $('loadbtn').disabled = !ok || S.csvReading; box.removeAttribute('aria-busy');
  if (folderId) VDRLocal.updateFolder(folderId, { cover: S.cover }).then(renderRecent).catch(() => {});
}
// Read the same files again without the kept index, keeping the window the user has now.
$('dirsum').addEventListener('click', (e) => {
  const pick = e.target.closest?.('[data-source]');
  if (pick && S.sources) {
    const s = S.sources.list[+pick.dataset.source], { all, folderId, remembered, restore } = S.sources;
    if (s) selectEntries(all, { folderId, source: s.key, restore: s.key === remembered ? restore : null });
  } else if (e.target.id === 'sourceSwitch' && S.sources) {
    // Back to the list: whatever was read for the current choice no longer applies.
    S.selection++; S.cls = null; S.cover = null; S.identity = S.contents = null; S.canLoad = false; S.jrcConfig = null; S.entries = S.sources.all; typedEarly.clear();
    showSources();
  } else if (e.target.id === 'indexFresh' && S.entries) selectEntries(S.entries, { folderId: S.folderId, restore: windowInputs(), fresh: true });
  else if (e.target.id === 'pickClassic') $('fdir').click();
});
// The recordings found in one chosen folder, by maker or layout and folder. Dates come from file or folder
// names (shown in the display zone) and only tell exports apart; the summary after choosing is exact.
function sourceName(s) { return tr('source.' + s.format) + ' · ' + (s.file || s.root || '.'); }
function sourceDetail(s) {
  const files = tr('sourceFiles', { count: s.audio });
  if (s.first == null) return files;
  const start = fmtDT(s.first).slice(0, 10), end = fmtDT(s.last).slice(0, 10);
  return files + ' · ' + (start === end ? start : tr('sourceDays', { start, end }));
}
function showSources() {
  const box = $('dirsum');
  box.hidden = false; box.removeAttribute('aria-busy'); $('dirprog').hidden = true; $('loadbtn').disabled = true;
  html('dirsum', () => '<span class="warn">' + esc(tr('sourcesFound', { count: S.sources.list.length })) + '</span>'
    + S.sources.list.map((s, i) => '<div class="recentrow"><button type="button" class="btn2" data-source="' + i + '">' + esc(sourceName(s))
      + '</button> <span class="note">' + esc(sourceDetail(s)) + '</span></div>').join(''));
}
// Why a folder gave no recording (#58): what it holds, by kind and file extension (never names), and the layouts read.
const LAYOUTS = ['jrc18', 'jrc19', 'furuno', 'hldb', 'dm100', 'vee', 'itu'];
async function showNoAudio(files, selection) {
  const why = await VDR.explainNoAudio(files);
  if (selection !== S.selection) return;
  const box = $('dirsum');
  $('dirprog').hidden = true; $('loadbtn').disabled = true; box.removeAttribute('aria-busy');
  const types = () => why.types.map(([ext, count]) => (ext || tr('why.noExt')) + ' ×' + count).join(' · ');
  html('dirsum', () => sourceLine() + errHTML(tr('audioNotFound'))
    + why.reasons.map((r) => '<br><span class="warn">' + esc(tr('why.' + r.key, { count: r.count })) + '</span>').join('')
    + '<br><span class="note">' + esc(tr('why.files', { count: why.files, types: types() })) + '</span>'
    + '<br>' + esc(tr('why.layouts')) + LAYOUTS.map((k) => '<br>· ' + esc(tr('layout.' + k))).join(''));
}
// Shown above the folder summary when the folder holds several recordings.
function sourceLine() {
  const s = S.sources?.list.find((x) => x.key === S.sources.chosen);
  return !s ? '' : '<span class="note">' + esc(tr('sourceOpened', { count: S.sources.list.length, name: sourceName(s) }))
    + '</span> <button type="button" id="sourceSwitch" class="ghost">' + esc(tr('sourceSwitch')) + '</button><br>';
}
/** A message where the summary was: like any new choice, it replaces the folder chosen before. @param {() => string} render */
function noFolder(render) {
  S.selection++; S.cls = null; S.cover = null; S.identity = S.contents = null; S.canLoad = false; S.jrcConfig = null; S.sources = null; S.entries = null;
  $('loadbtn').disabled = true; $('dirsum').hidden = false; $('dirsum').removeAttribute('aria-busy'); $('dirprog').hidden = true;
  html('dirsum', render);
}
// Permission and IndexedDB requests can outlive a more recent choice, even
// before walking the folder. A dismissed picker leaves the active index alone.
function folderRequest() {
  const request = S.picker = {}, selection = S.selection;
  return () => S.picker === request && S.selection === selection && !S.loading;
}
async function pickFolder() {
  const current = folderRequest();
  let handle;
  try { handle = await window.showDirectoryPicker({ id: 'vdr-source', mode: 'read' }); }
  catch (e) {
    if (!current() || e?.name === 'AbortError') return;
    // Some folders or policies refuse this picker; the folder input still works, it just is not remembered.
    noFolder(() => errHTML(tr('pickFailed', { message: errorText(e) })) + ' <button type="button" id="pickClassic" class="btn2">' + esc(tr('pickClassic')) + '</button>');
    return;
  }
  if (!current()) return;
  let folder = null;
  try { folder = await VDRLocal.rememberFolder(handle, Date.now()); } catch (e) { /* not remembered; the folder still opens */ }
  renderRecent();
  if (!current()) return;
  await openHandle(handle, { folderId: folder?.id || null });
}
async function openHandle(handle, options) { return openHandles([handle], options); }
// Folders are walked one after another; a dropped file (a Danelec .vee) is one entry named after itself.
async function openHandles(handles, options) {
  const selection = ++S.selection, box = $('dirsum');
  S.cls = null; S.cover = null; S.identity = S.contents = null; S.canLoad = false; S.jrcConfig = null; $('loadbtn').disabled = true;
  if (!reading()) typedEarly.clear();
  box.hidden = false; box.setAttribute('aria-busy', 'true'); text('dirsum', 'listingFolder', { count: 0 });
  const entries = [];
  let failed = null;
  try {
    for (failed of handles) {
      if (failed.kind === 'file') {
        const file = await failed.getFile();
        entries.push({ path: failed.name, file, size: file.size, modified: file.lastModified });
        continue;
      }
      const before = entries.length;
      entries.push(...await VDRLocal.walkFolder(failed, VDR.listedPath, (count) => { if (selection === S.selection) text('dirsum', 'listingFolder', { count: before + count }); }));
    }
  }
  catch (e) {
    if (selection === S.selection) {
      box.removeAttribute('aria-busy'); S.walkError = { name: failed.name, e };
      html('dirsum', () => errHTML(tr('recentMissing', { name: S.walkError.name })) + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + esc(errorText(S.walkError.e)) + '</details>');
    }
    return;
  }
  if (selection !== S.selection) return;
  await selectEntries(entries, { ...options, selection });
}
// Dropping onto the start screen (#59). Handles must be taken during the drop event itself; reading follows.
// Once a recording is loaded the start screen is hidden and drops are left to the browser.
const DROP_ARCHIVE_RE = /\.(?:zip|7z|rar|tar|gz|tgz|bz2|xz|cab)$/i;
const dropsFiles = (e) => !$('loadpane').hidden && [...(e.dataTransfer?.types || [])].includes('Files');
function showDropTarget(on) { $('loadpane').classList.toggle('dropping', on); $('dropHint').hidden = !on; }
document.addEventListener('dragover', (e) => {
  if (!dropsFiles(e)) return;
  e.preventDefault(); e.dataTransfer.dropEffect = S.loading ? 'none' : 'copy';
  showDropTarget(!S.loading);
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) showDropTarget(false); });
document.addEventListener('drop', (e) => {
  showDropTarget(false);
  if (!dropsFiles(e)) return;
  e.preventDefault();
  if (S.loading) return;
  const taken = [...e.dataTransfer.items].filter((item) => item.kind === 'file').map((item) => ({
    handle: typeof item.getAsFileSystemHandle === 'function' ? Promise.resolve(item.getAsFileSystemHandle()).catch(() => null) : null,
    entry: item.webkitGetAsEntry?.() || null, file: item.getAsFile(),
  }));
  openDropped(taken);
});
async function openDropped(taken) {
  const current = folderRequest(), handles = [];
  for (const t of taken) {
    let handle = await t.handle;
    if (!handle && t.entry) handle = VDRLocal.entryHandle(t.entry);
    if (!handle && t.file) { const file = t.file; handle = { kind: 'file', name: file.name, getFile: async () => file }; }
    if (handle) handles.push(handle);
  }
  if (!current() || !handles.length) return;
  const folders = handles.filter((h) => h.kind === 'directory'), files = handles.filter((h) => h.kind === 'file');
  if (!folders.length && !files.every((h) => /\.vee$/i.test(h.name))) {
    noFolder(() => errHTML(tr(files.some((h) => DROP_ARCHIVE_RE.test(h.name)) ? 'dropArchive' : 'dropFolder')));
    return;
  }
  // One folder with a real handle (Chrome, Edge) is remembered like a picked one; several go to the list of recordings.
  let folder = null;
  if (handles.length === 1 && folders.length === 1 && typeof folders[0].queryPermission === 'function') {
    try { folder = await VDRLocal.rememberFolder(folders[0], Date.now()); } catch (e) { /* not remembered; the folder still opens */ }
    renderRecent();
    if (!current()) return;
  }
  await openHandles(handles, { folderId: folder?.id || null });
}
// Folders opened before, newest first. Continuing asks the browser for read permission again when needed.
async function renderRecent() {
  const request = S.recentRequest = {};
  let list = [];
  if (VDRLocal.canRemember()) { try { list = await VDRLocal.listFolders(); } catch (e) { list = []; } }
  if (S.recentRequest !== request) return;
  S.recent = list; $('recentFolders').hidden = !list.length;
  const detail = (f) => f.cover ? tr('recentRange', { start: fmtDT(f.cover[0]), end: fmtDT(f.cover[1]) }) : tr('recentUsed', { date: fmtDT(f.usedAt) });
  html('recentFolders', () => '<span class="note">' + esc(tr('recentTitle')) + '</span>' + S.recent.map((f, i) =>
    '<div class="recentrow"><button type="button" class="btn2" data-recent="' + i + '">' + esc(tr('recentOpen', { name: f.name })) + '</button> <span class="note">' + esc(detail(f)) + '</span> <button type="button" class="ghost" data-forget="' + i + '">' + esc(tr('recentForget')) + '</button></div>').join(''));
}
$('recentFolders').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-recent]'), forget = e.target.closest('[data-forget]');
  const folder = open ? S.recent?.[+open.dataset.recent] : forget ? S.recent?.[+forget.dataset.forget] : null;
  if (!folder || S.loading) return;
  if (forget) { try { await VDRLocal.forgetFolder(folder.id); } catch (err) { /* already gone */ } renderRecent(); return; }
  // Ask right away, inside the click: the browser shows its own permission question.
  const current = folderRequest();
  let state = 'denied';
  try { state = await folder.handle.queryPermission({ mode: 'read' }); if (current() && state !== 'granted') state = await folder.handle.requestPermission({ mode: 'read' }); }
  catch (err) { state = 'denied'; }
  if (!current()) return;
  if (state !== 'granted') { noFolder(() => errHTML(tr('recentDenied', { name: folder.name }))); return; }
  VDRLocal.updateFolder(folder.id, { usedAt: Date.now() }).catch(() => {});
  await openHandle(folder.handle, { folderId: folder.id, restore: folder.inputs || null, source: folder.source || null });
});
renderRecent();

// 海圖圖層：使用者自選的 SHP 版 ZIP，只在本機解析；僅供參考，不是航行用海圖。
const CHART_KINDS = ['lights', 'wrecks', 'depth', 'channels', 'other'];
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
$('fchart').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  const box = $('chartsum'); box.hidden = false; box.setAttribute('aria-busy', 'true'); text('chartsum', 'chart.reading');
  const { layers, failed } = await readCharts(files);
  if (layers.length) { const before = S.charts; S.charts = layers; S.addCharts?.(layers, before); }   // when none could be read, those chosen before stay
  box.removeAttribute('aria-busy');
  html('chartsum', () => chartSummary(S.charts, failed));
};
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
  const count = keys.length ? keys.filter((k) => !/(_sugg|_refused|_left|_at|_same|:extra)$/.test(k)).length || keys.length : 0, folders = local.folders;
  if (!keys.length && !local.folders && !local.indexes) { text('cachemsg', failed ? 'clearFailed' : 'clearAllNone'); return; }
  if (!confirm(tr('clearAllConfirm', { count, folders }))) return;
  if (activeEditor?.stopCache() === false) failed = true;
  for (const k of keys) {
    try { localStorage.removeItem(k); if (localStorage.getItem(k) != null) failed = true; }
    catch { failed = true; }
  }
  try { await VDRLocal.clearAll(); } catch { failed = true; }
  await renderRecent();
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
// 時間軸總覽：刻度依寬度選最小但仍放得下標籤（約 70 像素）的間隔，並對齊當地時鐘。間隔超過 3 小時的，午夜寫日期。
const SEEK_INSET = 8, CUE_COLORS = { '': '#2f9e44', new: '#7b8a87', unclear: '#f08c00' };
function seekTicks(duration, width, localStart) {
  const steps = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400], least = 70 * duration / (width - 2 * SEEK_INSET), day = 86400;
  const step = steps.find((s) => s >= least) || Math.ceil(least / day) * day, times = [];
  for (let t = Math.ceil(localStart / step) * step - localStart; t <= duration; t += step) times.push(t);
  const label = t => { const iso = new Date(Math.round((localStart + t) * 1000)).toISOString(), clock = iso.slice(11, 16); return step > 10800 && clock === '00:00' ? iso.slice(5, 10) : clock; };
  return { step, times, label };
}

// ---------- 2. 事故時間 → 載入時段 ----------
// 時段長度以整數分鐘顯示，滿一小時寫成「X 小時 Y 分」；不到十分鐘的寫到秒。
function windowLength(ms) {
  const s = Math.round(ms / 1000);
  if (s < 600 && s % 60) return s < 60 ? tr('seconds', { seconds: s }) : tr('duration', { minutes: Math.floor(s / 60), seconds: s % 60 });
  const minutes = Math.max(1, Math.round(ms / 60000)), hours = Math.floor(minutes / 60);
  return hours ? tr('hoursMinutes', { hours, minutes: minutes % 60 }) : tr('minutesOnly', { minutes });
}
function setWindowFromEvent() {
  S.eventError = null;
  // 前後分鐘只在填了事故時間時才用到；沒填時停用，避免誤以為只載入一段。
  $('span').disabled = !$('evt').value.trim();
  if (!S.cover) return;
  const zone = (TZ >= 0 ? '+' : '') + TZ / 3600;
  if (!$('evt').value.trim()) {
    const a = parseDT($('wstart').value), b = parseDT($('wend').value);
    if (a == null || b == null || b <= a) { text('winsum', 'loadWindow', { start: $('wstart').value, end: $('wend').value, zone }); return; }
    const whole = Math.abs(a - S.cover[0]) < 1000 && Math.abs(b - S.cover[1]) < 1000;
    html('winsum', () => esc(tr(whole ? 'loadWindowWhole' : 'loadWindowCustom', { start: fmtDT(a), end: fmtDT(b), zone, duration: windowLength(b - a) })));
    return;
  }
  try {
    const [a, b] = VDRMedia.eventWindow(S.cover, $('evtdate').value, $('evt').value, +$('span').value, TZ);
    $('wstart').value = fmtDT(a); $('wend').value = fmtDT(b);
    text('winsum', 'loadWindowMinutes', { start: fmtDT(a), end: fmtDT(b), zone: (TZ >= 0 ? '+' : '') + TZ / 3600, minutes: Math.round((b - a) / 60000) });
  } catch (err) { S.eventError = err; html('winsum', () => errHTML(errorText(err))); }
}
// 1159 is how a time is noted by hand.
const withColons = (/** @type {string} */ value) => value.trim().replace(/^(\d\d)(\d\d)(\d\d)?$/, (_, h, m, s) => h + ':' + m + (s ? ':' + s : ''));
$('evt').addEventListener('change', () => { const typed = $('evt').value, clock = withColons(typed); if (clock !== typed) { $('evt').value = clock; setWindowFromEvent(); } });
$('evt').addEventListener('input', setWindowFromEvent); $('evtdate').addEventListener('input', setWindowFromEvent); $('span').addEventListener('change', setWindowFromEvent);
$('allRecording').onclick = () => { if (!S.cover) return; $('evt').value = ''; $('wstart').value = fmtDT(S.cover[0]); $('wend').value = fmtDT(S.cover[1]); setWindowFromEvent(); };
for (const id of ['wstart', 'wend']) $(id).addEventListener('input', () => { $('evt').value = ''; setWindowFromEvent(); });
// The zone field shows its sign (UTC +8, UTC -5). On a first visit it starts at this computer's own offset, so Taiwan
// stays +8 and other places do not silently get +8; a zone remembered with a folder still comes first (restoreZone).
function zoneSign() { $('tzSign').textContent = +$('tz').value < 0 ? '' : '+'; }
$('tz').addEventListener('input', zoneSign); // typing and the spinner both send 'input'
{
  const browserZone = Math.round(-new Date().getTimezoneOffset() / 15) / 4;
  if (Number.isFinite(browserZone) && browserZone >= -12 && browserZone <= 14) { $('tz').value = String(browserZone); TZ = Math.round(browserZone * 3600); }
  zoneSign();
}
$('tz').addEventListener('change', () => {
  const z = typedZone(); if (z == null) { html('winsum', () => errHTML(tr('invalidZone'))); return; }
  // Start and end stay the same moments; the date does too while it is the one filled in here.
  const a = parseDT($('wstart').value), b = parseDT($('wend').value), filled = S.cover && (!$('evt').value.trim() || $('evtdate').value === recordingDay());
  TZ = Math.round(z * 3600); parseAis(z);
  if (a != null) $('wstart').value = fmtDT(a);
  if (b != null) $('wend').value = fmtDT(b);
  if (filled) $('evtdate').value = recordingDay();
  setWindowFromEvent(); redrawTexts();
});
/** The date of the recording, when it is on one. */
function recordingDay() {
  const [first, last] = S.cover.map((t, i) => fmtDT(t - i).slice(0, 10));
  return first === last ? first : '';
}
/** The time zone in its field, or null: an empty field is not UTC+0, and zones go by quarters of an hour, so 5.30 is not one. */
function typedZone(value = $('tz').value) {
  const zone = +value;
  return String(value).trim() && zone >= -12 && zone <= 14 && Number.isInteger(zone * 4) ? zone : null;
}

// ---------- 3. AIS CSV ----------
// AIS source rules (AIS_MODES, aisTrack, windowTrack, closest) are in view_vessels.js.
// Times without a zone use the zone field, so keep the text and parse it again when the zone changes.
function parseAis(zone, parsed) {
  if (!S.csvTexts || (S.csv && S.csvZone === zone)) return;
  S.csv = AISCSV.merge(parsed || S.csvTexts.map(c => AISCSV.parseCsvText(c.text, zone))); S.csvZone = zone;
  aisReport();
}
/** The files in use, and those of the last selection that could not be read. */
function aisReport() {
  const csv = S.csv, failed = S.csvFailed, files = S.csvNames.length;
  const span = (a, b) => tr('csvSpan', { start: a.slice(0, 16), end: b.slice(a.slice(0, 10) === b.slice(0, 10) ? 11 : 0, 16) });
  S.csvReport = () => [csv ? esc('✓ ' + tr('csvSummary', { files, rows: csv.rows, ships: Object.keys(csv.tracks).length }) + span(fmtDT(csv.first), fmtDT(csv.last))
    + (csv.skipped ? tr('csvSkipped', { count: csv.skipped }) : '') + (csv.missing.length ? tr('csvNoColumn', { fields: csv.missing.join(tr('sep.list')).toUpperCase() }) : '')) : errHTML(tr('csvUnreadable')), ...failed.map((x) => errHTML(fileError(x.name, x.err)))].join('<br>');
  html('csvsum', S.csvReport);
}
$('fcsvAdd').onchange = (e) => $('fcsv').onchange(e);   // the map has its own: a browser opens the file window only for a click in the same window
$('fcsv').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';   // so that a file corrected in the meantime can be chosen again
  if (!files.length) return;
  const selection = S.csvSelection = (S.csvSelection || 0) + 1;
  S.csvReading = true; $('loadbtn').disabled = true;
  const box = $('csvsum'); box.hidden = false; text('csvsum', 'reading');
  const texts = [], csvSources = [], parsed = [], failed = [], zone = typedZone() ?? TZ / 3600;
  let due = performance.now() + 8;
  try {
    for (const f of files) {
      let tables = [], source = null;
      try {
        // One read per file: the recorded hash describes exactly the bytes that are parsed.
        const buf = new Uint8Array(await f.arrayBuffer());
        source = { file: f.name, bytes: buf.byteLength, sha256: await sha256(buf) };
        tables = /\.zip$/i.test(f.name) ? (await AISCSV.unzipCsvs(buf, failed)).map(c => ({ name: f.name + '／' + c.name, text: c.text })) : [{ name: f.name, text: AISCSV.decodeText(buf) }];
      } catch (err) { failed.push({ name: f.name, err }); }
      if (selection !== S.csvSelection) return;
      for (const c of tables) {
        try {
          const steps = AISCSV.csvSteps(c.text, zone);
          let result = steps.next();
          for (; !result.done; result = steps.next()) {
            if (performance.now() < due) continue;
            await VDRProject.yieldTask();
            if (selection !== S.csvSelection) return;
            due = performance.now() + 8;
          }
          if (!result.value.rows) throw uiError('csvNoPosition', { count: result.value.skipped });
          parsed.push(result.value); texts.push(c);
          if (!csvSources.includes(source)) csvSources.push(source);
        } catch (err) { failed.push({ name: c.name, err }); }
      }
    }
    S.csvFailed = failed;
    // When none could be read, the tracks loaded before stay.
    if (texts.length) {
      S.csv = null; S.csvTexts = texts; S.csvNames = texts.map(c => c.name); S.csvSources = csvSources;
      const now = typedZone() ?? TZ / 3600;
      parseAis(now, zone === now ? parsed : null);
    } else aisReport();
  } finally { if (selection === S.csvSelection) { S.csvReading = false; $('loadbtn').disabled = !S.canLoad; } }
  // Chosen from the map of a loaded recording: put the new tracks on it.
  if ($('loadpane').hidden) S.addAis?.();
};

// ---------- 4. 載入 ----------
const WORKER_URL = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
const workerLimit = Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency || 2) - 1));
const audioPool = VDRWorkers.createPool(WORKER_URL, workerLimit,
  message => message ? new Error(message) : uiError('decodeFailed'), { tagged: true });
window.addEventListener('pagehide', e => { if (!e.persisted) audioPool.close(); });
function warmAudio(audio) {
  // Compile the offline workers while the reviewer chooses the window.
  // The native AAC and FURUNO readers never use these workers.
  const count = Object.values(audio).filter(files => !['aac', 'vorbis', 'pcm'].includes(files[0]?.codec)).length;
  // The pool enforces the hardware limit, including the slot for playback
  // while up to three independent records feed the waveform.
  audioPool.warm(count);
}
function decodeChannel(ch, job, onProg) {
  // A short .vee period costs less than starting a cold worker. The picker
  // normally has one ready before the first request.
  if (job.codec === 'mp3' && !audioPool.size && job.samples <= 16 * job.rate)
    return VDRMp3.decode(job.bytes, job.path, job.prime);
  // The relatively small compressed inputs stay available for a local retry.
  // Transfer the large Web Audio samples and the G.726 worker's private copy.
  const transfer = job.parts ? job.parts.map(p => p.payload) : job.pcm ? [job.pcm.buffer] : [];
  return audioPool.run({ ...job, ch, locale: VDRI18n.getLocale() }, transfer, onProg);
}
async function sha256(buf) {
  return VDRProject.sha256(buf);
}
// Keep each display on one decoder, sharing at most four file sessions
// across the whole case. Small machines and single displays use fewer lanes.
const HLV_WORKER_URL = URL.createObjectURL(new Blob([HLV_WORKER_SRC], { type: 'text/javascript' }));
const hlvLanes = [];
let hlvJobId = 0;
function hlvLane(unit, displays) {
  const count = Math.max(1, Math.min(workerLimit, displays));
  const lane = Math.max(0, unit) % count;
  return hlvLanes[lane] ||= {
    pool: VDRWorkers.createPool(HLV_WORKER_URL, 1,
      detail => uiError('radar.decodeDetail', { detail: detail || 'worker' }), { sharedSession: true }),
    sessionLimit: Math.ceil((4 - lane) / count)
  };
}
function hlvDecode(job, visible, unit = 0, displays = 1, signal) {
  const { pool, sessionLimit } = hlvLane(unit, displays);
  const request = { ...job, id: ++hlvJobId, sessionLimit };
  return pool.run(request, [job.buffer], null, signal, visible).then(data => data.bmp);
}
window.addEventListener('pagehide', e => { if (!e.persisted) hlvLanes.forEach(({ pool }) => pool.close()); });

function framesByMember(frames) {
  const by = new Map();
  for (const frame of frames) {
    if (!by.has(frame.member)) by.set(frame.member, []);
    by.get(frame.member).push(frame);
  }
  return by;
}

// FURUNO blocks are unpacked, checked and read by background workers, started with the
// first job. A worker that cannot run leaves its job to this thread, with the same result.
function blockJobs() {
  let url, pool;
  return {
    async run(name, job) {
      url ||= URL.createObjectURL(new Blob([INTEGRITY_WORKER_SRC], { type: 'text/javascript' }));
      pool ||= VDRWorkers.createPool(url, workerLimit, message => new Error(message), { tagged: true });
      if (job.file instanceof Blob) try { return (await pool.run({ furuno: name, job, locale: VDRI18n.getLocale() })).r; }
      catch (e) { if (!e.workerFailure) throw e; }
      return VDRFuruno.JOBS[name](job, sha256);
    },
    close() { pool?.close(); if (url) URL.revokeObjectURL(url); }
  };
}
async function readScreenFile(f, pool) {
  let buffer;
  if (f.hldb && pool) {
    // File objects are immutable snapshots. Send the handle to the worker
    // and retain a local retry path for unsupported workers or Web Crypto.
    if (!(f.file instanceof Blob)) buffer = await f.file.arrayBuffer();
    try {
      return await pool.run({ buffer: buffer || f.file, path: f.path, md5: f.md5, locale: VDRI18n.getLocale() });
    } catch (e) {
      if (e.i18nKey?.startsWith('core.hldb.')) throw e;
    }
  }
  if (f.vee) {
    const bytes = await VDRVee.verifiedBytes(f, sha256);
    return { r: VDRVee.parseScreen(bytes, f.path, f.start), hash: f.sha256 };
  }
  const buf = buffer || await f.file.arrayBuffer();
  const hash = await sha256(buf), bytes = new Uint8Array(buf);
  const r = f.hldb ? VDRHldb.parseScreen(bytes, f.path, f.md5) : f.dm100 ? VDRDm100.parseScreen(bytes, f.path) : f.legacy ? VDR.parseOldScreen(bytes, f.path, f.start) : VDR.parseScreen(bytes, f.path, f.unit);
  return { r, hash };
}

async function recordingIdentity(cls, onProgress) {
  // Root folder names may change between computers. Every recognized audio/log file
  // is content-hashed, including records outside the loaded review window.
  // A FURUNO block file carries several channels and the NMEA, so it appears once, by its block time.
  const pause = globalThis.VDRProject?.createYieldPoint?.();
  // Keep existing .vee projects addressable. Like charts and diagnostics, the additional
  // network slices have their own hashes but were never part of the recording id.
  const logs = cls.vee ? cls.logs.filter(l => l.member !== 'network') : cls.logs;
  const all = Object.values(cls.audio).flat().concat(logs);
  // With a digest on every record there is no disk read to schedule.
  // Sort once by the identity path, preserving the full-path ordering
  // for ties. Shared FURUNO blocks still need deduplication first.
  const known = all.every(f => !f.block && f.sha256);
  const seen = new Set(), files = known ? all : all.sort((a, b) => a.path.localeCompare(b.path))
    .filter(f => !f.block || (!seen.has(f.path) && seen.add(f.path)));
  function path(p) {
    // Last three components, also keeping an enclosing Internal_Storage.
    // One- and two-component inputs historically use just the file name.
    p = p.replace(/\\/g, '/');
    const end = p.lastIndexOf('/'), folder = end > 0 ? p.lastIndexOf('/', end - 1) : -1;
    if (folder < 0) return p.slice(end + 1);
    const kind = folder > 0 ? p.lastIndexOf('/', folder - 1) : -1;
    if (kind < 0) return p;
    const parent = kind > 0 ? p.lastIndexOf('/', kind - 1) : -1;
    return p.slice((p.slice(parent + 1, kind).toLowerCase() === 'internal_storage' ? parent : kind) + 1);
  }
  const inventory = [];
  const hashes = known ? null : await VDR.mapLimit(files, VDR.READ_CONCURRENCY,
    async f => f.sha256 || f.block?.sha256 || sha256(await f.file.arrayBuffer()), onProgress);
  for (let i = 0; i < files.length; i++) {
    const wait = pause?.(); if (wait) await wait;
    const f = files[i]; if (!known && !f.sha256) f.sha256 = hashes[i];
    if (f.block) { f.block.sha256 ||= f.sha256; inventory.push([f.rel, f.size ?? f.file.size, f.furunoBlock.time, 'furuno-block', f.sha256]); }
    else if (known) {
      inventory.push([path(f.path), f.size ?? f.file.size, f.start, f.codec || 'log', f.sha256, f.path]);
      onProgress?.(i + 1, files.length);
    } else inventory.push([path(f.path), f.size ?? f.file.size, f.start, f.codec || 'log', f.sha256]);
  }
  if (seen.size) for (const f of all) if (f.block && !f.sha256) f.sha256 = f.block.sha256;
  const byName = (a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : known ? a[5].localeCompare(b[5]) : 0;
  if (globalThis.VDRProject?.sortIndexRows) await VDRProject.sortIndexRows(inventory, byName);
  else inventory.sort(byName);
  if (known) for (const row of inventory) row.pop();
  if (inventory.length > 4096 && globalThis.VDRProject?.encodeIndex) {
    return sha256(await VDRProject.encodeIndex({ version: 2 }, 'inventory', inventory));
  }
  return sha256(new TextEncoder().encode(JSON.stringify({ version: 2, inventory })));
}

// The id of the same files whatever their folder is called: a recording that was copied, renamed or opened one folder higher up is
// still that recording. The files have been hashed for the id above.
async function recordingContents(cls) {
  const rows = new Set();
  for (const f of Object.values(cls.audio).flat().concat(cls.vee ? cls.logs.filter(l => l.member !== 'network') : cls.logs))
    rows.add(f.sha256 + ' ' + (f.block ? f.furunoBlock.time : f.start));
  return sha256(new TextEncoder().encode([...rows].sort().join('\n')));
}
// The id under which work on these files is kept in this browser: that of the folder itself or, with no transcript under it, that of
// another name of the folder that has one.
function earlierIdentity(contents, identity) {
  const key = 'vdrreview4:' + contents + '_same';
  try {
    const known = localStorage.getItem(key) || '', kept = new Set();
    for (let i = 0; i < localStorage.length; i++) kept.add(/^vdrreview4:([0-9a-f]{64}):\d{4}-\d\d-\d\d$/.exec(localStorage.key(i) || '')?.[1]);
    if (kept.has(known) && !kept.has(identity)) return known;
    if (known !== identity) localStorage.setItem(key, identity);
  } catch (e) { /* a browser that keeps nothing: the names decide */ }
  return identity;
}

$('loadbtn').onclick = async () => {
  const msg = $('loadmsg'), bar = $('loadbar');
  const zone = typedZone();
  if (zone == null) { text('loadmsg', 'invalidZone'); return; }
  TZ = Math.round(zone * 3600);
  parseAis(zone);
  if (!S.cls || !S.cover) { text('loadmsg', 'selectSource'); return; }
  if ($('evt').value.trim()) { setWindowFromEvent(); if (S.eventError) { const error = S.eventError; html('loadmsg', () => errHTML(errorText(error))); return; } }
  const W0 = parseDT($('wstart').value), W1 = parseDT($('wend').value);
  if (W0 == null || W1 == null) { html('loadmsg', () => errHTML(tr('invalidDate'))); return; }
  if (W1 <= W0) { html('loadmsg', () => errHTML(tr('endAfterStart'))); return; }
  // Tested against the files themselves: a period inside a break has nothing to load, and says so before anything is read.
  if (!Object.values(S.cls.audio).some(list => list.some(f => f.start < W1 && f.start + f.duration * 1000 > W0))) { html('loadmsg', () => errHTML(tr('noAudio'))); return; }
  if (W0 < S.cover[0] - 1000 || W1 > S.cover[1] + 1000) { html('loadmsg', () => errHTML(tr('outsideRecording'))); return; }
  S.loading = true; S.picker = null;
  $('loadbtn').disabled = true;
  const locked = [...$('loadpane').querySelectorAll('input,select,button')].filter((n) => n.id !== 'loadcancel');
  for (const input of locked) input.disabled = true;
  $('loadcancel').hidden = false; // nothing is set up until loading finishes, so a reload cancels cleanly
  const blocks = blockJobs();
  try {
    text('loadmsg', 'hashStart');
    if (!S.identity) S.identity = await recordingIdentity(S.cls, (n, total) => { if (!S.loading) return; text('loadmsg', 'hashProgress', { done: n, total }); bar.style.width = (n / total * 25).toFixed(0) + '%'; });
    if (!S.contents) { S.contents = await recordingContents(S.cls); S.keptAs = earlierIdentity(S.contents, S.identity); }
    // Keep the index and the window for next time. Failure to remember never stops the review.
    // The screen pass adds only the optional screen table to this same
    // inventory. Build the path entries once, without delaying input.
    const index = S.indexKey ? await indexFiles(S.cls) : null;
    if (index) VDRLocal.saveIndex(S.indexKey, { identity: S.keptAs, files: index }, Date.now()).catch(() => {});
    if (S.folderId) VDRLocal.updateFolder(S.folderId, { identity: S.keptAs, inputs: windowInputs(), cover: S.cover }).catch(() => {});
    text('loadmsg', 'readNavigation');
    const recs = []; S.logSources = [];
    const unreadLogs = [];
    // Include the entire allowed clock adjustment, plus 10 min of alert history.
    const guard = 70 * 60000;
    const inScope = (l) => l.start < W1 + guard && l.start + 60000 > W0 - guard;
    const logs = S.cls.logs.filter(inScope);
    // FURUNO：每個 15 秒區塊讀一次，同時取 NMEA（serial）、雷達畫面的頭與數位輸入狀態（sporadic）。
    // 沒有算過雜湊（不在錄音識別碼內）的區塊不讀。
    const extras = S.cls.furuno ? { radar: [], digital: [], analog: [], alarms: [], alarmSkipped: 0, serialSkipped: 0, errors: [], unverified: 0, sporadicRead: 0 } : null;
    const sources = S.cls.furuno ? S.cls.furunoBlocks.filter(inScope) : logs;
    const addFuruno = (r, l) => {
      for (const x of r.records) recs.push(x);
      for (const f of r.radar) extras.radar.push({ ...f, path: f.path || l.path, block: l.block, blockId: l.blockId, blockStart: l.start });
      if (r.digital) { extras.digital.push(...r.digital); extras.analog.push(...r.analog); extras.sporadicRead++; }
      for (const a of r.alarms) extras.alarms.push(a);
      extras.alarmSkipped += r.alarmSkipped;
      extras.serialSkipped += r.serialSkipped || 0;
      for (const e of r.errors) extras.errors.push({ ...e, path: l.path });
    };
    const readLog = async l => {
      // FURUNO per-stream export: the block's serial, sporadic, alarmblock and radar files are each checked against their SHA-256.
      if (l.split) {
        if (l.members.some(m => !m.sha256)) return null;
        const r = await VDRFuruno.readSplitBlock(l, sha256);
        const s = r.sources.find(x => x.member === 'serial');
        return { r, source: s && { ...s, skipped_lines: r.serialSkipped, skipped_by_source: r.serialSkippedBySource } };
      }
      if (l.format === 'vee') return VDRVee.readLog(l, sha256);
      const sha = l.block ? l.block.sha256 : l.sha256;
      if (!sha) return null;
      if (l.block) {
        // FURUNO：NMEA is the "serial" member inside the 15-second block, one UTC receive time per line.
        const { hash, bytes, r } = await blocks.run('readCheckedBlock', { file: l.block.file, path: l.path, blockId: l.blockId, start: l.start, sha256: sha });
        if (!r) throw uiError('sourceChanged', { path: l.path });
        return { r, source: l.serial && { file: l.path, bytes, sha256: hash, member: 'serial', block_id: l.blockId,
          skipped_lines: r.serialSkipped, skipped_by_source: r.serialSkippedBySource } };
      } else {
        const buf = await l.file.arrayBuffer(), hash = await sha256(buf);
        if (hash !== sha) throw uiError('sourceChanged', { path: l.path });
        let r;
        try { r = VDR.parseLog(new Uint8Array(buf), l.start, { format: l.format, path: l.path }); }
        catch (error) { if (!error.i18nKey) throw error; return { r: [], unread: { path: l.path, start: l.start, until: l.start + 60000, error, sentences: true } }; } // cut short: named below, the sound is not affected
        return { r, source: { file: l.path, bytes: buf.byteLength, sha256: hash, ...(l.format === 'hldb' ? { md5: l.md5, skipped_lines: r.skipped } : l.format === 'dm100' ? { skipped_lines: r.skipped } : {}) } };
      }
    };
    const readSize = l => l.split ? l.members.reduce((sum, m) => sum + m.file?.size, 0)
      : (l.block ? l.block.file : l.file)?.size + (l.format === 'vee' && l.prev?.sha256 ? l.prev.file?.size : 0);
    // Each pending log may also hold a parsed record list or a previous section.
    for await (const { item, result } of VDR.orderedReads(sources, readLog, readSize, extras ? 8 : 4)) {
      if (!result) { extras.unverified++; continue; }
      if (extras) addFuruno(result.r, item);
      else for (const x of result.r) recs.push(x);
      if (result.source) S.logSources.push(result.source);
      if (result.unread) unreadLogs.push(result.unread);
    }
    // What could not be read, each file once: an empty log is known since the folder was read. The sentences of a period are those of the corrected time (`offset` s), the sound is not.
    const unread = [...new Map([...(S.cls.unread || []), ...unreadLogs].map(f => [f.path, f])).values()];
    S.unreadWithin = (from, to, offset) => unread.filter(f => { const by = f.sentences ? offset * 1000 : 0; return f.start < to + by && f.until > from + by; });
    S.veeDiagnostics = [];
    for (const f of (S.cls.veeDiagnostics || []).filter(inScope)) {
      const bytes = await VDRVee.verifiedBytes(f, sha256);
      for (const row of VDRVee.parseDiagnostics(bytes, f.start, f.path)) S.veeDiagnostics.push(row);
    }
    // JRC 螢幕畫面（JCY-1900 雷達、ECDIS；JCY-1800／1850 雷達）：每 15 秒一個檔。校時範圍內各讀一次，記下時間、來源、海圖與圖的位置並算 SHA-256；
    // 圖本身播放到才再讀並核對。讀不出來的檔只記下，不影響錄音。
    S.screens = null;
    if (!S.cls.furuno && (S.cls.screens?.length || S.cls.screenTexts?.length)) {
      // An HLD-B screen file holds about 5 minutes of pictures, so it is read when any part of that span is in scope.
      const list = (S.cls.screens || []).filter(f => f.hldb ? f.start < W1 + guard && f.start + VDRHldb.HLV_SPAN_MS > W0 - guard : inScope(f)), screens = /** @type {any} */ ({ frames: [], errors: [], files: list.length, reused: 0 });
      // An unchanged screen file (same path, size and modified time, same tool version through the index key) reuses
      // what was read last time. Showing a frame still reads the file again and checks this SHA-256.
      const kept = S.indexScreens, read = {};
      // A few small screens verify faster locally than a new pool can
      // start. Bound the total, so a folder of small files still yields.
      let screenBytes = 0;
      for (const f of list) if (f.hldb) screenBytes += f.size ?? f.file?.size ?? Infinity;
      const url = screenBytes > 20 * 1024 * 1024
        ? URL.createObjectURL(new Blob([INTEGRITY_WORKER_SRC], { type: 'text/javascript' })) : null;
      const screenPool = url && VDRWorkers.createPool(url, workerLimit, message => new Error(message), { tagged: true });
      text('loadmsg', 'readScreens', { done: 0, total: list.length });
      const results = await VDR.mapLimit(list, VDR.READ_CONCURRENCY, async f => {
        const size = f.size ?? f.file?.size, modified = f.file?.lastModified, hit = kept && Object.hasOwn(kept, f.path) ? kept[f.path] : null;
        if (!f.vee && validScreenEntry(hit) && hit.size === size && hit.modified === modified) { screens.reused++; return { r: hit.frame, hash: hit.sha256, size, modified }; }
        try {
          return { ...await readScreenFile(f, screenPool), size, modified };
        } catch (e) { if (e.i18nKey === 'core.stream.hashMismatch') throw e; return { error: e }; }
      }, (done, total) => {
        if (done % 25 && done !== total) return;
        text('loadmsg', 'readScreens', { done, total }); bar.style.width = (done / total * 100).toFixed(1) + '%';
      }).finally(() => { if (url) { screenPool.close(); URL.revokeObjectURL(url); } });
      for (let k = 0; k < list.length; k++) {
        const f = list[k], x = results[k];
        if (x.error) { screens.errors.push({ kind: 'radar', error: x.error, path: f.path }); continue; }
        // An HLD-B file gives one frame per picture; those are not kept in the folder index.
        for (const r of Array.isArray(x.r) ? x.r : [x.r]) {
          const vendor = f.hldb ? 'hldb' : f.vee ? 'vee' : f.dm100 ? 'dm100' : 'jrc';
          // The clock of a radar or an ECDIS can be wrong by minutes or a zone: then the picture has the time of its receipt, as in the other formats.
          const time = vendor === 'jrc' && r.time != null && Math.abs(r.time - r.recv) > 60000 ? null : r.time;
          screens.frames.push({ ...r, vendor, member: f.unit, band: f.band, legacy: !!f.legacy, time: time ?? r.recv, noTime: time == null, ...(time !== r.time ? { ownTime: r.time } : {}), path: f.path, file: f.file, sha256: x.hash });
        }
        if (!f.vee && !Array.isArray(x.r) && Number.isFinite(x.size) && Number.isFinite(x.modified)) read[f.path] = { size: x.size, modified: x.modified, sha256: x.hash, frame: x.r };
      }
      // VEE image sources, including radar, can send chart and display settings.
      // Include records preceding this window, never apply later settings to earlier images.
      if (S.cls.screenTexts?.length) {
        const records = [];
        for (const f of S.cls.screenTexts) {
          const bytes = await VDRVee.verifiedBytes(f, sha256);
          try { records.push(VDRVee.parseText(bytes, f.path, f.start)); }
          catch (e) { screens.errors.push({ kind: 'radar', error: e, path: f.path }); }
        }
        screens.veeText = records.filter(r => r.charts);
        for (const fr of screens.frames) if (fr.vendor === 'vee' && fr.source) fr.charts = VDRVee.chartsAt(records, fr.source, fr.time);
      }
      S.screens = screens;
      if (S.indexKey) {
        // Other windows of the same folder keep their entries, up to a bound on browser storage.
        const merged = { ...(kept || {}), ...read };
        S.indexScreens = Object.keys(merged).length <= MAX_INDEXED_SCREENS ? merged : read;
        VDRLocal.saveIndex(S.indexKey, { identity: S.keptAs, files: index, screens: S.indexScreens }, Date.now()).catch(() => {});
      }
    }
    S.extras = extras; S.digitalMarks = []; S.eventMarks = [];
    const pause = VDRProject.yieldTask;
    const checks = new Uint8Array(recs.length);
    const nav = await VDR.navSeries(recs, pause, checks), ais = await VDR.decodeAis(recs, pause, checks, !!S.cls.vee);
    S.aisTexts = ais.texts; S.fixChanges = [...nav.fixChanges, ...ais.fixChanges];
    // .vee 的設定要先讀：舵令的校正與舵機泵各欄位的意思，寫在錄音自帶的顯示版面裡。
    let veeConfig = null, veeConfigError = null;
    if (S.cls.veeSettings?.length) {
      try {
        veeConfig = await VDRVee.readInventory(S.cls.veeSettings, sha256);
        VDRVee.nameChannels(S.cls.channelInfo, veeConfig.audio);
      }
      catch (e) { if (e.i18nKey === 'core.stream.hashMismatch') throw e; veeConfigError = e; }
    }
    const steering = veeConfig?.steering || null;
    const serials = (S.cls.hldb || S.cls.dm100 || S.cls.itu)?.config?.serials || [], bells = VDR.bellPorts(serials);
    S.conning = await VDR.conningSeries(recs, pause, checks, steering, bells); S.raw = await VDR.sourceIndex(recs, pause);
    if (nav.otherHeadings.length) S.conning.values.instrumentHeading = [...(S.conning.values.instrumentHeading || []), ...nav.otherHeadings];
    // 類比輸入與 HLD-B、Danelec 的接點；舵角、舵令、轉速只在錄音沒有標準句子時，才拿換算後的輸入補上。
    S.inputs = extras ? { analog: VDRInputs.voltages(extras.analog, S.cls.furuno.analog_configs) }
      : S.cls.hldb?.config ? await VDRInputs.transducers(recs, S.cls.hldb.config.sensors, VDR.checksumOk, pause)
        : veeConfig?.contacts ? await VDRInputs.points(recs, veeConfig.contacts, VDR.checksumOk, pause) : null;
    // Switches that carry their name in the sentence; contacts named by HLD-B or Danelec settings are not listed a second time.
    const contacts = extras ? [] : S.inputs?.digital || [];
    const switches = await VDRInputs.switches(recs, VDR.checksumOk, name => VDR.isBellStep(name) || contacts.some(c => c.input === name), pause, VDR.hasEngineReport);
    // The settings may name the input: that says more than the address in the sentence.
    for (const d of switches?.digital || []) d.category = serials.find(s => s.port === d.port)?.name || d.category;
    if (switches) S.inputs = S.inputs ? { ...S.inputs, switches } : switches;
    if (S.inputs) VDRInputs.fill(S.conning.values, S.inputs.analog);
    // 資料流清單：實際收到的句子（只統計），FURUNO 另讀第一個區塊的設定列出各輸入。設定讀不出來只在清單註明，不影響核聽；雜湊不符照樣停止。
    // With ROR sentences in the recording the scaled input is not used, so it is not listed as used either.
    const used = steering && { ...steering, order: S.conning.values.order[0]?.tag === 'PDANA' ? steering.order : null,
      registers: (steering.registers || []).filter(x => S.conning.values[x.kind][0]?.tag === 'PMTMRDRM') };
    S.streams = { nmea: await VDR.streamSummary(recs, pause, checks, used, bells), steering: used, scope: [W0 - guard, W1 + guard], blocks: sources.length, config: null, configError: null,
      aisCoverage: ais.coverage, shoreTimes: ais.shoreTimes, versions: S.cls.furuno ? [] : VDR.jrcVersionSentences(recs) };
    S.jrcConfig = null;
    if (S.cls.furuno) {
      try { S.streams.config = await VDRFuruno.readInventory(S.cls.furuno.config_block, sha256); }
      catch (e) { if (e.i18nKey === 'core.stream.hashMismatch') throw e; S.streams.configError = e; }
    } else if (S.cls.veeSettings?.length) {
      S.streams.config = veeConfig; S.streams.configError = veeConfigError;
      for (const o of S.streams.nmea) if (S.inputs?.ports.has(o.port)) o.uses.push('inputs');
    } else if (S.cls.hldb) {
      // HLD-B：設定檔 [Serials] 的串口名稱（S1… ＝ Log 的序列埠 1…），以及 [Channel-N] 的感測器表。
      const c = S.cls.hldb.config;
      const sensors = (type) => c.sensors.filter((x) => x.type === type).map((x) => ({ id: x.number, name: x.name, category: '', unit: x.unit, input: 'XDR ' + x.id, scale: x.curve }));
      if (c) S.streams.config = { nmea: c.serials.map((x) => ({ key: x.port, port: x.port, name: x.name, equipment: x.sentences.join(',') })), digital: sensors('DI'), analog: sensors('AI') };
      for (const o of S.streams.nmea) if (S.inputs?.ports.has(o.port)) o.uses.push('inputs');
    } else if (S.cls.dm100) {
      // DM100 式：設定檔 Standard 的串口名稱與設備（CH## ＝ com）。只用來標示名稱。
      const c = S.cls.dm100.config;
      if (c) S.streams.config = { nmea: c.serials.map((x) => ({ key: x.port, port: x.port, name: x.name, equipment: x.equipment })) };
    } else if (S.cls.itu) {
      // 每分鐘資料夾的匯出：sys.ini [comX] 的 comid（mNN.txt 的 NN）與設定的句型。只用來標示名稱。
      const c = S.cls.itu.config;
      if (c) S.streams.config = { nmea: c.serials.map((x) => ({ key: x.port, port: x.port, name: x.name, off: x.off, equipment: x.sentences.join(',') })) };
    } else if (S.cls.config) {
      // JCY-1900 的 init/vdrinfo.dat、JCY-1800／1850 的 Init/SysInfo.dat：匯出當時的設定，只用來標示聲道位置與感測器名稱；讀不出來就不標示，不影響核聽。
      try {
        const c = S.cls.config, buf = await c.file.arrayBuffer(), r = /** @type {any} */ (VDR.parseJrcConfig(new Uint8Array(buf), c.path));
        S.jrcConfig = { ...r, path: c.path, bytes: buf.byteLength, sha256: await sha256(buf) };
        // JCY-1800／1850 的 NSK（艏向、航速）沒有埠號，只在找得到唯一一個 VDR 自己送出該句型的埠時才標名稱。
        const nsk = (r.nsk || []).filter((x) => x.equipment || x.model).map((x) => ({ ...x, port: VDR.vrPort(recs, x.sentence) })).filter((x) => x.port != null);
        S.streams.config = { nmea: [...r.sensors.map((x) => ({ key: String(x.id), port: x.id, name: x.equipment, off: x.enabled === false, equipment: x.model })),
          ...nsk.map((x) => ({ key: String(x.port), port: x.port, name: x.equipment, off: x.enabled === false, equipment: [x.model, tr('streams.nsk', { channel: x.channel })].filter(Boolean).join(' ') }))] };
      } catch (e) { S.streams.configError = e; }
    }
    for (const o of S.streams.nmea) if (switches?.ports.has(o.port) && !o.uses.includes('inputs')) o.uses.push('inputs');
    // JRC 的 event/event###.evt：VDR 自己的事件紀錄。每檔最多 1 萬筆（約 400 kB），全部讀完才知道載入開始時哪些狀況仍在發生；
    // 讀不出來的檔只在資料流清單註明，不影響核聽。
    S.jrcEvents = null;
    if (!S.cls.furuno && S.cls.events?.length) {
      const parsed = [], files = [], errors = [];
      for (const f of S.cls.events) {
        try {
          const buf = await f.file.arrayBuffer(), r = VDR.parseJrcEvents(new Uint8Array(buf), f.path);
          const digest = await sha256(buf);
          for (const event of /** @type {any[]} */ (r.records)) event.file = f.path;
          parsed.push(r); files.push({ file: f.path, bytes: buf.byteLength, sha256: digest, records: r.records.length });
        } catch (e) { errors.push({ path: f.path, error: e }); }
      }
      S.jrcEvents = { parsed, files, errors };
    }
    // JCY-1900 的 test/<時間>/OP_<時間>.dat：在 VDR 操作面板做資料檢查並儲存時留下的判定（每檔幾百 bytes）。讀不出來的檔只在資料流清單註明。
    S.jrcChecks = null;
    if (!S.cls.furuno && S.cls.checks?.length) {
      const items = [], errors = [];
      for (const f of S.cls.checks) {
        try {
          const buf = await f.file.arrayBuffer();
          items.push({ ...VDR.parseJrcCheck(new Uint8Array(buf), f.path), file: f.path, bytes: buf.byteLength, sha256: await sha256(buf) });
        } catch (e) { errors.push({ path: f.path, error: e }); }
      }
      S.jrcChecks = { items: items.sort((a, b) => a.t - b.t), errors };
    }
    text('loadmsg', 'timeline');
    const store = await VDRStream.createStoreAsync({ audio: S.cls.audio, W0, W1, decodeAudio: decodeChannel,
      decoderLimit: workerLimit, cacheLongRecords: true,
      onUpdate: (ch, c, range) => S.refresh?.(ch, range) });
    if (!Object.keys(store.channels).length) throw uiError('noReadableAudio');
    S.skippedChannels = Object.keys(S.cls.audio).sort().filter(ch => !store.channels[ch]); // recorded, but not in this period
    await startMain({ W0, W1, nav, ais, CHS: store.channels, store });
    bar.style.width = '100%'; text('loadmsg', 'complete');
  } catch (err) {
    S.loading = false; S.identity = S.contents = null; $('loadcancel').hidden = true;
    $('mainpane').hidden = true; $('loadpane').hidden = false; document.body.classList.remove('reviewing'); // the reason stands on the start page
    // The tool's own reason stands beside it; what only the browser says is folded.
    html('loadmsg', () => VDRI18n.has(err?.i18nKey) ? errHTML(tr('loadFailedWith', { message: fileError(err.path, err) }))
      : errHTML(tr('loadFailed')) + '<details><summary class="note">' + esc(tr('loadDetails')) + '</summary>' + esc(errorText(err)) + '</details>'); for (const input of locked) input.disabled = false; $('span').disabled = !$('evt').value.trim(); console.error(err);
  } finally { blocks.close(); }
};

$('loadcancel').onclick = () => location.reload();

// 涵蓋檢查：cover＝各分鐘檔在時段內的 [起,迄]（秒）；回傳無資料區段與重疊區段（忽略0.05秒以內的取整誤差）
function coverage(cover, dur) {
  const iv = cover.map(([a, b]) => [Math.max(0, a), Math.min(dur, b)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const gaps = [], overlaps = [];
  let end = 0;
  for (let i = 0; i < iv.length; i++) {
    const [a, b] = iv[i];
    if (a - end > 0.05) gaps.push([end, a]);
    if (i && end - a > 0.05) overlaps.push([a, Math.min(end, b)]);
    end = Math.max(end, b);
  }
  if (dur - end > 0.05) gaps.push([end, dur]);
  return { gaps, overlaps };
}

// ---------- 主畫面 ----------
async function startMain({ W0, W1, nav, ais, CHS, store }) {
  $('loadpane').hidden = true; $('mainpane').hidden = false;
  document.body.classList.add('reviewing');
  const T0 = W0 / 1000, DUR = (W1 - W0) / 1000;
  const ownM = ais.ownMmsi;
  const ownSt = ownM ? ais.statics[ownM] : null;
  const NAME = ($('cname').value.trim() || (ownSt && ownSt.name) || 'VDR').replace(/[\\/:*?"<>|]/g, '_');
  document.title = tr('documentTitle', { name: NAME });
  // 無本船 MMSI 時以來源分鐘檔雜湊區分，避免不同船都叫 VDR 而接上同一份進度。
  const SHIP = ownM || NAME, DAY = fmtDT(W0).slice(0, 10);
  const KEY = ReviewState.copyKey(() => localStorage, S.keptAs, DAY);
  let editor = null;
  let exportHistory = [];
  $('sessioninfo').textContent = NAME + ' · ' + fmtDT(W0).slice(0, 10);
  const sessionTitle = () => { document.title = tr('documentTitle', { name: NAME }); $('sessioninfo').title = tr('sourceTitle', { start: fmtDT(W0), end: fmtDT(W1), zone: (TZ >= 0 ? '+' : '') + TZ / 3600, identity: S.identity }); };
  sessionTitle();
  const legacy = []; // 舊版依時段起點分開存：vdrreview:<船>:<ISO>
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i), m = k && /^vdrreview:(.+):(\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/.exec(k);
      if (m && m[1] === SHIP && fmtDT(Date.parse(m[2])).slice(0, 10) === DAY) legacy.push({ key: k, t0: Date.parse(m[2]) / 1000 });
    }
  } catch (e) { /* ignore */ }
  let OFS = 0, OFS_BASIS = ''; // 錄音時間校正（秒）：實際時間＝檔名推定時間＋OFS
  const tNow = () => T0 + (au.currentTime || 0) + OFS;
  // Chromium truncates a WAV seek to integer microseconds. Bias only event-driven
  // seeks by half a microsecond, never the lookup of sensor values or the export.
  function seekReport(ms) {
    const position = (ms - W0) / 1000 - OFS;
    au.currentTime = Math.max(0, Math.min(DUR, position + 0.0000005));
  }
  const em = $('editmode');
  try { em.checked = localStorage.getItem('vdrreview:editmode') === '1'; } catch { em.checked = false; }
  document.body.classList.toggle('editing', em.checked);
  em.onchange = () => { document.body.classList.toggle('editing', em.checked); try { localStorage.setItem('vdrreview:editmode', em.checked ? '1' : '0'); } catch (e) { /* ignore */ } };

  // 本船位置：VDR 所錄本船 AIS（VDO，天線位置）；時段內 GPS（GGA/RMC）明顯涵蓋較久時改用 GPS，例如錨泊時每 3 分鐘才一筆 VDO。相隔 1 分鐘以內的船位算連續，單獨一筆算 1 ms。
  // The navigation read range is about an hour wider than the window; VDO from that hour alone must not decide. Ten minutes around it count only where the window has neither.
  const covered = (fixes, from, to) => { let ms = 0, last = -Infinity; for (const { t } of fixes) { if (t >= from && t <= to) ms++; if (t - last <= 60000) ms += Math.max(0, Math.min(t, to) - Math.max(last, from)); last = t; } return ms; };
  const around = covered(ais.ownFixes, W0, W1) || covered(nav.fixes, W0, W1) ? 0 : 600000;
  const ownReports = covered(ais.ownFixes, W0 - around, W1 + around) < 0.9 * covered(nav.fixes, W0 - around, W1 + around) ? nav.fixes : ais.ownFixes;
  // Own AIS comes every 10 s at a moderate speed, each report up to a second before or after its turn (ITU-R M.1371): two are up to 12 s apart, and half a second is for the recorder.
  // `ownGap`: how far apart two positions may be for the map to place the ship between them; `ownAge`: how long the last one received holds.
  const byAis = ownReports === ais.ownFixes, ownGap = byAis ? 60000 : 10000, ownAge = byAis ? 12500 : 10000;
  VDR.markLost(ownReports, S.fixChanges);
  const own = ownReports.map(r => r.lost ? Object.assign([r.t, r.lat, r.lon], { lost: r.lost }) : [r.t, r.lat, r.lon]);
  /** Where the ship is at a moment, also between two reports: nowhere from the time her own device says that it has no fix, and before a position she cannot have come to the last one received, while it holds. @param {number} ms */
  const ownAt = ms => {
    const k = VDRViewUtil.lastT(ownReports, ms), here = own[k], next = own[k + 1];
    if (here?.lost <= ms) return null;
    return here && next && !VDRVesselsView.reachable(here, next) ? ms - here[0] <= ownAge ? [here[1], here[2], null] : null : DSP.interp(own, ms, ownGap);
  };
  // The hull model interpolates positions on both sides of a second, so its heading may come from the nearest
  // report up to 3 s either way (1.6.0 used ±2 whole seconds). The ship-state panel still uses past reports only.
  const ownHdgAt = (sec) => VDR.navNearestAt(nav, 'hdg', sec * 1000, 3000)?.value ?? null;
  // Speed and course over ground at the playhead, for the vector on the map.
  const ownMotion = (sec) => { const at = k => VDR.navSampleAt(nav, k, queryMs(sec))?.value ?? null; return { sog: at('sog'), cog: at('cog') }; };
  const reviewStart = () => W0 + OFS * 1000, reviewEnd = () => W1 + OFS * 1000;

  // What every view module (view_*.js, export_wav.js) receives. Values that change while reviewing are functions.
  const view = { $, tr, esc, html, text, rawText, errorText, fileError, firstFiles, uiError, infoNote, fmtDT, fmtDTAt, fmtClock, sourceLabel, screenLabel, confText, chLabel, chInputs,
    S, CHS, W0, W1, T0, DUR, NAME, tz: () => TZ, ofs: () => OFS, ofsBasis: () => OFS_BASIS, reviewStart, reviewEnd, tNow, queryMs, seekReport,
    editor: () => editor, saveExtra, reveal: id => layout.reveal(id) };

  const MLAT = 111132;
  const ownMid = own.length ? own[Math.floor(own.length / 2)] : [0, 22.6, 120.3];
  // ---- 候選對方船與船體模擬（view_vessels.js）----
  const vessels = VDRVesselsView.create({ ...view, ais, ownM, ownSt, own, ownHdgAt, MLAT,
    afterModel: () => { resetGhosts(); drawOtherStatic(); tick(); aisNote(); } });
  const { osel, names, aisSources, usedSource, refreshCandidates, candidateLabels, otherChanged, dims, recalc, renderSetSummary, hAt } = vessels;

  // 事件標記與設定（存瀏覽器；也隨編輯檔匯出）
  const radarClock = $('radarClock');
  // A size that cannot be one is left out: it must never stand in the way of saving the transcript.
  const sizes = who => ['A', 'B', 'C', 'D'].map(k => { const v = +$(who + k).value; return v > 0 && v <= 10000 ? v : null; });
  const extra = {
    // Legacy clock-only notes belong to the offset, the window and the time zone they were saved in.
    notes: (x, origin = /** @type {any} */ ({})) => {
      const ofs = +(x.time_offset_s ?? OFS) || 0, zone = Number.isFinite(origin.tz_hours) ? Math.round(origin.tz_hours * 3600) : TZ;
      const start = Date.parse(origin.t0_utc), from = Number.isFinite(start) ? start : W0;
      const duration = Number.isFinite(x.note_duration_ms) && x.note_duration_ms > 0 ? x.note_duration_ms : W1 - W0;
      return ReviewState.eventNotes(x.events || '', from + ofs * 1000, from + duration + ofs * 1000, zone, ofs * 1000, from !== W0 || duration !== W1 - W0).text;
    },
    get: () => ({ radar_clock: radarClock.value, events: noteWindow().text, note_duration_ms: W1 - W0, other: osel.value, ais_source: $('aisSource').value, fixed: $('fixed').checked, time_offset_s: OFS, time_offset_basis: OFS_BASIS,
                  own_dims: sizes('o'), other_dims: sizes('t'), transcription_exports: exportHistory }),
    set: (input, origin = {}) => {
      const x = { ...defaultExtra, ...input };
      setRadarClock(x.radar_clock);
      exportHistory = Array.isArray(x.transcription_exports) ? x.transcription_exports.slice(-100) : [];
      $('aisSource').value = VDRVesselsView.AIS_MODES.includes(x.ais_source) ? x.ais_source : 'vdr-first';
      if (x.time_offset_s != null) setOffset(+x.time_offset_s || 0, x.time_offset_basis || '', true);
      if (x.events != null) $('events').value = extra.notes(x, origin);
      refreshCandidates(x.other);
      otherChanged();
      if (x.fixed != null) $('fixed').checked = x.fixed;
      if (x.own_dims) ['A', 'B', 'C', 'D'].forEach((k, i) => { $('o' + k).value = x.own_dims[i] ?? ''; });
      if (x.other_dims) ['A', 'B', 'C', 'D'].forEach((k, i) => { $('t' + k).value = x.other_dims[i] ?? ''; });
      parseEvents(); recalc(); renderDataStatus(); renderSeq();
    },
  };
  function saveExtra(changed = true) { if (changed && editor) editor.changed(); }
  const defaultExtra = extra.get();
  // A nearby AIS target is not automatically the investigated vessel. User selects it.

  // Clicking a target on the map or in the target table selects it as the other vessel, as the list in the navigation tab does.
  const chooseOther = (m) => { if (osel.value !== m && vessels.choose(m)) osel.dispatchEvent(new Event('change')); };

  // ---- 地圖（view_map.js）----
  const mapView = VDRMapView.create({ ...view, ownM, own, ownAt, ownMid, MLAT, ownHdgAt, ownMotion, BASEMAPS, rememberBasemap, chartName, chartFrames,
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
  const optionText = (o) => { o.textContent = chLabel(o.value, CHS[o.value]?.rate); o.title = chLabel(o.value, CHS[o.value]?.rate, true); };
  const selTitle = () => { sel.title = sel.selectedOptions[0]?.title || ''; };
  for (const k of Object.keys(CHS)) { const o = document.createElement('option'); o.value = k; optionText(o); sel.appendChild(o); }
  selTitle();
  // The enhancement is worked out in the background, so that typing never waits for it.
  const mix = async (parts, options) => {
    if (options.enhanced) try { return await audioPool.run({ codec: 'mix', parts, options, envelope: false }); }
    catch (e) { if (!e.workerFailure) throw e; }
    return VDRListen.mix(parts, options);
  };
  const au = VDRStream.createPlayer({ element: $('au'), store, channel: sel.value, mix, status: (value, meta) => {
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
    if (gapsChanged) drawSeekmap();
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
  $('seek').max = DUR;
  // The end stops the playing when the bar is let go there, not when it is only dragged over it.
  let playedBefore = null;
  $('seek').addEventListener('pointerdown', () => { playedBefore = null; });
  $('seek').oninput = e => { playedBefore ??= !au.paused; au.currentTime = +e.target.value; playerControls(); };
  $('seek').onchange = () => { if (playedBefore && au.paused && au.currentTime < DUR) play(); playedBefore = null; };
  // Keyboard steps on the seek bar: arrows 1 s, Page Up / Page Down 1 min, Home / End the ends. Dragging keeps 0.1 s.
  $('seek').addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -60, PageUp: 60 }[e.key];
    const t = step != null ? (au.currentTime || 0) + step : e.key === 'Home' ? 0 : e.key === 'End' ? DUR : null;
    if (t == null) return;
    e.preventDefault();
    au.currentTime = Math.min(DUR, Math.max(0, t)); playerControls();
  });
  // 時間軸下的總覽：當地時鐘刻度、本聲道已打的句子（依核聽狀態上色）與缺段；點選即跳轉，滑過顯示時間。
  const seekAt = (e, node) => { const r = node.getBoundingClientRect(); return Math.max(0, Math.min(DUR, (e.clientX - r.left - SEEK_INSET) / Math.max(1, r.width - 2 * SEEK_INSET) * DUR)); };
  // The overview has no playhead or audio bins. Most media refreshes and
  // text edits leave all its marks alone. Cues can change in place during
  // editing, so compare their actual positions/status, in drawing order.
  let overview = null;
  $('seekmap').addEventListener('contextlost', () => { overview = null; });
  function sameOverview(w, h, dpr, gaps, cues, digital, events, groups) {
    const last = overview;
    if (!last || w !== last.w || h !== last.h || dpr !== last.dpr || TZ !== last.zone || OFS !== last.offset ||
        gaps.length !== last.gaps || cues.length !== last.cues || digital.length !== last.digital || events.length !== last.events) return false;
    const v = last.values;
    let i = 0;
    for (const gap of gaps) if (gap[0] !== v[i++] || gap[1] !== v[i++]) return false;
    for (const c of cues) if (c.start !== v[i++] || c.end !== v[i++] || VDRHeard.mark(c) !== v[i++]) return false;
    for (const ms of digital) if (ms !== v[i++]) return false;
    for (let k = 0; k < events.length; k++) if (events[k] !== v[i++] || groups[k] !== v[i++]) return false;
    return true;
  }
  function drawSeekmap() {
    const node = $('seekmap'), w = node.clientWidth, h = node.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w || !h) return;
    const gaps = CHS[sel.value]?.qa.gaps || [], cues = editor?.listed() || [];
    const digital = S.digitalMarks || [], events = S.eventMarks || [], groups = S.eventMarkGroups || [];
    const width = Math.round(w * dpr), height = Math.round(h * dpr);
    if (node.width === width && node.height === height && sameOverview(w, h, dpr, gaps, cues, digital, events, groups)) return;
    if (node.width !== width) node.width = width;
    if (node.height !== height) node.height = height;
    overview = null;
    const values = [];
    const g = node.getContext('2d'), X = (t) => SEEK_INSET + Math.max(0, Math.min(1, t / DUR)) * (w - 2 * SEEK_INSET);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    g.fillStyle = '#e9edec';
    for (const [a, b] of gaps) {
      values.push(a, b);
      g.fillRect(X(a), 0, Math.max(1, X(b) - X(a)), h);
    }
    if (gaps.length) {
      // Hatching marks missing audio without relying on colour.
      g.save(); g.beginPath();
      for (const [a, b] of gaps) g.rect(X(a), 0, Math.max(1, X(b) - X(a)), h);
      g.clip(); g.beginPath(); g.strokeStyle = '#a3b0ad'; g.lineWidth = 1;
      for (let x = -h; x < w; x += 5) { g.moveTo(x, h); g.lineTo(x + h, 0); }
      g.stroke(); g.restore();
    }
    g.strokeStyle = '#b8c4c1'; g.fillStyle = '#6b7c78'; g.font = '10px ui-monospace,Consolas,monospace'; g.textBaseline = 'bottom';
    const ticks = seekTicks(DUR, w, T0 + OFS + TZ);
    for (const t of ticks.times) {
      const x = Math.round(X(t)) + 0.5, label = ticks.label(t);
      g.beginPath(); g.moveTo(x, 7); g.lineTo(x, 13); g.stroke(); if (x + 2 + g.measureText(label).width <= w) g.fillText(label, x + 2, h);
    }
    for (const c of cues) {
      const mark = VDRHeard.mark(c);
      values.push(c.start, c.end, mark);
      if (c.end < 0 || c.start >= DUR) continue;
      // Lines are solid, those not listened to yet hollow, unclear ones half-filled.
      const x = X(c.start), cw = Math.max(3, X(c.end) - X(c.start)), colour = CUE_COLORS[mark];
      g.fillStyle = g.strokeStyle = colour; g.lineWidth = 1;
      if (!mark) { g.fillRect(x, 0, cw, 6); continue; }
      g.strokeRect(x + 0.5, 0.5, cw - 1, 5);
      if (mark === 'unclear') g.fillRect(x, 3, cw, 3);
    }
    g.fillStyle = '#d9480f'; // 數位輸入變化（FURUNO）
    for (const ms of digital) {
      values.push(ms);
      g.fillRect(Math.round(X(ms / 1000 - T0 - OFS)) - 1, 6, 2, 6);
    }
    // 俥鐘與操舵模式畫紫色三角形，警報與其他事件畫紅色菱形：形狀與顏色都不同，也和數位輸入的直線區分。
    events.forEach((ms, k) => {
      values.push(ms, groups[k]);
      const x = Math.round(X(ms / 1000 - T0 - OFS));
      g.beginPath();
      if (groups[k] === 'conn') { g.fillStyle = '#7048e8'; g.moveTo(x - 3, 6); g.lineTo(x + 3, 6); g.lineTo(x, 11); }
      else { g.fillStyle = '#c92a2a'; g.moveTo(x, 5.5); g.lineTo(x + 3.5, 9); g.lineTo(x, 12.5); g.lineTo(x - 3.5, 9); }
      g.closePath(); g.fill();
    });
    if (!g.isContextLost?.()) overview = { w, h, dpr, zone: TZ, offset: OFS, values,
      gaps: gaps.length, cues: cues.length, digital: digital.length, events: events.length };
  }
  // The marks within a few pixels of x on the overview bar, in order of time: events, and changes of the inputs.
  const SEEK_HIT_PX = 5, SEEK_TIP_ROWS = 4;
  function marksAt(x, width) {
    const X = (t) => SEEK_INSET + Math.max(0, Math.min(1, t / DUR)) * (width - 2 * SEEK_INSET);
    const marks = [...(S.eventMarks || []).map((ms, k) => ({ ms, name: () => S.eventMarkText?.(k) })), ...(S.digitalMarks || []).map((ms, k) => ({ ms, name: () => S.digitalMarkText?.(k) }))];
    return marks.map((m) => { const t = m.ms / 1000 - T0 - OFS; return { ...m, t, off: Math.abs(X(t) - x) }; })
      .filter((m) => m.t >= 0 && m.t <= DUR && m.off <= SEEK_HIT_PX).sort((a, b) => a.ms - b.ms);
  }
  // A click on a mark goes to the event itself: one pixel of a long recording is several seconds.
  $('seekmap').onclick = (e) => {
    const r = $('seekmap').getBoundingClientRect(), near = marksAt(e.clientX - r.left, r.width).sort((a, b) => a.off - b.off)[0];
    if (near) seekReport(near.ms); else au.currentTime = seekAt(e, $('seekmap'));
    playerControls();
  };
  $('seek').addEventListener('mousemove', (e) => { $('seek').title = fmtClock(VDRViewUtil.wholeSecond(T0 + OFS + seekAt(e, $('seek')))).slice(0, 8); });
  // Over an event mark the tooltip names the event(s) there; elsewhere it gives the time only.
  $('seekmap').addEventListener('mousemove', (e) => {
    const node = $('seekmap'), r = node.getBoundingClientRect(), at = seekAt(e, node), hits = marksAt(e.clientX - r.left, r.width);
    const clock = fmtClock(VDRViewUtil.wholeSecond(T0 + OFS + at)).slice(0, 8);
    node.title = !hits.length ? clock + ' · ' + VDRI18n.t('ui.seekOverview')
      : hits.slice(0, SEEK_TIP_ROWS).map((m) => fmtClock(VDRViewUtil.wholeSecond(m.ms / 1000)).slice(0, 8) + '  ' + (m.name() || '')).join('\n')
        + (hits.length > SEEK_TIP_ROWS ? '\n' + tr('seekMore', { count: hits.length - SEEK_TIP_ROWS }) : '');
  });
  const seekResize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => drawSeekmap()) : null;
  seekResize?.observe($('seekmap'));
  // Pausing with the mouse while typing keeps the line open, like Esc does.
  $('playbtn').onmousedown = (e) => e.preventDefault();
  const play = () => au.play().catch(e => { rawText('playstatus', errorText(e)); });
  $('playbtn').onclick = () => { if (au.paused) play(); else au.pause(); };
  for (const ev of ['timeupdate', 'seeked', 'play', 'pause', 'ended', 'loadedmetadata']) au.addEventListener(ev, playerControls);
  $('exportStart').value = fmtDT(W0); $('exportEnd').value = fmtDT(W1);
  playerControls();

  // ---- 操船資料（view_conning.js）----
  for (const id of ['conningGauges', 'conningRudder', 'conningList', 'movePick', 'ownValue', 'ownSide', 'moveList', 'moveStatus', 'movesMissing', 'eventList', 'eventCount']) { htmlBindings.delete(id); $(id).textContent = ''; }
  const conning = VDRConningView.create({ ...view, nav });
  const { tick: conningTick } = conning;

  // ---- 事件筆記與曲線（曲線在 view_plot.js）----
  let markers = [];
  function noteWindow() {
    return ReviewState.eventNotes($('events').value, reviewStart(), reviewEnd(), TZ, OFS * 1000);
  }
  function parseEvents() {
    const notes = noteWindow();
    const inside = notes.rows.filter(r => r.t >= reviewStart() && r.t <= reviewEnd()), outside = notes.rows.filter(r => !inside.includes(r)).map(r => r.line);
    markers = inside.map(r => [r.t / 1000, fmtDT(r.t).slice(11) + ' ' + r.label, r.label, r]);
    const lines = notes.unresolved.length ? notes.unresolved : outside;
    text('evst', notes.unresolved.length ? 'notes.unresolved' : outside.length ? 'notes.outside' : 'notes.hint', { lines: lines.join(', ') });
    $('evst').classList.toggle('warn', !!notes.unresolved.length);
  }
  const plot = VDRPlotView.create({ ...view, nav, au, noteMarkers: () => markers, samples: vessels.samples, tick, navNear: (t, k) => near(t, k), hAt,
    conningRows: conning.rows, lever: code => conning.coded('lever', code) });
  const { draw } = plot;
  const values = VDRValues.create({ ...view, nav, ownReports, ownAge, lanes: plot.windowLanes });
  // Round only floating-point noise at the microsecond scale. Do not include future reports.
  function queryMs(t) { return Math.round(t * 1e6) / 1000; }
  function near(t, k) { return VDR.navAt(nav, k, queryMs(t)); }
  function navigationLabels(t, s) {
    $('clock').textContent = fmtClock(t);
    // Keep the date in step with the large clock's displayed tenth of a second.
    const day = fmtDT(Math.round(t * 10) * 100).slice(0, 10) + ' ' + VDRReport.zoneName(TZ / 3600);
    if ($('clockDate').textContent !== day) $('clockDate').textContent = day;
    if (!$('tcpanel').hidden) updateUtc(t);
    const f = (k, n) => { const r = near(t, k); return n + ' ' + (r ? r[0].toFixed(1) + (r[1] ? tr('navOffset', { seconds: (r[1] > 0 ? '+' : '') + r[1] }) : '') : '—'); };
    $('vsog').textContent = f('sog', 'SOG'); $('vstw').textContent = f('stw', 'STW'); $('vhdg').textContent = f('hdg', 'HDG');
    $('dist').classList.toggle('none', s?.[4] == null);
    rawText('dist', tr('hullDistance', { distance: s && s[4] != null ? (s[4] <= 0.05 ? tr('hullOverlap') : tr('hullApprox', { distance: s[4].toFixed(0) })) : '—' }));
  }
  // ---- 雷達與 ECDIS 畫面（view_radar.js）----
  const radar = VDRRadarView.create({ ...view, au, htmlBindings, framesByMember, hlvLane, hlvDecode, sha256 });
  const { tick: radarTick, setClock: setRadarClock } = radar;

  // ---- 數位與類比輸入（view_digital.js）----
  const digital = VDRDigitalView.create(view);
  const { tick: digitalTick } = digital;

  // ---- 原始句子（view_raw.js）----
  const raw = VDRRawView.create(view);
  const { tick: rawTick } = raw;

  const analyse = (channels, start, end, signal) => store.ensureEnvelopes(channels, start, end, { signal }).finally(flushMedia);
  // ---- 找操船動作（view_moves.js）：聲音只分析候選時段，和波形共用同一份分析結果 ----
  const moves = VDRMoves.create({ ...view, nav, conningRows: conning.rows, lever: code => conning.coded('lever', code), timeLink: raw.timeLink, clockMs: raw.clockMs,
    activity: ch => VHF[ch] || [], analyse });

  // ---- 警報與事件、事件序列（view_events.js）----
  const events = VDREventsView.create({ ...view, au, coded: conning.coded, pumpText: conning.pumpText, digital, timeLink: raw.timeLink, clockMs: raw.clockMs, noteMarkers: () => markers, shipAt: ms => ship.briefAt(ms) });
  const { refreshWindow: refreshEventWindow, renderSeq, queueSeq, tick: eventTick, investigationEventsCsv } = events;

  // ---- 當下船況（view_ship.js）----
  const targets = VDRTargets.create({ ...view, ais, nav, ownReports, ownAge, ownHdgAt, dims, names, aisSources, osel, chooseOther });
  const ship = VDRShipView.create({ ...view, nav, ownReports, ownAge, conningRows: conning.rows, conningValue: conning.value, showAlerts: events.showAlerts });
  const { tick: shipTick, shipState } = ship;


  function tick() {
    const t = tNow(), s = drawMap(t);
    navigationLabels(t, s);
    draw(t);
    radarTick(t); digitalTick(t); conningTick(t); moves.tick(t); targets.tick(t); eventTick(t); rawTick(t); shipTick(t);
  }
  let lastUpdate = 0;
  const updatePlayback = () => { lastUpdate = performance.now(); tick(); };
  au.addEventListener('timeupdate', updatePlayback); au.addEventListener('seeked', updatePlayback);
  setInterval(() => { if (!au.paused && performance.now() - lastUpdate >= 240) updatePlayback(); }, 250);
  // Step buttons only nudge the playhead, so a line being typed stays open and keeps focus.
  document.querySelectorAll('[data-j]').forEach((b) => {
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { if (editor) editor.nudge(Number(b.dataset.j)); else au.currentTime = Math.max(0, au.currentTime + Number(b.dataset.j)); };
  });
  $('go').addEventListener('input', () => $('go').setCustomValidity(''));
  $('go').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('gobtn').click(); } });
  // A time without its date belongs to the day on which it falls inside the review window, or else comes closest to it. None when it falls inside on two days.
  function timeHere(value) {
    const whole = parseDT(value); if (whole != null) return whole;
    const from = reviewStart(), to = reviewEnd(), day = 86400000, first = parseDT(fmtDT(from).slice(0, 10) + ' ' + value.trim()), times = [];
    if (first == null) return null;
    for (let t = first - day; t <= to + day; t += day) times.push(t);
    const away = (t) => Math.max(from - t, t - to, 0), [best, second] = times.sort((a, b) => away(a) - away(b));
    return away(second) ? best : null;
  }
  $('gobtn').onclick = () => {
    // "+1:20" counts from the start of the review window.
    const go = $('go'), value = withColons(go.value), elapsed = /^\+\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)$/.exec(value);
    const t = elapsed ? reviewStart() + elapsed[1].split(':').reduce((s, part) => s * 60 + Number(part), 0) * 1000 : timeHere(value);
    // The reason shows beside the field as well as in the status line.
    const fail = (key, params) => { text('playstatus', key, params); go.setCustomValidity(tr(key, params)); go.reportValidity(); };
    if (t == null) return fail('gotoDate');
    if (t < reviewStart() || t > reviewEnd()) return fail('gotoOutside', { start: fmtDT(reviewStart()), end: fmtDT(reviewEnd() - 1) });
    // The next key plays or types.
    go.setCustomValidity(''); rawText('playstatus', ''); seekReport(t); $('edcompose').focus({ preventScroll: true });
  };
  $('events').oninput = () => { parseEvents(); saveExtra(); draw(tNow()); queueSeq(); };
  // "Mark": a one-line field opens under the button (layout.js places it) for what happened at this moment (it may stay empty).
  // Enter writes "@time channel text" to the event notes, as before, and gives the focus back to where it was;
  // Esc cancels. No tab opens and the focus does not move to another panel (#79).
  const markPop = $('markPop'), markText = $('markText'), playNote = $('playstatus');
  let noteTimer = 0;
  new MutationObserver(() => {
    playNote.title = playNote.textContent; playNote.classList.remove('past');
    clearTimeout(noteTimer); noteTimer = setTimeout(() => playNote.classList.add('past'), 8000);
  }).observe(playNote, { childList: true, characterData: true, subtree: true });
  let markFrom = null, markMs = 0;
  $('mark').onmousedown = () => { markFrom = document.activeElement; };
  $('mark').onclick = () => {
    if (!markPop.hidden) { markText.focus(); return; }
    markMs = Math.round(W0 + au.currentTime * 1000);
    if (!markFrom || markFrom === document.body || !markFrom.isConnected) markFrom = $('mark');
    $('markAt').textContent = $('clock').textContent;
    markPop.hidden = false; markText.value = ''; markText.focus();
  };
  const closeMark = () => {
    const back = markFrom && markFrom.isConnected ? markFrom : $('mark');
    markPop.hidden = true; markText.value = ''; markFrom = null;
    back.focus();
  };
  markText.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMark(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault(); e.stopPropagation();
    const ta = $('events'), note = markText.value.trim();
    ta.value += (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + '@' + ReviewState.noteStamp(markMs, TZ) + ' ' + sel.value + (note ? ' ' + note : '');
    ta.oninput();
    text('playstatus', 'markWritten', { time: $('markAt').textContent });
    closeMark();
  });

  // ---- 錄音時間校正 ----
  function setOffset(v, basis, quiet) {
    const previousOffset = OFS, fields = ['exportStart', 'exportEnd'].map((id) => /** @type {[string, number | null]} */ ([id, timeHere($(id).value)]));
    if (!quiet) $('events').value = noteWindow().text;
    OFS = Number.isFinite(v) ? v : 0; OFS_BASIS = OFS ? basis : '';
    for (const [id, time] of fields) if (time != null) $(id).value = fmtDT(time + (OFS - previousOffset) * 1000);
    refreshEventWindow();
    S.refreshDigitalWindow?.(reviewStart(), reviewEnd());
    refreshOwnLine();
    offsetLabels(); drawSeekmap(); renderStreams(); coverage.render();
    $('tcofs').value = OFS || ''; $('tcbasis').value = OFS_BASIS;
    if (!quiet) {
      refreshCandidates(); otherChanged(true); parseEvents(); recalc();
      saveExtra(); renderDataStatus(); if (editor) { editor.clockMoved(OFS - previousOffset); editor.render(); } renderSeq();
    }
  }
  // Within one day the jump field asks for the time alone; a date is still accepted.
  function timeHint() {
    const sameDay = fmtDT(reviewStart()).slice(0, 10) === fmtDT(reviewEnd() - 1).slice(0, 10), go = $('go');
    go.dataset.i18nPlaceholder = sameDay ? 'ui.timeOnly' : 'ui.dateTime'; go.placeholder = VDRI18n.t(go.dataset.i18nPlaceholder); go.classList.toggle('time-only', sameDay);
  }
  timeHint();
  function offsetLabels() {
    const b = $('tcbtn');
    timeHint();
    // As it was typed: one decimal, more only where they say something.
    const exact = (/** @type {number} */ v) => v.toFixed(3).replace(/0{1,2}$/, '');
    text('tcbtn', OFS ? 'offsetCorrected' : 'offsetNone', { offset: (OFS > 0 ? '+' : '') + exact(OFS) });
    b.classList.toggle('ok', !!OFS);
    b.title = OFS ? tr('offsetBasis', { basis: OFS_BASIS || tr('notProvided'), sign: OFS > 0 ? '−' : '+', seconds: exact(Math.abs(OFS)) }) : tr('offsetUncorrected');
  }
  function updateUtc(t) {
    $('sourceUtc').textContent = new Date(Math.round((t - OFS) * 1000)).toISOString();
    $('correctedUtc').textContent = new Date(Math.round(t * 1000)).toISOString();
  }
  function showCorrection(open) {
    $('tcpanel').hidden = !open;
    $('tcbtn').setAttribute('aria-expanded', String(open));
    if (open) updateUtc(tNow());
  }
  $('tcbtn').onclick = () => showCorrection($('tcpanel').hidden);
  /** The panel closes; with the keyboard the focus goes back to the button that opened it. @param {number} seconds @param {string} basis */
  function applied(seconds, basis) {
    const keyed = VDRViewUtil.byKey(document.activeElement);
    setOffset(seconds, basis); showCorrection(false);
    if (keyed) $('tcbtn').focus();
  }
  $('tcok').onclick = () => {
    // "+62.5" as it stands on the button, and full-width characters, are numbers too; anything else keeps the correction there is.
    const typed = String($('tcofs').value).normalize('NFKC').trim().replace(/[−–]/g, '-'), v = !typed ? 0 : /^[+-]?(\d+\.?\d*|\.\d+)$/.test(typed) ? +typed : NaN;
    if (!Number.isFinite(v) || Math.abs(v) > 3600) { alert(tr('offsetInvalid')); return; }
    if (v && !$('tcbasis').value.trim()) { alert(tr('offsetBasisRequired')); return; }
    applied(v, $('tcbasis').value.trim());
  };
  $('tcclr').onclick = () => applied(0, '');

  // ---- 資料流清單與本聲道資料狀況（view_streams.js）----
  const { renderStreams, renderDataStatus, versionInfo } = VDRStreamsView.create({ ...view, nav, sel, codecName, fmtDur, fmtOffset, clockRest, CLOCK_WARN_S,
    named: events.named, inputConf: events.inputConf, screenFrameInfo: events.screenFrameInfo,
    checkSummary: events.checkSummary, checkItem: events.checkItem });
  $('datast').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) au.currentTime = Math.max(0, +b.dataset.t - 1); });
  sel.addEventListener('change', renderDataStatus); sel.addEventListener('change', () => drawSeekmap());
  au.addEventListener('mixchange', () => drawSeekmap());
  osel.onchange = () => { otherChanged(); saveExtra(); recalc(); };
  // The sizes come from the vessel, not from the source of its positions: those corrected by hand stay while it stays the same one.
  $('aisSource').onchange = () => { const before = osel.value; refreshCandidates(); otherChanged(osel.value === before); saveExtra(); recalc(); };
  $('fixed').onchange = () => { saveExtra(); recalc(); };
  $('recalc').onclick = () => { saveExtra(); recalc(); };
  for (const p of ['o', 't']) for (const k of ['A', 'B', 'C', 'D']) $(p + k).onchange = () => saveExtra();

  // ---- 各來源錄到的時段（view_coverage.js）----
  const coverage = VDRCoverage.create({ ...view, au, nav, ais, radarUnits: radar.units, fmtDur, seekTicks });

  // Progress, "downloaded" and "canceled" lie over the panels below the player, so that no button moves; the last two go after
  // a while. Errors stay and have a row of their own.
  const exported = $('exportstatus');
  // The answer to copying is in the transcript panel: an earlier failure must not seem to be about it.
  for (const id of ['exportCopy', 'exCopy']) $(id).addEventListener('click', () => { if ($('exportCancel').hidden) rawText('exportstatus', ''); });
  let exportedTimer = 0;
  new MutationObserver(() => {
    clearTimeout(exportedTimer);
    if (/\.(?:exportReady|videoReady|exportCancelled)$/.test(exported.dataset.i18n || '')) exportedTimer = setTimeout(() => rawText('exportstatus', ''), 12000);
  }).observe(exported, { childList: true, characterData: true, subtree: true });

  // ---- 匯出片段的起訖與聲道（export_range.js）----
  const exportRange = VDRExportRange.create({ ...view, au, sel, parseDT: timeHere });

  // ---- 匯出聲道 WAV ＋ 來源清單（export_wav.js）----
  const { downloadArchive, bundleEntries, exportClip } = VDRExportWav.create({ ...view, au, decodeChannel, range: exportRange,
    radarClock, radarUnits: radar.units, osel, usedSource, versionInfo,
    exportHistory: () => exportHistory, setExportHistory: list => { exportHistory = list; } });

  // ---- 匯出影片（export_video.js）----
  VDRExportVideo.create({ ...view, au, store, radar, nav, ownReports, ownAge, osel, targetRows: targets.rows, shipItems: ship.items, range: exportRange, downloadArchive });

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
  parseEvents(); otherChanged(); recalc();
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
  $('changeSource').onclick = () => {
    if (editor?.dirty() && !confirm(tr(editor.caching() ? 'changeSourceUnsaved' : 'changeSourceLost'))) return;
    editor?.leave(); location.reload();
  };
  activeEditor = editor = Editor.init({ au, sel, channels: Object.keys(CHS), T0, LT: TZ, ENV, ENVR: DSP.ENV_RATE, VHF, KEY, NAME, orderedIntervals: true,
    channelShort: ch => chLabel(ch, 0, false, true),
    investigationEventsCsv, unresolvedNotes: () => noteWindow().unresolved,
    recordingId: S.identity, contentId: S.contents, keptAs: S.keptAs, bundleEntries, downloadArchive, exportClip, exportRange, wav: (ch) => CHS[ch], extra, defaultExtra, exports: (list) => list ? (exportHistory = list) : exportHistory, forgetLocal: async () => { for (const id of new Set([S.identity, S.keptAs])) await VDRLocal.forgetRecording(id); await renderRecent(); },
    caseFile: { get: () => VDRLocal.caseFile(KEY), keep: (handle, mark) => VDRLocal.rememberCase(KEY, { identity: S.keptAs, handle, mark }, Date.now()).catch(() => {}) }, ofs: () => OFS, legacy, dur: DUR, gaps: (ch) => (CHS[ch] ? CHS[ch].qa.gaps : []), pending: ch => CHS[ch]?.qa.pending_records || 0, envKnown: ch => CHS[ch]?.envKnown, tones: ch => CHS[ch]?.tones, coverage: coverageInfo,
    requestWaveforms, analyse, channelLabels: ch => chLabel(ch),
    shipState, channelDetails: ch => [chPlaces(ch), CHS[ch]?.rate ? tr('channel.rateOnly', { rate: CHS[ch].rate / 1000 }) : ''].filter(Boolean).join(tr('channel.listSep')), onChange: () => { drawSeekmap(); queueSeq(); plot.transcriptChanged(); } });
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
  editor.goBack();
  await au.ready.catch(() => {}); // the player says why it cannot read the first minute, and playing tries again
  renderDataStatus(); tick(); drawSeekmap(); queueSeq();
  const refreshMainLanguage = () => {
    sessionTitle(); candidateLabels(); mapLabels(true); tileSt(); offsetLabels();
    for (const option of sel.options) optionText(option);
    selTitle(); exportRange.refreshLanguage();
    playerControls(); renderSetSummary(); renderDataStatus();
    const now = tNow(); navigationLabels(now, hAt(now)); digitalTick(now); conningTick(now); moves.tick(now); events.refreshLanguage(now); rawTick(now); ship.refreshLanguage(now);
    radar.refreshLanguage(); plot.refreshLanguage();
    mapView.refreshStatus();
    sound.refreshLanguage(); targets.refreshLanguage(now); values.refreshLanguage();
  };
  if (activeLanguageRefresh) languageRefresh.delete(activeLanguageRefresh);
  activeLanguageRefresh = refreshMainLanguage; languageRefresh.add(refreshMainLanguage);
  window.addEventListener('pagehide', () => languageRefresh.delete(refreshMainLanguage));
}
})();
