// @ts-check
// 從資料夾到紀錄：辨識是哪種格式、把檔案排成一份錄音（indexEntries）、把 Log 讀成句子（parseLog），以及每個輸入送了哪些句子（streamSummary、sourceIndex）。
// 內容怎麼讀在別的檔：JRC 的檔案在 jrc.js，其他廠牌在 furuno.js、hldb.js、dm100.js、vee.js、itu.js；句子與本船航行資料在 nmea.js，AIS 在 ais.js，操船資料與警報在 conning.js。
// 其他部分只用 VDR 這一個名稱：那幾個檔給別人用的函式也由這裡交出去，見最後的 api。
// From a folder to records: which format it is, its files put in order as one recording (indexEntries), the log read as sentences (parseLog), and what each
// input sends (streamSummary, sourceIndex). How the contents are read is in other files: jrc.js for JRC, furuno.js, hldb.js, dm100.js, vee.js and itu.js
// for the others; nmea.js for sentences and the own ship's navigation, ais.js for AIS, conning.js for conning values and alarms.
// The rest of the tool knows the one name VDR: what those files offer to others is handed out here as well, see api at the end.
(function (/** @type {any} */ root) {
  'use strict';
  const inNode = typeof module !== 'undefined' && module.exports;
  const I18N = inNode ? require('./i18n_core.js') : root.VDRI18n;
  /** @type {typeof import('./nmea.js')} */
  const Nmea = inNode ? require('./nmea.js') : root.VDRNmea;
  /** @type {typeof import('./ais.js')} */
  const Ais = inNode ? require('./ais.js') : root.VDRAis;
  /** @type {typeof import('./conning.js')} */
  const Conning = inNode ? require('./conning.js') : root.VDRConning;
  /** @type {typeof import('./jrc.js')} */
  const Jrc = inNode ? require('./jrc.js') : root.VDRJrc;
  const { strictUtc, checksumOk, byPort, collectSeries, TIME_TYPES, TIME_ORDER, sentenceUtc, timeCheck } = Nmea;
  const { INDICATOR, ownReport, isEngineReport, engineReport, bellCodes, isSteeringReport, steeringReport, distanceLog } = Conning;
  const { CHANNEL_RE, readAudioRecord, parseOffsetLog, parseStampedLog } = Jrc;
  const coreError = (key, params) => I18N.error('core.' + key, params);
  // FURUNO Live Player 抽取資料夾另由 furuno.js 讀取；這裡只負責分流。
  const furuno = () => root.VDRFuruno || (typeof module !== 'undefined' && module.exports ? require('./furuno.js') : null);
  // HLD-B（Highlander）匯出資料夾另由 hldb.js 讀取。
  const hldb = () => root.VDRHldb || (typeof module !== 'undefined' && module.exports ? require('./hldb.js') : null);
  // 「年月日,時分秒,種類,序號」分檔匯出（Danelec DM100 式）另由 dm100.js 讀取。
  const dm100 = () => root.VDRDm100 || (typeof module !== 'undefined' && module.exports ? require('./dm100.js') : null);
  const vee = () => root.VDRVee || (typeof module !== 'undefined' && module.exports ? require('./vee.js') : null);
  const itu = () => root.VDRItu || (typeof module !== 'undefined' && module.exports ? require('./itu.js') : null);

  const AUDIO_RE = /^([AC]\d)(\d{2})(\d{2})(\d{2})\.dat$/i;
  // The last component follows the original /.+/ filename rule. In a
  // whole path it must also exclude both possible separators.
  const AAC_PATH = /(?:^|[\\/])audio[\\/](\d{12})[\\/](([AC]\d)_[^\\/\r\n\u2028\u2029]+\.dat)$/i;
  // L0mmsscc.log：每筆以分鐘內位移計時；L_mmsscc.log（Internal_Storage）：每筆自帶 UTC 時間。
  const LOG_RE = /^L(\d|_)(\d{2})(\d{2})(\d{2})\.log$/i;
  const FOLDER_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/;
  // visual/YYYYMMDDhhmm/D1_mmss00_X.dat：JCY-1900 每 15 秒一張的螢幕畫面（X、S＝雷達波段，E＝ECDIS）。
  const SCREEN_RE = /^([A-Z]\d)_(\d{2})(\d{2})(\d{2})_([A-Z])\.dat$/i;
  // Visual/YYYYMMDDhh00/R_mmsscc.dat：JCY-1800／1850 每 15 秒一張的雷達畫面（只觀察過 R＝雷達一台）。
  const OLD_SCREEN_RE = /^(R)_(\d{2})(\d{2})(\d{2})\.dat$/i;

  function folderUtc(fm) { return strictUtc(+fm[1], +fm[2], +fm[3], +fm[4], +fm[5]); }
  function pathUtc(fm, m) { return strictUtc(+fm[1], +fm[2], +fm[3], +fm[4], +m[2], +m[3], +m[4] * 10); }
  // 錄音的根：audio／log／visual（或 init）所在的資料夾；若那層是 Internal_Storage 就再往上一層。
  function storageRoot(base) {
    if (base[base.length - 1]?.toLowerCase() === 'internal_storage') base = base.slice(0, -1);
    return base.join('/');
  }
  function recordingRoot(parts) { return storageRoot(parts.slice(0, -3)); }
  function oneRoot(roots) {
    if (roots.size > 1) throw coreError('vdr.multipleRoots');
  }
  // result.unread: the files left out because they cannot be read, each with its path, the time its folder and name give and the
  // reason. A recording without any readable audio is refused with the first reason instead, as a kind this tool does not read.
  function checkUnread(result) {
    const files = result.unread;
    if (!files?.length) { delete result.unread; return result; }
    if (!Object.keys(result.audio).length) throw Object.assign(files[0].error, { path: files[0].path });
    files.sort((a, b) => a.path.localeCompare(b.path));
    return result;
  }
  function sortIndex(result) {
    for (const k of Object.keys(result.audio)) result.audio[k].sort((a, b) => a.start - b.start || a.path.localeCompare(b.path));
    result.logs.sort((a, b) => a.start - b.start);
    return result;
  }

  // 依路徑分類檔案；entries：[{path:'.../Audio/202601011000/A1000000.dat', file}]
  /** @param {any[]} entries @param {Iterable<string>} recordingRoots roots of the records found before, such as those in AAC */
  function classify(entries, recordingRoots = []) {
    const audio = {}, logs = [], screens = [], unsupportedLogs = [], skipped = [], roots = new Set(recordingRoots), configs = [], events = [], checks = [];
    for (const e of entries) {
      const parts = e.path.split(/[\\/]/);
      const name = parts[parts.length - 1], folder = parts[parts.length - 2] || '';
      const fm = FOLDER_RE.exec(folder);
      const kind = (parts[parts.length - 3] || '').toLowerCase();
      let m;
      if (fm && kind === 'audio' && (m = AUDIO_RE.exec(name))) {
        roots.add(recordingRoot(parts));
        const start = pathUtc(fm, m);
        if (folderUtc(fm) == null || start == null || !CHANNEL_RE.test(m[1].toUpperCase())) throw coreError('vdr.audioTime', { path: e.path });
        (audio[m[1].toUpperCase()] ||= []).push({ start, name, folder, path: e.path, file: e.file, size: e.size ?? e.file?.size });
      } else if (fm && kind === 'log' && (m = LOG_RE.exec(name))) {
        roots.add(recordingRoot(parts));
        const start = pathUtc(fm, m);
        if (folderUtc(fm) == null || start == null) throw coreError('vdr.logTime', { path: e.path });
        logs.push({ start, name, folder, path: e.path, file: e.file, size: e.size ?? e.file?.size, format: m[1] === '_' ? 'stamped' : 'offset' });
      } else if (fm && kind === 'visual' && (m = SCREEN_RE.exec(name)) && pathUtc(fm, m) != null) {
        // 螢幕畫面不影響錄音；時間不合理的檔只列在其他檔案。
        roots.add(recordingRoot(parts));
        screens.push({ start: pathUtc(fm, m), unit: m[1].toUpperCase(), band: m[5].toUpperCase(), name, folder, path: e.path, file: e.file, size: e.size ?? e.file?.size });
      } else if (fm && kind === 'visual' && (m = OLD_SCREEN_RE.exec(name)) && pathUtc(fm, m) != null) {
        roots.add(recordingRoot(parts));
        screens.push({ start: pathUtc(fm, m), unit: 'R1', band: '', legacy: true, name, folder, path: e.path, file: e.file, size: e.size ?? e.file?.size });
      } else if (eventPath(e.path)) {
        // Internal_Storage/event/event###.evt：VDR 自己的事件紀錄，不影響錄音；同一份錄音的才讀。
        events.push({ root: storageRoot(parts.slice(0, -2)), path: e.path, file: e.file, size: e.size ?? e.file?.size });
      } else if (checkPath(e.path)) {
        // Internal_Storage/test/<時間>/OP_<時間>.dat：在 OPU 做資料檢查時存下的判定結果，不影響錄音；同一份錄音的才讀。
        checks.push({ root: storageRoot(parts.slice(0, -3)), path: e.path, file: e.file, size: e.size ?? e.file?.size });
      } else if (configPath(e.path)) {
        // 設定檔不在日期資料夾內：Internal_Storage/init/vdrinfo.dat（1900）、Init/SysInfo.dat（1800／1850）。只用來標示聲道與感測器名稱，不影響錄音。
        configs.push({ root: storageRoot(parts.slice(0, -2)), path: e.path, file: e.file, size: e.size ?? e.file?.size });
      } else {
        if (kind === 'log' && /\.log$/i.test(name)) unsupportedLogs.push(e.path);
        skipped.push(e.path);
      }
    }
    oneRoot(roots);
    screens.sort((a, b) => a.start - b.start || a.unit.localeCompare(b.unit));
    // 同一份錄音的設定檔才用；有好幾個或對不上錄音就都只列在其他檔案。
    const mine = configs.filter((c) => roots.size ? roots.has(c.root) : configs.length === 1);
    const config = mine.length === 1 ? { path: mine[0].path, file: mine[0].file, size: mine[0].size } : null;
    for (const c of configs) if (!config || c.path !== config.path) skipped.push(c.path);
    function auxiliary(files) {
      const same = !roots.size && files.every(x => x.root === files[0].root);
      const selected = [];
      for (const x of files) {
        if (same || roots.has(x.root)) selected.push(x);
        else skipped.push(x.path);
      }
      return selected;
    }
    const eventFiles = auxiliary(events), checkFiles = auxiliary(checks);
    const outsideRoot = [...configs, ...events, ...checks].filter(x => roots.size && !roots.has(x.root)).map(x => x.path);
    return sortIndex({ audio, logs, screens, config, outsideRoot, events: eventFiles.map(({ path, file, size }) => ({ path, file, size })),
      checks: checkFiles.map(({ path, file, size }) => ({ path, file, size })), unsupportedLogs, skipped });
  }

  // 只有錄音（G.726、AAC）與航行 Log 會被讀取；其他檔只列出路徑。走訪資料夾時據此決定哪些檔要開啟。
  function jrcPath(path) {
    path = String(path);
    return AAC_PATH.test(path)
      || /(?:^|[\\/])(?:audio[\\/]\d{12}[\\/][AC]\d{7}\.dat|log[\\/]\d{12}[\\/]L[\d_]\d{6}\.log)$/i.test(path);
  }
  function recognizedPath(path) {
    return jrcPath(path) || (!screenPath(path) && (!!furuno()?.isFurunoPath(path) || !!hldb()?.isRecordPath(path)
      || !!dm100()?.isRecordPath(path) || !!vee()?.isVeePath(path) || !!itu()?.isRecordPath(path)));
  }
  // 螢幕畫面也要開檔，但不算進錄音識別碼與索引快取的鍵（加入前的案件仍對得上）。
  function screenPath(path) {
    const m = /(?:^|[\\/])visual[\\/]\d{12}[\\/]([^\\/]*)$/i.exec(String(path));
    return !!m && (SCREEN_RE.test(m[1]) || OLD_SCREEN_RE.test(m[1]));
  }
  // Internal_Storage/init/vdrinfo.dat（JCY-1900）、Init/SysInfo.dat（JCY-1800／1850）：設定（聲道位置、感測器名稱）。同樣要開檔但不算進錄音識別碼。
  function configPath(path) {
    return /(?:^|[\\/])init[\\/](?:vdrinfo|sysinfo)\.dat$/i.test(String(path));
  }
  // Internal_Storage/event/event###.evt（JCY-1900）、Event/event###.evt（JCY-1800／1850）：VDR 自己的事件紀錄。同樣要開檔但不算進錄音識別碼。
  function eventPath(path) {
    return /(?:^|[\\/])event[\\/]event\d{3}\.evt$/i.test(String(path));
  }
  // Internal_Storage/test/<16 位數時間>/OP_<同一時間>.dat（JCY-1900）：資料檢查的判定結果。同樣要開檔但不算進錄音識別碼；同資料夾其他檔只列路徑。
  function checkPath(path) {
    return /(?:^|[\\/])test[\\/](\d{16})[\\/]OP_\1\.dat$/i.test(String(path));
  }
  function listedPath(path) {
    // isHldbPath, isDm100Path and isItuPath also include their audio
    // and log records. Each recorder only needs to parse a name once.
    return jrcPath(path) || screenPath(path) || configPath(path) || eventPath(path) || checkPath(path)
      || !!furuno()?.isFurunoPath(path) || !!hldb()?.isHldbPath(path) || !!dm100()?.isDm100Path(path)
      || !!vee()?.isVeePath(path) || !!itu()?.isItuPath(path);
  }
  // 沿用先前完整讀過、且大小與修改時間都沒變的 AAC 記錄（呼叫端負責比對）。格式不完整就重新讀檔；
  // 播放時每個記錄仍會重算 SHA-256 並和這裡的值比對。
  function knownAac(known, e, channel) {
    const k = known && typeof known.get === 'function' ? known.get(e.path) : null;
    const ok = k && k.channel === channel && Number.isSafeInteger(k.start) && k.rate === (channel[0] === 'A' ? 16000 : 8000)
      && Number.isSafeInteger(k.frames) && k.frames > 0 && k.duration === k.frames * 1024 / k.rate
      && /^\d{16}$/.test(k.recordedTimestamp || '') && /^[0-9a-f]{64}$/.test(k.sha256 || '');
    return ok ? k : null;
  }

  // 讀取 AAC 的容器時間，不以資料夾分鐘猜測。逐檔驗證，不把音訊 payload 留在索引中。
  // onProgress(done, total)：每讀完一個 AAC 記錄回報一次；從光碟讀數千個檔要好幾分鐘，畫面需要進度。它丟出錯誤，就不再讀下一個檔（各格式都一樣）。
  // options.hash(buffer)：讀檔時順便算 SHA-256，之後算錄音識別碼不必再讀一次。
  // options.known：Map(path → 先前的記錄與 SHA-256)，命中的檔不再讀取；result.reused 為沿用的數量。
  // Reading files one by one waits on the browser for every file; a few reads at once are about three times
  // faster on a VDR export. Results keep the input order. After an error no further item starts, and the first item
  // with an error is named, whichever failed first: those before it have all been started, and are awaited.
  const READ_CONCURRENCY = 8;
  async function mapLimit(items, limit, fn, onDone) {
    const out = new Array(items.length);
    const pause = root.VDRProject?.createYieldPoint?.();
    const reads = [];
    let next = 0, done = 0, failed = false;
    const read = async i => {
      try { out[i] = await fn(items[i], i); } catch (error) { failed = true; return { error: I18N.lostFile(error, items[i]?.e?.path ?? items[i]?.path) }; }
    };
    const worker = async () => {
      while (!failed && next < items.length) {
        const i = next++;
        if (await (reads[i] = read(i))) for (const x of reads.slice(0, i + 1)) { const lost = await x; if (lost) throw lost.error; }
        if (failed) return; // a read still under way must not write its progress over the reason of the stop
        onDone?.(++done, items.length);
        const wait = pause?.(); if (wait) await wait;
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
    return out;
  }
  // Overlap independent reads, but deliver both their outputs and errors in
  // input order. The window bounds completed results too, even if the first
  // disk read is slow. One oversized or unknown-size input runs on its own.
  async function* orderedReads(items, read, sizeOf, limit = READ_CONCURRENCY) {
    const budget = 16 * 1024 * 1024, pending = [];
    let next = 0, bytes = 0, failed = false;
    async function start(item) {
      try { return { item, result: await read(item) }; }
      catch (error) { failed = true; return { error: I18N.lostFile(error, item?.e?.path ?? item?.path) }; }
    }
    while (next < items.length || pending.length) {
      while (!failed && next < items.length && pending.length < limit) {
        const item = items[next];
        // A size is only a scheduling hint. A failed lookup must not mask
        // an earlier read error or prevent reading a valid source.
        let raw;
        try { raw = sizeOf(item); } catch (_) { raw = Infinity; }
        const size = Number.isSafeInteger(raw) && raw >= 0 ? raw : Infinity;
        if (pending.length && bytes + size > budget) break;
        pending.push({ ready: start(item), size });
        bytes += size;
        next++;
      }
      const { ready, size } = pending.shift();
      const value = await ready;
      if ('error' in value) throw value.error;
      yield value;
      bytes = pending.length ? bytes - size : 0;
    }
  }
  // The readers of the other recorders get these handed over, so that there is one way of reading several files at once.
  const READS = { READ_CONCURRENCY, mapLimit, orderedReads };
  // The recording a recognized record file belongs to: its format, the folder holding the whole recording
  // (the same root each recorder's indexEntries uses; a .vee file is a recording by itself), whether it
  // is audio, and its time when the name gives one. Screens, settings and check files are not records:
  // they belong to the recording whose folder holds them. The order matches indexEntries.
  function recordSource(path) {
    path = String(path);
    const parts = path.split(/[\\/]/);
    if (jrcPath(path)) {
      const fm = FOLDER_RE.exec(parts[parts.length - 2] || '');
      return { format: 'jrc', root: recordingRoot(parts), audio: (parts[parts.length - 3] || '').toLowerCase() === 'audio', t: fm ? folderUtc(fm) : null };
    }
    if (vee()?.isVeePath(path)) return { format: 'vee', root: parts.slice(0, -1).join('/'), file: parts.join('/'), audio: true, t: null };
    const ix = itu();
    if (ix?.isRecordPath(path)) { const s = ix.stampOf(path); return { format: 'itu', root: s.root, audio: s.type === 'audio', t: s.t }; }
    if (furuno()?.isBlockPath(path)) {
      // A block file holds the audio and the NMEA; a per-stream export keeps audio in audio0, audio1 and so on.
      return { format: 'furuno', root: parts.slice(0, -1).join('/'), audio: /^(?:block|audio)/i.test(parts[parts.length - 1]), t: null };
    }
    const hl = hldb();
    if (hl?.isRecordPath(path)) { const s = hl.stampOf(path); return { format: 'hldb', root: s.root, audio: s.kind === 'ogg', t: s.t }; }
    const dm = dm100();
    if (dm?.isRecordPath(path)) { const s = dm.stampOf(path); return { format: 'dm100', root: s.root, audio: s.type === 'audio', t: s.t }; }
    return null;
  }
  const sourceKey = (s) => s.format + '\n' + (s.file ?? s.root);
  // Every recording in a chosen folder, sorted by folder: how many audio and other record files each has,
  // and the earliest and latest time its file or folder names give (null when they give none).
  async function findSources(entries) {
    const pause = root.VDRProject?.createYieldPoint?.();
    const groups = new Map();
    for (const e of entries) {
      const wait = pause?.(); if (wait) await wait;
      const s = recordSource(e.path);
      if (!s) continue;
      const key = sourceKey(s);
      let g = groups.get(key);
      if (!g) groups.set(key, g = { key, format: s.format, root: s.root, file: s.file ?? null, audio: 0, records: 0, first: null, last: null });
      g.records++;
      if (s.audio) g.audio++;
      if (s.t != null) {
        if (g.first == null || s.t < g.first) g.first = s.t;
        if (g.last == null || s.t > g.last) g.last = s.t;
      }
    }
    return [...groups.values()].sort((a, b) => (a.file ?? a.root).localeCompare(b.file ?? b.root) || a.format.localeCompare(b.format));
  }
  // The files of one recording out of findSources, with paths starting at that recording's own folder, as
  // if that folder had been chosen directly: the same paths, index and recording identity. Record files go
  // to their own recording; any other file goes to the recording with the deepest folder that holds it.
  function sourceEntries(entries, sources, chosen) {
    const key = sourceKey(chosen);
    const folders = [...new Set(sources.filter((s) => !s.file).map((s) => s.root))].sort((a, b) => b.length - a.length);
    const holds = (path, folder) => folder === '' || path.startsWith(folder + '/');
    const cut = chosen.root.includes('/') ? chosen.root.slice(0, chosen.root.lastIndexOf('/') + 1) : '';
    const out = [];
    for (const e of entries) {
      const path = String(e.path).replace(/\\/g, '/'), s = recordSource(path);
      const mine = s ? sourceKey(s) === key : !chosen.file && folders.find((folder) => holds(path, folder)) === chosen.root;
      if (mine) out.push(cut && path.startsWith(cut) ? { ...e, path: path.slice(cut.length) } : e);
    }
    return out;
  }
  // Why a chosen folder gave no recording (#58). Counts and file extensions only, never names.
  const ARCHIVE_RE = /\.(?:zip|7z|rar|tar|gz|tgz|bz2|xz|cab)$/i;
  const AUDIO_FILE_RE = /\.(?:wav|mp3|m4a|aac|flac|ogg|oga|opus|wma|amr|aiff?|spx)$/i;
  function extensionOf(path) {
    const name = String(path).split(/[\\/]/).pop();
    const m = /\.([a-z0-9]{1,8})$/i.exec(name);
    return m && m.index > 0 ? '.' + m[1].toLowerCase() : '';
  }
  async function explainNoAudio(entries) {
    const pause = root.VDRProject?.createYieldPoint?.();
    const types = new Map();
    let archive = 0, partial = 0, inside = 0, audioFiles = 0;
    for (const e of entries) {
      const path = String(e.path), ext = extensionOf(path);
      types.set(ext, (types.get(ext) || 0) + 1);
      if (ARCHIVE_RE.test(path)) archive++;
      else if (listedPath(path)) partial++;
      else if (dm100()?.isAudioName(path)) inside++; // a folder within the export was chosen
      else if (AUDIO_FILE_RE.test(path)) audioFiles++;
      const wait = pause?.(); if (wait) await wait;
    }
    const reasons = Object.entries({ archive, partial, inside, audioFiles }).filter(([, count]) => count).map(([key, count]) => ({ key, count }));
    return {
      files: entries.length,
      reasons: reasons.length ? reasons : [{ key: 'unknown', count: 0 }],
      types: [...types].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5),
    };
  }
  /** @param {any[]} entries @param {(done: number, total: number) => void} [onProgress] @param {{ hash?: (buffer: ArrayBuffer) => Promise<string>, known?: { get: (path: string) => any }, run?: any }} [options] */
  async function indexEntries(entries, onProgress, options = {}) {
    const pause = root.VDRProject?.createYieldPoint?.();
    // JRC audio, log and visual names cannot match another recorder's
    // records. Avoid splitting each path in every format detector.
    // Keep the complete list for mixed-source checks and actual indexing.
    const candidates = [];
    for (const e of entries) {
      if (!jrcPath(e.path) && !screenPath(e.path)) candidates.push(e);
      const wait = pause?.(); if (wait) await wait;
    }
    // Danelec 下載檔（.vee）：單一檔就是整份錄音；和其他格式的錄音同時出現就停止。
    const vx = vee();
    if (vx && candidates.some(e => vx.isVeePath(e.path))) {
      if (entries.some(e => jrcPath(e.path) || furuno()?.isBlockPath(e.path) || hldb()?.isRecordPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return vx.indexEntries(entries, onProgress, options, READS);
    }
    // 每分鐘一個資料夾、G.722.1 錄音（.itu）的匯出：和其他格式的錄音同時出現就停止。
    const ix = itu();
    if (ix && candidates.some(e => ix.isRecordPath(e.path))) {
      if (entries.some(e => jrcPath(e.path) || furuno()?.isBlockPath(e.path) || hldb()?.isRecordPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return ix.indexEntries(entries, onProgress, options, READS);
    }
    const fur = furuno();
    if (fur && candidates.some(e => fur.isBlockPath(e.path))) {
      // 一次只讀一份錄音：FURUNO 區塊和 JRC、HLD-B 錄音／Log 同時出現就停止。
      if (entries.some(e => jrcPath(e.path) || hldb()?.isRecordPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return checkUnread(await fur.indexEntries(entries, onProgress, options, READS));
    }
    const hl = hldb();
    if (hl && candidates.some(e => hl.isRecordPath(e.path))) {
      if (entries.some(e => jrcPath(e.path) || fur?.isBlockPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return checkUnread(await hl.indexEntries(entries, onProgress, options, READS));
    }
    const dm = dm100();
    if (dm && candidates.some(e => dm.isRecordPath(e.path))) {
      if (entries.some(e => jrcPath(e.path) || fur?.isBlockPath(e.path))) throw coreError('vdr.multipleRoots');
      return checkUnread(await dm.indexEntries(entries, onProgress, options, READS));
    }
    const legacy = [], modern = [], roots = new Set();
    let validFolder, lastPrefix;
    for (const e of entries) {
      const wait = pause?.(); if (wait) await wait;
      const am = AAC_PATH.exec(e.path);
      if (am) {
        const folder = am[1], prefix = e.path.slice(0, am.index);
        if (validFolder !== folder) {
          if (folderUtc(FOLDER_RE.exec(folder)) == null) throw coreError('vdr.folderDate', { path: e.path });
          validFolder = folder;
        }
        if (prefix !== lastPrefix) {
          roots.add(storageRoot(prefix.split(/[\\/]/)));
          lastPrefix = prefix;
        }
        modern.push({ e, name: am[2], folder, channel: am[3].toUpperCase() });
      } else {
        const parts = e.path.split(/[\\/]/), name = parts[parts.length - 1];
        const kind = (parts[parts.length - 3] || '').toLowerCase();
        const fm = FOLDER_RE.test(parts[parts.length - 2] || '');
        legacy.push(e);
        if (fm && ((kind === 'audio' && AUDIO_RE.test(name)) || (kind === 'log' && LOG_RE.test(name)) || (kind === 'visual' && (SCREEN_RE.test(name) || OLD_SCREEN_RE.test(name))))) roots.add(recordingRoot(parts));
      }
    }
    oneRoot(roots);
    // AAC records were split out above. Their root still constrains every auxiliary file.
    const result = classify(legacy, roots);
    // A file cut short, empty or of another kind is left out and named, so that its minute shows as a gap; the others are used.
    const unread = [];
    for (const [ch, arr] of Object.entries(result.audio)) {
      const whole = arr.filter(f => {
        const rate = f.name[0].toUpperCase() === 'A' ? 14000 : 8000;
        // 檔頭於載入時再驗證；先依已驗證格式的固定長度拒絕截斷或不同取樣率。
        if (f.size != null && f.size !== rate * 60 * 3 / 8 + 34) { unread.push({ path: f.path, start: f.start, until: f.start + 60000, error: coreError('vdr.minuteFile', { path: f.path }) }); return false; }
        Object.assign(f, { codec: 'g726', rate, duration: 60 });
        return true;
      });
      if (whole.length) result.audio[ch] = whole; else delete result.audio[ch];
    }
    let reused = 0;
    const records = await mapLimit(modern, READ_CONCURRENCY, async ({ e, channel }) => {
      let rec = knownAac(options.known, e, channel), hash = rec ? rec.sha256 : null;
      if (rec) reused++;
      else {
        if (!e.file?.arrayBuffer) throw coreError('vdr.aacRead', { path: e.path });
        const buffer = await e.file.arrayBuffer();
        try {
          rec = readAudioRecord(new Uint8Array(buffer), channel, false);
          if (rec.codec !== 'aac') throw coreError('vdr.aacName', { path: e.path });
        } catch (error) { if (!error.i18nKey) throw error; return { error }; }
        if (options.hash) hash = await options.hash(buffer);
      }
      return { rec, hash };
    }, onProgress);
    for (let k = 0; k < modern.length; k++) {
      const wait = pause?.(); if (wait) await wait;
      const { e, name, folder } = modern[k];
      const { rec, hash, error } = records[k];
      if (error) { const start = folderUtc(FOLDER_RE.exec(folder)); unread.push({ path: e.path, start, until: start + 3600000, error }); continue; }
      (result.audio[rec.channel] ||= []).push({ start: rec.start, name, folder,
        path: e.path, file: e.file, size: e.size ?? e.file?.size, codec: 'aac', rate: rec.rate,
        duration: rec.duration, frames: rec.frames, recordedTimestamp: rec.recordedTimestamp, ...(hash ? { sha256: hash } : {}) });
    }
    result.reused = reused;
    result.unread = unread;
    // A stamped log always has a header. An empty one stays in the inventory (the recording id counts it) and is named.
    if (Object.keys(result.audio).length) for (const l of result.logs) if (l.format === 'stamped' && l.size === 0) unread.push({ path: l.path, start: l.start, until: l.start + 60000, sentences: true, error: coreError('vdr.fileEmpty', { path: l.path }) });
    return checkUnread(sortIndex(result));
  }

  // 把 Log 讀成 [{ t（毫秒）, port, s }]。JRC 的兩種框架在 jrc.js，其他格式在各自的檔。
  function parseLog(bytes, startMs, { format = 'offset', path = '' } = {}) {
    if (format === 'stamped') return parseStampedLog(bytes, path);
    if (format === 'hldb') return hldb().parseLog(bytes, startMs, path);
    if (format === 'dm100') return dm100().parseLog(bytes, startMs, path);
    if (format === 'itu') return itu().parseLog(bytes, startMs, path);
    return parseOffsetLog(bytes, startMs);
  }

  function stats(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    return { n: s.length, median: s[Math.floor(s.length / 2)], min: s[0], max: s[s.length - 1],
             mean: s.reduce((a, b) => a + b, 0) / s.length };
  }

  // 資料流清單：每個來源（JRC 埠號；FURUNO c＝序列埠、d＝網路感測器）實際收到哪些句子、幾筆、時間範圍、
  // 檢查碼不符幾筆。只統計，不解讀內容。uses＝本工具拿這些句子做什麼（對應 navSeries、conningSeries 與 decodeAis）。
  const USES = { GGA: ['position', 'clock'], GNS: ['position', 'clock'], RMC: ['position', 'sog', 'clock'], GLL: ['clock'], VTG: ['sog'], HDT: ['heading'], THS: ['heading'],
    VBW: ['stw'], VHW: ['stw'], ZDA: ['clock'], VDM: ['ais'], VDO: ['ais'], RSA: ['steering'], ROR: ['steering'], HTD: ['steering'],
    ETL: ['telegraph'], TRC: ['thruster'], TRD: ['thruster'], ROT: ['rot'], MWV: ['wind'], MWD: ['wind'], DPT: ['depth'], DBT: ['depth'], DBS: ['depth'], DBK: ['depth'],
    ALR: ['alerts'], ALF: ['alerts'], ALA: ['alerts'], ALC: ['alerts'], FIR: ['alerts'], WAT: ['alerts'], DOR: ['doors'], EVE: ['events'], TXT: ['events'],
    RPM: ['rpm'], PRC: ['propulsion'], DTM: ['datum'] };
  function sentenceType(s) {
    if ((s[0] === '$' || s[0] === '!') && s[6] === ',') {
      let i;
      for (i = 1; i <= 5; i++) {
        const x = s.charCodeAt(i);
        if ((x < 65 || x > 90) && (x < 48 || x > 57)) break;
      }
      if (i === 6) return s.slice(1, 6);
    }
    const m = /^[$!]([A-Z0-9]{1,8})(?=[,*]|$)/.exec(s);
    return m ? m[1] : INDICATOR.test(s) ? 'LDXA' : null;
  }
  const sentenceUses = (type) => type.length !== 5 || type[0] === 'P' && !/^P.ALR$/.test(type) ? [] : USES[type.slice(2)] || [];
  // Numeric ports are common. Map keeps them distinct from string keys.
  const groupKey = port => typeof port === 'number' ? port : port == null ? '' : typeof port + ':' + port;
  // 原始句子：依來源分組、依收到時間排序（同時間保留原順序），播放時查「當下或之前最近的一句」。只留時間與原文，不解讀。
  function sourceIndex(records, pause) { return collectSeries(sourceSteps(records), pause); }
  function* sourceSteps(records) {
    const by = new Map();
    let scanned = 0;
    for (const r of records) {
      if (++scanned % 4096 === 0) yield;
      if (!Number.isFinite(r.t) || typeof r.s !== 'string') continue;
      const key = groupKey(r.port);
      let g = by.get(key);
      if (!g) by.set(key, g = { port: r.port ?? null, t: [], s: [] });
      if (g.t.length && g.t[g.t.length - 1] > r.t) g.unsorted = true;
      // The .vee reader may have restored a delimiter or recognized a second checksum line.
      g.t.push(r.t); g.s.push(r.raw ?? r.s);
    }
    for (const g of by.values()) {
      if (!g.unsorted) continue;
      yield;
      const order = g.t.map((_, i) => i).sort((a, b) => g.t[a] - g.t[b]);
      g.t = order.map(i => g.t[i]); g.s = order.map(i => g.s[i]);
      delete g.unsorted;
    }
    return [...by.values()].sort((a, b) => byPort(a.port, b.port));
  }
  function streamSummary(records, pause, checks, layout = null, bells = null) { return collectSeries(summarySteps(records, checks, layout, bells), pause); }
  function* summarySteps(records, checks, layout, bells) {
    const by = new Map();
    let count = 0;
    for (const r of records) {
      if (++count % 2048 === 0) yield;
      if (!Number.isFinite(r.t) || typeof r.s !== 'string') continue;
      const key = groupKey(r.port);
      let o = by.get(key);
      if (!o) by.set(key, o = { port: r.port ?? null, count: 0, first: r.t, last: r.t, types: new Map(), bad_checksum: 0, unrecognized: 0 });
      o.count++; if (r.t < o.first) o.first = r.t; if (r.t > o.last) o.last = r.t;
      const type = sentenceType(r.s);
      if (!type) { o.unrecognized++; continue; }
      o.types.set(type, (o.types.get(type) || 0) + 1);
      const known = checks?.[count - 1];
      const valid = known ? known === 1 : checksumOk(r.s);
      if (!valid) o.bad_checksum++;
      if (valid && type.length === 5 && type.endsWith('VLW') && distanceLog(r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','))) o.distance_logs = (o.distance_logs || 0) + 1;
      if (ownReport(r.s)) (o.engine_uses ||= new Set()).add(type === 'LDXA' ? 'steering' : 'rpm');
      if (valid && isEngineReport(r.s)) {
        const found = engineReport(r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','));
        if (found.length) o.engine_reports = (o.engine_reports || 0) + 1;
        for (const x of found) (o.engine_uses ||= new Set()).add(x.kind === 'rpm' ? 'rpm' : 'telegraph');
      }
      if (valid && bells?.has(r.port) && bellCodes(r.s)) { o.engine_reports = (o.engine_reports || 0) + 1; (o.engine_uses ||= new Set()).add('telegraph'); }
      if (valid && layout && isSteeringReport(r.s) && steeringReport(r.s, r.port, layout)) o.layout_steering = (o.layout_steering || 0) + 1;
      if (type.length === 5 && TIME_TYPES.has(type.slice(2))) {
        const u = sentenceUtc(r.s, r.t, valid);
        if (u != null) ((o.utc ||= new Map()).get(type.slice(2)) || o.utc.set(type.slice(2), []).get(type.slice(2))).push([r.t, r.t - u]);
      }
      if (type.length === 5 && type.endsWith('DTM') && valid) {
        // DTM：本地大地基準、緯經度（分）與高度偏移、參考基準。地圖以 WGS84（W84）、無偏移繪製。
        // 檢查碼不符或基準代碼不像代碼（實例：序列線路雜訊混進句子）的不算。
        const f = r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',');
        if (f.length < 9 || !/^[A-Z0-9]{0,5}$/.test(f[1]) || !/^[A-Z0-9]{0,5}$/.test(f[8])) continue;
        const d = o.datum ||= { local: new Set(), reference: new Set(), offset: false };
        d.local.add(f[1] || ''); d.reference.add(f[8] || '');
        if ([f[3], f[5], f[7]].some(x => Math.abs(parseFloat(x)) > 0)) d.offset = true;
      }
    }
    const clocks = new Map();
    for (const o of by.values()) if (o.utc) {
      const checks = [];
      for (const [type, list] of [...o.utc].sort((a, b) => TIME_ORDER[a[0]] - TIME_ORDER[b[0]])) {
        yield;
        checks.push({ type, ...(yield* timeCheck(list)) });
      }
      clocks.set(o, checks);
    }
    return [...by.values()].map(o => ({ ...o, types: [...o.types].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
      utc: clocks.get(o) || [],
      uses: [...new Set([...[...o.types.keys()].flatMap(sentenceUses), ...(o.distance_logs ? ['distance'] : []), ...(o.layout_steering ? ['steering'] : []), ...(o.engine_uses || [])])],
      datum: o.datum ? { local: [...o.datum.local], reference: [...o.datum.reference], offset: o.datum.offset,
        wgs84: [...o.datum.local].every(x => x === 'W84') && [...o.datum.reference].every(x => x === 'W84' || x === '') && !o.datum.offset } : null }))
      .sort((a, b) => byPort(a.port, b.port));
  }

  const api = {
    READ_CONCURRENCY, mapLimit, orderedReads, classify, findSources, sourceEntries, explainNoAudio, indexEntries, recognizedPath, listedPath,
    parseLog, stats, streamSummary, sourceIndex, sentenceUses,
    // jrc.js
    readAudioRecord, parseAudioRecord: Jrc.parseAudioRecord, parseScreen: Jrc.parseScreen,
    parseOldScreen: Jrc.parseOldScreen, screenImage: Jrc.screenImage, parseJrcEvents: Jrc.parseJrcEvents, jrcEventMeaning: Jrc.jrcEventMeaning,
    jrcOldEventMeaning: Jrc.jrcOldEventMeaning, jrcPanelCode: Jrc.jrcPanelCode, jrcEventLog: Jrc.jrcEventLog, parseJrcCheck: Jrc.parseJrcCheck,
    parseJrcConfig: Jrc.parseJrcConfig, vrPort: Jrc.vrPort, jrcVersionSentences: Jrc.jrcVersionSentences,
    // nmea.js
    checksumOk, markCut: Nmea.markCut, navSeries: Nmea.navSeries, markLost: Nmea.markLost, navAt: Nmea.navAt, navSampleAt: Nmea.navSampleAt,
    navNearestAt: Nmea.navNearestAt, goesAstern: Nmea.goesAstern, ALERT_STALE_MS: Nmea.ALERT_STALE_MS,
    // ais.js
    decodeAis: Ais.decodeAis,
    // conning.js
    conningSeries: Conning.conningSeries, bellPorts: Conning.bellPorts, isBellStep: Conning.isBellStep, hasEngineReport: Conning.hasEngineReport,
    eventsInWindow: Conning.eventsInWindow, standingAt: Conning.standingAt, alarmTable: Conning.alarmTable, alarmSpanAt: Conning.alarmSpanAt,
    standardAlert: Conning.standardAlert, alertItem: Conning.alertItem, alertTitleKey: Conning.alertTitleKey,
  };
  if (inNode) module.exports = api; else root.VDR = api;
})(typeof self !== 'undefined' ? self : this);
