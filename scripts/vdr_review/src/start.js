// @ts-check
// 開始頁：從打開工具到按「開始載入」。選或拖入資料夾、找到哪幾份錄音、資料夾裡有什麼、事故時間與起訖、時區、案件名稱、開過的資料夾，以及瀏覽器裡
// 還留著的逐字稿。選好的由 begin() 交給 app.js 載入：不能載入時說明原因；載入期間鎖住本頁，失敗時帶著原因回來。可在 Node 載入。
// The first page, from opening the tool to "Load recording": a folder chosen or dropped, the recordings found in it, what they hold, the time of the
// accident or a period of one's own, the time zone and the name of the case, the folders opened before, and the lines still kept in this browser.
// begin() hands the choice over to app.js, which loads it, or says why it cannot be loaded; while loading the page is locked, and failed() opens it
// again with the reason. Loads in Node.
(function (/** @type {any} */ root) {
  'use strict';

  // Where no channel has a file for more than half a minute, in order of time, in ms. (A second lost between two files is no news here.)
  function silentSpans(audio) {
    const iv = Object.values(audio).flat().map(f => [f.start, f.start + f.duration * 1000]).sort((a, b) => a[0] - b[0]), spans = [];
    let end = iv.length ? iv[0][0] : 0;
    for (const [a, b] of iv) { if (a - end > 30000) spans.push([end, a]); end = Math.max(end, b); }
    return spans;
  }

  /**
   * @param {Pick<VDRViewContext, '$' | 'tr' | 'esc' | 'html' | 'text' | 'errorText' | 'fileError' | 'firstFiles' | 'fmtDT' | 'chLabel' | 'tz'> & {
   *   parseDT: (s: string) => number | null, setTz: (seconds: number) => void, zoneChanged: (hours: number) => void, redrawTexts: () => void,
   *   codecName: (codec: string) => string, blockJobs: () => { run: any, close: () => void }, warmAudio: (audio: any) => void,
   *   S: VDRFolderState, knownAs: (cls: VDRRecordingFiles) => Promise<VDRKnownRecording>, periodSet: () => void, readShips: (files: File[], alone: boolean) => Promise<any> }} deps
   *   S: what loading and the other parts read of the recording chosen is written here, and dropped with every new choice: `cls` (its files by kind),
   *   `cover` (from, to), `indexKey`, `indexReuse`, `indexScreens`, `identity` where no file has to be read for it, and `loading`;
   *   setTz: the time zone of the page, in seconds; zoneChanged: it was set, so the AIS files follow it; redrawTexts: every text shown is written
   *   anew; blockJobs: the workers that index the files of FURUNO and HLD-B; warmAudio: a recording was found, its decoders may start;
   *   knownAs: the id of a recording whose files are all hashed, and the one under which work on it is kept; periodSet: the period that would be loaded
   *   (`period`) may be another one now; readShips: AIS files were dropped, to go with the recording chosen or alone. `lock`, which is given back, belongs after every
   *   redrawing of the page: what is written anew while a recording is loading would be open again
   */
  function create({ $, tr, esc, html, text, errorText, fileError, firstFiles, fmtDT, chLabel, tz, S, parseDT, setTz, zoneChanged, redrawTexts, codecName, blockJobs, warmAudio, knownAs, periodSet, readShips }) {
    const errHTML = (/** @type {string} */ m) => '<span class="err">' + esc(m) + '</span>';
    /** What only this page has to know. `selection` counts the choices of a folder, so that a slower earlier one never writes over the latest, and
     *  `picker` does the same for the questions the browser asks; `all`: the whole recording was asked for; `alone`: there is no recording, and the
     *  AIS files are what is opened. @type {any} */
    const P = { selection: 0 };

    // ---------- 1. 選資料夾 ----------
    // Real buttons open the hidden pickers, so Tab, Enter and Space reach the first step.
    // Chrome and Edge can remember a chosen folder (a read permission kept in this browser), so the next visit
    // reopens it with one click. Other browsers use the folder input, which cannot be remembered.
    $('fdirBtn').onclick = () => { if (VDRLocal.canRemember()) pickFolder(); else $('fdir').click(); };
    $('fdir').onchange = (e) => {
      // The browser lists a folder before it hands it over, and a recording may be loading by then: that one stays. The field is
      // emptied, because the same folder chosen again would not be reported.
      if (S.loading) { e.target.value = ''; return; }
      return selectEntries(e.target.files, { fromInput: true });
    };
    // Inputs of step 2, kept with a remembered folder so continuing restores the same window.
    const WINDOW_INPUTS = ['tz', 'evtdate', 'evt', 'span', 'wstart', 'wend', 'cname'];
    // What is typed while no recording is ready, before the folder is chosen as well as while it is read, stays as it is afterwards.
    const typedEarly = new Set();
    for (const id of WINDOW_INPUTS) $(id).addEventListener('input', () => { if (!P.canLoad || P.alone) for (const x of id === 'wstart' || id === 'wend' ? [id, 'evt'] : [id]) typedEarly.add(x); });
    /** The inputs and the recording they are for: which one of the folder, and its first and last moment. */
    const windowInputs = () => ({ ...Object.fromEntries(WINDOW_INPUTS.map((id) => [id, timeText(id)])), all: !!P.all, source: P.sources?.chosen ?? null, cover: S.cover });
    function restoreZone(saved) {
      const zone = typeof saved.tz === 'string' && !typedEarly.has('tz') ? typedZone(saved.tz) : null;
      if (zone != null) { $('tz').value = saved.tz; setTz(Math.round(zone * 3600)); zoneChanged(zone); zoneSign(); }
    }
    function restoreWindow(saved) {
      restoreZone(saved);
      for (const id of WINDOW_INPUTS.slice(1)) if (!typedEarly.has(id) && typeof saved[id] === 'string' && saved[id].length <= 200) { if (id === 'wstart' || id === 'wend') fillTime(id, saved[id]); else $(id).value = saved[id]; }
      P.all = saved.all === true && !['evt', 'evtdate', 'span'].some((id) => typedEarly.has(id));
      // Another zone was typed meanwhile: the period that was kept is still the same one.
      const zone = typedEarly.has('tz') ? typedZone(String(saved.tz)) : null;
      if (zone != null) for (const id of ['wstart', 'wend']) if (!typedEarly.has(id)) { const t = ReviewState.parseDateTime(timeText(id), zone * 3600); if (t != null) fillTime(id, fmtDT(t)); }
      setWindowFromEvent();
    }
    /** Whether the inputs kept are for the recording chosen: a folder can hold several, and another one by now. */
    function ofRecording(saved) {
      const zone = typedZone(String(saved.tz)), [from, to] = ['wstart', 'wend'].map((id) => zone == null ? null : ReviewState.parseDateTime(String(saved[id]), zone * 3600));
      return from != null && to != null && from >= S.cover[0] - 1000 && to <= S.cover[1] + 1000
        && (!saved.source || !P.sources || saved.source === P.sources.chosen) && (saved.cover || S.cover).every((t, i) => Math.abs(t - S.cover[i]) <= 1000);
    }
    // A browser that cannot remember a folder keeps its inputs beside the lines typed for the recording; they are cleared with them.
    // Found by the recording itself, they are for it wherever its folder lies now.
    const inputsKey = (recording) => 'vdrreview4:' + recording + ':window';
    async function inputsBesideLines(cls) {
      try { const kept = hashed(cls) ? JSON.parse(localStorage.getItem(inputsKey((await knownAs(cls)).recording)) || 'null') : null; return kept && { ...kept, source: null }; } catch (e) { return null; }
    }
    /** Every reader reports after each file: that is where the reading for a choice ends that a later one has overtaken. @param {number} selection */
    const stillChosen = (selection) => { if (selection !== P.selection) throw new Error('overtaken'); };
    async function selectEntries(files, { selection = ++P.selection, folderId = null, restore = null, fresh = false, fromInput = false, source = null } = {}) {
      dropRecording(); P.sources = null;
      P.entries = fromInput ? (files.length ? null : []) : files; P.folderId = folderId; S.indexKey = null; S.indexReuse = null; S.indexScreens = null; P.indexError = null;
      const box = $('dirsum'); box.hidden = false;
      if (!files.length) { box.removeAttribute('aria-busy'); text('dirsum', 'noFiles'); return; }
      box.setAttribute('aria-busy', 'true'); // until the summary below is final
      const zoneBefore = $('tz').value;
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
            if (selection !== P.selection) return;
            started = performance.now();
          }
        }
        P.entries = files = entries;
      }
      // A folder can hold several recordings: ships, exports or recorders. With more than one that has audio,
      // open the one asked for (a remembered choice) or list them; record folders without audio are left out.
      const found = await VDR.findSources(files);
      if (selection !== P.selection) return;
      const playable = found.filter((s) => s.audio);
      if (playable.length) $('recentFolders').open = false;   // no other folder stands between this one and the button that loads it
      if (found.length > 1 && playable.length) {
        const chosen = playable.length === 1 ? playable[0] : playable.find((s) => s.key === source);
        if (playable.length > 1) P.sources = { all: files, list: playable, found, chosen: chosen?.key ?? null, folderId, restore };
        if (!chosen) { showSources(); return; }
        P.entries = files = VDR.sourceEntries(files, found, chosen);
        if (folderId && playable.length > 1) VDRLocal.updateFolder(folderId, { source: chosen.key }).catch(() => {});
      }
      // Reused only when every recording and log file has the same path, size and modified time and the tool
      // version is the same. Remembering is a convenience: if browser storage fails, the folder is read in full.
      let cached = null;
      try {
        // Building a large key yields to user input. A newer selection owns
        // the index slot as soon as it starts, even while walking its folders.
        const key = await VDRLocal.folderKey(files, BUILD_INFO.version, VDRProject.sha256, VDR.recognizedPath);
        if (selection !== P.selection) return;
        S.indexKey = key;
        if (key && !fresh && VDRLocal.available()) cached = await VDRLocal.getIndex(key, Date.now());
      }
      catch (e) { cached = null; }
      if (selection !== P.selection) return;
      // The saved object is already keyed by path. Resolve entries on demand
      // during the yielding index pass instead of building another whole Map.
      const known = cached ? { get(path) {
        if (!Object.prototype.hasOwnProperty.call(cached.files, path)) return;
        const v = cached.files[path];
        if (v.furuno || v.hldb || v.dm100 || v.vee || v.itu) return v;
        if (v.aac) return { ...v.aac, sha256: v.sha256 };
      } } : null;
      const dirbar = $('dirbar'), showProgress = (done, total) => {
        stillChosen(selection);
        if (P.indexError || (done % 10 && done !== total)) return;
        $('dirprog').hidden = false; dirbar.style.width = (done / total * 100).toFixed(1) + '%';
        text('dirsum', 'indexingProgress', { done, total, percent: Math.floor(done / total * 100) });
      };
      const jobs = blockJobs();
      try { const cls = await VDR.indexEntries(files, showProgress, { hash: VDRProject.sha256, known, run: jobs.run }); if (selection !== P.selection) return; S.cls = cls; }
      catch (err) {
        if (selection !== P.selection) return;
        // Several record folders, none with audio: say what is there rather than "several recordings".
        if (found.length > 1 && !playable.length) { await showNoAudio(files, selection); return; }
        P.indexError = err; $('dirprog').hidden = true; box.removeAttribute('aria-busy'); html('dirsum', () => sourceLine() + esc(fileError(P.indexError.path, P.indexError)));
        return;
      } finally { jobs.close(); }
      $('dirprog').hidden = true;
      if (cached && (!S.cls.vee || S.cls.vee.reused_index)) {
        for (const f of [...Object.values(S.cls.audio).flat(), ...S.cls.logs]) {
          const hash = cached.files[f.path]?.sha256;
          if (!f.sha256 && hash) f.sha256 = hash;
        }
        S.indexReuse = { files: Object.keys(cached.files).length, computedAt: cached.computedAt, identity: cached.identity };
        S.indexScreens = cached.screens || null;
      }
      cached = null;   // the lines written below would keep it for as long as the tool is open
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
          if (selection !== P.selection) return;
          arr.rate = r.rate;
          lines.push(() => esc(tr('audioRow', { channel: chLabel(c, r.rate, true), count: arr.length, codec: codecName(r.codec) })));
        } catch (err) {
          if (selection !== P.selection) return;
          bad++;
          probs.push(() => c + ': ' + errorText(err));
          lines.push(() => esc(c) + ': ' + esc(errorText(err)));
        }
      }
      // Times are entered and shown to the millisecond; round outward so the whole recording stays inside (HLD-B starts fall between milliseconds).
      S.cover = [Math.floor(first), Math.ceil(last)];
      if (!fresh) {
        let same = restore && ofRecording(restore) ? restore : null;
        if (!same) { const kept = await inputsBesideLines(S.cls); if (selection !== P.selection) return; if (kept && ofRecording(kept)) same = kept; }
        if (same) restoreZone(same); else if (restore) restoreZone({ tz: zoneBefore });
        restore = same;
      }
      const ok = bad < ch.length;
      const logsCount = S.cls.logs.length, unsupportedCount = S.cls.unsupportedLogs.length, fu = S.cls.furuno;
      // A JRC Audio folder by itself works for sound. The navigation data is in its sibling Log.
      const noLogs = ch.some(c => /(^|[\\/])Audio[\\/]\d{12}[\\/][^\\/]+$/i.test(S.cls.audio[c][0]?.path || '')) ? 'logsBesideAudio' : 'logsAbsent';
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
      // NVR-9000-style export: periods and files; screens are not read.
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
      // Pictures of a JRC or FURUNO recording: the index knows of them. The lines of the other makers name theirs.
      const pictures = fu ? Object.keys(fu.members).some((name) => /^radar\d/.test(name)) : !hl && !dm && !vx && !!S.cls.screens?.length;
      const emptyLogs = S.cls.logs.filter((l) => (l.size ?? l.file?.size) === 0).length;
      const zone = () => (tz() >= 0 ? '+' : '') + tz() / 3600, runs = (ix || vx || dm || hl)?.alignment;
      const timing = () => runs ? tr('recordTimingRuns', { zone: zone(), off: Math.max(0, ...Object.values(runs).flat().map(r => r.max_off_s)).toFixed(2) })
        : fu ? tr('recordTimingFuruno', { zone: zone(), shift: Math.max(...Object.values(fu.alignment).flat().map(r => -r.shift_s), 0).toFixed(2) })
        : tr('recordTiming', { zone: zone() });
      html('dirsum', () => sourceLine() + (ok ? '<span class="ok">' + esc(tr('audioFound', { count: ch.length - bad, start: fmtDT(first), end: fmtDT(last) })) + '</span>' : errHTML(tr('audioUnreadable')))
        + unreadLine() + silentLine() + furunoLines() + hldbLines() + dm100Lines() + veeLines() + ituLines()
        + (S.cls.outsideRoot?.length ? '<br><span class="warn">' + esc(tr('outsideRoot', { count: S.cls.outsideRoot.length })) + '</span>' : '')
        + (pictures ? '<br><span class="ok">' + esc(tr('picturesFound')) + '</span>' : '')
        + '<br>' + (logsCount ? '<span class="ok">' + esc(tr('logsFound')) + '</span>' : '<span class="warn">' + esc(tr(unsupportedCount ? 'logsUnsupported' : noLogs, { count: unsupportedCount })) + '</span>')
        + (emptyLogs ? '<br><span class="warn">' + esc(tr('logsEmpty', { count: emptyLogs })) + '</span>' : '')
        + (probs.length ? '<br><span class="warn">⚠ ' + esc(probs.map(read => read()).join('; ')) + '</span>' : '')
        + (S.indexReuse ? '<br><span class="note">' + esc(tr('indexReused', { count: S.indexReuse.files, date: fmtDT(S.indexReuse.computedAt) })) + '</span> <button type="button" id="indexFresh" class="ghost">' + esc(tr('indexFresh')) + '</button>' : '')
        + (restore ? '<br><span class="note">' + esc(tr('windowRestored')) + '</span>' : '')
        + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + lines.map(line => line()).join('<br>') + '<br>' + coverage() + esc(timing()) + '</details>');
      fillPeriod(first, last);
      if (restore) restoreWindow(restore);
      P.canLoad = ok; $('loadbtn').disabled = !ok || P.held; box.removeAttribute('aria-busy'); periodSet();
      if (folderId) VDRLocal.updateFolder(folderId, { cover: S.cover }).catch(() => {}).then(renderRecent); else renderKept().catch(() => {});
    }
    /** The day and the period of what was chosen, except where something was typed before. */
    function fillPeriod(/** @type {number} */ first, /** @type {number} */ last) {
      if (!typedEarly.has('evtdate')) $('evtdate').value = recordingDay();
      for (const [id, t] of /** @type {[string, number][]} */ ([['wstart', first], ['wend', last]])) if (P.all || !typedEarly.has(id)) fillTime(id, fmtDT(t)); else if (document.activeElement !== $(id)) giveDate(id);
      setWindowFromEvent();
    }
    /** What was read of the recording chosen before no longer applies, nor what was typed for it. */
    function dropRecording() {
      if (P.alone) html('winsum', () => '');
      else if (P.canLoad) { typedEarly.clear(); $('cname').value = $('evt').value = ''; }
      S.cls = S.cover = S.identity = S.contents = S.jrcConfig = null; P.keptHere = undefined; P.canLoad = P.all = false; $('loadbtn').disabled = true;
      nameWhole(false); showKept(); periodSet();
    }
    /** The button for all of it says what there is. */
    function nameWhole(/** @type {boolean} */ alone) {
      if (!!P.alone === alone) return;
      P.alone = alone; $('allRecording').dataset.i18n = alone ? 'ui.wholeTracks' : 'ui.wholeRecording'; $('allRecording').textContent = VDRI18n.t($('allRecording').dataset.i18n);
    }
    // ---------- 1b. 沒有 VDR，只開 AIS 檔 ----------
    /** AIS files were chosen to be opened without a recording: like any new choice they replace what was chosen before. */
    function shipsAlone() { noFolder(() => esc(tr('reading'))); nameWhole(true); }
    /**
     * AIS files were read, or their times moved with the zone. With a recording they are added to it; without one they are what is opened, unless a folder is being read or something is still said about one.
     * @param {[number, number] | null} span the first and the last position in UTC ms, null when none could be read
     */
    function ships(span) {
      if (S.loading || S.cls || !P.alone && (!span || !$('dirsum').hidden)) return;
      if (!P.alone) shipsAlone();
      P.canLoad = !!span; $('loadbtn').disabled = !span || !!P.held;
      S.cover = span && [Math.floor(span[0]), Math.max(Math.ceil(span[1]), Math.floor(span[0]) + 1000)];
      html('dirsum', () => S.csvReport() + (S.cover ? '<br><span class="note">' + esc(tr('shipsAlone')) + '</span>' : ''));
      if (S.cover) fillPeriod(...S.cover); else html('winsum', () => '');
    }
    // Read the same files again without the kept index, keeping the window the user has now.
    $('dirsum').addEventListener('click', (e) => {
      if (S.loading) return;
      const pick = e.target.closest?.('[data-source]');
      if (pick && P.sources) {
        const s = P.sources.list[+pick.dataset.source], { all, folderId, restore } = P.sources;
        if (s) selectEntries(all, { folderId, source: s.key, restore });
      } else if (e.target.id === 'sourceSwitch' && P.sources) {
        // Back to the list: whatever was read for the current choice no longer applies.
        P.selection++; dropRecording(); P.entries = P.sources.all; typedEarly.clear();
        showSources();
      } else if (e.target.id === 'indexFresh' && P.entries) selectEntries(P.sources ? P.sources.all : P.entries, { folderId: P.folderId, source: P.sources?.chosen ?? null, restore: windowInputs(), fresh: true });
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
      html('dirsum', () => '<span class="warn">' + esc(tr('sourcesFound', { count: P.sources.list.length })) + '</span>'
        + P.sources.list.map((s, i) => '<div class="recentrow"><button type="button" class="btn2" data-source="' + i + '">' + esc(sourceName(s))
          + '</button> <span class="note">' + esc(sourceDetail(s)) + '</span></div>').join(''));
    }
    // Why a folder gave no recording (#58): what it holds, by kind and file extension (never names), and the layouts read.
    const LAYOUTS = ['jrc18', 'jrc19', 'furuno', 'hldb', 'dm100', 'vee', 'itu'];
    async function showNoAudio(files, selection) {
      const why = await VDR.explainNoAudio(files);
      if (selection !== P.selection) return;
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
      const s = P.sources?.list.find((x) => x.key === P.sources.chosen);
      return !s ? '' : '<span class="note">' + esc(tr('sourceOpened', { count: P.sources.list.length, name: sourceName(s) }))
        + '</span> <button type="button" id="sourceSwitch" class="ghost">' + esc(tr('sourceSwitch')) + '</button><br>';
    }
    /** A message where the summary was: like any new choice, it replaces the folder chosen before. @param {() => string} render */
    function noFolder(render) {
      P.selection++; dropRecording(); P.sources = null; P.entries = null;
      $('dirsum').hidden = false; $('dirsum').removeAttribute('aria-busy'); $('dirprog').hidden = true;
      html('dirsum', render);
    }
    // Permission and IndexedDB requests can outlive a more recent choice, even
    // before walking the folder. A dismissed picker leaves the active index alone.
    function folderRequest() {
      const request = P.picker = {}, selection = P.selection;
      return () => P.picker === request && P.selection === selection && !S.loading;
    }
    async function pickFolder() {
      const current = folderRequest();
      let handle;
      try { handle = await /** @type {any} */ (window).showDirectoryPicker({ id: 'vdr-source', mode: 'read' }); }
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
      await openHandle(handle, again(folder));
    }
    /** A folder opened before gets back what was chosen for it, whichever way it is opened again. Up to version 1.60.0 the inputs did not say for which recording they are. */
    const again = (folder) => ({ folderId: folder?.id || null, restore: folder?.inputs ? { source: folder.source, cover: folder.cover, ...folder.inputs } : null, source: folder?.source || null });
    async function openHandle(handle, options) { return openHandles([handle], options); }
    // Folders are walked one after another; a dropped file (a Danelec .vee) is one entry named after itself.
    async function openHandles(handles, options) {
      const selection = ++P.selection, box = $('dirsum');
      dropRecording();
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
          const listed = await VDRLocal.walkFolder(failed, VDR.listedPath, (count) => { stillChosen(selection); text('dirsum', 'listingFolder', { count: before + count }); });
          // A folder can have more entries than the browser allows arguments in a single call.
          for (const entry of listed) entries.push(entry);
        }
      }
      catch (e) {
        if (selection === P.selection) {
          box.removeAttribute('aria-busy'); P.walkError = { name: failed.name, e };
          html('dirsum', () => errHTML(tr('recentMissing', { name: P.walkError.name })) + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + esc(errorText(P.walkError.e)) + '</details>');
        }
        return;
      }
      if (selection !== P.selection) return;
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
      const taken = [...e.dataTransfer.items].filter((item) => item.kind === 'file').map((/** @type {any} */ item) => ({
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
      if (!folders.length && files.every((h) => /\.(?:csv|zip)$/i.test(h.name))) {
        // Tables of AIS positions. A ZIP without a table is something else, and is not read whole to find that out.
        const read = [];
        let table = false;
        try { for (const h of files) { const file = await h.getFile(); read.push(file); table ||= /\.csv$/i.test(file.name) || await AISCSV.namesTable(file); } } catch (e) { table = false; }
        if (!current()) return;
        if (table) { if (S.cls) $('extraData').open = true; await readShips(read, !S.cls); return; }
      }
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
      await openHandles(handles, again(folder));
    }
    // Folders opened before, newest first. Continuing asks the browser for read permission again when needed.
    async function renderRecent() {
      const request = P.recentRequest = {};
      let list = [];
      if (VDRLocal.canRemember()) { try { list = await VDRLocal.listFolders(); } catch (e) { list = []; } }
      if (P.recentRequest !== request) return;
      if (!P.recent) $('recentFolders').open = !!list.length;   // on arrival; it folds once a folder with a recording is chosen
      P.recent = list; $('recentFolders').hidden = !list.length;
      const detail = (f) => f.cover ? tr('recentRange', { start: fmtDT(f.cover[0]), end: fmtDT(f.cover[1]) }) : tr('recentUsed', { date: fmtDT(f.usedAt) });
      html('recentFolders', () => '<summary class="note">' + esc(tr('recentTitle')) + '</summary>' + P.recent.map((f, i) =>
        '<div class="recentrow"><button type="button" class="btn2" data-recent="' + i + '">' + esc(tr('recentOpen', { name: f.name })) + '</button> <span class="note">' + esc(detail(f)) + '</span> <button type="button" class="ghost" data-forget="' + i + '">' + esc(tr('recentForget')) + '</button></div>').join(''));
      lock();
      renderKept().catch(() => {});
    }
    const hashed = (cls) => Object.values(cls.audio).flat().concat(cls.logs).every((f) => f.sha256 || f.block?.sha256);
    // Lines typed on earlier visits are still in this browser, which nothing else on the first page says.
    // P.keptHere: those of the recording chosen, null when it has none, undefined while the recording is not known.
    async function renderKept() {
      P.kept = ReviewState.keptLines(() => localStorage, (copy) => VDRProject.createProject(copy));
      if (P.keptHere) P.keptHere = P.kept.find((k) => k.recording === P.keptHere.recording) || null;
      showKept();
      // The recording chosen is known here as soon as every file has its hash; none is read for this.
      const cls = S.cls;
      if (!cls || !P.kept.length || !hashed(cls)) return;
      const { identity, recording } = await knownAs(cls);
      if (S.cls !== cls) return;
      S.identity = identity; P.keptHere = P.kept.find((k) => k.recording === recording) || null;
      showKept();
    }
    /** One line with the button that goes on: of the recording chosen once it is known, until then of the one worked on last. */
    function showKept() {
      const kept = P.keptHere === undefined ? P.kept?.[0] : P.keptHere;
      $('keptLines').hidden = !kept;
      if (!kept) return;
      // The folder is named only while it opens this recording, and not another one it holds.
      const minute = (ms) => fmtDT(ms).slice(0, 16), name = P.recent?.find((f) => f.identity === kept.recording && (f.inputs?.source ?? f.source) === f.source)?.name;
      html('keptLines', () => esc(P.keptHere ? tr('keptHere', { count: kept.count, date: minute(kept.saved) }) : tr('keptLines', { count: kept.count, date: minute(kept.saved),
        name: name ?? tr('keptFrom', { time: minute(kept.start) }), more: P.kept.length > 1 ? tr('keptMore', { count: P.kept.length - 1 }) : '', press: name == null ? tr('keptChoose') : tr('keptContinue', { name }) })));
    }
    $('recentFolders').addEventListener('click', async (e) => {
      const open = e.target.closest('[data-recent]'), forget = e.target.closest('[data-forget]');
      const folder = open ? P.recent?.[+open.dataset.recent] : forget ? P.recent?.[+forget.dataset.forget] : null;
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
      await openHandle(folder.handle, again(folder));
    });
    renderRecent();

    // ---------- 2. 事故時間 → 載入時段 ----------
    // 時段長度以整數分鐘顯示，滿一小時寫成「X 小時 Y 分」；不到十分鐘的寫到秒。
    function windowLength(ms) {
      const s = Math.round(ms / 1000);
      if (s < 600 && s % 60) return s < 60 ? tr('seconds', { seconds: s }) : tr('duration', { minutes: Math.floor(s / 60), seconds: s % 60 });
      const minutes = Math.max(1, Math.round(ms / 60000)), hours = Math.floor(minutes / 60);
      return hours ? tr('hoursMinutes', { hours, minutes: minutes % 60 }) : tr('minutesOnly', { minutes });
    }
    // The fields of the period show whole seconds. What they were filled with keeps its milliseconds until somebody types there.
    const exact = {}, toSecond = (text) => text.replace(/(:\d\d)\.\d+$/, '$1');
    function fillTime(id, text) { exact[id] = text; $(id).value = toSecond(text); }
    const timeText = (id) => exact[id] != null && $(id).value === toSecond(exact[id]) ? exact[id] : $(id).value;
    /** The moment in one of these fields: a time without its date belongs to the recording, as in the field to go to a time. */
    const fieldTime = (id) => S.cover ? ReviewState.timeWithin(ReviewState.withColons(timeText(id)), S.cover[0], S.cover[1], parseDT, fmtDT) : parseDT(timeText(id));
    /** The day of the accident time: the one given or, for a recording on two days, the one on which the time falls inside it. */
    function eventDay() {
      const t = $('evtdate').value ? null : ReviewState.timeWithin(ReviewState.withColons($('evt').value), S.cover[0], S.cover[1], parseDT, fmtDT);
      return t == null ? $('evtdate').value : fmtDT(t).slice(0, 10);
    }
    /** The period in its two fields. It may begin before the recording or end after it: what was recorded of it is loaded. Whole seconds are shown, so less than a second is no difference. */
    function typedPeriod() {
      const from = fieldTime('wstart'), to = fieldTime('wend'), [first, last] = S.cover;
      return from == null || to == null || from >= last || to <= first ? [from, to] : [from < first - 1000 ? first : from, to > last + 1000 ? last : to];
    }
    /** Why this period cannot be loaded, null when it can. */
    function refusal(from, to) {
      if (from == null || to == null) return 'invalidDate';
      if (to <= from) return 'endAfterStart';
      // Tested against the files themselves: a period inside a break has nothing to load, and says so before anything is read.
      if (S.cls ? !Object.values(S.cls.audio).some(list => list.some(f => f.start < to && f.start + f.duration * 1000 > from))
        : !Object.values(S.csv.tracks).some(track => (track[VDRViewUtil.upTo(track, to) - 1]?.[0] ?? -Infinity) >= from)) return S.cls ? 'noAudio' : 'noShips';
      // Files with a wrong date can lie years apart, and the seconds between them are more than a page can hold; half a year still fits.
      return to - from > 180 * 86400000 ? 'periodTooLong' : null;
    }
    // P.all: all of the recording was asked for with an accident time, which then only says where to begin.
    function setWindowFromEvent() { showPeriod(); periodSet(); }
    function showPeriod() {
      P.eventError = null;
      const typed = !!$('evt').value.trim(), around = typed && !P.all;
      // 前後分鐘只在時段依事故時間決定時才用到；其他時候停用，避免誤以為只載入一段。
      $('span').disabled = !around;
      if (!S.cover) return;
      const zone = (tz() >= 0 ? '+' : '') + tz() / 3600;
      if (typed) {
        let period;
        try { period = VDRMedia.eventWindow(S.cover, eventDay(), $('evt').value, +$('span').value, tz()); }
        catch (err) { P.eventError = err; html('winsum', () => errHTML(errorText(err))); return; }
        if (P.all) period = S.cover;
        fillTime('wstart', fmtDT(period[0])); fillTime('wend', fmtDT(period[1]));
      }
      const [a, b] = typedPeriod(), no = refusal(a, b);
      if (no) { html('winsum', () => errHTML(tr(no))); return; }
      const start = toSecond(fmtDT(a)), end = toSecond(fmtDT(b));
      if (around) { text('winsum', 'loadWindowMinutes', { start, end, zone, minutes: Math.round((b - a) / 60000) }); return; }
      const whole = Math.abs(a - S.cover[0]) < 1000 && Math.abs(b - S.cover[1]) < 1000;
      html('winsum', () => esc(tr(!whole ? 'loadWindowCustom' : S.cls ? 'loadWindowWhole' : 'loadWindowShips', { start, end, zone, duration: windowLength(b - a) })));
    }
    /** A time left without its date gets it. */
    function giveDate(id) { const t = fieldTime(id); if (t != null && parseDT(timeText(id)) == null) fillTime(id, fmtDT(t)); }
    $('evt').addEventListener('change', () => { const typed = $('evt').value, clock = ReviewState.withColons(typed); if (clock !== typed) { $('evt').value = clock; setWindowFromEvent(); } });
    for (const [id, type] of [['evt', 'input'], ['evtdate', 'input'], ['span', 'change']]) $(id).addEventListener(type, () => { P.all = false; setWindowFromEvent(); });
    $('allRecording').onclick = () => {
      if (!S.cover) return;
      fillTime('wstart', fmtDT(S.cover[0])); fillTime('wend', fmtDT(S.cover[1]));
      P.all = true; setWindowFromEvent();
      if (P.eventError) { $('evt').value = ''; setWindowFromEvent(); }   // an accident time that is not in the recording does not stand in the way of all of it
    };
    for (const id of ['wstart', 'wend']) {
      $(id).addEventListener('input', () => { delete exact[id]; $('evt').value = ''; P.all = false; setWindowFromEvent(); });
      $(id).addEventListener('change', () => giveDate(id));
    }
    // The zone field shows its sign (UTC +8, UTC -5). On a first visit it starts at this computer's own offset, so Taiwan
    // stays +8 and other places do not silently get +8; a zone remembered with a folder still comes first (restoreZone).
    function zoneSign() { $('tzSign').textContent = +$('tz').value < 0 ? '' : '+'; }
    $('tz').addEventListener('input', zoneSign); // typing and the spinner both send 'input'
    {
      const browserZone = Math.round(-new Date().getTimezoneOffset() / 15) / 4;
      if (Number.isFinite(browserZone) && browserZone >= -12 && browserZone <= 14) { $('tz').value = String(browserZone); setTz(Math.round(browserZone * 3600)); }
      zoneSign();
    }
    $('tz').addEventListener('change', () => {
      const z = typedZone(); if (z == null) { html('winsum', () => errHTML(tr('invalidZone'))); return; }
      // Start and end stay the same moments; the date does too while it is the one filled in here.
      const a = fieldTime('wstart'), b = fieldTime('wend'), filled = S.cover && $('evtdate').value === recordingDay();
      const from = S.cover?.[0];
      setTz(Math.round(z * 3600)); zoneChanged(z);
      const by = from == null ? 0 : (S.cover?.[0] ?? from) - from;   // AIS files alone whose times name no zone move with the page's, and the period with them
      if (a != null) fillTime('wstart', fmtDT(a + by));
      if (b != null) fillTime('wend', fmtDT(b + by));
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

    /** The period that would be loaded now, null when there is none. @returns {[number, number] | null} */
    function period() {
      if (!P.canLoad || S.loading || P.eventError) return null;
      const [from, to] = typedPeriod();
      return refusal(from, to) ? null : [from, to];
    }

    // ---------- 3. 交出去載入 ----------
    /** While the AIS files chosen beside the recording are being read nothing can be loaded. @param {boolean} on */
    function hold(on) { P.held = on; $('loadbtn').disabled = on || !P.canLoad; }
    /**
     * "Load recording" was pressed: the choice, with the page locked while it loads; null, and the reason beside the button, when it cannot be loaded.
     * @returns {{ W0: number, W1: number, incident: number | null, name: string } | null} the period and the time of the accident (null when none is given)
     *   in UTC ms and the name of the case as typed; the recording itself is in S, the time zone has been set
     */
    function begin() {
      const zone = typedZone();
      if (zone == null) { text('loadmsg', 'invalidZone'); return null; }
      setTz(Math.round(zone * 3600));
      zoneChanged(zone);
      if (P.held) return null;   // AIS files are being read
      if (!S.cover) { text('loadmsg', 'selectSource'); return null; }
      if ($('evt').value.trim()) { setWindowFromEvent(); if (P.eventError) { const error = P.eventError; html('loadmsg', () => errHTML(errorText(error))); return null; } }
      const [W0, W1] = typedPeriod(), no = refusal(W0, W1);
      if (no) { html('loadmsg', () => errHTML(tr(no))); return null; }
      const typed = $('evt').value.trim() ? parseDT(eventDay() + ' ' + ReviewState.withColons($('evt').value)) : null;
      const incident = typed != null && typed < W0 && W0 < typed + 1000 ? W0 : typed;   // the second in which the recording begins
      S.loading = true; P.picker = null;
      $('loadmsg').setAttribute?.('aria-busy', 'true'); // the steps are not read out one by one, a reason to stop is
      $('loadbtn').disabled = true;
      lock();
      $('loadcancel').hidden = false; // nothing is set up until loading finishes, so a reload cancels cleanly
      remember(); // what was typed is still there after "Cancel"
      return { W0, W1, incident, name: $('cname').value.trim() };
    }
    /** While a recording is loading only "Cancel" can be pressed here, also after a part of the page was written anew. */
    function lock() {
      if (!S.loading || $('loadpane').hidden) return;
      P.locked = [...$('loadpane').querySelectorAll('input,select,button')].filter((n) => n.id !== 'loadcancel');
      for (const input of P.locked) input.disabled = true;
    }
    /** What was chosen here is kept for the next time the recording is opened. @param {string} [identity] the id under which work on it is kept, once it is known */
    function remember(identity) {
      if (P.folderId) VDRLocal.updateFolder(P.folderId, { ...(identity ? { identity } : {}), inputs: windowInputs(), cover: S.cover }).catch(() => {});
      else if (identity) try { localStorage.setItem(inputsKey(identity), JSON.stringify(windowInputs())); } catch (e) { /* a browser that keeps nothing */ }
    }
    /** Loading stopped: the page is back, open for another try, with the reason. @param {any} err */
    function failed(err) {
      S.loading = false; $('loadcancel').hidden = true; $('loadmsg').removeAttribute?.('aria-busy');
      $('mainpane').hidden = true; $('loadpane').hidden = false; document.body.classList.remove('reviewing'); // the reason stands on the start page
      // The tool's own reason stands beside it; what only the browser says is folded.
      html('loadmsg', () => VDRI18n.has(err?.i18nKey) ? errHTML(tr('loadFailedWith', { message: fileError(err.path, err) }))
        : errHTML(tr('loadFailed')) + '<details><summary class="note">' + esc(tr('details')) + '</summary>' + esc(errorText(err)) + '</details>');
      for (const input of P.locked) input.disabled = false;
      $('span').disabled = !$('evt').value.trim() || !!P.all;
      renderRecent();   // the folder is opened again with what was typed last
    }
    $('loadcancel').onclick = () => location.reload();
    /** The recording is open, and this page is not shown again: its lists, which grow with the whole recording, are let go. */
    function loaded() { P.entries = P.sources = S.indexScreens = null; }
    return { period, begin, remember, failed, loaded, hold, lock, renderRecent, ships, shipsAlone };
  }

  const api = { create, silentSpans };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDRStart = api;
})(typeof self !== 'undefined' ? self : this);
