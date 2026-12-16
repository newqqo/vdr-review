// VDR 核聽工具主程式：選資料夾 → 選時段 → 背景解碼 → 地圖／曲線／船體模擬／逐字稿編輯。
(function () {
'use strict';
const $ = (id) => document.getElementById(id);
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
function html(id, render) { const node = $(id); delete node.dataset.i18n; delete node.dataset.i18nParams; htmlBindings.set(id, render); node.innerHTML = render(); }
function uiError(key, params = {}) { const error = new Error(tr(key, params)); error.uiKey = key; error.uiParams = params; error.i18nKey = 'appui.' + key; error.i18nParams = params; return error; }
const errorText = error => error?.uiKey ? tr(error.uiKey, error.uiParams) : VDRI18n.errorText(error);
const language = $('uiLanguage'), locales = ['zh-TW', 'en', 'ja', 'zh-CN'];
function applyLanguage() {
  VDRI18n.apply(document);
  document.title = VDRI18n.t('app.title');
  document.documentElement.lang = { 'zh-TW': 'zh-Hant', en: 'en', ja: 'ja', 'zh-CN': 'zh-Hans' }[VDRI18n.getLocale()] || 'zh-Hant';
  if (language) language.value = VDRI18n.getLocale();
  try { localStorage.setItem('vdrreview:locale', VDRI18n.getLocale()); } catch (_) { /* preferences may be unavailable */ }
  for (const [id, render] of htmlBindings) {
    const node = $(id), opened = [...node.querySelectorAll('details')].map(details => details.open);
    node.innerHTML = render(); [...node.querySelectorAll('details')].forEach((details, i) => { details.open = opened[i] || false; });
  }
  for (const refresh of languageRefresh) refresh();
}
VDRI18n.onChange(applyLanguage);
let savedLocale = 'zh-TW';
try { const saved = localStorage.getItem('vdrreview:locale'); if (locales.includes(saved)) savedLocale = saved; } catch (_) { /* use default */ }
VDRI18n.setLocale(savedLocale); applyLanguage();
if (language) language.onchange = () => { if (locales.includes(language.value)) VDRI18n.setLocale(language.value); };
$('sourceNotice').hidden = true;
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
const S = { cls: null, csv: null, csvNames: [], csvSources: [], selection: 0, charts: [] };
let activeEditor = null, activeLanguageRefresh = null;
VDRUpdate.init({ $, version: BUILD_INFO.version, isDirty: () => !!activeEditor?.dirty() });

function fmtDT(ms) { return fmtDTAt(ms, TZ); }
function fmtDTAt(ms, zone) { const d = new Date(ms + zone * 1000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()) + (d.getUTCMilliseconds() ? '.' + String(d.getUTCMilliseconds()).padStart(3, '0') : ''); }
function parseDT(s) { return ReviewState.parseDateTime(s, TZ); }
// Operating notes sit under one collapsed ⓘ in every tool.
const infoNote = text => '<details class="info"><summary>' + esc(VDRI18n.t('ui.noteToggle')) + '</summary><p class="note">' + esc(text) + '</p></details>';
// 資料來源名稱：JRC 埠號；FURUNO c＝序列埠、d＝網路感測器。
const sourceLabel = (p) => p == null ? tr('streams.noSource') : typeof p === 'number' ? tr('streams.port', { number: p })
  : /^c\d+$/.test(p) ? tr('streams.serial', { number: p.slice(1) }) : /^d\d+$/.test(p) ? tr('streams.lan', { number: p.slice(1) }) : tr('streams.other', { source: p });
// 螢幕畫面的名稱：FURUNO 依成員編號（radar0_… → 雷達 1）；JRC 依畫面自帶的來源（Xband.1 → 雷達 1（X 波段），ECDIS.2 → ECDIS 2）。
// JCY-1800／1850 只錄一台雷達的畫面（接兩台時依設定或主雷達是否發射切換），檔內不標示是哪一台，所以只稱「雷達」。
function screenLabel(f) {
  if (f.vendor === 'dm100' || f.vendor === 'vee' || f.vendor === 'hldb') return tr('screen.dm100Unit', { unit: f.member });
  if (f.vendor !== 'jrc') return tr('radar.unit', { number: +(/^radar(\d+)/.exec(f.member) || [, 0])[1] + 1 });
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
const chLabel = (ch, rate, full = false) => {
  const info = S.cls?.channelInfo?.[ch], rateText = rate ? tr('channel.rate', { rate: rate / 1000 }) : '';
  if (info) return tr(info.mixed ? 'channel.mixed' : 'channel.single', { channel: ch, kind: info.kind, number: info.number, first: info.inputs?.[0], last: info.inputs?.[info.inputs.length - 1],
    position: info.position ? tr('channel.position', { position: info.position }) : '', rate: rateText });
  const nums = chInputs(ch), kind = ch[0] === 'C' ? 'VHF' : 'MIC', label = tr('channel.label', { channel: ch, kind, first: nums[0], last: nums[nums.length - 1], rate: rateText });
  const places = full ? chPlaces(ch) : '';
  return places ? label + tr('channel.positions', { list: places }) : label;
};
const chPlaces = (ch) => {
  if (S.cls?.channelInfo?.[ch]) return '';
  const nums = chInputs(ch), kind = ch[0] === 'C' ? 'VHF' : 'MIC', inputs = S.jrcConfig?.inputs;
  const mine = inputs ? nums.map((k) => [k, inputs[(kind === 'VHF' ? 'V' : 'M') + k]]).filter(([, x]) => x) : [];
  return mine.map(([k, x]) => tr('channel.input', { kind, number: k,
    place: x.enabled === false ? tr('channel.off') : [x.location, x.comment, x.model].filter(Boolean).join(' ') || '—' })).join(tr('channel.listSep'));
};
const fmtDur = s => tr(s >= 60 ? 'duration' : 'seconds', { minutes: Math.floor(s / 60), seconds: (s % 60).toFixed(s < 1 ? 3 : 1) });
// 有正負號的秒差（VDR 時間 − 句內 UTC）；一分鐘以上用分秒。
const fmtOffset = s => { const a = Math.abs(s), sign = s < 0 ? '−' : s > 0 ? '+' : '';
  return sign + (a >= 86400 ? tr('days', { days: Math.floor(a / 86400) }) + ' ' + fmtDur(a % 86400) : a >= 60 ? fmtDur(a) : tr('seconds', { seconds: a.toFixed(2) })); };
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
$('fchartAddBtn').onclick = () => $('fchartAdd').click();
$('fdir').onchange = (e) => selectEntries(e.target.files, { fromInput: true });
// Inputs of step 2, kept with a remembered folder so continuing restores the same window.
const WINDOW_INPUTS = ['tz', 'evtdate', 'evt', 'span', 'wstart', 'wend', 'cname'];
const windowInputs = () => Object.fromEntries(WINDOW_INPUTS.map((id) => [id, $(id).value]));
function restoreZone(saved) {
  const zone = +saved.tz;
  if (typeof saved.tz === 'string' && saved.tz.trim() && Number.isFinite(zone) && zone >= -12 && zone <= 14) { $('tz').value = saved.tz; TZ = Math.round(zone * 3600); }
}
function restoreWindow(saved) {
  restoreZone(saved);
  for (const id of WINDOW_INPUTS.slice(1)) if (typeof saved[id] === 'string' && saved[id].length <= 200) $(id).value = saved[id];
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
async function selectEntries(files, { selection = ++S.selection, folderId = null, restore = null, fresh = false, fromInput = false } = {}) {
  S.cls = null; S.cover = null; S.identity = null; S.canLoad = false; S.jrcConfig = null; $('loadbtn').disabled = true;
  S.entries = fromInput ? (files.length ? null : []) : files; S.folderId = folderId; S.indexKey = null; S.indexReuse = null; S.indexScreens = null;
  const box = $('dirsum'); box.hidden = false;
  if (!files.length) { box.removeAttribute('aria-busy'); text('dirsum', 'noFiles'); return; }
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
    if (selection !== S.selection || (done % 10 && done !== total)) return;
    $('dirprog').hidden = false; dirbar.style.width = (done / total * 100).toFixed(1) + '%';
    text('dirsum', 'indexingProgress', { done, total, percent: Math.floor(done / total * 100) });
  };
  try { const cls = await VDR.indexEntries(files, showProgress, { hash: sha256, known }); if (selection !== S.selection) return; S.cls = cls; }
  catch (err) { if (selection === S.selection) { $('dirprog').hidden = true; box.removeAttribute('aria-busy'); html('dirsum', () => esc(errorText(err))); } return; }
  $('dirprog').hidden = true;
  if (cached) {
    for (const f of [...Object.values(S.cls.audio).flat(), ...S.cls.logs]) {
      const hash = cached.files[f.path]?.sha256;
      if (!f.sha256 && /^[0-9a-f]{64}$/.test(hash || '')) f.sha256 = hash;
    }
    S.indexReuse = { files: Object.keys(cached.files).length, computedAt: cached.computedAt };
    S.indexScreens = cached.screens && typeof cached.screens === 'object' ? cached.screens : null;
  }
  const ch = Object.keys(S.cls.audio).sort();
  if (!ch.length) { box.removeAttribute('aria-busy'); html('dirsum', () => errHTML(tr('audioNotFound'))); $('loadbtn').disabled = true; return; }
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
  // FURUNO: which source this is, and whether its own extraction check files matched.
  const split = fu?.layout === 'split', cl = fu?.check_list;
  const furunoLines = () => !fu ? '' : '<br><span class="ok">' + esc(tr(split ? 'furunoSplitFound' : 'furunoFound', { blocks: fu.blocks })) + '</span>'
    + (cl ? '<br><span class="ok">' + esc(split ? tr(cl.reused_from_index ? 'furunoSplitCheckReused' : 'furunoSplitCheck', { files: cl.files, now: cl.verified_now, reused: cl.reused_from_index })
      : tr(cl.reused_from_index ? 'furunoCheckReused' : 'furunoCheck', { blocks: cl.verified_now, reused: cl.reused_from_index })) + '</span>' : '<br><span class="warn">' + esc(tr('furunoNoCheck')) + '</span>')
    // FURUNO's own MD5 of a per-stream file covers it only up to the first 0x1A byte; say how much it really covers.
    + (split && cl?.files_covered_in_part ? '<br><span class="note">' + esc(tr('furunoTextMode', { count: cl.files_covered_in_part, percent: (cl.bytes_covered / cl.bytes * 100).toFixed(1) })) + '</span>' : '')
    + (split && cl?.listed_absent ? '<br><span class="warn">' + esc(tr('furunoListedAbsent', { count: cl.listed_absent,
      list: Object.entries(cl.listed_absent_by_member).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => k + ' ' + n).join(tr('conn.sep')) })) + '</span>' : '')
    + (split && fu.not_in_track ? '<br><span class="warn">' + esc(tr('furunoNotInTrack', { count: fu.not_in_track })) + '</span>' : '')
    + (fu.check_format && !split ? '<br><span class="note">' + esc(tr('checkStructure', {
      type: fu.check_format === 'list-only' ? tr('checkListOnly') : fu.check_format,
      count: fu.check_list_metadata.length })) + '</span>' : '')
    + (fu.missing_blocks ? '<br><span class="warn">' + esc(tr('furunoMissing', { count: fu.missing_blocks })) + '</span>' : '');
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
      codec: dm.codecs.map((c) => c === 'mp2' ? 'MPEG Layer II' : 'Speex').join('／') || '—' })) + '</span>'
    + (Object.keys(dm.empty_audio).length ? '<br><span class="warn">' + esc(tr('dm100Empty', { count: Object.values(dm.empty_audio).reduce((a, b) => a + b, 0),
      list: Object.entries(dm.empty_audio).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => k + ' ' + n).join(tr('conn.sep')) })) + '</span>' : '')
    + (dm.files.screens ? '<br><span class="ok">' + esc(tr('dm100Screens', { count: dm.files.screens, units: [...new Set(S.cls.screens.map((f) => f.unit))].sort().join('、') })) + '</span>' : '');
  // Danelec .vee: periods, channels, screens; damaged periods or sections are counted.
  const vx = S.cls.vee;
  const veeLines = () => !vx ? '' : '<br><span class="ok">' + esc(tr('veeFound', { periods: vx.periods_used, channels: vx.channels.length, screens: vx.screens,
      units: vx.screen_units.join(tr('conn.sep')) || '—' })) + '</span>'
    + (vx.bad_periods ? '<br><span class="warn">' + esc(tr('veeBadPeriods', { count: vx.bad_periods })) + '</span>' : '')
    + (vx.bad_sections + vx.broken_audio_sections + vx.broken_nmea_sections ? '<br><span class="warn">' + esc(tr('veeBroken', { count: vx.bad_sections + vx.broken_audio_sections + vx.broken_nmea_sections })) + '</span>' : '')
;
  // Minute folders with G.722.1 audio: folders, files; files that are not audio, short files and PCM copies are counted.
  const ix = S.cls.itu, perCh = (o) => Object.entries(o).filter(([, n]) => n).map(([k, n]) => tr('ituPerChannel', { channel: k, count: n })).join(tr('conn.sep'));
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const ituLines = () => !ix ? '' : '<br><span class="ok">' + esc(tr('ituFound', { minutes: ix.minutes, audio: ix.files.audio, nmea: ix.files.nmea })) + '</span>'
    + (sum(ix.not_audio_files) ? '<br><span class="warn">' + esc(tr('ituNotAudio', { count: sum(ix.not_audio_files), list: perCh(ix.not_audio_files) })) + '</span>' : '')
    + (sum(ix.partly_not_audio_files) ? '<br><span class="warn">' + esc(tr('ituPartly', { count: sum(ix.partly_not_audio_files), blocks: ix.erased_blocks })) + '</span>' : '')
    + (sum(ix.short_files) ? '<br><span class="note">' + esc(tr('ituShort', { count: sum(ix.short_files), list: perCh(ix.short_files) })) + '</span>' : '')
    + (ix.files.pcm_copies ? '<br><span class="note">' + esc(tr('ituPcm', { count: ix.files.pcm_copies })) + '</span>' : '');
  const timing = () => ix ? tr('recordTimingItu', { zone: (TZ >= 0 ? '+' : '') + TZ / 3600, runs: Math.max(...Object.values(ix.alignment).map(r => r.length)),
    off: Math.max(0, ...Object.values(ix.alignment).flat().map(r => r.max_off_s)).toFixed(2) }) : vx ? tr('recordTimingVee', { zone: (TZ >= 0 ? '+' : '') + TZ / 3600, runs: Math.max(...Object.values(vx.alignment).map(r => r.length)),
    off: Math.max(0, ...Object.values(vx.alignment).flat().map(r => r.max_off_s)).toFixed(2) }) : dm ? tr('recordTimingDm100', { zone: (TZ >= 0 ? '+' : '') + TZ / 3600, runs: Math.max(...Object.values(dm.alignment).map(r => r.length)),
    off: Math.max(0, ...Object.values(dm.alignment).flat().map(r => r.max_off_s)).toFixed(2) }) : hl ? tr('recordTimingHldb', { zone: (TZ >= 0 ? '+' : '') + TZ / 3600, runs: Math.max(...Object.values(hl.alignment).map(r => r.length)),
    off: Math.max(0, ...Object.values(hl.alignment).flat().map(r => r.max_off_s)).toFixed(2) }) : fu ? tr('recordTimingFuruno', { zone: (TZ >= 0 ? '+' : '') + TZ / 3600, shift: Math.max(...Object.values(fu.alignment).flat().map(r => -r.shift_s), 0).toFixed(2) }) : tr('recordTiming', { zone: (TZ >= 0 ? '+' : '') + TZ / 3600 });
  html('dirsum', () => (ok ? '<span class="ok">' + esc(tr('audioFound', { count: ch.length - bad, start: fmtDT(first), end: fmtDT(last) })) + '</span>' : errHTML(tr('audioUnreadable')))
    + furunoLines() + hldbLines() + dm100Lines() + veeLines() + ituLines()
    + (S.cls.outsideRoot?.length ? '<br><span class="warn">' + esc(tr('outsideRoot', { count: S.cls.outsideRoot.length })) + '</span>' : '')
    + '<br>' + (logsCount ? '<span class="ok">' + esc(tr('logsFound')) + '</span>' : '<span class="warn">' + esc(tr(unsupportedCount ? 'logsUnsupported' : 'logsAbsent', { count: unsupportedCount })) + '</span>')
    + (probs.length ? '<br><span class="warn">⚠ ' + esc(probs.map(read => read()).join('; ')) + '</span>' : '')
    + (S.indexReuse ? '<br><span class="note">' + esc(tr('indexReused', { count: S.indexReuse.files, date: fmtDT(S.indexReuse.computedAt) })) + '</span> <button type="button" id="indexFresh" class="ghost">' + esc(tr('indexFresh')) + '</button>' : '')
    + (restore ? '<br><span class="note">' + esc(tr('windowRestored')) + '</span>' : '')
    + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + lines.map(line => line()).join('<br>') + '<br>' + esc(timing()) + '</details>');
  $('evtdate').value = fmtDT(first).slice(0, 10) === fmtDT(last - 1).slice(0, 10) ? fmtDT(first).slice(0, 10) : '';
  $('wstart').value = fmtDT(first); $('wend').value = fmtDT(last);
  setWindowFromEvent();
  if (restore) restoreWindow(restore);
  S.canLoad = ok; $('loadbtn').disabled = !ok || S.csvReading; box.removeAttribute('aria-busy');
  if (folderId) VDRLocal.updateFolder(folderId, { cover: S.cover }).then(renderRecent).catch(() => {});
}
// Read the same files again without the kept index, keeping the window the user has now.
$('dirsum').addEventListener('click', (e) => {
  if (e.target.id === 'indexFresh' && S.entries) selectEntries(S.entries, { folderId: S.folderId, restore: windowInputs(), fresh: true });
  else if (e.target.id === 'pickClassic') $('fdir').click();
});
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
    $('dirsum').hidden = false; S.pickError = e;
    html('dirsum', () => errHTML(tr('pickFailed', { message: errorText(S.pickError) })) + ' <button type="button" id="pickClassic" class="btn2">' + esc(tr('pickClassic')) + '</button>');
    return;
  }
  if (!current()) return;
  let folder = null;
  try { folder = await VDRLocal.rememberFolder(handle, Date.now()); } catch (e) { /* not remembered; the folder still opens */ }
  renderRecent();
  if (!current()) return;
  await openHandle(handle, { folderId: folder?.id || null });
}
async function openHandle(handle, options) {
  const selection = ++S.selection, box = $('dirsum');
  S.cls = null; S.cover = null; S.identity = null; S.canLoad = false; S.jrcConfig = null; $('loadbtn').disabled = true;
  box.hidden = false; box.setAttribute('aria-busy', 'true'); text('dirsum', 'listingFolder', { count: 0 });
  let entries;
  try { entries = await VDRLocal.walkFolder(handle, VDR.listedPath, (count) => { if (selection === S.selection) text('dirsum', 'listingFolder', { count }); }); }
  catch (e) {
    if (selection === S.selection) {
      box.removeAttribute('aria-busy'); S.walkError = { name: handle.name, e };
      html('dirsum', () => errHTML(tr('recentMissing', { name: S.walkError.name })) + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + esc(errorText(S.walkError.e)) + '</details>');
    }
    return;
  }
  if (selection !== S.selection) return;
  await selectEntries(entries, { ...options, selection });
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
  if (state !== 'granted') { $('dirsum').hidden = false; S.deniedName = folder.name; html('dirsum', () => errHTML(tr('recentDenied', { name: S.deniedName }))); return; }
  VDRLocal.updateFolder(folder.id, { usedAt: Date.now() }).catch(() => {});
  await openHandle(folder.handle, { folderId: folder.id, restore: folder.inputs || null });
});
renderRecent();

// 海圖圖層：使用者自選的 SHP 版 ZIP，只在本機解析；僅供參考，不是航行用海圖。
const CHART_KINDS = ['lights', 'wrecks', 'depth', 'channels', 'other'];
function chartName(layer) {
  return tr('chart.layer', { kind: layer.kind === 'other' ? layer.name : tr('chart.' + layer.kind), geometry: tr('chart.' + layer.geometry) });
}
async function readCharts(files) {
  const layers = [], failed = [];
  for (const f of files) {
    try { for (const layer of await VDRCharts.parseChartZip(new Uint8Array(await f.arrayBuffer()), f.name)) layers.push(layer); }
    catch (err) { failed.push({ name: f.name, err }); }
  }
  return { layers, failed };
}
function chartSummary(layers, failed) {
  const dates = [...new Set(layers.map((l) => l.date).filter(Boolean))].sort();
  return layers.map((l) => '<span class="ok">' + esc(tr('chart.loaded', { layer: chartName(l), count: l.features.length.toLocaleString() })) + '</span>').join('<br>')
    + (dates.length ? '<br>' + esc(tr('chart.dates', { dates: dates.join('、') })) : '')
    + failed.map((x) => { const m = errorText(x.err); return '<br>' + errHTML(m.includes(x.name) ? m : x.name + '：' + m); }).join('');
}
$('fchart').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  const box = $('chartsum'); box.hidden = false; box.setAttribute('aria-busy', 'true'); text('chartsum', 'chart.reading');
  const { layers, failed } = await readCharts(files);
  S.charts = layers; box.removeAttribute('aria-busy');
  html('chartsum', () => chartSummary(layers, failed));
};
$('fchartAdd').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  clearTimeout(chartNoteTimer);
  text('chartaddsum', 'chart.reading');
  const { layers, failed } = await readCharts(files);
  S.charts.push(...layers); S.addCharts?.(layers);
  html('chartaddsum', () => chartSummary(layers, failed));
  if (!failed?.length) chartNoteTimer = setTimeout(() => { htmlBindings.delete('chartaddsum'); $('chartaddsum').textContent = ''; }, 10000);
};
let chartNoteTimer;

// 底圖在載入前選好並記住：選「不載入底圖」時，地圖從一開始就不會下載案件所在區域的圖磚。
const BASEMAPS = ['photo', 'emap', 'blank'];
function rememberBasemap(key) { $('basemap').value = key; try { localStorage.setItem('vdrreview:basemap', key); } catch (e) { /* ignore */ } }
try { const saved = localStorage.getItem('vdrreview:basemap'); if (BASEMAPS.includes(saved)) $('basemap').value = saved; } catch (e) { /* default */ }
$('basemap').onchange = () => rememberBasemap($('basemap').value);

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
  const count = keys.length ? keys.filter((k) => !/(_sugg|:extra)$/.test(k)).length || keys.length : 0, folders = local.folders;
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
// 時間軸總覽：刻度依寬度選最小但仍放得下標籤（約 70 像素）的間隔，並對齊當地時鐘。
const SEEK_INSET = 8, CUE_COLORS = ['#7b8a87', '#2f9e44', '#f08c00', '#e03131'];
function seekTicks(duration, width, localStart) {
  const steps = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800];
  const step = steps.find((s) => (width - 2 * SEEK_INSET) * s / duration >= 70) || steps[steps.length - 1], times = [];
  for (let t = Math.ceil(localStart / step) * step - localStart; t <= duration; t += step) times.push(t);
  return { step, times };
}

// ---------- 2. 事故時間 → 載入時段 ----------
// 時段長度以整數分鐘顯示，滿一小時寫成「X 小時 Y 分」。
function windowLength(ms) {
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
$('evt').addEventListener('input', setWindowFromEvent); $('evtdate').addEventListener('input', setWindowFromEvent); $('span').addEventListener('change', setWindowFromEvent);
$('allRecording').onclick = () => { if (!S.cover) return; $('evt').value = ''; $('wstart').value = fmtDT(S.cover[0]); $('wend').value = fmtDT(S.cover[1]); setWindowFromEvent(); };
for (const id of ['wstart', 'wend']) $(id).addEventListener('input', () => { $('evt').value = ''; setWindowFromEvent(); });
$('tz').addEventListener('change', () => {
  const z = +$('tz').value; if (!Number.isFinite(z) || z < -12 || z > 14) return;
  const a = parseDT($('wstart').value), b = parseDT($('wend').value);
  TZ = Math.round(z * 3600); parseAis(z);
  if (!$('evt').value.trim()) { if (a != null) $('wstart').value = fmtDT(a); if (b != null) $('wend').value = fmtDT(b); if (S.cover) $('evtdate').value = fmtDT(S.cover[0]).slice(0, 10) === fmtDT(S.cover[1] - 1).slice(0, 10) ? fmtDT(S.cover[0]).slice(0, 10) : ''; }
  setWindowFromEvent();
});

// ---------- 3. AIS CSV ----------
// VDR and GateHouse tracks are never merged: their clocks and receivers differ. VDR shares
// the recording's clock, so it wins by default; GateHouse fills vessels the VDR did not receive.
const AIS_MODES = ['vdr-first', 'vdr', 'gatehouse'];
function aisTrack(sources, mmsi, mode) {
  const vdr = sources.vdr[mmsi] || null, gatehouse = sources.gatehouse[mmsi] || null;
  return mode === 'vdr' ? vdr : mode === 'gatehouse' ? gatehouse : vdr || gatehouse;
}
// The other vessel's position is interpolated only between reports at most this far apart.
const OTHER_MAX_GAP_MS = 60000;
// A source has the vessel when it reports inside the review window, or just before and just after a short
// window. The nearest report on each side is kept when it can bracket a time inside the window, so the hull
// distance does not stop short of the window edges.
function windowTrack(arr, start, end) {
  const bound = (t, after) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (after ? arr[m][0] <= t : arr[m][0] < t) lo = m + 1; else hi = m; } return lo; };
  const first = bound(start, false), last = bound(end, true);
  if (last === first && !(first > 0 && last < arr.length && arr[last][0] - arr[first - 1][0] <= OTHER_MAX_GAP_MS)) return null;
  const before = first > 0 && start - arr[first - 1][0] < OTHER_MAX_GAP_MS, after = last < arr.length && arr[last][0] - end < OTHER_MAX_GAP_MS;
  return arr.slice(before ? first - 1 : first, after ? last + 1 : last);
}
// Compare time-ordered AIS positions with own-ship samples less than 30 s
// apart. Index small contiguous groups once per window. Bound the distance
// to the whole group by its closest possible latitude and longitude.
// Bypass longitude bounds at the dateline.
function candidateDistance(own, latScale, lonScale) {
  const groups = [], stride = 24;
  for (let k = 0; k < own.length; k += stride) {
    const end = Math.min(own.length, k + stride);
    let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
    for (let i = k; i < end; i++) {
      const q = own[i];
      south = Math.min(south, q[1]); north = Math.max(north, q[1]);
      west = Math.min(west, q[2]); east = Math.max(east, q[2]);
    }
    groups.push({ k, end, startTime: own[k][0], endTime: own[end - 1][0], south, north, west, east });
  }
  return track => {
    let best = 3000, first = 0; // Only distances strictly below 3 km enter the list.
    // A squared distance is only a rejection test, never a replacement
    // for Math.hypot. Leave a wide margin for rounding. Use the original
    // comparison for near ties and when squaring could underflow.
    let bound = best * best * 1.001;
    for (const p of track) {
      const after = p[0] - 30000, before = p[0] + 30000;
      while (first < groups.length && groups[first].endTime <= after) first++;
      for (let j = first; j < groups.length && groups[j].startTime < before; j++) {
        const g = groups[j];
        const y = Math.max(0, g.south - p[1], p[1] - g.north) * latScale;
        if (y > best) continue;
        const west = g.west - p[2], east = p[2] - g.east;
        if (west >= -180 && east >= -180) {
          const x = Math.max(0, west, east) * lonScale;
          if (x > best || x * x + y * y > bound) continue;
        }
        for (let i = g.k; i < g.end; i++) {
          const q = own[i];
          if (q[0] <= after || q[0] >= before) continue;
          const dy = (p[1] - q[1]) * latScale, dx = DSP.wrapLon(p[2] - q[2]) * lonScale;
          if (Math.abs(dy) > best || Math.abs(dx) > best || dx * dx + dy * dy > bound) continue;
          best = Math.min(best, Math.hypot(dy, dx));
          bound = best > 1e-100 ? best * best * 1.001 : Infinity;
        }
      }
    }
    return best;
  };
}
// Times without a zone use the zone field, so keep the text and parse it again when the zone changes.
function parseAis(zone, parsed) {
  if (!S.csvTexts || (S.csv && S.csvZone === zone)) return;
  const csv = S.csv = AISCSV.merge(parsed || S.csvTexts.map(c => AISCSV.parseCsvText(c.text, zone))); S.csvZone = zone;
  const n = Object.keys(csv.tracks).length, files = S.csvNames.length;
  html('csvsum', () => esc((n ? '✓ ' : tr('csvNoPosition')) + tr('csvSummary', { files, rows: csv.rows, ships: n }) + (csv.skipped ? tr('csvSkipped', { count: csv.skipped }) : '') + (csv.outliers ? tr('csvOutliers', { count: csv.outliers }) : '')));
}
$('fcsv').onchange = async (e) => {
  const selection = S.csvSelection = (S.csvSelection || 0) + 1;
  S.csvReading = true; $('loadbtn').disabled = true;
  const box = $('csvsum'); box.hidden = false; text('csvsum', 'reading');
  const texts = [], csvSources = [];
  try {
    for (const f of e.target.files) {
      // One read per file: the recorded hash describes exactly the bytes that are parsed.
      const buf = await f.arrayBuffer();
      csvSources.push({ file: f.name, bytes: buf.byteLength, sha256: await sha256(buf) });
      if (/\.zip$/i.test(f.name)) { for (const c of await AISCSV.unzipCsvs(new Uint8Array(buf))) texts.push({ name: f.name + '／' + c.name, text: c.text }); }
      else texts.push({ name: f.name, text: new TextDecoder().decode(buf) });
    }
    if (selection !== S.csvSelection) return;
    const zone = +$('tz').value, parsed = [];
    let due = performance.now() + 8;
    for (const c of texts) {
      const steps = AISCSV.csvSteps(c.text, zone);
      for (;;) {
        const result = steps.next();
        if (result.done) { parsed.push(result.value); break; }
        if (performance.now() < due) continue;
        await VDRProject.yieldTask();
        if (selection !== S.csvSelection) return;
        due = performance.now() + 8;
      }
    }
    S.csv = null; S.csvTexts = texts; S.csvNames = texts.map(c => c.name); S.csvSources = csvSources;
    const now = +$('tz').value;
    parseAis(now, zone === now ? parsed : null);
  } catch (err) { if (selection !== S.csvSelection) return; S.csv = null; S.csvTexts = null; S.csvSources = []; html('csvsum', () => errHTML(tr('csvUnreadable')) + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + esc(errorText(err)) + '</details>'); }
  finally { if (selection === S.csvSelection) { S.csvReading = false; $('loadbtn').disabled = !S.canLoad; } }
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
  const buf = buffer || await f.file.arrayBuffer();
  const hash = await sha256(buf), bytes = new Uint8Array(buf);
  const r = f.hldb ? VDRHldb.parseScreen(bytes, f.path, f.md5) : f.vee ? VDRVee.parseScreen(bytes, f.path, f.start) : f.dm100 ? VDRDm100.parseScreen(bytes, f.path) : f.legacy ? VDR.parseOldScreen(bytes, f.path, f.start) : VDR.parseScreen(bytes, f.path, f.unit);
  return { r, hash };
}

async function recordingIdentity(cls, onProgress) {
  // Root folder names may change between computers. Every recognized audio/log file
  // is content-hashed, including records outside the loaded review window.
  // A FURUNO block file carries several channels and the NMEA, so it appears once, by its block time.
  const pause = globalThis.VDRProject?.createYieldPoint?.();
  const all = Object.values(cls.audio).flat().concat(cls.logs);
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

$('loadbtn').onclick = async () => {
  const msg = $('loadmsg'), bar = $('loadbar');
  TZ = Math.round(+$('tz').value * 3600);
  if (!Number.isFinite(TZ) || TZ < -43200 || TZ > 50400) { text('loadmsg', 'invalidZone'); return; }
  parseAis(+$('tz').value);
  if (!S.cls || !S.cover) { text('loadmsg', 'selectSource'); return; }
  if ($('evt').value.trim()) { setWindowFromEvent(); if (S.eventError) { const error = S.eventError; html('loadmsg', () => errHTML(errorText(error))); return; } }
  const W0 = parseDT($('wstart').value), W1 = parseDT($('wend').value);
  if (W0 == null || W1 == null) { html('loadmsg', () => errHTML(tr('invalidDate'))); return; }
  if (W1 <= W0) { html('loadmsg', () => errHTML(tr('endAfterStart'))); return; }
  if (W1 <= S.cover[0] || W0 >= S.cover[1]) { html('loadmsg', () => errHTML(tr('noAudio'))); return; }
  if (W0 < S.cover[0] - 1000 || W1 > S.cover[1] + 1000) { html('loadmsg', () => errHTML(tr('outsideRecording'))); return; }
  S.loading = true; S.picker = null;
  $('loadbtn').disabled = true;
  const locked = [...$('loadpane').querySelectorAll('input,select,button')].filter((n) => n.id !== 'loadcancel');
  for (const input of locked) input.disabled = true;
  $('loadcancel').hidden = false; // nothing is set up until loading finishes, so a reload cancels cleanly
  try {
    text('loadmsg', 'hashStart');
    if (!S.identity) S.identity = await recordingIdentity(S.cls, (n, total) => { text('loadmsg', 'hashProgress', { done: n, total }); bar.style.width = (n / total * 25).toFixed(0) + '%'; });
    // Keep the index and the window for next time. Failure to remember never stops the review.
    // The screen pass adds only the optional screen table to this same
    // inventory. Build the path entries once, without delaying input.
    const index = S.indexKey ? await indexFiles(S.cls) : null;
    if (index) VDRLocal.saveIndex(S.indexKey, { identity: S.identity, files: index }, Date.now()).catch(() => {});
    if (S.folderId) VDRLocal.updateFolder(S.folderId, { identity: S.identity, inputs: windowInputs(), cover: S.cover }).catch(() => {});
    text('loadmsg', 'readNavigation');
    const recs = []; S.logSources = [];
    // Include the entire allowed clock adjustment, plus 10 min of alert history.
    const guard = 70 * 60000;
    const inScope = (l) => l.start < W1 + guard && l.start + 60000 > W0 - guard;
    const logs = S.cls.logs.filter(inScope);
    // FURUNO：每個 15 秒區塊讀一次，同時取 NMEA（serial）、雷達畫面的頭與數位輸入狀態（sporadic）。
    // 沒有算過雜湊（不在錄音識別碼內）的區塊不讀。
    const extras = S.cls.furuno ? { radar: [], digital: [], alarms: [], alarmSkipped: 0, serialSkipped: 0, errors: [], unverified: 0, sporadicRead: 0 } : null;
    const sources = S.cls.furuno ? S.cls.furunoBlocks.filter(inScope) : logs;
    const addFuruno = (r, l) => {
      for (const x of r.records) recs.push(x);
      for (const f of r.radar) extras.radar.push({ ...f, path: f.path || l.path, block: l.block, blockId: l.blockId, blockStart: l.start });
      if (r.digital) { extras.digital.push(...r.digital); extras.sporadicRead++; }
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
      const sha = l.block ? l.block.sha256 : l.sha256;
      if (!sha) return null;
      const buf = await (l.block ? l.block.file : l.file).arrayBuffer(), hash = await sha256(buf);
      if (hash !== sha) throw uiError('sourceChanged', { path: l.path });
      if (extras) {
        // FURUNO：NMEA is the "serial" member inside the 15-second block, one UTC receive time per line.
        const r = await VDRFuruno.readBlockData(new Uint8Array(buf), l);
        return { r, source: l.serial && { file: l.path, bytes: buf.byteLength, sha256: hash, member: 'serial', block_id: l.blockId,
          skipped_lines: r.serialSkipped, skipped_by_source: r.serialSkippedBySource } };
      } else if (l.format === 'vee') {
        // Danelec .vee: a sentence can continue from the previous period, so that period's NMEA section is read too (and checked).
        let prev = null;
        if (l.prev?.sha256) {
          const pb = await l.prev.file.arrayBuffer();
          if (await sha256(pb) !== l.prev.sha256) throw uiError('sourceChanged', { path: l.prev.path });
          prev = new Uint8Array(pb);
        }
        const r = VDRVee.parseLog(new Uint8Array(buf), l.start, l.path, prev);
        return { r, source: { file: l.path, bytes: buf.byteLength, sha256: hash, skipped_lines: r.skipped, continued_from: prev ? l.prev.path : null } };
      } else {
        const r = VDR.parseLog(new Uint8Array(buf), l.start, { format: l.format, path: l.path });
        return { r, source: { file: l.path, bytes: buf.byteLength, sha256: hash, ...(l.format === 'hldb' ? { md5: l.md5, skipped_lines: r.skipped } : l.format === 'dm100' ? { skipped_lines: r.skipped } : {}) } };
      }
    };
    const readSize = l => l.split ? l.members.reduce((sum, m) => sum + m.file?.size, 0)
      : (l.block ? l.block.file : l.file)?.size + (l.format === 'vee' && l.prev?.sha256 ? l.prev.file?.size : 0);
    // Each pending log may also hold a parsed record list or a previous section.
    for await (const { item, result } of VDR.orderedReads(sources, readLog, readSize, 4)) {
      if (!result) { extras.unverified++; continue; }
      if (extras) addFuruno(result.r, item);
      else for (const x of result.r) recs.push(x);
      if (result.source) S.logSources.push(result.source);
    }
    // JRC 螢幕畫面（JCY-1900 雷達、ECDIS；JCY-1800／1850 雷達）：每 15 秒一個檔。校時範圍內各讀一次，記下時間、來源、海圖與圖的位置並算 SHA-256；
    // 圖本身播放到才再讀並核對。讀不出來的檔只記下，不影響錄音。
    S.screens = null;
    if (!S.cls.furuno && S.cls.screens?.length) {
      // An HLD-B screen file holds about 5 minutes of pictures, so it is read when any part of that span is in scope.
      const list = S.cls.screens.filter(f => f.hldb ? f.start < W1 + guard && f.start + VDRHldb.HLV_SPAN_MS > W0 - guard : inScope(f)), screens = { frames: [], errors: [], files: list.length, reused: 0 };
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
        if (validScreenEntry(hit) && hit.size === size && hit.modified === modified) { screens.reused++; return { r: hit.frame, hash: hit.sha256, size, modified }; }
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
          screens.frames.push({ ...r, vendor: f.hldb ? 'hldb' : f.vee ? 'vee' : f.dm100 ? 'dm100' : 'jrc', member: f.unit, band: f.band, legacy: !!f.legacy, time: r.time ?? r.recv, noTime: r.time == null, path: f.path, file: f.file, sha256: x.hash });
        }
        if (!Array.isArray(x.r) && Number.isFinite(x.size) && Number.isFinite(x.modified)) read[f.path] = { size: x.size, modified: x.modified, sha256: x.hash, frame: x.r };
      }
      S.screens = screens;
      if (S.indexKey) {
        // Other windows of the same folder keep their entries, up to a bound on browser storage.
        const merged = { ...(kept || {}), ...read };
        S.indexScreens = Object.keys(merged).length <= MAX_INDEXED_SCREENS ? merged : read;
        VDRLocal.saveIndex(S.indexKey, { identity: S.identity, files: index, screens: S.indexScreens }, Date.now()).catch(() => {});
      }
    }
    S.extras = extras; S.digitalMarks = []; S.eventMarks = [];
    const pause = VDRProject.yieldTask;
    const checks = new Uint8Array(recs.length);
    const nav = await VDR.navSeries(recs, pause, checks), ais = await VDR.decodeAis(recs, pause, checks);
    S.conning = await VDR.conningSeries(recs, pause, checks); S.raw = await VDR.sourceIndex(recs, pause);
    // 資料流清單：實際收到的句子（只統計），FURUNO 另讀第一個區塊的設定列出各輸入。設定讀不出來只在清單註明，不影響核聽；雜湊不符照樣停止。
    S.streams = { nmea: await VDR.streamSummary(recs, pause, checks), scope: [W0 - guard, W1 + guard], blocks: sources.length, config: null, configError: null,
      versions: S.cls.furuno ? [] : VDR.jrcVersionSentences(recs) };
    S.jrcConfig = null;
    if (S.cls.furuno) {
      try { S.streams.config = await VDRFuruno.readInventory(S.cls.furuno.config_block, sha256); }
      catch (e) { if (e.i18nKey === 'core.stream.hashMismatch') throw e; S.streams.configError = e; }
    } else if (S.cls.hldb) {
      // HLD-B：設定檔 [Serials] 的串口名稱（S1… ＝ Log 的序列埠 1…）。只用來標示名稱。
      const c = S.cls.hldb.config;
      if (c) S.streams.config = { nmea: c.serials.map((x) => ({ key: x.port, port: x.port, name: x.name, equipment: x.sentences.join(',') })) };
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
        const c = S.cls.config, buf = await c.file.arrayBuffer(), r = VDR.parseJrcConfig(new Uint8Array(buf), c.path);
        S.jrcConfig = { ...r, path: c.path, bytes: buf.byteLength, sha256: await sha256(buf) };
        // JCY-1800／1850 的 NSK（船艏向、航速）沒有埠號，只在找得到唯一一個 VDR 自己送出該句型的埠時才標名稱。
        const nsk = (r.nsk || []).filter((x) => x.equipment || x.model).map((x) => ({ ...x, port: VDR.vrPort(recs, x.sentence) })).filter((x) => x.port != null);
        S.streams.config = { nmea: [...r.sensors.map((x) => ({ key: String(x.id), port: x.id, name: x.equipment, off: x.enabled === false, equipment: x.model })),
          ...nsk.map((x) => ({ key: String(x.port), port: x.port, name: x.equipment, off: x.enabled === false, equipment: [x.model, tr('streams.nsk', { channel: x.channel })].filter(Boolean).join(' ') }))] };
      } catch (e) { S.streams.configError = e; }
    }
    // JCY-1900 的 event/event###.evt：VDR 自己的事件紀錄。每檔最多 1 萬筆（約 400 kB），全部讀完才知道載入開始時哪些狀況仍在發生；
    // 讀不出來的檔只在資料流清單註明，不影響核聽。
    S.jrcEvents = null;
    if (!S.cls.furuno && S.cls.events?.length) {
      const parsed = [], files = [], errors = [];
      for (const f of S.cls.events) {
        try {
          const buf = await f.file.arrayBuffer(), r = VDR.parseJrcEvents(new Uint8Array(buf), f.path);
          const digest = await sha256(buf);
          for (const event of r.records) event.file = f.path;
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
    S.skippedChannels = [];
    await startMain({ W0, W1, nav, ais, CHS: store.channels, store });
    bar.style.width = '100%'; text('loadmsg', 'complete');
  } catch (err) {
    S.loading = false; S.identity = null; $('loadcancel').hidden = true;
    html('loadmsg', () => errHTML(tr('loadFailed')) + '<details><summary class="note">' + esc(tr('loadDetails')) + '</summary>' + esc(errorText(err)) + '</details>'); for (const input of locked) input.disabled = false; $('span').disabled = !$('evt').value.trim(); console.error(err);
  }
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
  const KEY = 'vdrreview4:' + S.identity + ':' + DAY;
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

  // 本船位置：VDR 所錄本船 AIS（VDO，天線位置）；核聽時段前後 10 分鐘內不到 10 筆就用 GPS（GGA/RMC）。
  // The navigation read range is about an hour wider than the window; VDO from that hour alone must not decide.
  const nearWindow = r => r.t >= W0 - 600000 && r.t <= W1 + 600000;
  const ownReports = ais.ownFixes.filter(nearWindow).length < 10 && nav.fixes.some(nearWindow) ? nav.fixes : ais.ownFixes;
  const own = ownReports.map(r => [r.t, r.lat, r.lon]);
  // The hull model interpolates positions on both sides of a second, so its heading may come from the nearest
  // report up to 3 s either way (1.6.0 used ±2 whole seconds). The ship-state panel still uses past reports only.
  const ownHdgAt = (sec) => VDR.navNearestAt(nav, 'hdg', sec * 1000, 3000)?.value ?? null;
  const reviewStart = () => W0 + OFS * 1000, reviewEnd = () => W1 + OFS * 1000;

  // 候選對方船：VDR 收到的 AIS 與 CSV 航跡分開保存，依「AIS 來源」選用（見 aisTrack）
  const aisSources = { vdr: Object.create(null), gatehouse: Object.create(null) }, names = Object.create(null);
  for (const [m, st] of Object.entries(ais.statics)) if (st.name) names[m] = st.name;
  for (const [m, name] of Object.entries(S.csv?.names || {})) if (!names[m]) names[m] = name;
  const sourceTag = (m) => tr(aisSources.vdr[m] && aisSources.gatehouse[m] ? 'aisBoth' : aisSources.vdr[m] ? 'aisVdr' : 'aisGatehouse');
  const usedSource = () => !otherTrack ? null : otherTrack === aisSources.vdr[osel.value] ? 'vdr' : 'gatehouse';
  const MLAT = 111132;
  const ownMid = own.length ? own[Math.floor(own.length / 2)] : [0, 22.6, 120.3];
  const MLON = 111320 * Math.cos(ownMid[1] * Math.PI / 180);
  const osel = $('other'), cands = [];
  function refreshCandidates(selected = osel.value) {
    const start = reviewStart(), end = reviewEnd(), within = r => r[0] >= start && r[0] <= end;
    for (const [source, tracks] of [['vdr', ais.positions], ['gatehouse', S.csv?.tracks || {}]]) {
      const visible = aisSources[source] = Object.create(null);
      for (const [m, arr] of Object.entries(tracks)) {
        if (m === ownM || !arr.length) continue;
        const points = windowTrack(arr, start, end);
        if (points) visible[m] = points;
      }
    }
    cands.length = 0;
    const distance = candidateDistance(own.filter(within), MLAT, MLON);
    for (const m of new Set([...Object.keys(aisSources.vdr), ...Object.keys(aisSources.gatehouse)])) {
      const track = aisTrack(aisSources, m, $('aisSource').value);
      if (!track) continue;
      const best = distance(track);
      if (best < 3000) cands.push([m, best]);
    }
    cands.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    cands.length = Math.min(cands.length, 25);
    osel.innerHTML = '<option value=""></option>' + cands.map(([m]) => '<option value="' + esc(m) + '"></option>').join('');
    osel.value = cands.some(([m]) => m === selected) ? selected : '';
    candidateLabels();
  }
  function candidateLabels() {
    osel.options[0].textContent = tr('otherNone');
    cands.slice(0, 25).forEach(([m, d], i) => { osel.options[i + 1].textContent = tr('candidate', { name: names[m] || tr('unknownVessel'), mmsi: m, distance: Math.round(d) }) + ' · ' + sourceTag(m); });
  }
  refreshCandidates();
  const setDims = (p, st) => { for (const k of ['A', 'B', 'C', 'D']) $(p + k).value = st && st[k] ? st[k] : ''; };
  setDims('o', ownSt);

  // 事件標記與設定（存瀏覽器；也隨編輯檔匯出）
  const radarClock = $('radarClock');
  const extra = {
    get: () => ({ radar_clock: radarClock.value, events: noteWindow().text, note_duration_ms: W1 - W0, other: osel.value, ais_source: $('aisSource').value, fixed: $('fixed').checked, time_offset_s: OFS, time_offset_basis: OFS_BASIS,
                  own_dims: ['A', 'B', 'C', 'D'].map((k) => +$('o' + k).value || null), other_dims: ['A', 'B', 'C', 'D'].map((k) => +$('t' + k).value || null), transcription_exports: exportHistory }),
    set: (input, origin = {}) => {
      const x = { ...defaultExtra, ...input };
      setRadarClock(x.radar_clock);
      exportHistory = Array.isArray(x.transcription_exports) ? x.transcription_exports.slice(-100) : [];
      $('aisSource').value = AIS_MODES.includes(x.ais_source) ? x.ais_source : 'vdr-first';
      if (x.time_offset_s != null) setOffset(+x.time_offset_s || 0, x.time_offset_basis || '', true);
      // Resolve legacy clock-only notes in the saved offset and window, before changing time zone.
      if (x.events != null) {
        const zone = Number.isFinite(origin.tz_hours) ? Math.round(origin.tz_hours * 3600) : TZ;
        const start = Date.parse(origin.t0_utc), from = Number.isFinite(start) ? start : W0;
        const duration = Number.isFinite(x.note_duration_ms) && x.note_duration_ms > 0 ? x.note_duration_ms : W1 - W0;
        $('events').value = ReviewState.eventNotes(x.events, from + OFS * 1000, from + duration + OFS * 1000, zone, OFS * 1000).text;
      }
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

  // ---- 船體模擬（逐秒）----
  let H = [], otherFixed = null, otherTrack = null, otherSt = null;
  let modelStart, modelEnd, closestHull = null;
  function otherChanged(keepSettings = false) {
    const m = osel.value;
    otherTrack = m ? aisTrack(aisSources, m, $('aisSource').value) : null;
    otherSt = m ? ais.statics[m] : null;
    if (!keepSettings) setDims('t', otherSt);
    if (otherTrack && otherTrack.length) {
      const med = (a) => { const s = a.filter((v) => v != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
      const origin = otherTrack[0][2], lat = med(otherTrack.map((r) => r[1]));
      const lon = DSP.wrapLon(origin + med(otherTrack.map(r => DSP.wrapLon(r[2] - origin))));
      const sd = Math.sqrt(otherTrack.reduce((a, r) => a + ((r[1] - lat) * MLAT) ** 2 + (DSP.wrapLon(r[2] - lon) * MLON) ** 2, 0) / otherTrack.length);
      const sog = med(otherTrack.map((r) => r[3]));
      otherFixed = { lat, lon, hdg: med(otherTrack.map((r) => r[5])) ?? med(otherTrack.map((r) => r[4])), sd, n: otherTrack.length };
      if (!keepSettings) $('fixed').checked = sd < 20 && (sog == null || sog < 0.5);
    } else { otherFixed = null; $('fixed').checked = false; }
  }
  function dims(p) { const v = ['A', 'B', 'C', 'D'].map((k) => +$(p + k).value); return v.every((x) => x > 0 || x === 0) && v[0] + v[1] > 0 && v[2] + v[3] > 0 ? { A: v[0], B: v[1], C: v[2], D: v[3] } : null; }
  function otherAt(tMs, fixed) {
    if (!otherTrack) return null;
    if (fixed) return otherFixed && otherFixed.hdg != null ? [otherFixed.lat, otherFixed.lon, otherFixed.hdg] : null;
    const p = DSP.interp(otherTrack, tMs, OTHER_MAX_GAP_MS);
    if (!p) return null;
    const near = p[2];
    const h = near[5] != null ? near[5] : near[4];
    return h == null ? null : [p[0], p[1], h];
  }
  function recalc() {
    const od = dims('o'), td = dims('t'), fixed = $('fixed').checked;
    // Selecting a target or editing dimensions does not change our own
    // position or heading at a given second. Reuse the existing samples
    // (including missing seconds) only for the same integer time window.
    const start = Math.floor(T0 + OFS), end = Math.floor(T0 + OFS + DUR);
    const previous = modelStart === start && modelEnd === end ? H : null;
    const rows = [];
    let mn = null;
    function add(s, lat, lon, h) {
      const o = otherAt(s * 1000, fixed);
      let d = null;
      if (o && od && td) {
        const P = DSP.hullXY(0, 0, h, od);
        const Q = DSP.hullXY(DSP.wrapLon(o[1] - lon) * MLON, (o[0] - lat) * MLAT, o[2], td);
        d = DSP.polyDist(P, Q);
      }
      const row = [s, lat, lon, h, d, o];
      if (d != null && (!mn || d < mn[4])) mn = row;
      rows.push(row);
    }
    if (previous) {
      for (const r of previous) add(r[0], r[1], r[2], r[3]);
    } else {
      for (let s = start; s <= end; s++) {
        const p = DSP.interp(own, s * 1000, 10000), h = ownHdgAt(s);
        if (p && h != null) add(s, p[0], p[1], h);
      }
    }
    modelStart = start; modelEnd = end; H = rows; closestHull = mn;
    renderSetSummary(od, td, mn);
    lastGhostKey = ''; drawOtherStatic(); tick();
  }
  function renderSetSummary(od = dims('o'), td = dims('t'), mn = closestHull) {
    rawText('setsum', (osel.value ? tr('otherSelected', { name: names[osel.value] || osel.value }) + (!otherTrack ? tr('otherNoSourceData')
      : ' · ' + tr(usedSource() === 'vdr' ? 'aisVdr' : 'aisGatehouse') + ($('fixed').checked && otherFixed ? tr('fixedPosition', { distance: otherFixed.sd.toFixed(1) }) : tr('interpolated'))) : tr('noOther')) +
      (!od ? ' · ' + tr('missingOwnDimensions') : '') + (osel.value && !td ? ' · ' + tr('missingOtherDimensions') : '') +
      (mn ? ' · ' + tr('modelClosest', { distance: mn[4] < 0.05 ? tr('modelOverlap') : mn[4].toFixed(0) + ' m', time: fmtClock(mn[0]).slice(0, 8) }) : ''));
  }

  // ---- 地圖 ----
  let credit = '<a href="https://maps.nlsc.gov.tw/pro/use_clause.jsp" target="_blank" rel="noopener">' + esc(tr('map.credit')) + '</a>';
  const photo = L.tileLayer('https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: credit });
  const emap = L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 17, attribution: credit });
  let tOk = 0, tErr = 0;
  for (const lyr of [photo, emap]) { lyr.on('tileload', () => { tOk++; tileSt(); }); lyr.on('tileerror', () => { tErr++; tileSt(); }); }
  function tileSt() {
    const box = $('tilest');
    box.hidden = !tErr;
    box.textContent = tErr ? tr(tOk ? 'map.partial' : 'map.failed') : '';
    box.title = tr('map.tileCounts', { ok: tOk, failed: tErr });
  }
  const blank = L.layerGroup(), BASES = { [tr('map.photo')]: photo, [tr('map.emap')]: emap, [tr('map.blank')]: blank };
  const baseKey = BASEMAPS.includes($('basemap').value) ? $('basemap').value : 'photo', BY_KEY = { photo, emap, blank };
  const map = L.map('map', { preferCanvas: true, layers: [BY_KEY[baseKey]] }).setView([ownMid[1], ownMid[2]], 15);
  $('map').dataset.basemap = tr('map.' + baseKey);
  map.on('baselayerchange', e => { $('map').dataset.basemap = e.name; rememberBasemap(e.layer === photo ? 'photo' : e.layer === emap ? 'emap' : 'blank'); if (e.layer === blank) { $('tilest').hidden = true; $('tilest').textContent = ''; } else tileSt(); });
  const over = {}, overlayLabels = [];
  // CSV 中的本船航跡依日期分圖層（可比對歷史航次）
  if (S.csv && ownM && S.csv.tracks[ownM]) {
    const byDay = {};
    // AIS CSV timestamps are integral milliseconds. Reuse the displayed
    // day for each run, leaving pre-epoch dates to the original formatter.
    let lastDay, points;
    for (const r of S.csv.tracks[ownM]) {
      const local = r[0] + TZ * 1000, day = local >= 0 ? Math.floor(local / 86400000) : NaN;
      if (day !== lastDay) {
        lastDay = day;
        points = byDay[fmtDT(r[0]).slice(0, 10)] ||= [];
      }
      points.push(r);
    }
    const winDay = fmtDT(W0).slice(0, 10), colors = ['#c084fc', '#60a5fa', '#f472b6', '#a3e635', '#fb923c'];
    let ci = 0;
    // Each key is exactly ten code units. Default array sort would also
    // turn all of the position arrays into strings on every comparison.
    for (const [day, pts] of Object.entries(byDay).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      const cur = day === winDay, col = cur ? '#ffe066' : colors[ci++ % colors.length], g = L.layerGroup();
      L.polyline(DSP.trackLines(pts.map((p) => [p[1], p[2]])), { color: col, weight: cur ? 3 : 2, opacity: 0.9 }).addTo(g);
      for (const p of pts) L.circleMarker([p[1], p[2]], { radius: 2, color: col, weight: 1 }).bindTooltip(() => esc(tr('map.positionTooltip', { time: day + ' ' + fmtDT(p[0]).slice(11), speed: p[3] ?? '—', heading: p[5] ?? '—' })).replace(/\n/g, '<br>')).addTo(g);
      const key = cur ? 'map.currentDay' : 'map.otherDay';
      over[tr(key, { day })] = g; overlayLabels.push({ layer: g, key, day }); g.addTo(map);
    }
  }
  // Light latitude and longitude lines with labels, drawn locally: a position reference without a basemap.
  const GRID_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800].map(m => m / 60), grid = L.layerGroup();
  map.createPane('graticule').style.zIndex = 250;
  const gridDM = (v, pos, neg) => {
    const minutes = Math.round(Math.abs(v) * 60), d = Math.floor(minutes / 60), m = minutes % 60;
    return d + '°' + String(m).padStart(2, '0') + '′' + (v >= 0 ? pos : neg);
  };
  const gridLabel = (html, cls) => L.divIcon({ className: 'grat-label ' + cls, html: '<span>' + html + '</span>', iconSize: null });
  function drawGrid() {
    grid.clearLayers();
    const view = map.getBounds(), b = view.pad(0.5), size = map.getSize();
    if (!size.x || !size.y) return;
    const pick = px => GRID_STEPS.find(s => s * px >= 90) || GRID_STEPS.at(-1);
    const sLat = pick(size.y / (view.getNorth() - view.getSouth())), sLon = pick(size.x / (view.getEast() - view.getWest()));
    const line = { pane: 'graticule', color: '#6f8f9e', weight: 1, opacity: 0.45, interactive: false };
    // Labels stay clear of the zoom buttons, the layer menu, the scale bar and the credit line.
    const at = ll => map.latLngToContainerPoint(ll), clearY = y => y > 70 && y < size.y - 28, clearX = x => x > 56 && x < size.x - 80;
    const mark = { pane: 'graticule', interactive: false, keyboard: false };
    for (let i = Math.ceil(b.getSouth() / sLat); i * sLat <= b.getNorth() && i * sLat <= 90; i++) {
      const lat = i * sLat;
      L.polyline([[lat, b.getWest()], [lat, b.getEast()]], line).addTo(grid);
      if (lat > view.getSouth() && lat < view.getNorth() && clearY(at([lat, view.getEast()]).y)) L.marker([lat, view.getEast()], { ...mark, icon: gridLabel(gridDM(lat, 'N', 'S'), 'lat') }).addTo(grid);
    }
    for (let i = Math.ceil(b.getWest() / sLon); i * sLon <= b.getEast(); i++) {
      const lon = i * sLon;
      L.polyline([[b.getSouth(), lon], [b.getNorth(), lon]], line).addTo(grid);
      if (lon > view.getWest() && lon < view.getEast() && clearX(at([view.getNorth(), lon]).x)) L.marker([view.getNorth(), lon], { ...mark, icon: gridLabel(gridDM(lon, 'E', 'W'), 'lon') }).addTo(grid);
    }
  }
  grid.on('add', drawGrid);
  map.on('moveend resize', () => { if (map.hasLayer(grid)) drawGrid(); });
  over[tr('map.graticule')] = grid; overlayLabels.push({ layer: grid, key: 'map.graticule' });
  const layerControl = L.control.layers(BASES, over, { collapsed: true }).addTo(map);
  // The grid follows the basemap (on without one) until the person switches it themselves.
  let gridChosen = false, gridAuto = false;
  map.on('overlayadd overlayremove', e => { if (e.layer === grid && !gridAuto) gridChosen = true; });
  const gridFollowsBase = blankBase => {
    if (gridChosen) return;
    gridAuto = true;
    if (blankBase) grid.addTo(map); else grid.remove();
    gridAuto = false;
  };
  gridFollowsBase(baseKey === 'blank');
  map.on('baselayerchange', e => gridFollowsBase(e.layer === blank));
  // Scale bar in nautical miles and metres.
  const niceNumber = n => { const p = 10 ** Math.floor(Math.log10(n)), f = n / p; return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p; };
  const Scale = L.Control.extend({
    options: { position: 'bottomleft' },
    onAdd(m) {
      const box = L.DomUtil.create('div', 'leaflet-control-scale map-scale');
      this._nm = L.DomUtil.create('div', 'leaflet-control-scale-line', box);
      this._m = L.DomUtil.create('div', 'leaflet-control-scale-line', box);
      m.on('zoomend moveend resize', this._update, this);
      this._update();
      return box;
    },
    onRemove(m) { m.off('zoomend moveend resize', this._update, this); },
    _update() {
      const m = this._map, y = m.getSize().y / 2, max = 110;
      const metres = m.distance(m.containerPointToLatLng([0, y]), m.containerPointToLatLng([max, y]));
      if (!(metres > 0)) return;
      const set = (el, per, unit) => {
        const value = niceNumber(per);
        el.style.width = Math.round(max * value / per) + 'px';
        el.textContent = String(+value.toPrecision(2)) + ' ' + unit;
      };
      set(this._nm, metres / 1852, 'NM');
      if (metres >= 1000) set(this._m, metres / 1000, 'km'); else set(this._m, metres, 'm');
    },
  });
  new Scale().addTo(map);
  // 海圖畫在同一個畫布、壓在航跡下面：開啟圖層時再移到最底層，滑鼠仍能看到圖徵說明。
  const CHART_COLOR = { lights: '#b45309', wrecks: '#374151', depth: '#2b7bb9', channels: '#c026d3', other: '#64748b' };
  function chartTip(layer, p) {
    const label = tr('chart.' + (layer.kind === 'other' ? 'feature' : layer.kind));
    const name = [p.NOBJNM, p.OBJNAM].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' / ');
    const lines = [name ? tr('chart.named', { kind: label, name }) : label];
    if (Number.isFinite(p.VALDCO)) lines.push(tr('chart.contour', { depth: p.VALDCO }));
    if (Number.isFinite(p.VALSOU)) lines.push(tr('chart.sounding', { depth: p.VALSOU }));
    for (const key of ['WATLEV', 'RESTRN', 'NINFOM', 'INFORM']) if (typeof p[key] === 'string') lines.push(p[key]);
    lines.push(tr('chart.dataDate', { date: layer.date || tr('chart.dateUnknown') }));
    return lines.map(esc).join('<br>');
  }
  function chartLayer(layer) {
    const g = L.layerGroup(), color = CHART_COLOR[layer.kind] || CHART_COLOR.other, dashed = layer.kind === 'channels' || layer.kind === 'lights';
    for (const f of layer.features) {
      let shape;
      if (layer.geometry === 'point') {
        const opts = { radius: layer.kind === 'wrecks' ? 4 : 3, color, weight: 1, fillColor: layer.kind === 'lights' ? '#facc15' : color, fillOpacity: 0.9 };
        for (const at of Array.isArray(f.g[0]) ? f.g : [f.g]) L.circleMarker(at, opts).bindTooltip(() => chartTip(layer, f.p)).addTo(g);
        continue;
      }
      if (layer.geometry === 'line') shape = L.polyline(f.g, { color, weight: layer.kind === 'depth' ? 1 : 1.5, opacity: layer.kind === 'depth' ? 0.55 : 0.9, dashArray: dashed ? '6 4' : null });
      else shape = L.polygon(f.g, { color, weight: 1, opacity: 0.8, fillOpacity: 0.04, dashArray: layer.kind === 'channels' ? '6 4' : null });
      shape.bindTooltip(() => chartTip(layer, f.p), { sticky: true }).addTo(g);
    }
    return g;
  }
  const chartGroups = new Set();
  map.on('overlayadd', (e) => { if (chartGroups.has(e.layer)) e.layer.eachLayer((l) => l.bringToBack()); });
  S.addCharts = (layers) => {
    for (const layer of layers) {
      const g = chartLayer(layer);
      chartGroups.add(g); g.addTo(map); g.eachLayer((l) => l.bringToBack());
      const entry = { layer: g, text: () => chartName(layer) };
      overlayLabels.push(entry); layerControl.addOverlay(g, entry.text());
    }
  };
  S.addCharts(S.charts);
  const layerToggle = layerControl.getContainer().querySelector('.leaflet-control-layers-toggle');
  function mapLabels(rebuild = false) {
    if (rebuild) {
      for (const layer of [photo, emap, blank]) layerControl.removeLayer(layer);
      for (const entry of overlayLabels) layerControl.removeLayer(entry.layer);
      layerControl.addBaseLayer(photo, tr('map.photo')).addBaseLayer(emap, tr('map.emap')).addBaseLayer(blank, tr('map.blank'));
      for (const entry of overlayLabels) layerControl.addOverlay(entry.layer, entry.text ? entry.text() : tr(entry.key, { day: entry.day }));
      const previous = credit;
      credit = '<a href="https://maps.nlsc.gov.tw/pro/use_clause.jsp" target="_blank" rel="noopener">' + esc(tr('map.credit')) + '</a>';
      photo.options.attribution = credit; emap.options.attribution = credit;
      if (map.hasLayer(photo) || map.hasLayer(emap)) { map.attributionControl.removeAttribution(previous); map.attributionControl.addAttribution(credit); }
    }
    if (layerToggle) { layerToggle.textContent = tr('map.layers'); layerToggle.title = tr('map.layers'); layerToggle.setAttribute('aria-label', tr('map.layers')); }
    for (const [selector, key] of [['.leaflet-control-zoom-in', 'map.zoomIn'], ['.leaflet-control-zoom-out', 'map.zoomOut']]) {
      const node = $('map').querySelector(selector); if (node) { node.title = tr(key); node.setAttribute('aria-label', tr(key)); }
    }
    $('map').dataset.basemap = tr(map.hasLayer(photo) ? 'map.photo' : map.hasLayer(emap) ? 'map.emap' : 'map.blank');
  }
  mapLabels();
  const mapResize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if ($('map').clientWidth && $('map').clientHeight) map.invalidateSize({ animate: false });
  }) : null;
  mapResize?.observe($('map'));
  window.addEventListener('pagehide', () => mapResize?.disconnect());
  const toLL = (xy) => [ownMid[1] + xy[1] / MLAT, ownMid[2] + xy[0] / MLON];
  const hullLL = (lat, lon, hdg, st) => DSP.hullXY(DSP.wrapLon(lon - ownMid[2]) * MLON, (lat - ownMid[1]) * MLAT, hdg, st).map(toLL);
  const ownPoly = L.polygon([], { color: '#00a3a3', weight: 3, fillOpacity: 0.45 }).addTo(map);
  const othPoly = L.polygon([], { color: '#e07b00', weight: 2, fillOpacity: 0.35 }).addTo(map);
  // Both sources of the selected vessel stay visible (VDR solid, GateHouse dashed); the one in use is drawn bolder.
  const othTracks = L.layerGroup().addTo(map);
  // A position does not require AIS dimensions. The small symbol is a locator,
  // not a vessel-size model; a missing heading is shown as a dot, not guessed.
  const ownMarker = L.marker([0, 0], { interactive: false, zIndexOffset: 500,
    icon: L.divIcon({ className: 'ownship-pin', iconSize: [24, 24], iconAnchor: [12, 12],
      html: '<span style="display:block;text-align:center;line-height:24px;font-size:24px;color:#00a3a3;text-shadow:0 0 3px #fff,0 0 3px #fff">●</span>' }) });
  const ghosts = L.layerGroup().addTo(map), trail = L.polyline([], { color: '#00e0e0', weight: 2, dashArray: '4 4' }).addTo(map);
  const ownLine = L.polyline([], { color: '#00a3a3', weight: 1, opacity: 0.5 }).addTo(map);
  function refreshOwnLine() {
    const points = own.filter(r => r[0] >= reviewStart() && r[0] <= reviewEnd());
    ownLine.setLatLngs(DSP.trackLines(points.map(r => [r[1], r[2]])));
  }
  refreshOwnLine();
  function drawOtherStatic() {
    othPoly.setLatLngs([]); othPoly.unbindTooltip(); othTracks.clearLayers();
    if (!osel.value) return;
    othPoly.bindTooltip(() => esc(names[osel.value] || osel.value) + ($('fixed').checked ? esc(tr('map.fixedMedian')) : ''));
    for (const [source, key, dashArray] of [['vdr', 'aisVdr', null], ['gatehouse', 'aisGatehouse', '6 6']]) {
      const arr = aisSources[source][osel.value], inUse = arr === otherTrack;
      if (!arr) continue;
      L.polyline(DSP.trackLines(arr.map((r) => [r[1], r[2]])), { color: '#e07b00', weight: inUse ? 3 : 2, opacity: inUse ? 0.95 : 0.6, dashArray })
        .bindTooltip(() => esc(tr(key))).addTo(othTracks);
    }
  }
  function hAt(t) {
    if (!H.length || t < H[0][0] || t > H[H.length - 1][0]) return null;
    let lo = 0, hi = H.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (H[m][0] <= t) lo = m; else hi = m; }
    const a = H[lo], b = H[hi]; if (b[0] - a[0] > 5) return null;
    const w = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    let dh = b[3] - a[3]; if (dh > 180) dh -= 360; if (dh < -180) dh += 360;
    return [t, a[1] + w * (b[1] - a[1]), DSP.wrapLon(a[2] + w * DSP.wrapLon(b[2] - a[2])), a[3] + w * dh, a[4] != null && b[4] != null ? a[4] + w * (b[4] - a[4]) : null, w < 0.5 ? a[5] : b[5]];
  }
  let lastGhostKey = '';
  // Moving the map by hand (drag, or arrow keys on the map) stops following; 「回到本船」 brings it back.
  function showBackToShip() { $('backToShip').hidden = $('follow').checked || $('map').dataset.navState !== 'position'; }
  function stopFollowing() { if ($('follow').checked) { $('follow').checked = false; showBackToShip(); } }
  map.on('dragstart', stopFollowing);
  $('map').addEventListener('keydown', e => { if (e.target === $('map') && /^Arrow/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey) stopFollowing(); });
  $('follow').addEventListener('change', () => { if ($('follow').checked) drawMap(tNow()); else showBackToShip(); });
  $('backToShip').onclick = () => { $('follow').checked = true; drawMap(tNow()); };
  function drawMap(t) {
    const s = hAt(t), p = DSP.interp(own, t * 1000, 10000), od = dims('o'), td = dims('t'), box = $('map'), status = $('mapstatus');
    box.dataset.navState = p ? 'position' : 'missing';
    if (status) {
      const estimated = p && p[2][0] !== queryMs(t);
      // A real status message is announced; the interpolation badge is not, since it changes many times a second.
      status.hidden = !!p;
      status.textContent = !p ? tr(own.length ? 'map.missingNow' : 'map.noTrack') : '';
      $('mapInterp').hidden = !estimated;
      box.dataset.interpolated = String(!!estimated);
    }
    showBackToShip();
    if (!p) {
      if (map.hasLayer(ownMarker)) map.removeLayer(ownMarker);
      delete box.dataset.shipLat; delete box.dataset.shipLon;
      ownPoly.setLatLngs([]); othPoly.setLatLngs([]); ghosts.clearLayers(); trail.setLatLngs([]); lastGhostKey = '';
      return s;
    }
    ownMarker.setLatLng([p[0], p[1]]); if (!map.hasLayer(ownMarker)) ownMarker.addTo(map);
    const h = s ? s[3] : ownHdgAt(t), symbol = ownMarker.getElement()?.firstElementChild;
    if (symbol) { symbol.textContent = h == null ? '●' : '▲'; symbol.style.transform = h == null ? '' : 'rotate(' + h + 'deg)'; }
    box.dataset.shipLat = String(p[0]); box.dataset.shipLon = String(p[1]);
    ownPoly.setLatLngs(s && od ? hullLL(s[1], s[2], s[3], od) : []);
    othPoly.setLatLngs(s?.[5] && td ? hullLL(s[5][0], s[5][1], s[5][2], td) : []);
    const gi = +$('ghost').value, key = gi + ':' + Math.floor(t / (gi || 1));
    if (key !== lastGhostKey) {
      lastGhostKey = key; ghosts.clearLayers(); const tr = [];
      let lo = 0, hi = H.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (H[m][0] < t - 900) lo = m + 1; else hi = m; }
      for (let i = lo; i < H.length && H[i][0] <= t; i++) {
        const r = H[i];
        tr.push([r[1], r[2]]);
        if (od && gi && r[0] >= t - 600 && r[0] % gi === 0) L.polygon(hullLL(r[1], r[2], r[3], od), { color: '#7fd6d6', weight: 1, fill: false, opacity: 0.8 }).addTo(ghosts);
      }
      trail.setLatLngs(DSP.trackLines(tr));
    }
    if ($('follow').checked) map.panTo([p[0], p[1]], { animate: false });
    return s;
  }

  // ---- 音訊 ----
  const sel = $('ch'); sel.innerHTML = ''; $('exportChannel').innerHTML = '';
  const optionText = (o) => { o.textContent = chLabel(o.value, CHS[o.value]?.rate); o.title = chLabel(o.value, CHS[o.value]?.rate, true); };
  const selTitle = () => { sel.title = sel.selectedOptions[0]?.title || ''; };
  for (const k of Object.keys(CHS)) { const o = document.createElement('option'); o.value = k; optionText(o); sel.appendChild(o); $('exportChannel').appendChild(o.cloneNode(true)); }
  selTitle();
  const au = VDRStream.createPlayer({ element: $('au'), store, channel: sel.value, status: (value, meta) => {
    if (meta?.key && meta.paramKeys) html('playstatus', () => esc(VDRI18n.errorText({ i18nKey: meta.key, i18nParams: meta.params, i18nParamKeys: meta.paramKeys })));
    else if (meta?.key) text('playstatus', meta.key, meta.params, true); else rawText('playstatus', value);
  } });
  window.__vdrReview = { store, player: au, channels: CHS, W0, W1, map, ship: ownMarker };
  // Waveform look-ahead is limited to the visible rows/window. A new view
  // cancels obsolete analysis instead of queuing the whole recording.
  let waveformRequest = null;
  let mediaFrame = null;
  let statusChanged = false, gapsChanged = false;
  // Combine paints for records finishing in the same frame and flush before
  // reporting that the waveform is ready.
  function flushMedia() {
    if (mediaFrame === null) return;
    cancelAnimationFrame(mediaFrame); mediaFrame = null;
    if (statusChanged) renderDataStatus();
    editor?.refreshMedia?.();
    if (gapsChanged) drawSeekmap();
    statusChanged = gapsChanged = false;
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
  function setCh() { $('exportChannel').value = sel.value; au.setChannel(sel.value).catch(e => { html('playstatus', () => esc(tr('switchFailed', { message: errorText(e) }))); }); }
  sel.addEventListener('change', setCh); sel.addEventListener('change', selTitle);
  const elapsed = s => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = Math.floor(s % 60); return (h ? pad(h) + ':' : '') + pad(m) + ':' + pad(sec); };
  function playerControls() { rawText('playbtn', (au.paused ? '▶ ' : '⏸ ') + VDRI18n.t(au.paused ? 'action.play' : 'action.pause')); $('radarPlay').textContent = au.paused ? '▶' : '⏸'; $('seek').value = au.currentTime; $('playelapsed').textContent = elapsed(au.currentTime) + ' / ' + elapsed(DUR); }
  $('seek').max = DUR;
  $('seek').oninput = e => { au.currentTime = +e.target.value; playerControls(); };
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
  function sameOverview(w, h, dpr, gaps, cues, digital, events) {
    const last = overview;
    if (!last || w !== last.w || h !== last.h || dpr !== last.dpr || TZ !== last.zone || OFS !== last.offset ||
        gaps.length !== last.gaps || cues.length !== last.cues || digital.length !== last.digital || events.length !== last.events) return false;
    const v = last.values;
    let i = 0;
    for (const gap of gaps) if (gap[0] !== v[i++] || gap[1] !== v[i++]) return false;
    for (const c of cues) if (c.start !== v[i++] || c.end !== v[i++] || c.st !== v[i++]) return false;
    for (const ms of digital) if (ms !== v[i++]) return false;
    for (const ms of events) if (ms !== v[i++]) return false;
    return true;
  }
  function drawSeekmap() {
    const node = $('seekmap'), w = node.clientWidth, h = node.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w || !h) return;
    const gaps = CHS[sel.value]?.qa.gaps || [], cues = editor?.state()[sel.value] || [];
    const digital = S.digitalMarks || [], events = S.eventMarks || [];
    const width = Math.round(w * dpr), height = Math.round(h * dpr);
    if (node.width === width && node.height === height && sameOverview(w, h, dpr, gaps, cues, digital, events)) return;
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
    for (const t of seekTicks(DUR, w, T0 + OFS + TZ).times) {
      const x = Math.round(X(t)) + 0.5;
      const label = fmtClock(T0 + OFS + t).slice(0, 5);
      g.beginPath(); g.moveTo(x, 7); g.lineTo(x, 11); g.stroke(); if (x + 2 + g.measureText(label).width <= w) g.fillText(label, x + 2, h);
    }
    for (const c of cues) {
      values.push(c.start, c.end, c.st);
      if (c.end < 0 || c.start >= DUR) continue;
      // Reviewed solid, unreviewed hollow, partly unclear half-filled, unintelligible dashed.
      const x = X(c.start), cw = Math.max(3, X(c.end) - X(c.start)), colour = CUE_COLORS[c.st] || CUE_COLORS[0];
      g.fillStyle = g.strokeStyle = colour; g.lineWidth = 1;
      if (c.st === 1) g.fillRect(x, 0, cw, 6);
      else if (c.st === 2) { g.strokeRect(x + 0.5, 0.5, cw - 1, 5); g.fillRect(x, 3, cw, 3); }
      else if (c.st === 3) for (let s = x; s < x + cw; s += 5) g.fillRect(s, 0, Math.min(3, x + cw - s), 6);
      else g.strokeRect(x + 0.5, 0.5, cw - 1, 5);
    }
    g.fillStyle = '#d9480f'; // 數位輸入變化（FURUNO）
    for (const ms of digital) {
      values.push(ms);
      g.fillRect(Math.round(X(ms / 1000 - T0 - OFS)) - 1, 6, 2, 6);
    }
    g.fillStyle = '#7048e8'; // 車鐘、操舵模式、警報與事件：三角形，與數位輸入的直線區分
    for (const ms of events) {
      values.push(ms);
      const x = Math.round(X(ms / 1000 - T0 - OFS));
      g.beginPath(); g.moveTo(x - 3, 6); g.lineTo(x + 3, 6); g.lineTo(x, 11); g.closePath(); g.fill();
    }
    if (!g.isContextLost?.()) overview = { w, h, dpr, zone: TZ, offset: OFS, values,
      gaps: gaps.length, cues: cues.length, digital: digital.length, events: events.length };
  }
  $('seekmap').onclick = (e) => { au.currentTime = seekAt(e, $('seekmap')); playerControls(); };
  $('seek').addEventListener('mousemove', (e) => { $('seek').title = fmtClock(T0 + OFS + seekAt(e, $('seek'))).slice(0, 8); });
  $('seekmap').addEventListener('mousemove', (e) => { $('seekmap').title = fmtClock(T0 + OFS + seekAt(e, $('seekmap'))).slice(0, 8) + ' · ' + VDRI18n.t('ui.seekOverview'); });
  const seekResize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => drawSeekmap()) : null;
  seekResize?.observe($('seekmap'));
  // Pausing with the mouse while typing keeps the line open, like Esc does.
  $('playbtn').onmousedown = (e) => e.preventDefault();
  $('playbtn').onclick = () => { if (au.paused) au.play().catch(e => { rawText('playstatus', errorText(e)); }); else au.pause(); };
  for (const ev of ['timeupdate', 'seeked', 'play', 'pause', 'ended', 'loadedmetadata']) au.addEventListener(ev, playerControls);
  $('exportStart').value = fmtDT(W0); $('exportEnd').value = fmtDT(W1);
  playerControls();

  // ---- 曲線 ----
  const cv = $('cv'), ctx = cv.getContext('2d');
  // Drawn at the size it is shown (times the pixel ratio), so the axis labels stay 12 px at any width.
  let Lp = 70, Rp = 2330, TOP = 20, B = 540, px = 1;
  function fitChart() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    px = window.devicePixelRatio || 1;
    const w = Math.round(r.width * px), h = Math.round(r.height * px);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; plot = null; cursorX = null; }
    Lp = 50 * px; Rp = w - 40 * px; TOP = 8 * px; B = h - 24 * px;
    return true;
  }
  const X = t => Lp + (t - T0 - OFS) / DUR * (Rp - Lp);
  let markers = [];
  function noteWindow() {
    return ReviewState.eventNotes($('events').value, reviewStart(), reviewEnd(), TZ, OFS * 1000);
  }
  function parseEvents() {
    const notes = noteWindow();
    markers = notes.rows.filter(r => r.t >= reviewStart() && r.t <= reviewEnd())
      .map(r => [r.t / 1000, fmtDT(r.t).slice(11) + ' ' + r.label, r.label, r]);
    text('evst', notes.unresolved.length ? 'notes.unresolved' : 'notes.hint', { lines: notes.unresolved.join(', ') });
    $('evst').classList.toggle('warn', !!notes.unresolved.length);
  }
  let plot = null, plotTrack = null, plotMarkers = null, cursorX = null;
  function paintPlot(ctx) {
    const xmin = T0 + OFS, xmax = xmin + DUR;
    const inWin = nav.series.filter(o => o.utc >= xmin && o.utc <= xmax);
    const smax = Math.max(10, Math.ceil(inWin.reduce((m, o) => Math.max(m, o.sog || 0, o.stw || 0), 0) / 2) * 2);
    const hs = inWin.map(o => o.hdg).filter(v => v != null);
    const hmin = hs.length ? Math.floor(hs.reduce((m, v) => Math.min(m, v)) / 20) * 20 : 0;
    const hmax = Math.max(hmin + 40, hs.length ? Math.ceil(hs.reduce((m, v) => Math.max(m, v)) / 20) * 20 : 360);
    const Ys = v => B - (v / smax) * (B - TOP), Yh = v => B - (v - hmin) / (hmax - hmin) * (B - TOP), Yd = d => Ys(Math.min(d, 500) / 500 * smax);
    ctx.clearRect(0, 0, cv.width, cv.height); ctx.font = 12 * px + 'px sans-serif'; ctx.lineWidth = px; ctx.strokeStyle = '#d9e0de'; ctx.fillStyle = '#5b6b6f';
    const kstep = (B - TOP) / (smax / 2) >= 15 * px ? 2 : 4;
    for (let v = 0; v <= smax; v += 2) { ctx.beginPath(); ctx.moveTo(Lp, Ys(v)); ctx.lineTo(Rp, Ys(v)); ctx.stroke(); if (v % kstep === 0) ctx.fillText(v + 'kn', 4 * px, Ys(v) + 4 * px); }
    const room = Math.max(2, Math.floor((Rp - Lp) / (52 * px)));
    const step = [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200].find(v => DUR / v < room) || 86400;
    for (let t = Math.ceil((xmin + TZ) / step) * step - TZ; t <= xmax; t += step) { ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); ctx.stroke(); ctx.fillText(fmtClock(t).slice(0, 5), X(t) - 15 * px, B + 17 * px); }
    for (const [t, lab] of markers) { if (t < xmin || t > xmax) continue; ctx.strokeStyle = '#b03a2e'; ctx.setLineDash([4 * px, 4 * px]); ctx.beginPath(); ctx.moveTo(X(t), TOP); ctx.lineTo(X(t), B); ctx.stroke(); ctx.setLineDash([]); ctx.save(); ctx.translate(X(t) + 3 * px, TOP + 4 * px); ctx.rotate(Math.PI / 2); ctx.fillStyle = '#b03a2e'; ctx.fillText(lab.slice(0, 28), 0, 0); ctx.restore(); }
    const line = (get, col, yf, w) => { ctx.strokeStyle = col; ctx.lineWidth = (w || 1.5) * px; ctx.beginPath(); let st = false, prev = null; for (const r of inWin) { const v = get(r); if (v == null) continue; const x = X(r.utc), y = yf(v); if (!st || r.utc - prev > 10) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); prev = r.utc; } ctx.stroke(); };
    line((o) => o.sog, '#277a7b', Ys); line((o) => o.stw, '#9a6b3e', Ys); line((o) => o.hdg, '#6b4fa0', Yh);
    ctx.strokeStyle = '#d0021b'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); let st = false; for (const r of H) { if (r[4] == null) { st = false; continue; } const x = X(r[0]), y = Yd(r[4]); if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y); } ctx.stroke();
    ctx.fillStyle = '#6b4fa0'; for (let v = hmin; v <= hmax; v += (hmax - hmin > 120 ? 40 : 20)) ctx.fillText(v + '°', Rp + 4 * px, Yh(v) + 4 * px);
  }
  function draw(cur) {
    if (!cv.getClientRects().length || document.hidden || !fitChart()) return;
    if (!plot || plotTrack !== H || plotMarkers !== markers) {
      if (!plot) { plot = document.createElement('canvas'); plot.width = cv.width; plot.height = cv.height; }
      paintPlot(plot.getContext('2d'));
      plotTrack = H; plotMarkers = markers;
      ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(plot, 0, 0);
      cursorX = null;
    }
    const x = cur == null ? null : Math.round(X(cur));
    if (cursorX === x) return;
    const half = Math.ceil(2 * px);
    if (cursorX != null) {
      const left = cursorX - half;
      ctx.clearRect(left, 0, 2 * half + 1, cv.height);
      ctx.drawImage(plot, left, 0, 2 * half + 1, cv.height, left, 0, 2 * half + 1, cv.height);
    }
    cursorX = x;
    if (x != null) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, B); ctx.stroke(); }
  }
  cv.closest('details')?.addEventListener('toggle', () => draw(tNow()));
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw(tNow())).observe(cv);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(tNow()); });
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
    rawText('dist', tr('hullDistance', { distance: s && s[4] != null ? (s[4] <= 0.05 ? tr('hullOverlap') : tr('hullApprox', { distance: s[4].toFixed(0) })) : '—' }));
  }
  // ---- 雷達畫面（FURUNO）：顯示播放位置當下或之前最近的一張；圖播放到才讀，最近用過的留著 ----
  // 與航行資料一樣用校正後時間選圖；畫面上的數值是雷達當時的顯示，不是本工具計算。
  const radarUnits = [], radarBlobs = new Map(), radarDialog = $('radarDialog');
  let radarOpen = null;
  const lastAtOrBefore = (list, ms, field = 'time') => { let lo = 0, hi = list.length - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m][field] <= ms) { k = m; lo = m + 1; } else hi = m - 1; } return k; };
  function radarStateHTML(u, f, ms) {
    if (!f) return esc(tr('radar.none'));
    if (u.error) return '<span class="err">' + esc(tr('radar.error', { message: errorText(u.error) })) + '</span>';
    if (u.img.hidden) return esc(tr('radar.loading'));
    const age = Math.max(0, Math.round((ms - f[radarClock.value]) / 1000)), warn = [];
    if (f.placeholder) warn.push(tr('radar.noInput')); else if (f.active === 'standby') warn.push(tr('radar.standby'));
    if (age > 30) warn.push(tr('radar.stale'));
    // 畫面時間取自雷達畫面本身的 Time；FURUNO Live Player 標的是 VDR 收到時間（較晚 0–2 秒），兩個都列出才對得上。
    // No Input 畫面沒有自己的時間，只有收到時間。
    const clock = (ms) => fmtDT(ms);
    return esc(f.placeholder || f.noTime ? tr('radar.receivedTime', { time: clock(f.recv), seconds: age })
      : tr('radar.frameTime', { time: clock(f.time), received: clock(f.recv), seconds: age }))
      // ECDIS 畫面附帶的使用中海圖（錄音內記錄，不是本工具判斷）。
      + (f.charts?.length ? '<br>' + esc(tr('screen.charts', { list: f.charts.map((c) => tr('screen.chart', { id: c.id, edition: c.edition || '—', update: c.update || '—' })).join('、') })) : '')
      + (warn.length ? ' · <span class="warn">' + esc(warn.join(' · ')) + '</span>' : '')
      + (!f.placeholder && !f.noTime ? ' · ' + esc(tr('radar.delay', { ms: Math.round(f.recv - f.time) })) : '');
  }
  // Cache blobs rather than display URLs. An evicted URL must never invalidate a visible frame.
  const hlvPending = new Map();
  function cancelStaleScreens(u, current, next) {
    for (const [promise, { frame, key, controller }] of hlvPending) {
      if (frame.member !== u.member || frame === current || frame === next) continue;
      hlvPending.delete(promise);
      if (radarBlobs.get(key) === promise) radarBlobs.delete(key);
      controller.abort();
    }
  }
  function radarBlob(f) {
    const key = f.path + '|' + f.member + '|' + (f.picture ?? '');
    let p = radarBlobs.get(key);
    if (p) radarBlobs.delete(key);
    else {
      if (f.vendor === 'hldb') {
        const unit = radarUnits.findIndex(u => u.member === f.member);
        hlvLane(unit, radarUnits.length).pool.warm();
        const controller = new AbortController(), signal = controller.signal;
        p = VDRHldb.screenImage(f, sha256, job => hlvDecode(job,
          () => radarUnits[unit]?.shown === f, unit, radarUnits.length, signal), signal);
        hlvPending.set(p, { frame: f, key, controller });
        const done = () => hlvPending.delete(p);
        p.then(done, done);
      } else {
        p = f.vendor === 'jrc' ? VDR.screenImage(f, sha256) : f.vendor === 'dm100' ? VDRDm100.screenImage(f, sha256) : f.vendor === 'vee' ? VDRVee.screenImage(f, sha256) : VDRFuruno.radarImage(f, sha256);
      }
      p.catch(() => { if (radarBlobs.get(key) === p) radarBlobs.delete(key); });
    }
    radarBlobs.set(key, p);
    if (radarBlobs.size > 12) radarBlobs.delete(radarBlobs.keys().next().value);
    return p;
  }
  function clearImage(img) {
    img.hidden = true;
    img.onerror = null;
    img.removeAttribute('src');
  }
  function showRadarBig() {
    const u = radarOpen, big = $('radarBig');
    if (!u) return;
    if (u.img.hidden || !u.url) clearImage(big);
    else if (big.src !== u.url) {
      const token = u.token;
      big.onerror = () => { if (u === radarOpen && token === u.token) radarFailed(u, uiError('radar.decode')); };
      big.src = u.url; big.hidden = false;
    }
    html('radarBigCap', () => '<b>' + esc(screenLabel(u.frames[0])) + '</b> ' + radarStateHTML(u, u.shown, tNow() * 1000));
  }
  function clearRadar(u) {
    ++u.token; u.key = '';
    clearImage(u.img);
    if (radarOpen === u) clearImage($('radarBig'));
    if (u.url) URL.revokeObjectURL(u.url);
    u.url = null;
  }
  function radarFailed(u, error) {
    clearRadar(u);
    u.error = error;
    radarTick(tNow());
  }
  async function showRadar(u, f, index) {
    clearRadar(u); u.shown = f; u.error = null;
    const next = f && !au.paused ? u.frames[index + 1] : null;
    cancelStaleScreens(u, f, next);
    if (!f) return;
    const token = u.token;
    try {
      const pending = radarBlob(f);
      if (next && f.vendor !== 'hldb') radarBlob(next).catch(() => {});
      const blob = await pending;
      if (token !== u.token) return;
      // Publish a read-ahead promise only when it can start. A new seek
      // to that frame must never wait on an obsolete, uncancellable read.
      if (next && f.vendor === 'hldb' && !au.paused) radarBlob(next).catch(() => {});
      u.url = URL.createObjectURL(blob);
      u.img.onerror = () => { if (token === u.token) radarFailed(u, uiError('radar.decode')); };
      u.img.src = u.url;
      await u.img.decode();
      if (token !== u.token) return;
      u.img.hidden = false; u.key = '';
      radarTick(tNow());
    } catch (e) { if (token === u.token) radarFailed(u, e); }
  }
  function radarTick(t) {
    const ms = Math.floor(t * 1000 + 0.0005), field = radarClock.value;
    if (radarOpen) $('radarBigClock').textContent = $('clock').textContent;
    for (const u of radarUnits) {
      // A hidden thumbnail should neither prefetch the next record nor retain
      // an in-flight decode that can overwrite the frame after a later seek.
      if (radarOpen !== u && ($('navigationPane').hidden || !$('radarDetails').open || u.img.parentElement.hidden)) {
        if (u.shown !== undefined) { clearRadar(u); cancelStaleScreens(u); u.shown = undefined; u.error = null; }
        continue;
      }
      const i = lastAtOrBefore(u.frames, ms, field), f = u.frames[i] || null;
      if (f !== u.shown) showRadar(u, f, i);
      const key = f ? field + '|' + i + '|' + Math.round((ms - f[field]) / 1000) : '-';
      if (key === u.key) continue;
      u.key = key; html(u.stateId, () => radarStateHTML(u, u.shown, tNow() * 1000));
      if (radarOpen === u) showRadarBig();
    }
  }
  window.addEventListener('pagehide', e => {
    if (e.persisted) return;
    for (const u of radarUnits) { clearRadar(u); cancelStaleScreens(u); }
    radarBlobs.clear();
  });
  function setRadarClock(value) {
    const field = value === 'recv' ? 'recv' : 'time';
    radarClock.value = field;
    for (const u of radarUnits) {
      u.frames.sort((a, b) => a[field] - b[field] || a.recv - b.recv || a.time - b.time);
      u.key = '';
    }
    radarTick(tNow());
  }
  radarClock.onchange = () => { setRadarClock(radarClock.value); saveExtra(); };
  for (const id of [...htmlBindings.keys()]) if (id.startsWith('radarCap_') || id.startsWith('radarState_') || id === 'radarTabs') htmlBindings.delete(id);
  $('radarGrid').textContent = ''; $('radarTabs').textContent = ''; $('radarTabs').hidden = true; $('radarDetails').hidden = $('digitalDetails').hidden = true;
  const radarFrames = S.extras?.radar.length ? S.extras.radar : S.screens?.frames || [];
  if (radarFrames.length) {
    const by = framesByMember(radarFrames);
    const grid = $('radarGrid'), jrc = radarFrames[0].vendor === 'jrc';
    // 有的 JRC 機型畫面沒附畫面時間，只能用 VDR 收到時間；JCY-1800／1850 只有存檔時間。說明依實際情況換。
    const noteKey = radarFrames.every((f) => f.legacy) ? 'screen.noteFile' : radarFrames.every((f) => f.noTime) ? 'screen.noteReceived' : 'screen.note';
    // FURUNO 分檔匯出的雷達檔只有 VDR 收到時間，說明與 JRC 無畫面時間的機型相同。
    html('radarNote', () => esc(radarFrames[0].vendor === 'hldb' ? tr('screen.noteHldb') : radarFrames[0].vendor === 'dm100' ? tr('screen.noteDm100') : radarFrames[0].vendor === 'vee' ? tr('screen.noteVee') : jrc || noteKey === 'screen.noteReceived' ? tr(noteKey) : VDRI18n.t('ui.radarNote')));
    for (const member of [...by.keys()].sort()) {
      const frames = by.get(member).sort((a, b) => a.time - b.time || a.recv - b.recv);
      const fig = document.createElement('figure'), cap = document.createElement('figcaption'), img = document.createElement('img'), state = document.createElement('div');
      fig.className = 'radar-unit'; fig.dataset.member = member; cap.id = 'radarCap_' + member; state.id = 'radarState_' + member; state.className = 'note radar-state';
      img.alt = ''; img.hidden = true; img.title = tr('radar.enlarge');
      fig.append(cap, img, state); grid.append(fig);
      const unit = { member, frames, img, stateId: state.id, shown: undefined, key: '', token: 0, error: null };
      const real = frames.find((f) => !f.placeholder) || frames[0];
      html(cap.id, () => '<b>' + esc(screenLabel(real)) + '</b> <span class="note">' + esc([real.location, real.source].filter(Boolean).join(' · ')) + '</span>');
      img.tabIndex = 0; img.setAttribute('role', 'button'); img.setAttribute('aria-labelledby', cap.id);
      img.onclick = () => { radarOpen = unit; resetZoom(); showRadarBig(); radarDialog.showModal(); radarTick(tNow()); };
      img.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); img.click(); } };
      radarUnits.push(unit);
    }
    radarDialog.onclose = () => { clearImage($('radarBig')); radarOpen = null; radarTick(tNow()); };
    $('radarClockLabel').hidden = radarFrames.every(f => f.noTime || f.placeholder);
    // Esc 在主畫面是暫停／繼續；對話框開著時只關閉對話框。
    // Enlarged view: zoom with the wheel, the buttons or + / − / 0; drag or arrow keys to move; double-click to fit or zoom.
    const stage = $('radarStage'), big = $('radarBig');
    let zoom = { s: 1, x: 0, y: 0 }, pan = null, panEnded = -1e9;
    function paintZoom() {
      big.style.transform = zoom.s === 1 ? '' : 'translate(' + zoom.x + 'px,' + zoom.y + 'px) scale(' + zoom.s + ')';
      $('radarZoomFit').textContent = Math.round(zoom.s * 100) + '%';
      stage.classList.toggle('zoomed', zoom.s > 1);
    }
    function clampPan() {
      const w = big.offsetWidth, h = big.offsetHeight;
      zoom.x = Math.min(0, Math.max(w - w * zoom.s, zoom.x));
      zoom.y = Math.min(0, Math.max(h - h * zoom.s, zoom.y));
    }
    function zoomAt(factor, px, py) {
      const s = Math.max(1, Math.min(8, zoom.s * factor));
      if (s === zoom.s) return;
      zoom.x = px - (px - zoom.x) * s / zoom.s; zoom.y = py - (py - zoom.y) * s / zoom.s; zoom.s = s;
      if (s === 1) zoom.x = zoom.y = 0;
      clampPan(); paintZoom();
    }
    function resetZoom() { zoom = { s: 1, x: 0, y: 0 }; paintZoom(); }
    const imagePoint = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - big.offsetLeft, e.clientY - r.top - big.offsetTop]; };
    const imageCentre = () => [big.offsetWidth / 2, big.offsetHeight / 2];
    stage.onwheel = e => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, ...imagePoint(e)); };
    stage.ondblclick = e => { if (zoom.s > 1) resetZoom(); else zoomAt(2, ...imagePoint(e)); };
    stage.onpointerdown = e => {
      if (e.button !== 0 || zoom.s === 1) return;
      pan = { id: e.pointerId, x: e.clientX - zoom.x, y: e.clientY - zoom.y };
      stage.setPointerCapture(e.pointerId); stage.classList.add('panning'); e.preventDefault();
    };
    stage.onpointermove = e => { if (pan?.id !== e.pointerId) return; pan.moved = true; zoom.x = e.clientX - pan.x; zoom.y = e.clientY - pan.y; clampPan(); paintZoom(); };
    // A drag released outside the image must not count as a click on the backdrop.
    stage.onlostpointercapture = () => { if (pan?.moved) panEnded = performance.now(); pan = null; stage.classList.remove('panning'); };
    $('radarZoomIn').onclick = () => zoomAt(1.5, ...imageCentre());
    $('radarZoomOut').onclick = () => zoomAt(1 / 1.5, ...imageCentre());
    $('radarZoomFit').onclick = resetZoom;
    // Playback without leaving the enlarged view: these press the play bar's own buttons.
    $('radarPlay').onclick = () => $('playbtn').click();
    $('radarBack').onclick = () => document.querySelector('#playbackBar [data-j="-3"]').click();
    $('radarFwd').onclick = () => document.querySelector('#playbackBar [data-j="3"]').click();
    const switchScreen = d => {
      const n = radarUnits.length, i = radarUnits.indexOf(radarOpen);
      radarOpen = radarUnits[(i + d + n) % n]; resetZoom(); showRadarBig(); radarTick(tNow());
    };
    $('radarPrev').onclick = () => switchScreen(-1);
    $('radarNext').onclick = () => switchScreen(1);
    $('radarSwitch').hidden = radarUnits.length < 2;
    radarDialog.onkeydown = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); radarDialog.close(); return; }
      // Alt and Ctrl shortcuts (Alt+←/→, Ctrl+Space, Alt+P) still reach the main handler.
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const onButton = e.target.closest?.('button, select');
      const keys = { '+': () => $('radarZoomIn').click(), '=': () => $('radarZoomIn').click(), '-': () => $('radarZoomOut').click(), '0': resetZoom };
      const moves = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
      if (keys[e.key]) { e.preventDefault(); e.stopPropagation(); keys[e.key](); }
      else if (e.key === ' ' && !onButton) { e.preventDefault(); e.stopPropagation(); $('radarPlay').click(); }
      else if (zoom.s > 1 && moves[e.key] && !onButton) { e.preventDefault(); e.stopPropagation(); zoom.x += moves[e.key][0]; zoom.y += moves[e.key][1]; clampPan(); paintZoom(); }
    };
    radarDialog.onclick = (e) => { if (e.target === radarDialog && performance.now() - panEnded > 300) radarDialog.close(); };
    $('radarClose').onclick = () => radarDialog.close();
    $('radarDetails').hidden = false;
    $('radarCount').textContent = String(radarUnits.length);
    $('radarCount').title = tr('radar.sourceCount', { count: radarUnits.length });
    // 幾個畫面時可只看一個。大螢幕預設看第一個，其餘預設全部。
    if (radarUnits.length > 1) {
      // While all are shown, clicking a screen shows only it; after that each click adds or removes one (one always stays).
      const every = () => new Set(radarUnits.keys());
      let shown = matchMedia('(min-width:1500px)').matches ? new Set([0]) : every();
      const keys = [...radarUnits.keys(), 'all'], all = () => shown.size === radarUnits.length;
      const render = () => { radarUnits.forEach((u, j) => { grid.children[j].hidden = !shown.has(j); }); html('radarTabs', tabs); };
      const choose = (k) => {
        if (k === 'all') shown = every();
        else if (all()) shown = new Set([k]);
        else if (!shown.has(k)) shown.add(k);
        else if (shown.size > 1) shown.delete(k);
        render();
      };
      const tabs = () => keys.map((k) => '<button type="button" data-k="' + k + '" aria-pressed="' + (k === 'all' ? all() : !all() && shown.has(k)) + '"'
        + (k === 'all' ? '' : ' title="' + esc(tr('radar.pickHint')) + '"') + '>'
        + esc(k === 'all' ? tr('radar.all') : screenLabel(radarUnits[k].frames.find((f) => !f.placeholder) || radarUnits[k].frames[0])) + '</button>').join('');
      $('radarTabs').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) { choose(b.dataset.k === 'all' ? 'all' : +b.dataset.k); radarTick(tNow()); } };
      $('radarTabs').hidden = false; render();
    }
  }
  $('radarDetails').ontoggle = () => radarTick(tNow());
  // Hiding the map for a while lets the screens fill the left column; it only applies while the screens are open.
  $('mapCollapse').onclick = () => {
    const button = $('mapCollapse'), label = button.querySelector('span'), on = !$('mapRow').classList.contains('map-collapsed');
    $('mapRow').classList.toggle('map-collapsed', on);
    button.setAttribute('aria-pressed', String(on));
    label.dataset.i18n = on ? 'radar.showMap' : 'radar.hideMap';
    label.textContent = VDRI18n.t(label.dataset.i18n);
    radarTick(tNow());
  };

  // ---- 數位輸入變化（FURUNO sporadic）：載入時段內每次開關變化，狀態文字取自錄音內的設定 ----
  const PAGE_ROWS = 500;
  function pageControls(offset, count) {
    if (count <= PAGE_ROWS) return '';
    const step = (delta, label, disabled) => '<button type="button" class="chip ghost" data-step="' + delta + '"' +
      (disabled ? ' disabled' : '') + '>' + esc(tr(label)) + '</button>';
    return '<div class="page-steps">' + step(-1, 'page.prev', offset === 0)
      + esc(tr('page.range', { first: offset + 1, last: Math.min(offset + PAGE_ROWS, count), count }))
      + step(1, 'page.next', offset + PAGE_ROWS >= count) + '</div>';
  }
  const pageStart = (index, count) => PAGE_ROWS * Math.floor(Math.max(0, Math.min(index, count - 1)) / PAGE_ROWS);
  let digitalRows = [], digitalCur = -2, digitalNowBody = null, digitalNowLast = '', digitalText = null;
  function digitalTick(t) {
    if (!digitalNowBody) return;
    const ms = Math.floor(t * 1000 + 0.0005), i = lastAtOrBefore(digitalRows, ms);
    const h = digitalNowBody(ms);
    if (h !== digitalNowLast) { digitalNowLast = h; const b = $('digitalNow'); if (b) b.innerHTML = h; }
    if (i === digitalCur) return;
    digitalCur = i;
    const list = $('digitalList');
    list.querySelector('tr.cur')?.classList.remove('cur');
    list.querySelector('tr[data-i="' + i + '"]')?.classList.add('cur');
  }
  if (S.extras) {
    const ex = S.extras, timeline = VDRFuruno.digitalTimeline(ex.digital), fu = S.cls.furuno;
    const allRows = [], errors = ex.errors.filter(e => e.kind === 'sporadic');
    const configs = new Map(), emptyInputs = [];
    function namesAt(ms) {
      const config = fu.digital_configs.length ? VDRFuruno.digitalConfigAt(fu, ms) : emptyInputs;
      if (!configs.has(config)) configs.set(config, new Map(config.map(d => [d.id, d])));
      return configs.get(config);
    }
    for (const [id, seq] of timeline) seq.forEach((r, k) => allRows.push({
      id, time: r.time, from: k ? seq[k - 1].state : null, to: r.state, uncertain: !!r.uncertain
    }));
    allRows.sort((a, b) => a.time - b.time || a.id - b.id);
    const stateText = (id, state, ms, uncertain) => {
      if (state == null) return '—';
      const d = namesAt(ms).get(id);
      return ((state ? d?.on : d?.off) || tr('digital.state', { state })) + (uncertain ? ' (' + tr('digital.uncertain') + ')' : '');
    };
    const inputText = (id, ms) => {
      const d = namesAt(ms).get(id);
      return d ? [d.category, d.name].filter(Boolean).join('｜') : tr('digital.input', { id });
    };
    digitalText = r => [inputText(r.id, r.time), '', stateText(r.id, r.from, r.time) + ' → ', stateText(r.id, r.to, r.time, r.uncertain)];
    const sinceCell = ms => ms >= W0 + OFS * 1000 && ms < W1 + OFS * 1000
      ? '<button type="button" class="etime" data-t="' + ms + '">' + esc(fmtClock(ms / 1000).slice(0, 8)) + '</button>' : esc(fmtDT(ms).slice(0, 19));
    let lastIndex = -2, lastNames = null, lastLanguage = '', offset = 0, changed = 0;
    digitalNowBody = ms => {
      const index = lastAtOrBefore(allRows, ms), names = namesAt(ms), language = VDRI18n.getLocale();
      if (index === lastIndex && names === lastNames && language === lastLanguage && digitalNowLast) return digitalNowLast;
      lastIndex = index; lastNames = names; lastLanguage = language;
      return [...timeline].map(([id, seq]) => {
        const r = seq[lastAtOrBefore(seq, ms)];
        return '<tr data-id="' + id + '"><td>' + esc(inputText(id, ms)) + '</td><td>' + (r ? '<b>' + esc(stateText(id, r.state, ms, r.uncertain)) + '</b>' : '—') + '</td><td>' + (r ? sinceCell(r.time) : '') + '</td></tr>';
      }).join('');
    };
    function digitalHTML() {
      digitalCur = -2;
      digitalNowLast = digitalNowBody(Math.floor(tNow() * 1000 + 0.0005));
      const changes = fu.digital_configs.length - 1;
      return (changes > 0 ? '<p class="warn">' + esc(tr('digital.configChanges', { count: changes })) + '</p>' : '')
        + (timeline.size ? '<h3>' + esc(tr('digital.now')) + '</h3><table class="streams digital now"><thead><tr><th>' + [tr('digital.col.input'), tr('digital.col.state'), tr('digital.col.since')].map(esc).join('</th><th>')
          + '</th></tr></thead><tbody id="digitalNow">' + digitalNowLast + '</tbody></table><h3>' + esc(tr('digital.changes')) + '</h3>' : '')
        + '<p class="note">' + esc(tr(timeline.size ? 'digital.summary' : 'digital.noRecords', { inputs: timeline.size, changed, changes: digitalRows.length })) + '</p>'
        + (errors.length ? '<p class="warn">' + esc(tr('digital.unreadable', { count: errors.length, message: errorText(errors[0].error) })) + '</p>' : '')
        + pageControls(offset, digitalRows.length)
        + (digitalRows.length ? '<table class="streams digital changes"><thead><tr><th>' + [tr('digital.col.time'), tr('digital.col.input'), tr('digital.col.change')].map(esc).join('</th><th>') + '</th></tr></thead><tbody>'
          + digitalRows.slice(offset, offset + PAGE_ROWS).map((r, i) => {
            const [label, , from, to] = digitalText(r);
            return '<tr data-i="' + (i + offset) + '"><td>' + sinceCell(r.time) + '</td><td>' + esc(label)
              + '</td><td>' + esc(from) + '<b>' + esc(to) + '</b></td></tr>';
          }).join('') + '</tbody></table>' : '')
        + infoNote(tr('digital.note'));
    }
    S.refreshDigitalWindow = (start, end) => {
      digitalNowLast = ''; // A clock change can invalidate a jump even if the state is unchanged.
      // The window end is included, as for the event sequence and the JRC event log.
      digitalRows = allRows.filter(r => r.time >= start && r.time <= end);
      S.digitalMarks = digitalRows.map(r => r.time);
      changed = new Set(digitalRows.map(r => r.id)).size;
      offset = 0;
      html('digitalCount', () => { $('digitalCount').title = tr('digital.count', { count: digitalRows.length }); return esc(String(digitalRows.length)); });
      html('digitalList', digitalHTML);
    };
    S.refreshDigitalWindow(W0, W1);
    $('digitalList').onclick = e => {
      const step = e.target.closest('[data-step]');
      if (step) {
        offset = pageStart(offset + +step.dataset.step * PAGE_ROWS, digitalRows.length);
        html('digitalList', digitalHTML); digitalTick(tNow()); return;
      }
      const b = e.target.closest('[data-t]');
      if (b) seekReport(+b.dataset.t);
    };
    $('digitalDetails').hidden = false;
  }

  // ---- 操船資料（舵、車鐘、推進器、轉向率、風、水深）：各儀器送給 VDR 的數值，依 IEC 61162-1 解讀，不是本工具計算 ----
  // 顯示播放位置當下或之前最近的一筆；超過一段時間沒有新資料就註明幾秒前。
  for (const id of ['conningList', 'eventList', 'eventCount']) { htmlBindings.delete(id); $(id).textContent = ''; }
  const CV = S.conning?.values || {}, CODES = {
    lever: ['00', '01', '02', '03', '04', '05', '11', '12', '13', '14', '15'], sub: ['20', '30', '40'], loc: ['B', 'P', 'S', 'C', 'E', 'W'],
    mode: ['M', 'S', 'H', 'T', 'R'], unit: ['M', 'N', 'K', 'S'] };
  const coded = (group, code) => code === '' || code == null ? '' : CODES[group].includes(code) ? tr('conn.' + group + '.' + (/^\d/.test(code) ? 'c' : '') + code) : code;
  const lastT = (list, ms) => { let lo = 0, hi = list.length - 1, k = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].t <= ms) { k = m; lo = m + 1; } else hi = m - 1; } return k; };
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
  const agedValue = (value, report, ms, limit = 10) => {
    const seconds = report && Math.round((ms - report.t) / 1000);
    return seconds > limit ? value + ' ' + tr('conn.age', { seconds }) : value;
  };
  const side = (v, unit) => v == null ? '—' : v === 0 ? '0.0' + unit : tr(v < 0 ? 'conn.portSide' : 'conn.stbdSide', { value: Math.abs(v).toFixed(1) + unit });
  const at = (value, place) => place ? tr('conn.at', { value, place }) : value;
  const deg3 = (v) => String(Math.round(v) % 360).padStart(3, '0') + '°';
  const conningRows = [];
  const conningRow = (key, label, value) => conningRows.push({ key, label, value });
  if (CV.rudder?.length) conningRow('rudder', () => tr('conn.row.rudder'), (ms) => { const x = latest(CV.rudder, ms);
    return x && [x, x.stbd != null && x.portSide != null ? tr('conn.twoRudders', { stbd: side(x.stbd, '°'), port: side(x.portSide, '°') }) : side(x.stbd ?? x.portSide, '°')]; });
  if (CV.order?.length) conningRow('order', () => tr('conn.row.order'), (ms) => { const x = latest(CV.order, ms);
    return x && [x, at(x.stbd != null && x.portSide != null ? tr('conn.twoRudders', { stbd: side(x.stbd, '°'), port: side(x.portSide, '°') }) : side(x.stbd ?? x.portSide, '°'), coded('loc', x.loc))]; });
  if (CV.steer?.length) conningRow('steer', () => tr('conn.row.steer'), (ms) => { const x = latest(CV.steer, ms);
    return x && [x, [coded('mode', x.mode), x.heading != null && /^[SH]$/.test(x.mode) ? tr('conn.setHeading', { value: x.heading.toFixed(1) + '°' }) : '',
      x.track != null && x.mode === 'T' ? tr('conn.setTrack', { value: x.track.toFixed(1) + '°' }) : ''].filter(Boolean).join(' · '), 120]; });
  const lever = (x) => x ? at([coded('lever', x.lever), coded('sub', x.sub)].filter(Boolean).join(tr('conn.sep')) || '—', coded('loc', x.loc)) : '—';
  // 車鐘：每個來源、每部主機各一列。雙軸船常是兩個來源各自報「主機 0」，不能合在一起。
  const telegraphKey = x => x.port + '|' + x.engine;
  const telegrams = byInstrument(CV.telegraph, telegraphKey);
  const telegraphs = [...telegrams.values()].map(rows => rows[0])
    .sort((a, b) => String(a.port).localeCompare(String(b.port), 'en', { numeric: true }) || a.engine - b.engine);
  const manyPorts = new Set(telegraphs.map((x) => x.port)).size > 1;
  for (const k of telegraphs) {
    const signals = byInstrument(telegrams.get(telegraphKey(k)), x => x.order);
    const which = () => [manyPorts ? k.port : '', k.engine || telegraphs.length > 1 && !manyPorts ? tr('conn.engine', { number: k.engine }) : ''].filter(Boolean).join(tr('conn.sep'));
    conningRow('telegraph' + k.port + '|' + k.engine, () => which() ? tr('conn.row.telegraphOf', { which: which() }) : tr('conn.row.telegraph'), (ms) => {
      const o = latest(signals.get('O'), ms), a = latest(signals.get('A'), ms);
      if (!o && !a) return null;
      return [o && a ? (o.t > a.t ? o : a) : o || a, tr('conn.orderAnswer', {
        order: agedValue(lever(o), o, ms, 120), answer: agedValue(lever(a), a, ms, 120)
      }), Infinity, { order: o, answer: a }]; });
  }
  const thrust = (x) => x ? [x.pitch != null ? tr('conn.pitch', { value: x.pitch.toFixed(1) + (x.pitchUnit === 'D' ? '°' : '%') }) : '',
    x.rpm != null ? tr('conn.rpm', { value: x.rpmUnit === 'P' ? x.rpm.toFixed(0) + '%' : x.rpm.toFixed(0) + ' rpm' }) : '',
    x.az != null ? tr('conn.azimuth', { value: deg3(x.az) }) : ''].filter(Boolean).join(' ') || '—' : '—';
  const thrusters = byInstrument(CV.thruster, x => x.n);
  for (const n of [...thrusters.keys()].sort((a, b) => a - b)) {
    const signals = byInstrument(thrusters.get(n), x => x.kind);
    conningRow('thruster' + n, () => tr('conn.row.thruster', { number: n }), (ms) => {
      const o = latest(signals.get('order'), ms), r = latest(signals.get('response'), ms);
      if (!o && !r) return null;
      return [o && r ? (o.t > r.t ? o : r) : o || r, tr('conn.orderAnswer', {
        order: agedValue(at(thrust(o), o && coded('loc', o.loc)), o, ms), answer: agedValue(thrust(r), r, ms)
      }), Infinity]; });
  }
  // 轉速（RPM）與推進遙控指令（PRC）：每個來源、每部主機或軸各一列；只有一列且編號 0 時不另註編號。
  const groups = (index, id) => [...index.values()].map(rows => rows[0])
    .sort((a, b) => String(a.port).localeCompare(String(b.port), 'en', { numeric: true }) || id(a).localeCompare(id(b), 'en', { numeric: true }));
  const rpmId = x => x.port + '|' + x.source + '|' + x.n, rpmIndex = byInstrument(CV.rpm, rpmId);
  const rpmKeys = groups(rpmIndex, rpmId), rpmPorts = new Set(rpmKeys.map((x) => x.port)).size > 1;
  for (const k of rpmKeys) {
    const reports = rpmIndex.get(rpmId(k)), label = () => tr('conn.row.rpm' + k.source);
    const numbered = k.n || rpmKeys.some(y => y !== k && y.port === k.port && y.source === k.source);
    const which = () => [rpmPorts ? k.port : '', numbered ? tr(k.source === 'S' ? 'conn.shaft' : 'conn.engine', { number: k.n }) : ''].filter(Boolean).join(tr('conn.sep'));
    conningRow('rpm' + k.port + '|' + k.source + '|' + k.n, () => which() ? tr('conn.of', { label: label(), which: which() }) : label(), (ms) => {
      const x = latest(reports, ms);
      return x && [x, [x.rpm != null ? x.rpm.toFixed(1) + ' rpm' : '', x.pitch != null ? tr('conn.pitch', { value: x.pitch.toFixed(1) + '%' }) : ''].filter(Boolean).join(' ')]; });
  }
  const prcId = x => x.port + '|' + x.n, prcIndex = byInstrument(CV.prc, prcId);
  const prcKeys = groups(prcIndex, prcId), prcPorts = new Set(prcKeys.map((x) => x.port)).size > 1;
  for (const k of prcKeys) {
    const reports = prcIndex.get(prcId(k)), numbered = k.n || prcKeys.some(y => y !== k && y.port === k.port);
    const which = () => [prcPorts ? k.port : '', numbered ? tr('conn.engine', { number: k.n }) : ''].filter(Boolean).join(tr('conn.sep'));
    conningRow('prc' + k.port + '|' + k.n, () => which() ? tr('conn.of', { label: tr('conn.row.prc'), which: which() }) : tr('conn.row.prc'), (ms) => {
      const x = latest(reports, ms);
      return x && [x, at([x.lever != null ? tr('conn.lever', { value: x.lever.toFixed(0) + '%' }) : '',
        x.rpm != null ? tr('conn.rpm', { value: x.rpmUnit === 'P' ? x.rpm.toFixed(0) + '%' : x.rpm.toFixed(1) + ' rpm' }) : '',
        x.pitch != null ? tr('conn.pitch', { value: x.pitch.toFixed(1) + (x.pitchUnit === 'D' ? '°' : '%') }) : ''].filter(Boolean).join(' ') || '—', coded('loc', x.loc))]; });
  }
  if (CV.rot?.length) conningRow('rot', () => tr('conn.row.rot'), (ms) => { const x = latest(CV.rot, ms); return x && [x, side(x.rot, tr('conn.perMinute'))]; });
  const windIndex = byInstrument(CV.wind, x => x.ref);
  const windRefs = ['R', 'T', 'N'].filter(ref => windIndex.has(ref));
  if (windRefs.length) conningRow('wind', () => tr('conn.row.wind'), (ms) => {
    const xs = windRefs.map(ref => latest(windIndex.get(ref), ms)).filter(Boolean);
    if (!xs.length) return null;
    return [xs.reduce((a, b) => (a.t > b.t ? a : b)), xs.map((x) => agedValue(tr('conn.wind.' + x.ref,
      { angle: deg3(x.angle), speed: x.speed.toFixed(1) + ' ' + coded('unit', x.unit) }), x, ms)).join(' · '), Infinity]; });
  // 水深依基準分開：換能器下（DPT、DBT）、龍骨下（DBK）、水面下（DBS），有幾種列幾種，各自註明多久前。
  const depthIndex = new Map(['T', 'K', 'S'].map(ref => [ref, (CV.depth || []).filter(x => x.ref === ref)]).filter(([, l]) => l.length));
  if (depthIndex.size) conningRow('depth', () => tr('conn.row.depth'), (ms) => {
    const xs = [...depthIndex.values()].map(l => latest(l, ms)).filter(Boolean);
    if (!xs.length) return null;
    return [xs.reduce((a, b) => (a.t > b.t ? a : b)), xs.map((x) => agedValue(tr('conn.depth.' + x.ref, { value: x.m.toFixed(1) }), x, ms)).join(' · '), Infinity]; });
  // 最近一筆的數值與「幾秒前」（超過該列的期限才註明）；沒有資料回 null。
  const conningValue = (row, ms) => {
    const v = row.value(ms);
    if (!v) return null;
    const age = Math.round((ms - v[0].t) / 1000);
    return { report: v[3] || v[0], text: v[1], age: age > (v[2] || 10) ? tr('conn.age', { seconds: age }) : '' };
  };
  function conningHTML(ms) {
    return conningRows.map((row) => {
      const v = conningValue(row, ms);
      return '<div class="k">' + esc(row.label()) + '</div><div>' + (v ? esc(v.text) + (v.age ? ' <span class="note">' + esc(v.age) + '</span>' : '') : '—') + '</div>';
    }).join('');
  }
  let conningLast = '';
  function conningTick(t) {
    if (!conningRows.length) return;
    const h = conningHTML(queryMs(t));
    if (h !== conningLast) { conningLast = h; html('conningList', () => conningHTML(queryMs(tNow()))); }
  }
  $('conningDetails').hidden = !conningRows.length;

  // ---- 原始句子：每個來源顯示播放位置當下或之前最近的一句，照 VDR 收到的原文，不解讀；點 ▸ 展開前 10 句與後 5 句 ----
  // 篩選不分大小寫、比對整句原文；有篩選時每個來源只看符合的句子。面板收起時不更新。
  const rawAll = S.raw || [], rawOpen = new Set(), rawConf = new Map((S.streams?.config?.nmea || []).map((c) => [c.key, c]));
  let rawView = rawAll, rawLast = '', rawTimer = 0;
  const rawKey = (p) => p == null ? '' : typeof p + ':' + p;
  const rawCount = g => (g.order || g.t).length;
  const rawIndex = (g, k) => g.order ? g.order[k] : k;
  function atOrBefore(g, ms) {
    let lo = 0, hi = rawCount(g);
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (g.t[rawIndex(g, mid)] <= ms) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }
  // Source groups are immutable after loading. Refining a literal search
  // only needs the previous hits, in their original order. Keep offsets
  // instead of copying millions of timestamps and sentence references.
  const rawAscii = new WeakMap(), nonAscii = /[^\x00-\x7f]/;
  let rawQuery = '', rawRevision = 0;
  async function searchRaw(revision) {
    const q = $('rawFilter').value.trim().toUpperCase();
    const groups = q.includes(rawQuery) ? rawView : rawAll;
    let result = rawAll;
    if (q && q !== rawQuery) {
      result = [];
      // Ignore-case matching agrees with uppercase substring matching for
      // ASCII. Keep the original operation for Unicode (e.g. ß -> SS).
      const literal = q.length <= 128 && !nonAscii.test(q) && RegExp.escape ? new RegExp(RegExp.escape(q), 'i') : null;
      let due = performance.now() + 8;
      for (const g of groups) {
        const size = rawCount(g), matches = new Uint32Array(size);
        const known = rawAscii.get(g.s), check = literal && known === undefined && !g.order;
        let ascii = check || known, count = 0;
        for (let k = 0; k < size; k++) {
          const j = rawIndex(g, k), s = g.s[j];
          if (check && ascii && nonAscii.test(s)) ascii = false;
          if (literal && ascii ? literal.test(s) : s.toUpperCase().includes(q)) matches[count++] = j;
          if (!(k & 4095) && performance.now() >= due) {
            await VDRProject.yieldTask();
            if (revision !== rawRevision) return;
            due = performance.now() + 8;
          }
        }
        if (check) rawAscii.set(g.s, ascii);
        if (count) result.push(count === size ? g : { port: g.port, s: g.s, t: g.t, order: matches.subarray(0, count) });
      }
    } else if (q) result = rawView;
    rawView = result; rawQuery = q;
    rawLast = ''; rawTick(tNow());
  }
  const clockMs = (ms) => fmtClock(Math.floor(ms / 1000)).slice(0, 8) + '.' + String(Math.floor(((ms % 1000) + 1000) % 1000)).padStart(3, '0');
  const timeLink = (ms, label) => ms >= reviewStart() && ms < reviewEnd()
    ? '<button type="button" class="etime" data-t="' + ms + '">' + esc(label) + '</button>'
    : esc(fmtDT(ms));
  const rawLine = (g, j) => timeLink(g.t[j], clockMs(g.t[j]));
  function rawBody(ms) {
    if (!rawView.length) return '<tr><td colspan="3" class="note">' + esc(tr('raw.noMatch', { filter: $('rawFilter').value.trim() })) + '</td></tr>';
    return rawView.map((g) => {
      const k = rawKey(g.port), pos = atOrBefore(g, ms), open = rawOpen.has(k), c = rawConf.get(String(g.port));
      const i = pos < 0 ? -1 : rawIndex(g, pos), age = i >= 0 ? Math.round((ms - g.t[i]) / 1000) : 0;
      let h = '<tr data-k="' + esc(k) + '"><td><button type="button" class="rawtoggle" aria-expanded="' + open + '" title="' + esc(tr(open ? 'raw.collapse' : 'raw.expand')) + '">' + (open ? '▾' : '▸') + '</button> ' + esc(sourceLabel(g.port))
        + (c ? '<div class="note">' + esc(confText(c)) + '</div>' : '') + '</td><td>'
        + (i >= 0 ? rawLine(g, i) + (age > 10 ? '<div class="note">' + esc(tr('conn.age', { seconds: age })) + '</div>' : '') : '—') + '</td><td class="raw">' + (i >= 0 ? esc(g.s[i]) : '—') + '</td></tr>';
      if (open) {
        const items = [];
        for (let p = Math.max(0, pos - 10); p < Math.min(rawCount(g), pos + 6); p++) {
          const j = rawIndex(g, p);
          items.push('<li' + (j === i ? ' class="cur"' : '') + '>' + rawLine(g, j) + ' <span class="raw">' + esc(g.s[j]) + '</span></li>');
        }
        h += '<tr class="rawctx"><td></td><td colspan="2"><ul>' + items.join('') + '</ul></td></tr>';
      }
      return h;
    }).join('');
  }
  function rawTick(t) {
    if (!rawAll.length || !$('rawDetails').open) return;
    const h = rawBody(queryMs(t));
    if (h !== rawLast) { rawLast = h; const b = $('rawBody'); if (b) b.innerHTML = h; }
  }
  $('rawFilter').value = '';
  if (rawAll.length) {
    html('rawCount', () => { $('rawCount').title = tr('raw.count', { count: rawAll.length }); return esc(String(rawAll.length)); });
    html('rawList', () => { rawLast = rawBody(queryMs(tNow()));
      return '<table class="streams rawtable"><thead><tr><th>' + [tr('raw.col.source'), tr('digital.col.time'), tr('raw.col.sentence')].map(esc).join('</th><th>') + '</th></tr></thead><tbody id="rawBody">' + rawLast + '</tbody></table>'
        + infoNote(tr('raw.note')); });
    $('rawList').onclick = (e) => {
      const toggle = e.target.closest('.rawtoggle');
      if (toggle) { const k = toggle.closest('tr').dataset.k; if (!rawOpen.delete(k)) rawOpen.add(k); rawLast = ''; rawTick(tNow()); return; }
      const b = e.target.closest('[data-t]'); if (b) seekReport(+b.dataset.t);
    };
    $('rawFilter').oninput = () => {
      clearTimeout(rawTimer);
      const revision = ++rawRevision;
      rawTimer = setTimeout(() => searchRaw(revision), 200);
    };
    $('rawDetails').ontoggle = () => { rawLast = ''; rawTick(tNow()); };
  }
  $('rawDetails').hidden = !rawAll.length;

  // ---- 警報與事件：車鐘與操舵模式的變化、各設備的警報（ALR、ALF、ALA、FIR、WAT）、一般事件（EVE）、FURUNO VDR 自身警報 ----
  // 只列載入時段內的變化；點時間跳過去。
  const vdrAlarms = [], vdrPrev = new Map();
  for (const a of [...(S.extras?.alarms || [])].sort((x, y) => x.t - y.t)) {
    const key = a.id + ',' + a.instance;
    vdrAlarms.push({ ...a, kind: 'vdr', port: null, talker: '', prev: vdrPrev.get(key) || null });
    vdrPrev.set(key, { state: a.state });
  }
  const rawEvents = [...(S.conning?.rawEvents || []), ...vdrAlarms].sort((a, b) => a.t - b.t);
  let eventRows = [], jrcRows = [];
  // ---- JCY-1900 VDR 事件紀錄（event.evt）：代碼沒有公開，意義依同一份錄音比對推定（見 vdr.js jrcEventMeaning），對不上的只列代碼。
  // 載入開始時仍在發生的列在開始時間；VDR 開機時會把沒接的輸入與畫面也記成中斷，所以只列設定中啟用的輸入、有錄到的畫面與麥克風。
  const jrcLog = S.jrcEvents, jrcConf = S.jrcConfig, clockSet = Date.UTC(2001, 0, 1);
  const hex = (v, n) => v.toString(16).toUpperCase().padStart(n, '0');
  const jrcCode = (r) => tr('jrclog.code', { code: r.cat + '-' + hex(r.code, 2) + '-' + hex(r.param, r.param > 0xffff ? 8 : 4) });
  const named = (name) => name ? tr('jrclog.name', { name }) : '';
  const micName = (n) => {
    const ch = Object.keys(S.cls.audio).find((c) => c[0] === 'A' && chInputs(c).includes(n)) || '', x = jrcConf?.inputs?.['M' + n];
    return 'MIC ' + n + named([ch, x && x.enabled !== false ? [x.location, x.comment].filter(Boolean).join(' ') : ''].filter(Boolean).join('・'));
  };
  const inputConf = (n) => (S.streams?.config?.nmea || []).find((c) => c.port === n) || null;
  // The event captions and stream list use the first frame in input order,
  // independent of the time/receive sort chosen in the screen viewer.
  const screenFrameInfo = new Map();
  for (const f of S.screens?.frames || []) {
    const info = screenFrameInfo.get(f.member);
    if (info) info.count++;
    else screenFrameInfo.set(f.member, { first: f, count: 1 });
  }
  const screenFrame = unit => screenFrameInfo.get(unit)?.first || null;
  const jrcSubject = (m) => m.kind === 'micTest' ? tr('jrclog.micTest', { mic: micName(m.number) })
    : m.kind === 'screen' ? tr('jrclog.screen', { unit: m.unit, name: named(screenFrame(m.unit) ? screenLabel(screenFrame(m.unit)) : '') })
    : m.kind === 'alert' ? (m.subject === 'mic' ? tr('jrclog.alert.mic', { mic: micName(m.number) })
      : m.subject === 'input' ? tr('jrclog.alert.input', { number: m.number, name: named(inputConf(m.number) ? confText(inputConf(m.number)) : '') })
      : tr('jrclog.alert.' + m.subject))
    : m.kind === 'info' ? tr('jrclog.info.other')
    : m.kind === 'power' ? tr('jrclog.power')
    : tr('jrclog.unknown');
  const jrcState = (st) => st ? tr('jrclog.state.' + st) : '—';
  const openShown = (o) => {
    if (o.kind === 'micTest' || (o.kind === 'alert' && o.subject === 'mic')) return jrcConf?.inputs ? !!jrcConf.inputs['M' + o.number] && jrcConf.inputs['M' + o.number].enabled !== false : o.since >= clockSet;
    if (o.kind === 'alert' && o.subject === 'input') return jrcConf ? !!inputConf(o.number) && !inputConf(o.number).off : o.since >= clockSet;
    if (o.kind === 'screen') return S.screens ? !!screenFrame(o.unit) : o.since >= clockSet;
    return o.kind === 'alert' && o.subject !== 'other' && o.since >= clockSet;
  };
  // 開機那串紀錄（vdr.js 標 boot）多半是狀態重整：只留有變化、且屬於載入開始時也會列出的輸入、畫面與麥克風的；其餘收合，筆數記在啟動那列。
  const OPEN_STATES = new Set(['raised', 'stopped', 'fail']);
  const bootHidden = (r) => r.boot != null && (r.kind === 'unknown' || r.state === r.prev || (!OPEN_STATES.has(r.state) && !OPEN_STATES.has(r.prev)) || !openShown({ ...r, since: r.t }));
  const bootCount = new Map();
  const powerOn = (r) => {
    const off = r.prev === 'off' && r.prevSince >= clockSet && r.t >= r.prevSince ? (r.t - r.prevSince) / 60000 : null;
    return [jrcState('on'), off == null ? (r.prev === 'on' ? tr('jrclog.noStop') : '') : off < 120 ? tr('jrclog.offForMin', { minutes: Math.round(off) }) : tr('jrclog.offForHours', { hours: (off / 60).toFixed(1) }),
      bootCount.get(r.t) ? tr('jrclog.bootHidden', { count: bootCount.get(r.t) }) : ''].filter(Boolean).join('');
  };
  // ---- JCY-1900 資料檢查（test/…/OP_….dat）：總表 1＝全部良好、3＝有未判定項目（手冊 4.6 的黃色；實例只在有項目沒判定時出現），其他照原數字；各項 1＝良好。
  const CHECK_RESULT = { 0: 'none', 1: 'good', 3: 'partial' };
  const isOldEvent = (e) => e.error?.i18nKey === 'core.vdr.eventOld';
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
    S.eventMarks = eventRows.map(e => e.t);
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
      jrcRows.push({ t: r.t, origin: 'jrcLog', source: r.file, cells: () => [jrcSubject(r), jrcCode(r), (r.key ? jrcState(r.prev) : '—') + ' → ',
        r.kind === 'power' && r.state === 'on' ? powerOn(r) : r.key ? jrcState(r.state) : '—'] });
    }
  }
  refreshEventWindow();
  // ---- VDR 機型與軟體版本：JCY-1900 設定檔的各單元軟體日期、JRC 設備自己送出的 $PJRCL 版本句（序號不取）、FURUNO 第一個區塊的版本檔。
  const versionLines = () => {
    const conf = S.streams?.config, out = [];
    if (S.cls.furuno) { if (conf?.versions?.length) out.push(tr('streams.furunoVersions', { list: conf.versions.map((v) => v.name + ' ' + v.value).join(tr('conn.sep')) })); return out; }
    if (S.jrcConfig) out.push(S.jrcConfig.software?.length ? tr('streams.jrcSoftware', { model: S.jrcConfig.model, list: S.jrcConfig.software.map((s) => s.unit + ' ' + new Date(s.date).toISOString().slice(0, 10)).join(tr('conn.sep')) })
      : tr('streams.vdrModel', { model: S.jrcConfig.model }));
    for (const v of S.streams?.versions || []) out.push(tr('streams.versionSentence', { source: sourceLabel(v.port), name: named(v.port != null && inputConf(v.port) ? confText(inputConf(v.port)) : ''), model: v.model, versions: v.versions.join('／') }));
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
  const pick = (prefix, code, known) => code === '' ? '—' : known.includes(code) ? tr(prefix + code) : code;
  const pair = (a, b) => [a, b].filter((x) => x && x !== '—').join(tr('conn.sep')) || '—';
  const sourceOf = (e) => [e.talker, e.port != null ? '(' + e.port + ')' : ''].filter(Boolean).join(' ');
  const STATE = {
    alr: (s) => pair(pick('event.alr.', s.cond, ['A', 'V']), pick('event.ack.', s.ack, ['A', 'V'])),
    alf: (s) => pick('event.alf.', s.state, ['V', 'S', 'A', 'O', 'U', 'N']),
    ala: (s) => pair(pick('event.ala.', s.cond, ['N', 'H', 'J', 'L', 'K', 'X']), pick('event.ack.', s.ack, ['A', 'V'])),
    fir: (s) => pair(pick('event.fir.', s.cond, ['A', 'V', 'X']), pick('event.ack.', s.ack, ['A', 'V'])),
    wat: (s) => pair(s.cond && tr('event.code', { code: s.cond }), s.ack && tr('event.code', { code: s.ack })),
    dor: (s) => pair(pick('event.dor.', s.cond, ['O', 'C', 'S', 'F', 'X']), s.ack === '' ? '' : pick('event.dorSwitch.', s.ack, ['O', 'C'])),
    alc: (s) => s.list.length ? s.list.join(tr('conn.sep')) : tr('event.alcNone'),
    steer: (s) => coded('mode', s.mode) || '—',
    etl: (s) => [coded('lever', s.lever), coded('sub', s.sub)].filter(Boolean).join(tr('conn.sep')) || '—',
    vdr: (s) => s.state || '—' };
  function eventCells(e, zone = TZ) {
    const join = (...xs) => xs.filter(Boolean).join(' ');
    if (e.kind === 'eve' || e.kind === 'txt') return [tr('event.kind.' + e.kind) + ' ' + sourceOf(e), join(e.tag, e.text), e.count > 1 ? tr('event.repeated', { count: e.count, until: fmtDTAt(e.last, zone) }) : ''];
    let item, content;
    if (e.kind === 'etl') { item = tr('conn.row.telegraph') + ' ' + sourceOf(e); content = [tr(e.order === 'O' ? 'event.order' : 'event.answer'), coded('loc', e.loc), e.engine ? tr('conn.engine', { number: e.engine }) : ''].filter(Boolean).join(tr('conn.sep')); }
    else if (e.kind === 'steer') { item = tr('conn.row.steer'); content = sourceOf(e); }
    else if (e.kind === 'vdr') { item = tr('event.kind.vdr'); content = join(e.split ? e.category + '｜' + e.text : e.text, e.priority && '[' + e.priority + ']'); }
    else if (e.kind === 'alf') { item = tr('event.kind.alert') + ' ' + sourceOf(e); content = join(e.text, '[' + pair(pick('event.priority.', e.priority, ['E', 'A', 'W', 'C']), e.category && tr('event.category', { category: e.category })) + ']', e.more && '— ' + e.more); }
    else if (e.kind === 'ala') { item = tr('event.kind.alert') + ' ' + sourceOf(e); content = join(e.system + e.sub, e.instance, e.alarm, e.text); }
    else if (e.kind === 'alc') { item = tr('event.kind.alc') + ' ' + sourceOf(e); content = tr('event.alcFormat'); }
    else if (e.kind === 'fir' || e.kind === 'wat' || e.kind === 'dor') { item = tr('event.kind.' + e.kind) + ' ' + sourceOf(e); content = join(e.where, e.text); }
    else { item = tr('event.kind.alert') + ' ' + sourceOf(e); content = join(e.id, e.text); }
    const to = STATE[e.kind] ? STATE[e.kind](e) : '—';
    return [item, content || '—', (e.prev ? STATE[e.kind](e.prev) : '—') + ' → ', to];
  }
  // ---- 事件序列：上面的警報與事件，加上聽寫句子、數位輸入變化與事件筆記，依時間排成一張表 ----
  // 只有聽寫句子和錨定錄音的筆記套用校正。儀器、外部觀測及原廠紀錄保持原時間。
  const SEQ_GROUPS = ['cue', 'conn', 'alert', 'vdrlog', 'door', 'text', 'digital', 'note'];
  let seqOffset = 0;
  const seqGroup = (kind) => kind === 'etl' || kind === 'steer' ? 'conn' : kind === 'dor' ? 'door' : kind === 'eve' || kind === 'txt' ? 'text' : 'alert';
  const CUE_STATUS = ['unreviewed', 'reviewed', 'partial', 'unclear'];
  const seqOff = new Set((() => { try { return JSON.parse(localStorage.getItem('vdrreview:seqOff') || '[]'); } catch (e) { return []; } })().filter((g) => SEQ_GROUPS.includes(g)));
  let seqRows = [], seqShown = [], seqCur = -2, seqTimer = 0, seqUser = 0, seqAuto = 0;
  // Recorder and digital records only change on a new review window.
  // Their cells remain live so a language change still translates them.
  let recordingRows;
  function buildSeq() {
    if (!recordingRows || recordingRows.events !== eventRows || recordingRows.jrc !== jrcRows ||
        recordingRows.digital !== digitalRows || recordingRows.digitalText !== digitalText) {
      const rows = eventRows.map(e => {
        const alarm = e.kind === 'vdr';
        const source = alarm ? ['FURUNO', e.id, e.instance].filter(Boolean).join(' ')
          : sourceOf({ talker: (e.talker || '') + (e.kind === 'steer' ? 'HTD' : e.kind.toUpperCase()), port: e.port });
        return { t: e.t, group: seqGroup(e.kind), origin: alarm ? 'furunoAlarm' : 'nmea', source, cells: zone => eventCells(e, zone) };
      });
      for (const r of jrcRows) rows.push({ ...r, group: 'vdrlog' });
      if (digitalText) for (const r of digitalRows) rows.push({ t: r.time, group: 'digital', origin: 'digital',
        source: 'Digital ' + r.id, cells: () => digitalText(r) });
      recordingRows = { events: eventRows, jrc: jrcRows, digital: digitalRows, digitalText,
        rows: rows.filter(r => Number.isFinite(r.t)).sort((a, b) => a.t - b.t) };
    }
    const rows = [];
    const cues = editor?.state() || {};
    for (const ch of Object.keys(cues).sort()) for (const c of cues[ch] || []) {
      if (!c.text && !c.spk) continue;
      rows.push({ t: Math.round(W0 + (OFS + c.start) * 1000), recordingMs: Math.round(W0 + c.start * 1000),
        group: 'cue', origin: 'cue', source: ch, cells: () => [[ch, c.spk].filter(Boolean).join(' '), c.text || '', '', VDRI18n.t('review.' + (CUE_STATUS[c.st] || CUE_STATUS[0]))] });
    }
    for (const [, , label, note] of markers) rows.push({ t: Math.round(note.t), recordingMs: note.recordingMs,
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
  function filterSeq() {
    seqShown = seqOff.size ? seqRows.filter(r => !seqOff.has(r.group)) : seqRows;
  }
  function seqHTML() {
    seqCur = -2;
    const chips = SEQ_GROUPS.filter((g) => counts.get(g)).map((g) => '<label class="chip seqchip"><input type="checkbox" data-g="' + g + '"' + (seqOff.has(g) ? '' : ' checked') + '> '
      + esc(tr(g === 'cue' ? 'seq.group.transcript' : 'seq.group.' + g)) + ' <span class="note">' + counts.get(g) + '</span></label>').join('');
    seqOffset = pageStart(seqOffset, seqShown.length);
    const body = seqShown.slice(seqOffset, seqOffset + PAGE_ROWS).map((r, pos) => { const c = seqCells(r), i = pos + seqOffset;
      return '<tr data-i="' + i + '" class="g-' + r.group + '"><td title="' + esc(tr('seq.origin.' + r.origin) + ' · ' + new Date(r.t).toISOString()) + '">' + timeLink(r.t, clockMs(r.t)) + '</td><td>' + esc(tr(r.group === 'cue' ? 'seq.group.transcript' : 'seq.group.' + r.group))
        + '</td><td>' + esc(c[0]) + '</td><td>' + esc(c[1]) + '</td><td>' + (c[2] ? esc(c[2]) : '') + (c[3] ? '<b>' + esc(c[3]) + '</b>' : '') + '</td></tr>'; }).join('');
    return (S.extras?.alarmSkipped ? '<p class="warn">' + esc(tr('event.alarmSkipped', { count: S.extras.alarmSkipped })) + '</p>' : '')
      + '<div class="bar seqbar">' + chips + '<button type="button" id="seqCsv" class="chip ghost"' + (seqShown.length ? '' : ' disabled') + '>' + esc(tr('seq.csv')) + '</button></div>'
      + pageControls(seqOffset, seqShown.length)
      + (seqShown.length ? '<div class="seqwrap"><table class="streams digital events"><thead><tr><th>' + [tr('digital.col.time'), tr('seq.col.group'), tr('event.col.item'), tr('event.col.content'), tr('seq.col.change')].map(esc).join('</th><th>')
          + '</th></tr></thead><tbody>' + body + '</tbody></table></div>'
        : '<p class="note">' + esc(tr('seq.empty')) + '</p>')
      + '<details class="info"><summary>' + esc(VDRI18n.t('ui.noteToggle')) + '</summary><p class="note">'
      + esc(tr('seq.note')) + ' ' + esc(tr('event.note')) + (eventRows.some((e) => e.kind === 'vdr') ? ' ' + esc(tr('event.noteVdr')) : '') + (jrcRows.length ? ' ' + esc(tr('event.noteJrcLog')) : '') + '</p></details>';
  }
  function renderSeq() {
    clearTimeout(seqTimer);
    seqRows = buildSeq();
    counts.clear();
    for (const r of seqRows) counts.set(r.group, (counts.get(r.group) || 0) + 1);
    filterSeq();
    html('eventCount', () => { $('eventCount').title = tr('event.count', { count: seqRows.length }); return esc(String(seqRows.length)); });
    html('eventList', seqHTML); eventTick(tNow());
  }
  function queueSeq() { clearTimeout(seqTimer); seqTimer = setTimeout(renderSeq, 300); }
  // 播放時目前那一列標色，並在表內捲到看得到的位置；使用者剛自己捲過表就先不動。
  function eventTick(t) {
    if (!seqShown.length || !$('eventDetails').open) return;
    const i = lastT(seqShown, queryMs(t));
    if (i === seqCur && (i < 0 || (i >= seqOffset && i < seqOffset + PAGE_ROWS))) return;
    if (!au.paused && i >= 0 && (i < seqOffset || i >= seqOffset + PAGE_ROWS) && Date.now() - seqUser > 4000) {
      seqOffset = pageStart(i, seqShown.length);
      html('eventList', seqHTML);
    }
    seqCur = i;
    const list = $('eventList'), row = list.querySelector('tr[data-i="' + i + '"]'), wrap = list.querySelector('.seqwrap');
    list.querySelectorAll('tr.cur').forEach((x) => x.classList.remove('cur'));
    if (!row) return;
    row.classList.add('cur');
    if (wrap && Date.now() - seqUser > 4000 && (row.offsetTop < wrap.scrollTop + 30 || row.offsetTop + row.offsetHeight > wrap.scrollTop + wrap.clientHeight)) {
      seqAuto = Date.now(); wrap.scrollTop = Math.max(0, row.offsetTop - wrap.clientHeight / 3);
    }
  }
  function sequenceCsv(rows, defer = false) {
    // Only numeric offsets are emitted as signed numbers. All text, including
    // the correction basis and source names, must be safe to open in Excel.
    const q = v => {
      if (v === '' || v == null) return '""';
      let x = String(v);
      if (!Number.isFinite(v) && /^\s*[=+@-]/.test(x)) x = "'" + x;
      return '"' + (x.includes('"') ? x.replace(/"/g, '""') : x) + '"';
    };
    const line = values => values.map(q).join(',');
    const lines = [line([tr('seq.col.dateTime', { zone: (TZ >= 0 ? '+' : '') + TZ / 3600 }), tr('seq.col.group'),
      tr('event.col.item'), tr('event.col.content'), tr('seq.col.from'), tr('seq.col.to'), tr('seq.col.utc'),
      tr('seq.col.recordingUtc'), tr('seq.col.origin'), tr('seq.col.source'), tr('seq.col.offset'), tr('seq.col.basis')])];
    // Scope translated and CSV-quoted constants to this export. A later
    // file can use a different locale or clock correction.
    const groups = new Map(), origins = new Map();
    function label(cache, prefix, key) {
      let value = cache.get(key);
      if (value === undefined) { value = q(tr(prefix + key)); cache.set(key, value); }
      return value;
    }
    const correction = q(OFS) + ',' + q(OFS_BASIS);
    // Freeze editable cues and JRC boot summaries before yielding. Later
    // batches read only recording rows, with the captured time zone and
    // message locale. Keep invalid-date errors at the
    // original call site, before a bundle starts any audio work.
    const split = defer && rows.length >= 1024 && !rows.some(r =>
      Math.abs(r.t) > 8640000000000000 || (Number.isFinite(r.recordingMs) && Math.abs(r.recordingMs) > 8640000000000000));
    const fixed = split && rows.map(r => r.group === 'cue' || r.group === 'vdrlog' ? seqCells(r) : null);
    const zone = TZ;
    let time = NaN, utc, local;
    function append(from, end) {
      for (let i = from; i < end; i++) {
        const r = rows[i], c = (fixed && fixed[i]) || seqCells(r, zone), anchored = Number.isFinite(r.recordingMs);
        if (r.t !== time) {
          time = r.t; utc = new Date(time).toISOString(); local = q(split ? fmtDTAt(time, zone) : fmtDT(time));
        }
        const audio = !anchored ? '' : r.t === r.recordingMs ? utc : new Date(r.recordingMs).toISOString();
        lines.push([local, label(groups, 'seq.group.', r.group), q(c[0]), q(c[1]), q(c[2].replace(/\s*→\s*$/, '')), q(c[3]),
          q(utc), q(audio), label(origins, 'seq.origin.', r.origin), q(r.line ? tr('seq.noteLine', { line: r.line }) : r.source),
          anchored ? correction : '"",""'].join(','));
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
  function exportSeq() {
    const name = NAME + tr('seq.csvSuffix'), csv = sequenceCsv(seqShown, true);
    if (typeof csv === 'function') return csv(VDRProject.yieldTask, true).then(file => download(name, file));
    download(name, new Blob(['\uFEFF' + csv], { type: 'text/csv' }));
  }
  $('eventList').onclick = (e) => {
    if (e.target.closest('#seqCsv')) { clearTimeout(seqTimer); renderSeq(); exportSeq(); return; }
    const step = e.target.closest('[data-step]');
    if (step) {
      seqOffset = pageStart(seqOffset + +step.dataset.step * PAGE_ROWS, seqShown.length);
      seqUser = Date.now(); html('eventList', seqHTML); eventTick(tNow()); return;
    }
    const b = e.target.closest('[data-t]'); if (b) seekReport(+b.dataset.t);
  };
  $('eventList').onchange = (e) => {
    const g = e.target.dataset?.g; if (!g) return;
    seqOffset = 0; seqUser = Date.now();
    if (e.target.checked) seqOff.delete(g); else seqOff.add(g);
    filterSeq();
    try { localStorage.setItem('vdrreview:seqOff', JSON.stringify([...seqOff])); } catch (err) { /* ignore */ }
    html('eventList', seqHTML); eventTick(tNow());
  };
  $('eventList').addEventListener('scroll', (e) => { if (e.target.classList?.contains('seqwrap') && Date.now() - seqAuto > 300) seqUser = Date.now(); }, true);
  $('eventDetails').ontoggle = () => { seqCur = -2; eventTick(tNow()); };
  $('eventDetails').hidden = false;
  renderSeq();

  // ---- 當下船況（播放列下方）：船位、艏向、COG／SOG、STW、舵角、操舵模式、車鐘、轉速、作動中警報 ----
  // 僅使用當時已收到的儀器記錄，地圖內插不帶入船況或核聽表。
  // 作動中警報：依各設備最後一次送出的 ALR／ALF／ALA／FIR 狀態推算。
  const alertSteps = S.conning?.alerts || [];
  const hasStw = nav.series.some((o) => o.stw != null), shipConning = conningRows.filter((row) => /^(rudder|steer|telegraph|rpm)/.test(row.key));
  const dm = (v, pos, neg, width) => { let a = Math.abs(v), d = Math.floor(a), m = Math.round((a - d) * 60000) / 1000; if (m >= 60) { d++; m = 0; }
    return String(d).padStart(width, '0') + '°' + m.toFixed(3).padStart(6, '0') + '′' + (v < 0 ? neg : pos); };
  function shipItems(t, labels = true) {
    const ms = queryMs(t);
    const point = ownReports[lastT(ownReports, ms)];
    const p = point && ms - point.t <= 10000 ? point : null;
    const items = [['pos', labels && tr('now.position'), p ? dm(p.lat, 'N', 'S', 2) + ' ' + dm(p.lon, 'E', 'W', 3) : '—', p]];
    for (const k of ['hdg', 'cog', 'sog', ...(hasStw ? ['stw'] : [])]) {
      const r = VDR.navSampleAt(nav, k, ms);
      items.push([k, labels && k.toUpperCase(), r ? r.value.toFixed(1) + (k === 'hdg' || k === 'cog' ? '°' : ' kn') : '—', r]);
    }
    for (const row of shipConning) {
      const x = conningValue(row, ms);
      items.push([row.key, labels && row.label(), x ? [x.text, x.age].filter(Boolean).join(' ') : '—', x?.report]);
    }
    if (alertSteps.length) {
      const i = lastT(alertSteps, ms), a = i >= 0 ? alertSteps[i] : { n: 0, stale: 0 };
      items.push(['alerts', labels && tr('now.alerts'), String(a.n) + (a.stale ? tr('now.alertsStale', { count: a.stale, minutes: VDR.ALERT_STALE_MS / 60000 }) : '')]);
    }
    return items;
  }
  function reportInfo(report, t) {
    if (!report) return '';
    if ('answer' in report && !('t' in report)) return tr('conn.orderAnswer', {
      order: reportInfo(report.order, t) || '—', answer: reportInfo(report.answer, t) || '—'
    });
    const port = report.port != null ? sourceLabel(report.port) : '', tag = report.tag || report.talker;
    const source = port && tag ? port + ' ' + tag : port || tag;
    const details = reportStamp(report.t) + ' · ' + ((queryMs(t) - report.t) / 1000).toFixed(3) + ' s';
    return source ? source + ' · ' + details : details;
  }
  // Keep the native calendar and year format. Within one UTC day,
  // finish the stamp using only integral milliseconds (TimeClip).
  const reportPairs = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
  const reportFractions = Array.from({ length: 1000 }, (_, i) => '.' + String(i).padStart(3, '0') + 'Z');
  let stampDay, stampDate;
  function reportStamp(ms) {
    if (!Number.isFinite(ms) || Math.abs(ms) > 8640000000000000) return new Date(ms).toISOString();
    const whole = Math.trunc(ms);
    let time = whole % 86400000;
    if (time < 0) time += 86400000;
    if (stampDay !== whole - time) {
      stampDate = new Date(whole).toISOString().slice(0, -13);
      stampDay = whole - time;
    }
    return stampDate + reportPairs[Math.floor(time / 3600000)] + ':' + reportPairs[Math.floor(time / 60000) % 60] +
      ':' + reportPairs[Math.floor(time / 1000) % 60] + reportFractions[time % 1000];
  }
  let shipLast = '';
  function shipTick(t) {
    const h = shipItems(t).map(([key, label, value, report]) => key === 'alerts'
      ? '<button type="button" class="sn alerts' + (!value.startsWith('0') ? ' on' : '') + '" title="' + esc(tr('now.alertsHint', { minutes: VDR.ALERT_STALE_MS / 60000 })) + '"><span class="k">' + esc(label) + '</span> <b>' + esc(value) + '</b></button>'
      : '<span class="sn" data-k="' + esc(key) + '" title="' + esc(reportInfo(report, t)) + '"><span class="k">' + esc(label) + '</span> <b>' + esc(value) + '</b></span>').join('');
    if (h !== shipLast) { shipLast = h; $('shipNow').innerHTML = h; }
  }
  $('shipNow').onclick = (e) => {
    if (!e.target.closest('.alerts')) return;
    layout.reveal('eventDetails'); seqOff.delete('alert'); renderSeq();
  };


  function tick() {
    const t = tNow(), s = drawMap(t);
    navigationLabels(t, s);
    draw(t);
    radarTick(t); digitalTick(t); conningTick(t); eventTick(t); rawTick(t); shipTick(t);
  }
  let lastUpdate = 0;
  const updatePlayback = () => { lastUpdate = performance.now(); tick(); };
  au.addEventListener('timeupdate', updatePlayback); au.addEventListener('seeked', updatePlayback);
  setInterval(() => { if (!au.paused && performance.now() - lastUpdate >= 240) updatePlayback(); }, 250);
  $('ghost').onchange = () => { lastGhostKey = ''; tick(); };
  cv.addEventListener('click', (e) => { const b = cv.getBoundingClientRect(); const x = (e.clientX - b.left) / b.width * cv.width; au.currentTime = Math.max(0, Math.min(DUR, (x - Lp) / (Rp - Lp) * DUR)); tick(); });
  // Step buttons only nudge the playhead, so a line being typed stays open and keeps focus.
  document.querySelectorAll('[data-j]').forEach((b) => {
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { if (editor) editor.nudge(Number(b.dataset.j)); else au.currentTime = Math.max(0, au.currentTime + Number(b.dataset.j)); };
  });
  $('go').addEventListener('input', () => $('go').setCustomValidity(''));
  $('go').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('gobtn').click(); } });
  $('gobtn').onclick = () => {
    // "+1:20" counts from the start of the review window.
    const go = $('go'), value = go.value.trim(), elapsed = /^\+\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)$/.exec(value);
    let t = elapsed ? reviewStart() + elapsed[1].split(':').reduce((s, part) => s * 60 + Number(part), 0) * 1000 : parseDT(value);
    const day = fmtDT(reviewStart()).slice(0, 10);
    if (t == null && !elapsed && day === fmtDT(reviewEnd() - 1).slice(0, 10)) t = parseDT(day + ' ' + value);
    // The reason shows beside the field as well as in the status line.
    const fail = (key, params) => { text('playstatus', key, params); go.setCustomValidity(tr(key, params)); go.reportValidity(); };
    if (t == null) return fail('gotoDate');
    if (t < reviewStart() || t >= reviewEnd()) return fail('gotoOutside', { start: fmtDT(reviewStart()), end: fmtDT(reviewEnd() - 1) });
    go.setCustomValidity(''); seekReport(t);
  };
  $('events').oninput = () => { parseEvents(); saveExtra(); draw(tNow()); queueSeq(); };
  $('mark').onclick = () => { const ta = $('events'); ta.value += (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + '@' + ReviewState.noteStamp(Math.round(W0 + au.currentTime * 1000), TZ) + ' ' + sel.value + ' '; ta.oninput(); layout.reveal('navigationDetails'); ta.focus(); ta.setSelectionRange?.(ta.value.length, ta.value.length); };

  // ---- 錄音時間校正 ----
  function setOffset(v, basis, quiet) {
    const previousOffset = OFS;
    if (!quiet) $('events').value = noteWindow().text;
    OFS = Number.isFinite(v) ? v : 0; OFS_BASIS = OFS ? basis : '';
    for (const id of ['exportStart', 'exportEnd']) { const time = parseDT($(id).value); if (time != null) $(id).value = fmtDT(time + (OFS - previousOffset) * 1000); }
    refreshEventWindow();
    S.refreshDigitalWindow?.(reviewStart(), reviewEnd());
    refreshOwnLine();
    offsetLabels(); drawSeekmap(); renderStreams();
    $('tcofs').value = OFS || ''; $('tcbasis').value = OFS_BASIS;
    if (!quiet) {
      refreshCandidates(); otherChanged(true); parseEvents(); recalc();
      saveExtra(); renderDataStatus(); if (editor) editor.render(); renderSeq();
    }
  }
  function offsetLabels() {
    const b = $('tcbtn');
    text('tcbtn', OFS ? 'offsetCorrected' : 'offsetNone', { offset: (OFS > 0 ? '+' : '') + OFS.toFixed(1) });
    b.classList.toggle('ok', !!OFS);
    b.title = OFS ? tr('offsetBasis', { basis: OFS_BASIS || tr('notProvided'), sign: OFS > 0 ? '−' : '+', seconds: Math.abs(OFS).toFixed(1) }) : tr('offsetUncorrected');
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
  $('tcok').onclick = () => {
    const v = +$('tcofs').value;
    if (!Number.isFinite(v) || Math.abs(v) > 3600) { alert(tr('offsetInvalid')); return; }
    if (v && !$('tcbasis').value.trim()) { alert(tr('offsetBasisRequired')); return; }
    setOffset(v, $('tcbasis').value.trim()); showCorrection(false);
  };
  $('tcclr').onclick = () => { setOffset(0, ''); showCorrection(false); };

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
      : off.length ? p('streams.clockWarn', { type: off[0].type, offset: fmtOffset(rest(off[0])) }) : '')
      + o.utc.filter((u) => u.steps.length).map((u) => p('streams.clockStep', { type: u.type, count: u.steps.length,
        list: u.steps.slice(0, 5).map((x) => fmtDT(x.t).slice(0, 19) + ' ' + fmtOffset(x.delta_s)).join(tr('conn.sep')) + (u.steps.length > 5 ? ' …' : '') })).join('');
  }
  function renderStreams() {
    const st = S.streams, fu = S.cls.furuno, conf = st?.config;
    if (!st || !$('streamList')) return;
    // 錄音時間校正面板：列出 GPS 句子的參考值（RMC、ZDA 優先，再看句數），不自動套用。
    const order = ['RMC', 'ZDA', 'GNS', 'GGA', 'GLL'];
    const ref = st.nmea.flatMap((o) => o.utc.map((u) => ({ port: o.port, ...u })))
      .sort((a, b) => !!a.rollover_weeks - !!b.rollover_weeks || order.indexOf(a.type) - order.indexOf(b.type) || b.n - a.n)[0];
    $('tcgps').hidden = !ref;
    $('tcgps').textContent = ref ? tr('streams.gpsRef', { source: sourceLabel(ref.port), type: ref.type, offset: fmtOffset(clockRest(ref, ref.median_s)), count: ref.n })
      + (ref.rollover_weeks ? tr('streams.gpsRefRollover', { weeks: ref.rollover_weeks }) : '')
      + (st.nmea.some((o) => o.utc.some((u) => u.steps.length)) ? tr('streams.gpsRefSteps') : '') : '';
    html('streamList', () => {
      const range = (a, b) => { const x = fmtDT(a).slice(0, 19), y = fmtDT(b).slice(0, 19); return x.slice(0, 10) === y.slice(0, 10) ? x + '–' + y.slice(11) : x + '–' + y; };
      const configured = new Map((conf?.nmea || []).map(c => [c.key, c])), seen = new Set(st.nmea.map(o => String(o.port)));
      const rows = st.nmea.map(o => {
        const c = configured.get(String(o.port)), types = o.types.slice(0, 10).map(([t, n]) => esc(t) + ' ' + n).join(' · ') + (o.types.length > 10 ? ' …' : '');
        const uses = o.uses.length ? o.uses.map(u => tr(u === 'datum' && o.datum?.wgs84 ? 'streams.use.datumWgs84' : 'streams.use.' + u)).join('、') : tr('streams.use.none');
        return '<tr><td>' + esc(sourceLabel(o.port)) + '</td><td>' + (c ? esc(confText(c)) : fu && conf ? '<span class="warn">' + esc(tr('streams.notConfigured')) + '</span>' : '') + '</td>'
          + '<td>' + types + (o.unrecognized ? ' · <span class="note">' + esc(tr('streams.unrecognized', { count: o.unrecognized })) + '</span>' : '') + (o.bad_checksum ? ' · <span class="warn">' + esc(tr('streams.badChecksum', { count: o.bad_checksum })) + '</span>' : '') + '</td>'
          + '<td>' + esc(range(o.first, o.last)) + o.utc.slice(0, 3).map((u) => '<br><small class="note">' + esc(tr('streams.clock', { type: u.type, offset: fmtOffset(clockRest(u, u.median_s)),
            low: fmtOffset(clockRest(u, u.p05_s)), high: fmtOffset(clockRest(u, u.p95_s)), count: u.n }) + (u.rollover_weeks ? tr('streams.clockRolloverShort', { weeks: u.rollover_weeks }) : '') + (u.resolution_s ? tr('streams.clockWholeSecond') : '') + (u.steps.length ? ' · ' + tr('streams.clockStepCount', { count: u.steps.length }) : '')) + '</small>').join('') + '</td><td' + (o.uses.length ? ' class="ok"' : ' class="note"') + '>' + esc(uses) + '</td></tr>';
      });
      for (const c of conf?.nmea || []) if (!seen.has(c.key)) rows.push('<tr><td>' + esc(sourceLabel(c.port ?? c.key)) + '</td><td>' + esc(confText(c)) + '</td><td colspan="3" class="note">' + esc(tr('streams.noData')) + '</td></tr>');
      // 船位大地基準不是 WGS84 或有偏移量時，地圖上的船位可能偏移，列出來提醒。
      const datumWarn = st.nmea.filter(o => o.datum && !o.datum.wgs84).map(o => '<p class="warn">' + esc(tr('streams.datumWarn', { source: sourceLabel(o.port),
        datum: [...new Set([...o.datum.local, ...o.datum.reference])].filter(Boolean).join('／') || '?', offset: o.datum.offset ? tr('streams.datumOffset') : '' })) + '</p>').join('')
        + st.nmea.map(clockWarnings).join('');
      const count = (items) => { const by = new Map(); for (const i of items) by.set(i.category || '—', (by.get(i.category || '—') || 0) + 1); return [...by].map(([k, n]) => esc(k) + ' ' + n).join('、'); };
      const list = (items, line) => items.length ? '<details><summary class="note">' + esc(tr('streams.showItems', { count: items.length })) + '</summary><ul>' + items.slice(0, 500).map(i => '<li>' + line(i) + '</li>').join('') + '</ul></details>' : '';
      const members = fu ? Object.entries(fu.members || {}).sort((a, b) => a[0].localeCompare(b[0])) : [];
      const ex = S.extras, radarErrors = ex ? ex.errors.filter(e => e.kind === 'radar') : [], sc = S.screens;
      const screenUnits = sc ? [...screenFrameInfo].sort((a, b) => a[0].localeCompare(b[0])) : [];
      const usedMember = (n) => /^audio\d+$/.test(n) ? (Object.values(S.cls.channelInfo || {}).some(c => c.member === n) ? 'audio' : 'inactive') : n === 'serial' ? 'serial' : n === 'configure' ? 'configure'
        : /^radar\d+(?:_\d+)?$/.test(n) && ex?.radar.some(f => f.member === n) ? 'radar' : n === 'sporadic' && ex?.sporadicRead ? 'sporadic' : null;
      const other = new Map();
      for (const path of S.cls.skipped || []) { const parts = String(path).split(/[\\/]/), k = parts.length >= 3 && /^\d{8,16}$/.test(parts[parts.length - 2]) ? parts[parts.length - 3] : (parts[parts.length - 2] || '.'); other.set(k, (other.get(k) || 0) + 1); }
      const scope = infoNote(tr('streams.scope', { range: range(st.scope[0], st.scope[1]), files: st.blocks }));
      return ''
        + '<h3>' + esc(tr('streams.audio', { count: Object.keys(CHS).length })) + '</h3><p>' + Object.keys(CHS).map(k => esc(chLabel(k, CHS[k].rate, true))).join('、') + '</p>'
        + '<h3>' + esc(tr('streams.nmea')) + '</h3>' + (rows.length ? '<table class="streams"><thead><tr><th>' + [tr('streams.col.source'), tr('streams.col.config'), tr('streams.col.sentences'), tr('streams.col.time'), tr('streams.col.use')].map(esc).join('</th><th>') + '</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>' + datumWarn : '<p class="note">' + esc(tr('streams.noNmea')) + '</p>')
        + (!fu && st.configError ? '<p class="warn">' + esc(tr('streams.configError', { message: errorText(st.configError) })) + '</p>' : !fu && S.jrcConfig ? '<p class="note">' + esc(tr('streams.jrcConfig', { path: S.jrcConfig.path })) + '</p>' : '')
        + (S.cls.hldb?.config?.lines.length ? '<p class="note">' + esc(tr('streams.hldbLines', { list: S.cls.hldb.config.lines.map((l) => 'Line' + l.line + ' ' + l.name).join(tr('conn.sep')) })) + '</p>' : '')
        + (S.cls.itu?.config?.audio.length ? '<p class="note">' + esc(tr('streams.ituAudio', { list: Object.keys(CHS).map((ch) => ch + ' ← '
          + (S.cls.itu.config.audio.filter((a) => a.channel === +ch.slice(1)).map((a) => 'MIC ' + a.input + (a.position ? ' ' + a.position : '') + (a.enabled ? '' : ' ' + tr('streams.ituOff'))).join(tr('conn.sep')) || '—')).join('；') })) + '</p>' : '')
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
        + (!fu && S.jrcEvents ? (S.jrcEvents.files.length ? '<p class="note">' + esc(tr('streams.jrcEvents', { files: S.jrcEvents.files.length, records: S.jrcEvents.records, rows: S.jrcEvents.rows.length })) + '</p>' : '')
          + (S.jrcEvents.errors.some(isOldEvent) ? '<p class="note">' + esc(tr('streams.jrcEventsOld', { files: S.jrcEvents.errors.filter(isOldEvent).length })) + '</p>' : '')
          + S.jrcEvents.errors.filter((e) => !isOldEvent(e)).map((e) => '<p class="warn">' + esc(tr('streams.jrcEventsError', { message: errorText(e.error) })) + '</p>').join('') : '')
        + (fu ? (st.configError ? '<p class="warn">' + esc(tr('streams.configError', { message: errorText(st.configError) })) + '</p>' : conf ? (
          '<h3>' + esc(tr('streams.digital', { count: conf.digital.length })) + '</h3><p>' + (conf.digital.length ? count(conf.digital) + ' <span class="note">' + esc(tr('streams.digitalNote')) + '</span>' : '') + '</p>'
          + list(conf.digital, i => esc([i.id, i.name, i.category, i.input].filter(Boolean).join('｜')))
          + '<h3>' + esc(tr('streams.analog', { count: conf.analog.length })) + '</h3>' + list(conf.analog, i => esc([i.id, i.name, i.category, i.unit].filter(Boolean).join('｜')))
          + '<h3>' + esc(tr('streams.image', { count: conf.image.length })) + '</h3><p>' + (conf.image.length ? esc(conf.image.map(i => i.name).join('、')) + ' <span class="note">' + esc(tr('streams.imageNote')) + '</span>' : '') + '</p>'
          ) : '')
          + '<h3>' + esc(tr('streams.members')) + '</h3><ul>' + members.map(([n, k]) => { const u = usedMember(n); return '<li>' + esc(n) + '：' + esc(tr('streams.memberBlocks', { count: k })) + ' <span class="' + (u && u !== 'inactive' ? 'ok' : 'note') + '">' + esc(tr('streams.member.' + (u || 'notRead'))) + '</span></li>'; }).join('') + '</ul>'
          + (ex.serialSkipped ? '<p class="warn">' + esc(tr('streams.serialSkipped', { count: ex.serialSkipped })) + '</p>' : '')
          + (radarErrors.length ? '<p class="warn">' + esc(tr('streams.radarErrors', { count: radarErrors.length, message: errorText(radarErrors[0].error) })) + '</p>' : '')
          + (ex?.unverified ? '<p class="warn">' + esc(tr('streams.unverified', { count: ex.unverified })) + '</p>' : '')
          + '<p class="note">' + esc(tr('streams.hiddenConfig')) + '</p>' + (fu.layout === 'split' ? '<p class="note">' + esc(tr('streams.splitPorts')) + '</p>' : '') : '')
        + (sc ? '<h3>' + esc(tr('streams.screens', { count: screenUnits.length })) + '</h3><p>' + screenUnits.map(([member, { first, count }]) => esc(tr('streams.screenUnit',
            { label: screenLabel(first), source: [member, first.source].filter(Boolean).join('・'), count }))).join('、') + '</p>'
          + (sc.reused ? '<p class="note">' + esc(tr('streams.screensReused', { count: sc.reused, total: sc.files })) + '</p>' : '')
          + (sc.errors.length ? '<p class="warn">' + esc(tr('streams.radarErrors', { count: sc.errors.length, message: errorText(sc.errors[0].error) })) + '</p>' : '') : '')
        + (other.size ? '<h3>' + esc(tr('streams.otherFiles')) + '</h3><p>' + [...other].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => esc(tr('streams.otherFolder', { folder: k, count: n }))).join('、') + '</p>'
          + (!fu && (other.has('event') || other.has('test')) ? '<p class="note">' + esc(tr('streams.otherJrc')) + '</p>' : '') : '') + scope;
    });
  }
  function renderDataStatus() {
    const c = CHS[sel.value], q = c.qa, box = $('datast'), internal = q.internal_gaps || q.gaps;
    const edges = q.start_gap_s || q.end_gap_s ? tr('edgeGaps', { start: Math.round((q.start_gap_s || 0) * 1000), end: Math.round((q.end_gap_s || 0) * 1000) }) : '';
    const alert = $('dataalert');
    if (alert) {
      const edgeAlert = Math.max(q.start_gap_s || 0, q.end_gap_s || 0) >= 1;
      const problems = [edgeAlert ? edges : '', internal.length ? tr('gaps', { count: internal.length }) : '', q.overlaps.length ? tr('overlaps', { count: q.overlaps.length }) : '',
        q.bad.length ? tr('badFiles', { count: q.bad.length }) : '', S.skippedChannels.length ? tr('omittedCount', { count: S.skippedChannels.length }) : ''].filter(Boolean);
      alert.hidden = !problems.length; alert.textContent = problems.join(' · ');
      alert.onclick = () => layout.reveal('dataDetails');
    }
    const chips = arr => arr.slice(0, 6).map(([a, b]) => '<button class="chip ghost" data-t="' + a + '">' + fmtClock(T0 + a + OFS).slice(0, 8) + '–' + fmtClock(T0 + b + OFS).slice(0, 8) + ' (' + esc(fmtDur(b - a)) + ')</button>').join('') + (arr.length > 6 ? esc(tr('moreSegments', { count: arr.length })) : '');
    const omitted = (q.pending_records ? '<br><span class="note">' + esc(tr('pendingRecords', { count: q.pending_records })) + '</span>' : '')
      + (q.repeated_lead_records ? '<br><span class="note">' + esc(tr('repeatedLead', { count: q.repeated_lead_records })) + '</span>' : '') + (S.skippedChannels.length ? '<br><span class="warn">' + esc(tr('omittedChannels', { channels: S.skippedChannels.join(', ') })) + '</span>' : '');
    if (!q.gaps.length && !q.overlaps.length && !q.bad.length) { box.innerHTML = '<span class="ok">' + esc(tr('noGaps', { count: c.sources.length, codec: codecName(c.codec) })) + '</span>' + omitted; return; }
    box.innerHTML = '<span class="warn">' + esc(tr('dataChannel')) + '</span> ' +
      (edges ? '<span class="note">' + esc(edges) + '</span> ' : '') +
      (internal.length ? esc(tr('gapDetails', { count: internal.length })) + chips(internal) : '') +
      (q.overlaps.length ? ' ' + esc(tr('overlapDetails', { count: q.overlaps.length })) + chips(q.overlaps) : '') +
      (q.bad.length ? ' <span title="' + esc(q.bad.map(b => b.file + ': ' + b.reason).join('\n')) + '">' + esc(tr('rejectedDetails', { count: q.bad.length })) + '</span>' : '') + omitted;
  }
  $('datast').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) au.currentTime = Math.max(0, +b.dataset.t - 1); });
  sel.addEventListener('change', renderDataStatus); sel.addEventListener('change', () => drawSeekmap());
  osel.onchange = () => { otherChanged(); saveExtra(); recalc(); };
  $('aisSource').onchange = () => { refreshCandidates(); otherChanged(); saveExtra(); recalc(); };
  $('fixed').onchange = () => { saveExtra(); recalc(); };
  $('recalc').onclick = () => { saveExtra(); recalc(); };
  for (const p of ['o', 't']) for (const k of ['A', 'B', 'C', 'D']) $(p + k).onchange = () => saveExtra();

  // ---- 匯出整段聲道 WAV ＋ 來源清單 ----
  const download = (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); };
  // A browser can cancel a long-running automatic download after user activation expires.
  // Keep a single local Blob link for a direct click, with a bounded lifetime and explicit dismissal.
  const retry = $('archiveRetry'), notice = $('archiveNotice');
  let archiveTimer;
  function clearArchive() {
    clearTimeout(archiveTimer);
    if (retry.hasAttribute('href')) URL.revokeObjectURL(retry.href);
    retry.removeAttribute('href'); retry.removeAttribute('download'); notice.hidden = true;
  }
  function downloadArchive(name, blob) {
    if (blob.size < 64 * 1024 * 1024) return download(name, blob);
    clearArchive();
    retry.href = URL.createObjectURL(blob); retry.download = name; notice.hidden = false;
    archiveTimer = setTimeout(clearArchive, 300000);
    retry.click();
  }
  $('archiveClose').onclick = clearArchive;
  window.addEventListener('pagehide', clearArchive);
  function screenSelection(start, end) {
    const field = radarClock.value;
    return {
      clock: field === 'recv' ? 'received_utc' : 'image_utc',
      fallback: 'received_utc when image timestamp unavailable',
      // Frame details of unchanged files may come from the browser's folder index; image bytes are read and hash-checked when shown.
      frames_from_kept_index: S.screens?.reused || 0,
      ...(radarUnits.some(u => u.frames[0]?.vendor === 'hldb') ? { image_decoder: 'HLD-B .hlv: built-in H.264 decoder (profile_idc 144, the 2004 FRExt High 4:4:4 text; CABAC I and P pictures) written from the text of the standard, output equal to the JM 9.2 reference decoder; each picture is decoded in order from the file\'s IDR and shown as full-range BT.601 RGB' } : {}),
      order: 'last indexed frame at or before corrected playback time',
      units: radarUnits.map(u => {
        // Include the frame carried across the start boundary, even if captured earlier.
        const first = Math.max(0, lastAtOrBefore(u.frames, start, field));
        const frames = [];
        for (let i = first; i < u.frames.length && u.frames[i][field] < end; i++) {
          const f = u.frames[i], timed = !f.placeholder && !f.noTime;
          frames.push({ file: f.path, ...(f.picture != null ? { picture_index: f.picture } : {}), source_sha256: f.sha256 || f.block?.sha256,
            image_utc: timed ? new Date(f.time).toISOString() : null, received_utc: new Date(f.recv).toISOString(),
            delay_ms: timed ? f.recv - f.time : null, no_input: !!f.placeholder });
        }
        return { member: u.member, frame_count: frames.length, frames };
      })
    };
  }
  function manifest(ch, startUTC, endUTC) {
    const c = CHS[ch];
    return { tool: 'VDR核聽工具', tool_build: BUILD_INFO, recording_id: S.identity, recording_id_method: 'v2: SHA256 of sorted relative inventory including content SHA256 of every recognized audio/log record; unrelated evidence files excluded',
      recording_id_hashes: S.indexReuse ? { reused_from_browser_index: true, first_computed_utc: new Date(S.indexReuse.computedAt).toISOString(), note: 'Per-file SHA-256 values were computed when this folder was first read in full and reused because every recording and log file kept the same path, size and modified time. Every record decoded for review or export is hashed again and must match.' } : { reused_from_browser_index: false },
      ...(radarUnits.length ? { screen_selection: screenSelection(startUTC + OFS * 1000, endUTC + OFS * 1000) } : {}),
      channel: ch, sample_rate: c.rate, codec: c.codec,
      decoder: c.codec === 'aac' ? 'Browser WebAudio AAC, mono; no time stretch; per-record decoded sample counts below'
        : c.codec === 'vorbis' ? 'Browser WebAudio Ogg Vorbis, stereo member split into its two inputs; each 15-second block is decoded with the previous block\'s last Vorbis packet prepended so its first samples are recovered; no time stretch; per-record decoded sample counts below'
        : c.codec === 'pcm' ? '16-bit little-endian PCM read as stored (one mono channel per file); no decoding, no time stretch'
        : c.codec === 'ogg' ? 'Browser WebAudio Ogg Vorbis, one whole mono stream per file decoded at its own sample rate; decoded length must equal the stream\'s final granule position; no time stretch'
        : c.codec === 'mp2' ? 'Built-in MPEG-2 Layer II decoder (ISO/IEC 13818-3 low sampling frequencies, mono): 1152 samples per frame, decoded length must equal frames x 1152; a file that continues the previous file of the same run is decoded after that file\'s last frame (checked by SHA-256) so the synthesis filter carries across the join; output rounded to 16-bit; matched FFmpeg\'s mp2float decoder to about 2e-6 of full scale on observed files; no time stretch'
        : c.codec === 'speex' ? 'Built-in Speex decoder ported from the libspeex 1.2.1 floating-point decoder (narrowband and wideband, perceptual enhancer on as in libspeex; BSD licence in the About section): raw frames, one byte-aligned packet each; decoded length must equal frames x 320 (wideband) or x 160; a file that continues the previous file of the same run is decoded after that file (checked by SHA-256): the decoder state that never decays is replayed over its earlier frames and its last frames are decoded in full, then discarded; output rounded and clipped to 16-bit as speex_decode_int; differs from FFmpeg\'s decoder where FFmpeg departs from libspeex (for wideband mainly the low-band high-pass filter); no time stretch'
        : c.codec === 'mp3' ? 'Built-in MPEG audio Layer III decoder (ported from minimp3, CC0; MPEG-2 low sampling frequencies, mono): 576 samples per frame, decoded length must equal frames x 576; each 15-second period is decoded after the same channel\'s last frames of the previous period (checked by SHA-256) when that period directly precedes it and was read whole, so the bit reservoir and the transform overlap carry across; per-record decoded sample counts below'
        : c.codec === 'g7221' ? 'G.722.1 decoder written from the text of ITU-T Recommendation G.722.1 (05/2005) and its table values, its integer arithmetic inferred from the reference decoder\'s output (32 kbit/s, 16-bit words low byte first; equal to the ITU test vectors): each file is decoded on its own from a fresh decoder state, output kept to 14 bits (lowest 2 bits cleared) as by the ITU reference decode program; a frame that fails the bit-stream checks is decoded from its bits rather than replaced by the previous frame; with these choices the output equalled every one of the manufacturer\'s own PCM copies (.wav) in the observed export sample for sample; blocks whose 6-byte header is not 00 7D 00 00 00 50 are decoded as lost frames (the previous frame\'s coefficients once, then zero coefficients); per-record decoded sample counts below'
        : 'G.726 3-bit big-endian; decoder reset per 60-second record; written from the text of CCITT Recommendation G.726, output equal to FFmpeg\'s G.726 decoder sample for sample', decoder_records: c.decoder,
      ...(S.cls.furuno ? { source_format: S.cls.furuno.layout === 'split' ? 'FURUNO per-stream export (one file per content item and 15-second block; 16-bit PCM audio) as observed in real exports of an older FURUNO VDR; not certified for every model or firmware'
          : 'FURUNO Live Player extract (Furuno Format) as observed in VR-7000/7000S exports; not certified for every model or firmware', channel_config: S.cls.channelInfo[ch] || null,
        furuno: { blocks: S.cls.furuno.blocks, missing_blocks: S.cls.furuno.missing_blocks, check_file_md5: S.cls.furuno.check_file, check_list_md5: S.cls.furuno.check_list,
          check_format: S.cls.furuno.check_format, check_list_sha256: S.cls.furuno.check_list_sha256, check_list_metadata: S.cls.furuno.check_list_metadata,
          digital_configs: S.cls.furuno.digital_configs, serial_skipped: S.extras?.serialSkipped,
          audio_alignment: S.cls.furuno.alignment[S.cls.channelInfo[ch]?.member] || null,
          ...(S.cls.furuno.layout === 'split' ? { layout: 'split', not_in_track: S.cls.furuno.not_in_track, serial_port_rule: S.cls.furuno.serial_port_rule } : {}),
          alignment_rule: S.cls.furuno.layout === 'split' ? 'Within a run of consecutive 15-second blocks, the PCM files are laid end to end by their sample counts, then the run is shifted so that no file starts later than its block time from Track.txt (shift_s). This is an inference, not a manufacturer specification.' : 'Within a run of consecutive 15-second blocks, Ogg Vorbis chunks are laid end to end by their sample counts (one continuous encoder per input pair, cut at Ogg page boundaries), then the run is shifted so that no chunk starts later than its block time from Track.txt (shift_s). Inter-microphone cross-correlation on an observed export agreed with this rule to about 16 ms; it is still an inference, not a manufacturer specification.',
          navigation_timing: 'NMEA sentences use the UTC receive time written on each line of the block\'s serial member.' } } : {}),
      ...(S.cls.hldb ? { source_format: 'HLD-B export (hour folders of 5-minute Ogg Vorbis, NMEA text, screen and settings files with a digest.txt MD5 list) as observed in real exports; not certified for every model or version',
        channel_config: S.cls.channelInfo[ch] || null,
        hldb: { folders: S.cls.hldb.folders, files: S.cls.hldb.files, digest_md5: S.cls.hldb.digest,
          empty_audio_files: S.cls.hldb.empty_audio, audio_alignment: S.cls.hldb.alignment[ch] || null,
          configured_audio_lines: S.cls.hldb.config ? S.cls.hldb.config.lines : null,
          configured_serials: S.cls.hldb.config ? S.cls.hldb.config.serials.map((x) => ({ port: x.number, name: x.name, sentences: x.sentences })) : null,
          alignment_rule: 'File names give the VDR system time to the second (the NMEA lines use the same clock). Within a run, the files of a channel are laid end to end by their sample counts; the run is shifted so that each file start is as close as possible to the middle of its named second (max_off_s, at most 1 s). A new run starts where that would exceed 1 s, for example after the VDR corrected its clock. This is an inference, not a manufacturer rule.',
          channel_mapping: 'The four files per 5 minutes are the four mixer outputs (Audio 1-4 in the manufacturer\'s playback guide). Which microphones or VHF lines feed each output is not recorded in the files; configured_audio_lines lists the inputs named in the settings file only.',
          navigation_timing: 'Each NMEA line carries minutes and seconds; the hour and date come from the file name.' } } : {}),
      ...(S.cls.dm100 ? { source_format: 'Per-file export named yymmdd,hhmmss,kind,sequence in date/hour/kind folders (A# MPEG-2 Layer II or raw Speex audio, DD NMEA, R# screens, CF settings) as in two observed export layouts, one of them a Danelec DM100; not certified for every model or version',
        channel_config: S.cls.channelInfo[ch] || null,
        dm100: { periods: S.cls.dm100.periods, files: S.cls.dm100.files, audio_alignment: S.cls.dm100.alignment[ch] || null, trailing_bytes_per_file: S.cls.dm100.trailing_bytes,
          codecs: S.cls.dm100.codecs, speex_modes: S.cls.dm100.speex_modes, empty_audio_files_not_used: S.cls.dm100.empty_audio,
          configured_audio_inputs: S.cls.dm100.config ? S.cls.dm100.config.audio : null,
          configured_serials: S.cls.dm100.config ? S.cls.dm100.config.serials.map((x) => ({ port: x.number, name: x.name, equipment: x.equipment })) : null,
          settings_file: S.cls.dm100.config ? S.cls.dm100.config.path : null,
          alignment_rule: 'File names give the VDR system time to the second. Within a run, the files of a channel are laid end to end by their sample counts (the recorder writes one continuous audio stream cut into 5-minute files); the run is shifted so that each file start is as close as possible to the middle of its named second (max_off_s, at most 1 s). A new run starts where that would exceed 1 s. This is an inference, not a manufacturer rule.',
          channel_mapping: 'Which microphones or VHF inputs are recorded on each channel (A1, A2 ...) is not stated in the files; configured_audio_inputs lists the inputs in the settings file, with the settings file\'s own channel number where it has one (its relation to the A# folders is not documented).',
          navigation_timing: 'Each NMEA line takes the time of the time line above it (VDR system time): "Time :" to the millisecond about every 0.1 s, or "TIME: ... UTC" to the second only. CH or COM numbers are the serial ports (com) of the settings file. In an observed export this clock ran about 1 s behind the UTC in RMC sentences.' } } : {}),
      ...(S.cls.itu ? { source_format: 'Export of one folder per minute (yyyy-mm-dd-hh-mm) holding one G.722.1 file per channel (N.itu, RIFF WAVE format tag 0x7221), NMEA text per serial port (mNN.txt) and a settings file (sys.ini), as observed in one export of unknown make; not certified for any model or version',
        channel_config: S.cls.channelInfo[ch] || null,
        itu: { minutes: S.cls.itu.minutes, files: S.cls.itu.files, audio_alignment: S.cls.itu.alignment[ch] || null, files_not_audio: S.cls.itu.not_audio_files,
          files_partly_not_audio: S.cls.itu.partly_not_audio_files, short_files: S.cls.itu.short_files, frame_check: S.cls.itu.frame_check,
          configured_microphones: S.cls.itu.config ? S.cls.itu.config.audio.filter((a) => a.channel === +ch.slice(1)) : null,
          configured_serials: S.cls.itu.config ? S.cls.itu.config.serials.map((x) => ({ port: x.number, name: x.name, sentences: x.sentences, in_use: !x.off })) : null,
          settings_file: S.cls.itu.config ? S.cls.itu.config.path : null,
          alignment_rule: 'Folder names give the VDR system time of the minute (taken as UTC). Within a run, the files of a channel are laid end to end by their sample counts and the run is shifted to the middle of the deviations from the folder times (max_off_s); a new run starts where that would exceed ' + VDRItu.MAX_SPREAD_S + ' s, for example after a file one second short (the missing second is taken to be at its end). This is an inference, not a manufacturer specification.',
          channel_mapping: 'N.itu is channel N (A' + ch.slice(1) + '). The microphones listed are those whose ch setting in sys.ini is this channel number; only the [comX] and [micX] sections of the settings file are read.',
          navigation_timing: 'Each NMEA line carries the VDR system time to the second; mNN.txt holds the serial port whose comid is NN. Lines that are not "time sentence" (including binary data in the files) are skipped and counted. In the observed export this clock ran 5 s behind the UTC in RMC sentences.' } } : {}),
      ...(S.cls.vee ? { source_format: 'Danelec VDR download file (.vee, the single file read by VDR Explorer) as observed in two real downloads: 15-second periods with a VDR time header, PNG screens, NMEA records and interleaved MPEG-2 Layer III audio; the layout was inferred from the data, not from a manufacturer specification',
        channel_config: S.cls.channelInfo[ch] || null,
        vee: { file: S.cls.vee.file, bytes: S.cls.vee.bytes, periods: S.cls.vee.periods, periods_used: S.cls.vee.periods_used, bad_periods_not_used: S.cls.vee.bad_periods,
          damaged_sections: S.cls.vee.bad_sections, sections_read_up_to_damage: { audio: S.cls.vee.broken_audio_sections, nmea: S.cls.vee.broken_nmea_sections },
          audio_format: S.cls.vee.audio_format, screens: S.cls.vee.screens, screen_units: S.cls.vee.screen_units, audio_alignment: S.cls.vee.alignment[ch] || null,
          alignment_rule: 'Each period header holds the VDR system time of the period start (Unix seconds and microseconds); each audio record holds its tenth of a second within the period. Within a run, the periods of a channel are laid end to end by their sample counts (the recorder writes one continuous stream per channel) and the run is shifted to the middle of the deviations from the period times (max_off_s); a new run starts where the spread would exceed ' + VDRVee.MAX_SPREAD_S + ' s (observed: the audio clock ran 110-160 ppm off the VDR clock) or after a damaged record. This is an inference, not a manufacturer specification.',
          channel_mapping: 'Channels are numbered by the channel number stored with each audio record (A1 = 0). Which microphone or VHF input each channel carries is not stated in the file.',
          navigation_timing: 'Each NMEA record carries the input number and its tenth of a second within the period; a sentence takes the time of the record holding its end. A sentence that began in the previous period is joined from that period\'s NMEA section. In both observed files this clock ran about 0.4 s behind the UTC in ZDA sentences (records are stamped to 0.1 s).' } } : {}),
      ...(!S.cls.furuno && S.jrcConfig ? { jrc_settings: { file: S.jrcConfig.path, model: S.jrcConfig.model, bytes: S.jrcConfig.bytes, sha256: S.jrcConfig.sha256,
        inputs: Object.fromEntries(Object.entries(S.jrcConfig.inputs).filter(([k]) => (k[0] === 'V') === (ch[0] === 'C') && chInputs(ch).includes(+k.slice(1)))),
        note: S.jrcConfig.model === 'JCY-1900'
          ? 'Input positions as set in init/vdrinfo.dat when the data was exported; the channel-to-input pairing (A1 mixes MIC CH1 and CH2 ... A6 MIC CH11 and CH12, C1 VHF CH1 and CH2, C2 VHF CH3 and CH4) follows the JRC CYC-826 playback software manual (8.4). Settings describe the installation, not what was recorded.'
          : 'Microphone positions and VHF models as set in Init/SysInfo.dat when the data was exported (an input with no microphone type or VHF connection set is marked not enabled); the grouping A1 = MIC 1-3, A2 = MIC 4-6, A3 = MIC 7-9, C1 = VHF 1-3 follows the JRC JCY-1800/1850 Installation Guide (7ZPJD0387C, 12.5). Settings describe the installation, not what was recorded.' } } : {}),
      ...(!S.cls.furuno && S.jrcEvents?.files.length ? { jrc_event_log: { files: S.jrcEvents.files, records_in_window: S.jrcEvents.rows.length,
        note: 'event/event###.evt as observed in a JCY-1900 export. The file layout and its numbering are undocumented; meanings shown in the event sequence were matched by time with the VDR\'s own alert sentences (ALF/ALC), screen gaps and the microphone self-test schedule, then to the alert and information lists of the JCY-1900 Instruction Manual (7ZPNA4384K, 6.3.2 and 6.3.3) by meaning; the numbers in the file are not the codes shown on the operation panel. Unmatched records are listed by code only. VDR shutdown and start (category 2 codes 02 and 01) are inferred: after each shutdown record the next record is the start-up burst, with no records in between however long the gap, and the gap of about two minutes matches the manual\'s boot time; start-up records that change nothing or concern unconfigured inputs, unrecorded screens or undecoded codes are not listed in the sequence.' } } : {}),
      ...(!S.cls.furuno && S.jrcChecks?.items.length ? { jrc_data_checks: { files: S.jrcChecks.items.map((c) => ({ file: c.file, bytes: c.bytes, sha256: c.sha256, saved_utc: new Date(c.t).toISOString(),
          summary: c.summary && Object.fromEntries(Object.entries(c.summary).map(([k, v]) => [k, { code: v.result, last_utc: v.t ? new Date(v.t).toISOString() : null }])),
          items: c.items.map((i) => ({ kind: i.kind, id: i.id, result_code: i.result, ...(i.kind === 'medium' ? { recorded_h: i.recorded, required_h: i.required } : {}) })), other_records: c.other })),
        note: 'test/<time>/OP_<time>.dat as observed in a JCY-1900 export: judgments saved from the DATA CHECK screen of the operation panel (Instruction Manual 7ZPNA4384K, 4.6); they are the crew\'s judgments at that time, not checks made by this tool. The layout is undocumented. Item result 1 = Good (the only value observed); summary code 1 = all Good, 3 = some items not judged (observed only when items were left unjudged; the manual\'s yellow). Kind micTest (record type 6) is inferred to be the microphone self-diagnosis run from the check screen. Media are named from their required hours (48, 48 and 720 h: fixed, float-free and long-term recording media in IEC 61996-1).' } } : {}),
      ...(versionInfo() ? { vdr_software: versionInfo() } : {}),
      window_utc: [new Date(W0).toISOString(), new Date(W1).toISOString()], local_tz_hours: TZ / 3600,
      navigation_window_utc: [new Date(reviewStart()).toISOString(), new Date(reviewEnd()).toISOString()],
      navigation_read_scope_utc: S.streams.scope.map(t => new Date(t).toISOString()),
      navigation_scope: 'Navigation sources cover the loaded review window with a 70-minute guard for clock correction and alert history. This does not establish coverage for an entire-source audio export.',
      timing: 'G.726 uses filename UTC; AAC uses container header UTC; FURUNO uses Track.txt block times with the alignment rule above. Independent clock verification required. Missing intervals are zero-filled, not evidence of silence. An AAC record whose stamp falls 1-4 whole frames (within 10 ms) inside the previous record repeats those frames; it is placed right after the previous record and its repeated lead samples (lead_duplicate_samples in sources) are taken from the previous record, whose copy decoded with full history. Other overlaps: later records overwrite overlapping samples.',
      time_correction: { offset_s: OFS, basis: OFS_BASIS, note: 'corrected display time = source timestamp + offset_s; audio samples unchanged' },
      clock_check: { sources: S.streams.nmea.filter((o) => o.utc.length).map((o) => ({ source: o.port, sentences: o.utc })),
        rule: 'VDR time minus the UTC carried in the sentence, in seconds: RMC and ZDA with their date, GGA/GNS/GLL time of day on the nearest day; valid fixes with good checksums only, within the navigation read scope. A sentence carries its fix time, so the value also includes the sensor output and transmission delay. When VDR time is in whole seconds (resolution_s 1), a change must exceed 1.9 s to be listed as a step. A median within one day of a whole multiple of 1024 weeks is a GPS week-number rollover of the sentence date: rollover_weeks gives the weeks and rest_s the difference after removing them. Reference for checking the VDR clock; never applied automatically.' },
      gaps_s: c.qa.gaps, overlaps_s: c.qa.overlaps, rejected_files: c.qa.bad, omitted_channels: S.skippedChannels,
      sources: c.sources, navigation_sources: S.logSources, external_ais_sources: S.csvSources,
      ais_source: { mode: $('aisSource').value, other_mmsi: osel.value || null, used: usedSource(), note: 'VDR-received AIS and GateHouse tracks are kept separate and never merged; vdr-first uses GateHouse only for vessels the VDR did not receive' },
      ais_filter: 'invalid/unavailable values removed; GateHouse obvious outliers filtered; model distances are estimates, not survey measurements' };
  }
  let exportBusy = false;
  async function audioEntries(ch, startUTC, endUTC, enhanced, deliver) {
    if (exportBusy) throw uiError('exportBusy');
    if (!S.cls.audio[ch] || !Number.isFinite(startUTC) || !Number.isFinite(endUTC) || endUTC <= startUTC || startUTC < S.cover[0] - 1000 || endUTC > S.cover[1] + 1000) throw uiError('exportInvalidRange');
    if (enhanced && endUTC - startUTC > 120000) throw uiError('exportEnhancedLimit');
    clearArchive(); exportBusy = true; au.pause();
    const history = exportHistory, cancel = $('exportCancel');
    let cancelled = false, outStore, wav;
    const check = () => { if (cancelled) throw uiError('exportCancelled'); };
    cancel.hidden = false;
    cancel.onclick = () => { cancelled = true; wav?.close(); cancel.disabled = true; text('exportstatus', 'exportCancelling'); };
    const buttons = [$('exportRange'), $('exportWhole'), $('exWav'), $('exBundle'), $('packNow')];
    buttons.forEach(b => { b.disabled = true; });
    try {
      // A long export may outlive a change to the displayed clock or the AIS selection.
      const offset = OFS, basis = OFS_BASIS, snapshot = manifest(ch, startUTC, endUTC);
      outStore = VDRStream.createStore({ audio: { [ch]: S.cls.audio[ch] }, W0: startUTC, W1: endUTC,
        // HLD-B decodes a whole 5-minute file at a time (about 13 MB at 22.05 kHz); keep one so each file is decoded once.
        decodeAudio: decodeChannel, collectEnvelopes: false,
        maxCacheBytes: Math.max(4 * 1024 * 1024, ...S.cls.audio[ch].filter((f) => f.codec === 'ogg' || f.codec === 'mp2' || f.codec === 'speex').map((f) => 2 * f.samples)) });
      const c = outStore.channels[ch];
      if (!c) throw uiError('exportNoAudio');
      const rate = c.rate, total = Math.round((endUTC - startUTC) / 1000 * rate);
      let processing = { kind: 'decoded_original', gain: 1 };
      const processingChunks = [];
      if (total * 2 + 44 >= 0xffffffff) throw uiError('exportWavLimit');
      wav = VDRProject.createWavBuilder({ background: total * 2 > 4 * 1024 * 1024 });
      wav.append(DSP.wavHeader(total, rate));
      let hashing;
      text('exportstatus', 'exportProgress', { channel: ch, percent: 0 });
      for (let i = 0; i < total; i += rate * 60) {
        check();
        const stop = Math.min(total, i + rate * 60), r = await outStore.readRange(ch, i / rate, stop / rate);
        check();
        if (c.qa.bad.length) throw uiError('exportReadError', { file: c.qa.bad[0].file, reason: c.qa.bad[0].reason });
        let pcm = r.pcm;
        if (enhanced) {
          const clip = VDRMedia.clipPCM(pcm, rate, 0, pcm.length / rate, true);
          pcm = clip.pcm; processingChunks.push({ start: i, end: stop, processing: clip.processing });
        }
        if (pcm.length !== stop - i) throw uiError('exportSampleMismatch');
        // Verify the preceding immutable part in parallel with just this
        // read. Do not queue a growing backlog of decoded minutes.
        if (hashing) { await hashing; check(); }
        hashing = wav.append(pcm);
        text('exportstatus', 'exportProgress', { channel: ch, percent: Math.round(stop / total * 100) });
        await VDRProject.yieldTask();
      }
      check();
      if (hashing) { await hashing; check(); }
      const actual = outStore.exportCoverage(ch);
      if (!actual.covered_samples) throw uiError('exportNoAudio');
      if (actual.covered_samples + actual.zero_filled_samples !== total) throw uiError('exportSampleMismatch');
      if (enhanced) processing = VDRMedia.enhancedProcessing(rate, startUTC, total, processingChunks);
      const { blob, hash } = wav.finish(), suffix = enhanced ? '_加強音_僅供核聽' : '';
      const base = NAME + '_' + ch + '_' + fmtDT(startUTC).replace(/[-: ]/g, '') + '-' + fmtDT(endUTC).replace(/[-: ]/g, '') + suffix;
      const alignment = { kind: 'vdr-transcription-export', version: 1, recording_id: S.identity, channel: ch,
        source_start_utc: new Date(startUTC).toISOString(), source_end_utc: new Date(endUTC).toISOString(),
        corrected_start_utc: new Date(startUTC + offset * 1000).toISOString(), display_tz_hours: TZ / 3600,
        time_correction: { offset_s: offset, basis }, audio_file: base + '.wav', audio_sha256: hash,
        subtitle_zero: 'SRT 0 秒 = source_start_utc 的解碼音檔起點；SRT 不是 UTC 時鐘', processing,
        note: 'SRT 機器轉錄須逐句核聽；本工具不自動上傳。缺段零填補不是靜音證據。' };
      const receipt = { ...snapshot, window_utc: [alignment.source_start_utc, alignment.source_end_utc],
        sources: c.sources, decoder_records: c.decoder, gaps_s: actual.gaps, overlaps_s: actual.overlaps, rejected_files: c.qa.bad,
        covered_samples: actual.covered_samples, zero_filled_samples: actual.zero_filled_samples, verified_blocks: actual.verified_blocks,
        processing, output_wav_sha256: hash, decoded_samples: total, indexed_only: c.qa.indexedOnly, pending_records: c.qa.pending_records, cache_verification: outStore.stats() };
      const entries = [{ name: base + '.wav', data: blob }, { name: base + '_轉錄時間對照.json', data: JSON.stringify(alignment, null, 2) }, { name: base + '_來源清單.json', data: JSON.stringify(receipt, null, 2) }];
      text('exportstatus', 'exportPacking');
      // Give the browser a chance to dispatch a pending cancel click before
      // a synchronous ZIP assembly hands the file to the download manager.
      await deliver(entries, async () => {
        await VDRProject.yieldTask();
        check();
      }, receipt);
      // Importing another case during packaging must not append to its history.
      if (history === exportHistory) { exportHistory = [...history, alignment].slice(-100); saveExtra(); }
      text('exportstatus', 'exportReady');
    } finally {
      wav?.close(); outStore?.destroy(); exportBusy = false;
      cancel.hidden = true; cancel.disabled = false; cancel.onclick = null;
      buttons.forEach(b => { b.disabled = false; });
    }
  }
  async function bundleEntries(ch, deliver) { return downloadAudio(ch, W0, W1, false, deliver); }
  // 聽寫 CSV 每句附上句子開始時的船況（同播放列下方那一列）：欄名與各句的值。
  const shipState = {
    headers: () => {
      const items = shipItems(T0);
      return [...items.map(x => tr('now.csvHeader', { label: x[1] })),
        ...items.filter(x => x[0] !== 'alerts').map(x => tr('now.csvSource', { label: x[1] }))];
    },
    at: start => shipState.atOffset(start, OFS),
    atOffset: (start, offset) => {
      const t = T0 + start + offset, items = shipItems(t, false);
      const values = items.map(x => x[2]);
      for (const x of items) if (x[0] !== 'alerts') values.push(reportInfo(x[3], t) || '—');
      return values;
    }
  };
  async function downloadAudio(ch, start, end, enhanced = false, deliver) {
    if (exportBusy) throw uiError('exportBusy');
    try {
      await audioEntries(ch, start, end, enhanced, deliver || (async (entries, check) => {
        const zip = await VDRProject.zipEntries(entries);
        await check();
        downloadArchive(NAME + '_' + ch + '_音檔與時間對照.zip', zip);
      }));
    } catch (e) {
      if (e.uiKey === 'exportCancelled') text('exportstatus', 'exportCancelled');
      else html('exportstatus', () => esc(tr('exportFailed', { message: errorText(e) })));
      throw e;
    }
  }
  async function exportWav(ch) { return downloadAudio(ch, W0, W1); }
  $('exportRange').onclick = () => {
    const a = parseDT($('exportStart').value), b = parseDT($('exportEnd').value);
    // Text fields show corrected local time; convert back to unmodified source UTC.
    downloadAudio($('exportChannel').value, a == null ? NaN : a - OFS * 1000, b == null ? NaN : b - OFS * 1000).catch(() => {});
  };
  $('exportWhole').onclick = () => downloadAudio($('exportChannel').value, S.cover[0], S.cover[1]).catch(() => {});
  async function exportClip(ch, start, end, enhanced) {
    return downloadAudio(ch, W0 + Math.max(0, start) * 1000, W0 + Math.min(DUR, end) * 1000, enhanced);
  }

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
    investigationEventsCsv, unresolvedNotes: () => noteWindow().unresolved,
    recordingId: S.identity, bundleEntries, downloadArchive, exportClip, wav: (ch) => CHS[ch], extra, defaultExtra, exportWav, exports: () => exportHistory, forgetLocal: async () => { await VDRLocal.forgetRecording(S.identity); await renderRecent(); }, ofs: () => OFS, legacy, dur: DUR, gaps: (ch) => (CHS[ch] ? CHS[ch].qa.gaps : []), pending: ch => CHS[ch]?.qa.pending_records || 0, envKnown: ch => CHS[ch]?.envKnown, coverage: coverageInfo,
    requestWaveforms, channelLabels: ch => chLabel(ch), shipState, channelDetails: ch => [chPlaces(ch), CHS[ch]?.rate ? tr('channel.rateOnly', { rate: CHS[ch].rate / 1000 }) : ''].filter(Boolean).join(tr('channel.listSep')), onChange: () => { drawSeekmap(); queueSeq(); } });
  const layout = VDRLayout.init($, () => radarTick(tNow()), () => editor.refreshMedia());
  // Keep the activity bands and exportable coverage synchronous.
  S.refresh = (ch, changed) => {
    // The status describes only the selected channel. Of the audio data,
    // only its gaps affect the overview. refreshQA replaces the gap array
    // when boundaries change. Selection and cue edits redraw independently.
    if (ch === sel.value) {
      statusChanged = true;
      if (coverageInfo[ch].gaps_s !== CHS[ch].qa.gaps) gapsChanged = true;
    }
    updateCoverage(ch);
    if (changed) refreshActivity(ch, changed);
    if (mediaFrame === null) mediaFrame = requestAnimationFrame(flushMedia);
  };
  await au.ready;
  renderDataStatus(); tick(); drawSeekmap(); queueSeq();
  const refreshMainLanguage = () => {
    sessionTitle(); candidateLabels(); mapLabels(true); tileSt(); offsetLabels();
    for (const option of [...sel.options, ...$('exportChannel').options]) optionText(option);
    selTitle();
    playerControls(); renderSetSummary(); renderDataStatus();
    const now = tNow(); navigationLabels(now, hAt(now)); digitalTick(now); conningTick(now); seqCur = -2; eventTick(now); rawTick(now); shipLast = ''; shipTick(now);
    for (const u of radarUnits) u.img.title = tr('radar.enlarge');
    if (radarUnits.length) $('radarCount').title = tr('radar.sourceCount', { count: radarUnits.length });
    const mapStatus = $('mapstatus');
    if (mapStatus && $('map').dataset.navState === 'missing') mapStatus.textContent = tr(own.length ? 'map.missingNow' : 'map.noTrack');
  };
  if (activeLanguageRefresh) languageRefresh.delete(activeLanguageRefresh);
  activeLanguageRefresh = refreshMainLanguage; languageRefresh.add(refreshMainLanguage);
  window.addEventListener('pagehide', () => languageRefresh.delete(refreshMainLanguage));
}
})();
