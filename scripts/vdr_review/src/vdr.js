// JRC VDR 原始資料讀取：已觀察的 G.726 分鐘檔與 AAC 單筆容器、Log（NMEA）與 AIS。
// 格式驗證不等於機型認證；1800／1900／1950 仍須各機型實例比對，遇到不符的檔頭即停止，不猜測。
(function (root) {
  'use strict';
  const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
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
  const CHANNEL_RE = /^(?:A[1-6]|C[12])$/;
  const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

  // Date.UTC 會把 2/30、24:00 等正規化到另一日，不能用來默認修正證據時標。
  // Valid dates often repeat for an entire log. Cache only the last
  // checked midnight. Sub-day offsets are integral and exact throughout
  // the accepted range of years. Always validate the time independently.
  let lastYear, lastMonth, lastDate, midnight;
  function strictUtc(year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
    if (![year, month, day, hour, minute, second, ms].every(Number.isInteger)
        || year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31
        || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59 || ms < 0 || ms > 999) return null;
    if (year !== lastYear || month !== lastMonth || day !== lastDate) {
      const t = Date.UTC(year, month - 1, day), d = new Date(t);
      if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
      lastYear = year; lastMonth = month; lastDate = day; midnight = t;
    }
    return midnight + ((hour * 60 + minute) * 60 + second) * 1000 + ms;
  }
  function folderUtc(fm) { return strictUtc(+fm[1], +fm[2], +fm[3], +fm[4], +fm[5]); }
  function pathUtc(fm, m) { return strictUtc(+fm[1], +fm[2], +fm[3], +fm[4], +m[2], +m[3], +m[4] * 10); }
  // One code unit per input byte, including the C1 range that a browser's
  // "latin1" TextDecoder would map to Windows-1252 punctuation.
  function ascii(bytes, start, end) { return String.fromCharCode.apply(null, bytes.subarray(start, end)); }
  function be32(bytes, o) { return ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0; }
  const HEX = Array.from({length: 256}, (_, b) => b.toString(16).padStart(2, '0'));
  function headerHex(bytes, size) {
    let value = '';
    for (let j = 0; j < size && j < bytes.length; j++) value += HEX[bytes[j]];
    return value;
  }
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
  // onProgress(done, total)：每讀完一個 AAC 記錄回報一次；從光碟讀數千個檔要好幾分鐘，畫面需要進度。
  // options.hash(buffer)：讀檔時順便算 SHA-256，之後算錄音識別碼不必再讀一次。
  // options.known：Map(path → 先前的記錄與 SHA-256)，命中的檔不再讀取；result.reused 為沿用的數量。
  // Reading files one by one waits on the browser for every file; a few reads at once are about three times
  // faster on a VDR export. Results keep the input order. After the first error no further item starts.
  const READ_CONCURRENCY = 8;
  async function mapLimit(items, limit, fn, onDone) {
    const out = new Array(items.length);
    const pause = root.VDRProject?.createYieldPoint?.();
    let next = 0, done = 0, failed = false;
    const worker = async () => {
      while (!failed && next < items.length) {
        const i = next++;
        try { out[i] = await fn(items[i], i); } catch (error) { failed = true; throw I18N.lostFile(error, items[i]?.e?.path ?? items[i]?.path); }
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
      if (entries.some(e => jrcPath(e.path) || furuno()?.isFurunoPath(e.path) || hldb()?.isRecordPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return vx.indexEntries(entries, onProgress, options);
    }
    // 每分鐘一個資料夾、G.722.1 錄音（.itu）的匯出：和其他格式的錄音同時出現就停止。
    const ix = itu();
    if (ix && candidates.some(e => ix.isRecordPath(e.path))) {
      if (entries.some(e => jrcPath(e.path) || furuno()?.isFurunoPath(e.path) || hldb()?.isRecordPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return ix.indexEntries(entries, onProgress, options);
    }
    const fur = furuno();
    if (fur && candidates.some(e => fur.isBlockPath(e.path))) {
      // 一次只讀一份錄音：FURUNO 區塊和 JRC、HLD-B 錄音／Log 同時出現就停止。
      if (entries.some(e => jrcPath(e.path) || hldb()?.isRecordPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return fur.indexEntries(entries, onProgress, options, orderedReads);
    }
    const hl = hldb();
    if (hl && candidates.some(e => hl.isRecordPath(e.path))) {
      if (entries.some(e => jrcPath(e.path) || fur?.isFurunoPath(e.path) || dm100()?.isRecordPath(e.path))) throw coreError('vdr.multipleRoots');
      return checkUnread(await hl.indexEntries(entries, onProgress, options));
    }
    const dm = dm100();
    if (dm && candidates.some(e => dm.isRecordPath(e.path))) {
      if (entries.some(e => jrcPath(e.path) || fur?.isFurunoPath(e.path))) throw coreError('vdr.multipleRoots');
      return checkUnread(await dm.indexEntries(entries, onProgress, options));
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
    if (Object.keys(result.audio).length) for (const l of result.logs) if (l.format === 'stamped' && l.size === 0) unread.push({ path: l.path, start: l.start, until: l.start + 60000, sentences: true, error: coreError('vdr.logFormat', { path: l.path, position: 0 }) });
    return checkUnread(sortIndex(result));
  }

  // 音訊分鐘檔：32 bytes 檔頭（"VoyageDtRec "…、第26–29 byte 為 big-endian 長度＝檔長−32、第30–31 byte 為 CRLF），
  // 其後為 G.726 3-bit 資料，檔尾 CRLF 不屬音訊。
  function parseAudioRecord(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 34) throw coreError('vdr.short34');
    const head = String.fromCharCode(...bytes.subarray(0, 12));
    if (head !== 'VoyageDtRec ') throw coreError('vdr.header');
    const declared = be32(bytes, 26);
    if (bytes[30] !== 13 || bytes[31] !== 10 || declared !== bytes.length - 32) {
      if (bytes.length >= 80 && bytes[44] === 0xFF && bytes[45] === 0xFF && be32(bytes, 48) === bytes.length - 80)
        throw coreError('vdr.aacNotG726');
      if (bytes[30] !== 13 || bytes[31] !== 10) throw coreError('vdr.headerCrlf');
      throw coreError('vdr.length', { declared, actual: bytes.length - 32 });
    }
    if (bytes[bytes.length - 2] !== 13 || bytes[bytes.length - 1] !== 10) throw coreError('vdr.trailer');
    const payload = bytes.subarray(32, bytes.length - 2);
    return { payload, headerHex: headerHex(bytes, 32) };
  }

  function readAudioRecord(bytes, channel, includeHeader = true) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 34) throw coreError('vdr.short');
    if (channel != null && !CHANNEL_RE.test(channel)) throw coreError('vdr.channel', { channel });
    // G.726 payload 可偶然含 FF FF；已成立的 32-byte 容器不能因此被誤判成 AAC。
    const isLegacy = bytes[30] === 13 && bytes[31] === 10 && be32(bytes, 26) === bytes.length - 32;
    const isAac = !isLegacy && bytes.length >= 80 && ascii(bytes, 0, 11) === 'VoyageDtRec'
      && bytes[44] === 0xff && bytes[45] === 0xff;
    if (!isAac) {
      if (!channel) throw coreError('vdr.channelRequired');
      const rec = parseAudioRecord(bytes), rate = channel[0] === 'A' ? 14000 : 8000;
      if (rec.payload.length !== rate * 60 * 3 / 8) throw coreError('vdr.minuteFormat');
      return { ...rec, codec: 'g726', rate, duration: 60, samples: rate * 60, channel };
    }
    if (bytes.length < 87 || !/^VoyageDtRec \d{16}/.test(ascii(bytes, 0, 44))
        || ![1, 2].includes(bytes[46]) || bytes[47] !== 0) throw coreError('vdr.aacHeader');
    const trailer = [0, 0, 13, 10, 0, 0, 13, 10];
    if (be32(bytes, 48) !== bytes.length - 80 || !trailer.every((v, i) => bytes[bytes.length - 8 + i] === v)) throw coreError('vdr.aacLength');
    const stamp = ascii(bytes, 52, 68), ch = ascii(bytes, 68, 70);
    if (!/^\d{16}$/.test(stamp) || ascii(bytes, 12, 28) !== stamp) throw coreError('vdr.aacTimes');
    const start = strictUtc(+stamp.slice(0, 4), +stamp.slice(4, 6), +stamp.slice(6, 8), +stamp.slice(8, 10),
      +stamp.slice(10, 12), +stamp.slice(12, 14), +stamp.slice(14, 16) * 10);
    if (start == null) throw coreError('vdr.aacTime');
    if (!CHANNEL_RE.test(ch) || bytes[70] !== 0 || bytes[71] !== 0 || bytes[46] !== (ch[0] === 'A' ? 1 : 2)
        || (channel && channel !== ch)) throw coreError('vdr.aacChannel');
    const payload = bytes.subarray(72, bytes.length - 8);
    let pos = 0, frames = 0, rate = null, profile = null;
    while (pos < payload.length) {
      // Validate each ADTS frame in place, without allocating a view for it.
      if (pos + 7 > payload.length || payload[pos] !== 0xff || (payload[pos+1] & 0xf6) !== 0xf0) throw coreError('vdr.adtsHeader', { position: pos });
      const a = payload[pos+2], b = payload[pos+3];
      const ri = (a >> 2) & 15, r = AAC_RATES[ri], channels = ((a & 1) << 2) | (b >> 6);
      const size = ((b & 3) << 11) | (payload[pos+4] << 3) | (payload[pos+5] >> 5), headerSize = payload[pos+1] & 1 ? 7 : 9;
      const currentProfile = (a >> 6) + 1;
      if (currentProfile !== 2) throw coreError('vdr.aacProfile');
      if (!r || r !== (ch[0] === 'A' ? 16000 : 8000) || channels !== 1) throw coreError('vdr.aacMono');
      if (size < headerSize || pos + size > payload.length || (payload[pos+6] & 3)) throw coreError('vdr.adtsLength');
      if (rate != null && (rate !== r || profile !== currentProfile)) throw coreError('vdr.aacChanged');
      rate = r; profile = currentProfile; pos += size; frames++;
    }
    if (!frames) throw coreError('vdr.aacEmpty');
    return { payload, codec: 'aac', rate, duration: frames * 1024 / rate, frames, samples: frames * 1024,
      channel: ch, start, recordedTimestamp: stamp, profile, headerHex: includeHeader ? headerHex(bytes, 72) : undefined };
  }

  // 由 payload 長度推定取樣率（假設每檔60秒、3-bit），並檢查是否為常見值
  function inferRate(payloadBytes, codeSize = 3, seconds = 60) {
    const r = payloadBytes * 8 / codeSize / seconds;
    const common = [8000, 11025, 12000, 14000, 16000, 22050, 24000];
    return { rate: Math.round(r), exact: Number.isInteger(r), common: common.includes(Math.round(r)) };
  }

  // Log（offset）：每筆 0xFFFF＋1 byte 秒＋1 byte 秒內位移（5 毫秒為單位，0–199）＋2 bytes 埠號＋NMEA 句＋CRLF
  // Log（stamped）：見 parseStampedLog；兩者都回傳 [{t（毫秒）, port, s}]
  function parseLog(bytes, startMs, { format = 'offset', path = '' } = {}) {
    if (format === 'stamped') return parseStampedLog(bytes, path);
    if (format === 'hldb') return hldb().parseLog(bytes, startMs, path);
    if (format === 'dm100') return dm100().parseLog(bytes, startMs, path);
    if (format === 'itu') return itu().parseLog(bytes, startMs, path);
    const out = [];
    for (let i = 0; i + 7 < bytes.length; i++) {
      if (bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF) continue;
      const c = bytes[i + 6];
      if (c !== 0x24 && c !== 0x21) continue; // $ 或 !
      let j = i + 6;
      while (j < bytes.length && bytes[j] !== 13 && bytes[j] !== 10 && j - i < 200) j++;
      if (j >= bytes.length || bytes[j] !== 13) continue;
      const port = (bytes[i + 4] << 8) | bytes[i + 5];
      const s = ascii(bytes, i + 6, j);
      out.push({ t: startMs + bytes[i + 2] * 1000 + bytes[i + 3] * 5, port, s });
      i = j;
    }
    return out;
  }

  // Read the two eight-digit fields without joining all sixteen into
  // one number (which could exceed Number.MAX_SAFE_INTEGER).
  function readStamp(bytes, at) {
    let date = 0, time = 0;
    for (let i = at; i < at + 8; i++) {
      const a = bytes[i] - 48, b = bytes[i + 8] - 48;
      if (a < 0 || a > 9 || b < 0 || b > 9) return null;
      date = date * 10 + a;
      time = time * 10 + b;
    }
    return strictUtc(Math.floor(date / 10000), Math.floor(date / 100) % 100, date % 100,
      Math.floor(time / 1000000), Math.floor(time / 10000) % 100, Math.floor(time / 100) % 100, (time % 100) * 10);
  }

  // 44 bytes 檔頭："VoyageDtRec "＋16 位數時間＋01 00＋…＋第32–35 byte 為紀錄區總長（檔長−48）＋CRLF。
  // 每筆：FF FF＋01 00＋4 bytes 句長（含 CRLF）＋16 位數 UTC 時間（百分之一秒）＋2 bytes 埠號＋6 bytes 未用＋NMEA 句＋00 00 CR LF；
  // 檔尾再一組 00 00 CR LF。依已觀察的 Internal_Storage 檔案；框架不符即停止，不猜測。
  function parseStampedLog(bytes, path) {
    const bad = (position) => { throw coreError('vdr.logFormat', { path, position }); };
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || !/^\d{16}$/.test(ascii(bytes, 12, 28))
        || bytes[28] !== 1 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10
        || !suffix(bytes.length - 4)) bad(0);
    const out = [], end = bytes.length - 4;
    for (let i = 44; i < end;) {
      if (i + 36 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 2] !== 1 || bytes[i + 3] !== 0) bad(i);
      const length = be32(bytes, i + 4), body = i + 32, next = body + length + 4, t = readStamp(bytes, i + 8);
      if (length < 2 || length > 4096 || next > end || t == null || bytes[body + length - 2] !== 13 || bytes[body + length - 1] !== 10
          || !suffix(body + length)) bad(i);
      out.push({ t, port: (bytes[i + 24] << 8) | bytes[i + 25], s: ascii(bytes, body, body + length - 2) });
      i = next;
    }
    return out;
  }

  // 螢幕畫面檔（依已觀察的 Internal_Storage/visual 檔案）：容器與 Log 相同（44 bytes 檔頭，第 28–29 byte 為 02 00，
  // 第 30–31 byte 為紀錄數），每筆為 FF FF＋類型（01／02／03）00＋4 bytes 長度＋16 位數 UTC 收到時間（百分之一秒）＋
  // 2 字元來源（D1…，有的機型是雷達 R1／R2、ECDIS E1）＋2 bytes＋內容＋00 00 CR LF。類型 1 是 PNG 圖；類型 2 是說明（image/png、VDRI/1.0、Time、Time-ms、
  // Source、Location，Time 是畫面本身的時間）；類型 3 是附帶資訊（identifier、ECDIS 的 chart.chartN 與版次、更新）。
  // 有的機型類型 2、3 是空的（長度 0，時間欄是 "0" 或全為 0 byte），這時沒有畫面時間、來源與海圖，只有 VDR 收到時間。
  // 框架不符就停止讀這個檔，不猜測；圖本身播放到才讀。
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  function stampUtc(stamp) {
    return /^\d{16}$/.test(stamp) ? strictUtc(+stamp.slice(0, 4), +stamp.slice(4, 6), +stamp.slice(6, 8), +stamp.slice(8, 10),
      +stamp.slice(10, 12), +stamp.slice(12, 14), +stamp.slice(14, 16) * 10) : null;
  }
  function parseScreen(bytes, path, expectUnit) {
    const bad = (position) => { throw coreError('vdr.screenFormat', { path, position }); };
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 2 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10
        || !suffix(bytes.length - 4)) bad(0);
    const out = { start: stampUtc(ascii(bytes, 12, 28)), unit: null, recv: null, time: null, source: '', location: '', image: null, width: null, height: null, charts: [] };
    const count = (bytes[30] << 8) | bytes[31], end = bytes.length - 4, seen = [];
    for (let i = 44; i < end;) {
      if (i + 32 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 3] !== 0) bad(i);
      const type = bytes[i + 2], length = be32(bytes, i + 4), body = i + 28, next = body + length + 4, t = stampUtc(ascii(bytes, i + 8, i + 24)), unit = ascii(bytes, i + 24, i + 26);
      const empty = (type === 2 || type === 3) && length === 0 && /^0?\0*$/.test(ascii(bytes, i + 8, i + 24));
      if (next > end || (t == null && !empty) || !/^[A-Z]\d$/.test(unit) || (out.unit && unit !== out.unit) || (expectUnit && unit !== expectUnit) || !suffix(body + length) || seen.includes(type)) bad(i);
      out.unit = unit; seen.push(type);
      if (type === 1) {
        // PNG：簽章＋IHDR 才算圖，寬高取自 IHDR。
        if (length < 33 || be32(bytes, body) !== 0x89504E47 || be32(bytes, body + 4) !== 0x0D0A1A0A || ascii(bytes, body + 12, body + 16) !== 'IHDR') bad(body);
        out.recv = t; out.image = { offset: body, length }; out.width = be32(bytes, body + 16); out.height = be32(bytes, body + 20);
      } else if (empty) {
        // 空的說明或附帶資訊：沒有內容可讀。
      } else if (type === 2) {
        const text = ascii(bytes, body, body + length);
        const time = /\r?\nTime: *[A-Za-z]{3}, *(\d{1,2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2})\r?\n/.exec(text), ms = /\nTime-ms: *(\d{1,3})\r?\n/.exec(text);
        if (!/image\/png\0VDRI\/1\.0\r\n/.test(text)) bad(body);
        const month = time ? MONTHS.indexOf(time[2].toUpperCase()) + 1 : 0;
        out.time = time && month ? strictUtc(+time[3], month, +time[1], +time[4], +time[5], +time[6], ms ? +ms[1] : 0) : null;
        out.source = (/\nSource: *([^\r\n]*)/.exec(text) || [, ''])[1].trim(); out.location = (/\nLocation: *([^\r\n]*)/.exec(text) || [, ''])[1].trim();
        out.declared = be32(bytes, body + 4);
      } else if (type === 3) {
        const kv = new Map(ascii(bytes, body, body + length).split(/\r?\n/).map((x) => /^([\w.]+)=(.*)$/.exec(x)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
        for (const [k, v] of kv) { const m = /^chart\.chart(\d+)$/.exec(k); if (m && v) out.charts.push({ id: v, edition: kv.get(k + '.edition') || '', update: kv.get(k + '.update') || '' }); }
      } else bad(i);
      i = next;
    }
    // 說明裡記的圖長度要和圖一致，否則可能不是同一張。
    if (!out.image || seen.length !== count || (out.declared != null && out.declared !== out.image.length)) bad(44);
    delete out.declared;
    return out;
  }
  // JCY-1800／1850 的雷達畫面（依已觀察的實例）：32 bytes 檔頭同 G.726 分鐘檔（"VoyageDtRec "，第 12 byte 為西元年−1900，第 13–17 byte 為月、日、時、分、秒，
  // 第 26–29 byte 為 big-endian 長度＝檔長−32，第 30–31 byte 為 CRLF），之後是一張完整的 PNG，檔尾 CRLF。
  // 檔裡沒有畫面時間、來源或說明，只有這個時間；它必須與資料夾＋檔名的時間（start）同一秒，否則不用。
  function parseOldScreen(bytes, path, start) {
    const bad = (position) => { throw coreError('vdr.screenFormat', { path, position }); };
    const n = bytes instanceof Uint8Array ? bytes.length : 0, d = new Date(start);
    if (n < 32 + 33 + 12 + 2 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || be32(bytes, 26) !== n - 32 || bytes[30] !== 13 || bytes[31] !== 10
        || bytes[n - 2] !== 13 || bytes[n - 1] !== 10 || !Number.isFinite(start)) bad(0);
    if (![d.getUTCFullYear() - 1900, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]
      .every((v, i) => bytes[12 + i] === v)) bad(12);
    const end = n - 2, iend = [0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82];
    if (be32(bytes, 32) !== 0x89504E47 || be32(bytes, 36) !== 0x0D0A1A0A || ascii(bytes, 44, 48) !== 'IHDR' || !iend.every((v, i) => bytes[end - 12 + i] === v)) bad(32);
    return { start, unit: 'R1', recv: start, time: null, source: '', location: '', image: { offset: 32, length: end - 32 },
      width: be32(bytes, 48), height: be32(bytes, 52), charts: [] };
  }
  // 播放到才讀圖：重新讀檔、核對 SHA-256 與載入時讀到的同一張圖，再取出 PNG。
  async function screenImage(frame, digest) {
    const buffer = await frame.file.arrayBuffer();
    if ((await digest(buffer)) !== frame.sha256) throw coreError('stream.hashMismatch', { path: frame.path });
    const bytes = new Uint8Array(buffer), r = frame.legacy ? parseOldScreen(bytes, frame.path, frame.start) : parseScreen(bytes, frame.path, frame.unit);
    if (r.recv !== frame.recv || r.image.length !== frame.image.length) throw coreError('stream.indexMismatch');
    return new Blob([bytes.subarray(r.image.offset, r.image.offset + r.image.length)], { type: 'image/png' });
  }

  // event/event###.evt（依已觀察的 JCY-1900 匯出）：44 bytes 檔頭（"VoyageDtRec "＋16 位數時間＝第一筆的時間、第 28 byte 為 09、第 42–43 byte 為 CRLF），
  // 之後每筆 40 bytes：FF FF 01 00、00 00 00 08、16 位數 UTC 時間、4 個 0、類別（2 bytes）、代碼（2 bytes）、參數（4 bytes）、00 00 0D 0A；
  // 寫滿的檔最後多 00 00 0D 0A。檔案輪流寫，紀錄依寫入順序排列；VDR 開機時鐘還沒設定的紀錄是 2000 年。框架不符就整個不用，不猜測。
  // JCY-1800／1850 的 Event/event###.evt（依已觀察的匯出）：沒有檔頭，每筆 16 bytes：西元年−1900、月、日、時、分、秒（各 1 byte）、
  // 秒內位移（1 byte，5 毫秒為單位，0–199，與 L…0000.log 相同）、0、類別（2 bytes）、代碼（2 bytes）、參數（4 bytes），都是大端序；沒寫到的地方是 0。
  function readOldEvents(bytes) {
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length % 16 || ascii(bytes, 0, 11) === 'VoyageDtRec') return null;
    const records = [];
    for (let o = 0; o < bytes.length; o += 16) {
      if (bytes.subarray(o, o + 16).every((x) => x === 0)) continue;
      const t = bytes[o + 6] > 199 || bytes[o + 7] ? null : strictUtc(1900 + bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3], bytes[o + 4], bytes[o + 5], bytes[o + 6] * 5);
      if (t == null) return null;
      records.push({ t, cat: (bytes[o + 8] << 8) | bytes[o + 9], code: (bytes[o + 10] << 8) | bytes[o + 11], param: be32(bytes, o + 12) });
    }
    return records.length ? records : null;
  }
  function parseJrcEvents(bytes, path) {
    const bad = (position) => { throw coreError('vdr.eventFormat', { path, position }); };
    const tail = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    const old = readOldEvents(bytes);
    if (old) return { records: old, old: true };
    if (!(bytes instanceof Uint8Array) || bytes.length < 44 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 9 || bytes[42] !== 13 || bytes[43] !== 10) bad(0);
    const rest = (bytes.length - 44) % 40, n = (bytes.length - 44 - rest) / 40;
    if (rest && (rest !== 4 || !tail(bytes.length - 4))) bad(bytes.length - rest);
    const records = [];
    for (let i = 0; i < n; i++) {
      const o = 44 + i * 40, t = readStamp(bytes, o + 8);
      if (bytes[o] !== 0xff || bytes[o + 1] !== 0xff || bytes[o + 2] !== 1 || bytes[o + 3] !== 0 || be32(bytes, o + 4) !== 8
          || t == null || be32(bytes, o + 24) !== 0 || !tail(o + 36)) bad(o);
      records.push({ t, cat: (bytes[o + 28] << 8) | bytes[o + 29], code: (bytes[o + 30] << 8) | bytes[o + 31], param: be32(bytes, o + 32) });
    }
    if (n && ascii(bytes, 12, 28) !== ascii(bytes, 52, 68)) bad(12);
    return { records };
  }
  // 事件紀錄檔的格式與編號沒有公開。以下意義先用同一份錄音比對（VDR 自己的警報句 ALF 與 ALC、螢幕畫面的中斷、麥克風自檢），
  // 再對照 JCY-1900 使用說明書（7ZPNA4384K）6.3.2 的警報清單與 6.3.3 的資訊清單；檔內編號不是操作面板上的代碼，依意義對應：
  // 類別 1 代碼 03／43＝警報發出／解除（時間與 ALF 相同到 0.03 秒）：參數 20NN＝麥克風 CH NN（1–12；手冊 Lost MIC CH，自檢失敗）、
  // 21NN＝序列埠 CH NN（1–24；手冊 Lost serial CH；NN＝設定的感測器編號＝Log 的來源編號＝ALC 的 3003 第 NN 號）、
  // 5051／5052／5053＝S 波段雷達／X 波段雷達／ECDIS 中斷（手冊 Lost S-BAND／X-BAND／ECDIS；S、X 也分別與 D2、D1 畫面中斷同時）。
  // 代碼 04／44＝手冊的「資訊」（不是警報，不發警報句）發出／解除：參數 502N＝第 N 個畫面收不到（手冊 Lost image No；最後一張畫面後約 70 秒記下）。
  // 類別 5 代碼 01 參數 0003NNNN／0004NNNN＝麥克風 CH NN 自檢通過／失敗（手冊 4.6.4：每 12 小時一次；失敗後每小時重測是觀察到的）。
  // 類別 2 代碼 02＝停止、代碼 01（參數 0）＝啟動（推定）：手冊沒有。實例 43 次停止紀錄之後，下一筆一定是開機時的一串紀錄（大量解除等），
  // 中間即使隔了數十小時也沒有任何紀錄（連每 12 小時的自檢都沒有，所以是關機）；停止到開機那串約 2 分鐘，與手冊 3.1、3.2 的開關機時間相符。
  // 啟動紀錄在開機那串中、解除之後約 3.5 秒。沒有停止紀錄就啟動的（實例 13 次）推定是斷電之類的非正常停止。
  // 其他（類別 1 的代碼 02／05、類別 2 的其他代碼、類別 3–7）手冊沒有，照原代碼列出，不解讀。
  function jrcEventMeaning(r) {
    const base = r.code & 0x3f, cleared = (r.code & 0x40) !== 0, hi = r.param >>> 8, lo = r.param & 0xff;
    if (r.cat === 1 && base === 3) {
      const alert = { kind: 'alert', key: 'a' + r.param, state: cleared ? 'cleared' : 'raised' };
      if (hi === 0x20 && lo >= 1 && lo <= 12) return { ...alert, subject: 'mic', number: lo };
      if (hi === 0x21 && lo >= 1 && lo <= 24) return { ...alert, subject: 'input', number: lo };
      if (r.param === 0x5051) return { ...alert, subject: 'sband' };
      if (r.param === 0x5052) return { ...alert, subject: 'xband' };
      if (r.param === 0x5053) return { ...alert, subject: 'ecdis' };
      return { ...alert, subject: 'other' };
    }
    if (r.cat === 1 && base === 4) {
      if (r.param >= 0x5021 && r.param <= 0x5026) return { kind: 'screen', key: 's' + r.param, unit: 'D' + (r.param - 0x5020), state: cleared ? 'resumed' : 'stopped' };
      return { kind: 'info', key: 'i' + r.param, subject: 'other', state: cleared ? 'cleared' : 'raised' };
    }
    if (r.cat === 2 && r.code === 2) return { kind: 'power', key: 'p', state: 'off' };
    if (r.cat === 2 && r.code === 1 && r.param === 0) return { kind: 'power', key: 'p', state: 'on' };
    const test = r.param >>> 16, mic = r.param & 0xffff;
    if (r.cat === 5 && r.code === 1 && (test === 3 || test === 4) && mic) return { kind: 'micTest', key: 'm' + mic, number: mic, state: test === 3 ? 'pass' : 'fail' };
    return { kind: 'unknown', key: null, state: null };
  }
  // JCY-1800／1850：檔案的編號同樣沒有公開。以下意義由兩份錄音（約 2 萬筆）與同一份錄音的句子、雷達畫面比對，再對照安裝指南（7ZPJD0387C）第 7 章：
  // 類別 18（十六進位，下同）代碼 1／0＝序列埠輸入中斷／恢復，參數＝Log 的埠號（CH 編號減 1），20／21＝NSK 艏向／航速（CH 33／34）。
  //   恢復與該埠第一句同一秒；中斷在最後一句之後約 15 秒。參數高半部是 1 的（實例總與同一埠的紀錄成對）意義未定，不解讀。
  // 類別 15 代碼 8 參數 12／11＝雷達畫面 CH1 中斷／恢復：最後一張畫面後 15 秒、第一張畫面後 1 秒內。CH2 沒有實例，不猜。
  // 類別 12 代碼 2（開機時）、3（每 12 小時）參數 0001NNNN／0002NNNN＝麥克風 NN 自檢通過／失敗。
  // 類別 1 代碼 B／C＝外部電源中斷／恢復；代碼 D＝停電後電池供電結束而停止（實例 6 次都在停電後 121 分鐘，手冊 5.2.2 為 2 小時）；代碼 1＝啟動。
  // 類別 2 代碼 1 參數以十六進位寫出的四位數＝操作面板的錯誤代碼。實例 547 筆中有 546 筆落在同一項目的中斷與恢復之間，延遲中位數約 9 秒，
  //   所以推定是按 ALARM ACK 的紀錄（手冊 5.2.2：每個錯誤按一次），不是發出警報的時刻。
  // 其他代碼不解讀也不列出（多半是例行紀錄），只計筆數。
  function jrcOldEventMeaning(r) {
    const hi = r.param >>> 16, lo = r.param & 0xffff;
    if (r.cat === 0x18 && r.code <= 1 && hi === 0 && lo <= 0x21) return { kind: 'input', key: 'n' + lo, number: lo + 1, state: r.code ? 'stopped' : 'resumed' };
    if (r.cat === 0x15 && r.code === 8 && (r.param === 0x11 || r.param === 0x12)) return { kind: 'radar', key: 'r1', number: 1, state: r.param === 0x12 ? 'stopped' : 'resumed' };
    if (r.cat === 0x12 && (r.code === 2 || r.code === 3) && (hi === 1 || hi === 2) && lo >= 1 && lo <= 9) return { kind: 'micTest', key: 'm' + lo, number: lo, state: hi === 1 ? 'pass' : 'fail' };
    if (r.cat === 1 && r.param === 0) {
      if (r.code === 0xb || r.code === 0xc) return { kind: 'mains', key: 'e', state: r.code === 0xb ? 'stopped' : 'resumed' };
      if (r.code === 0xd || r.code === 1) return { kind: 'power', key: 'p', state: r.code === 1 ? 'on' : 'off' };
    }
    if (r.cat === 2 && r.code === 1 && hi === 0) return { kind: 'panel', key: null, panel: jrcPanelCode(lo), code4: r.param.toString(16).padStart(4, '0'), state: 'acked' };
    return { kind: 'unknown', key: null, state: null };
  }
  // 操作面板的四位數錯誤代碼（安裝指南 7ZPJD0387C 表 7-1、7-2）：前兩位是錯誤，後兩位只有 60／61 用來表示輸入。表上沒有的回傳 null。
  // 81 在表 7-1 沒印號碼，見第 8 章。e50 的 number＝麥克風（51–59）、e70 的 number＝雷達 CH（70、71）；60／61 的 channel＝序列埠 CH 1–32，source＝表 7-2 的設備編號。
  const PANEL_ERRORS = new Set([0, 1, 10, 11, 12, 20, 21, 22, 30, 31, 32, 33, 34, 35, 36, 37, 38, 40, 41, 42, 72, 73, 74, 75, 76, 80, 81]);
  function jrcPanelCode(value) {
    const s = value.toString(16).padStart(4, '0');
    if (!/^\d{4}$/.test(s)) return null;
    const error = +s.slice(0, 2), part = +s.slice(2);
    if (error === 60 || error === 61) {
      if (part >= 1 && part <= 32) return { error: 'e' + error, channel: part };
      return part === 33 || part === 34 || (part >= 41 && part <= 73 && part !== 69) ? { error: 'e' + error, source: part } : null;
    }
    if (part) return null;
    if (error >= 51 && error <= 59) return { error: 'e50', number: error - 50 };
    if (error === 70 || error === 71) return { error: 'e70', number: error - 69 };
    return PANEL_ERRORS.has(error) ? { error: 'e' + s.slice(0, 2) } : null;
  }
  const EVENT_OPEN = new Set(['raised', 'stopped', 'fail']);
  // files：各檔 parseJrcEvents 的結果。依各檔第一筆有設定時鐘的紀錄排先後，逐筆依寫入順序追蹤狀態（開機時的解除也算進去）。
  // 回傳時段內的紀錄（附意義、前一個狀態與其開始時間）與載入開始時仍在發生的警報、畫面中斷、自檢失敗（附開始時間）。
  // 啟動紀錄前後相鄰不超過 BOOT_GAP_MS 的一串紀錄是開機時的狀態重整，標 boot（實例每次 46–110 筆、前後幾秒內），值為該啟動紀錄的時間。
  // JCY-1800／1850（f.old）啟動後只重報仍中斷的，不報正常的，所以啟動時清掉輸入、畫面與外部電源的狀態；沒解讀的不列，只計入 other。
  const BOOT_GAP_MS = 15000;
  function jrcEventLog(files, W0, W1) {
    const clock = Date.UTC(2001, 0, 1), firstReal = (f) => f.records.find((r) => r.t >= clock)?.t ?? Infinity;
    const ordered = [...files].sort((a, b) => firstReal(a) - firstReal(b));
    const state = new Map(), rows = [];
    let open = null, total = 0, other = 0;
    const snapshot = () => [...state.values()].filter((x) => EVENT_OPEN.has(x.state)).sort((a, b) => a.since - b.since);
    for (const f of ordered) for (const r of f.records) {
      total++;
      if (open == null && r.t >= W0) open = snapshot();
      const m = f.old ? { ...jrcOldEventMeaning(r), old: true } : jrcEventMeaning(r), prev = m.key ? state.get(m.key) || null : null;
      if (f.old && m.kind === 'unknown') { if (r.t >= W0 && r.t <= W1) other++; continue; }
      if (r.t >= W0 && r.t <= W1) rows.push({ ...r, ...m, prev: prev ? prev.state : null, prevSince: prev ? prev.since : null });
      if (f.old && m.kind === 'power' && m.state === 'on') for (const [k, x] of state) if (x.kind === 'input' || x.kind === 'radar' || x.kind === 'mains') state.delete(k);
      if (m.key && (open == null || r.t <= W1)) state.set(m.key, prev && prev.state === m.state ? prev : { ...r, ...m, since: r.t });
    }
    rows.sort((a, b) => a.t - b.t);
    rows.forEach((r, i) => {
      if (r.kind !== 'power' || r.state !== 'on') return;
      for (let j = i - 1; j >= 0 && rows[j + 1].t - rows[j].t <= BOOT_GAP_MS && rows[j].kind !== 'power'; j--) rows[j].boot = r.t;
      for (let j = i + 1; j < rows.length && rows[j].t - rows[j - 1].t <= BOOT_GAP_MS && rows[j].kind !== 'power'; j++) rows[j].boot = r.t;
    });
    return { rows, open: open ?? snapshot(), records: total, other };
  }

  // test/<時間>/OP_<時間>.dat（依已觀察的 JCY-1900 匯出 8 個檔；欄位對照使用說明書 7ZPNA4384K 4.6「DATA CHECK」）：
  // 容器同 vdrinfo.dat（44 bytes 檔頭，第 28 byte 為 06、第 30–31 byte 為紀錄數、第 32–35 byte 為檔長減 48，最後 00 00 0D 0A），
  // 每筆 FF FF＋類型＋00＋4 bytes 長度＋16 位數 UTC 時間＋4 bytes 項目＋內容（長度）＋00 00 0D 0A。檔頭時間＝按下儲存的時間。
  // 類型 2＝感測器（項目＝埠號，與 Log 的來源編號相同）、3＝畫面（D1–D4）、4＝麥克風（M1…）、5＝VHF（V1…）、
  // 6＝麥克風的自我診斷（只出現在麥克風，且都在該麥克風判定之前；推定是手冊 4.6.4 的 [Test]），內容第 1 個 4 bytes（小端序）是判定，
  // 實例都是 1（良好）。類型 7＝記錄媒體（項目 0101／0201／0301），內容＝判定、已記錄時數、要求時數（都以 0.1 小時計，大端序）；
  // 要求時數 48／48／720 小時與 IEC 61996-1 的固定式、自浮式、長期記錄媒體相符，所以依此推定是哪一種。
  // 類型 1＝總表：各類別的判定與最後判定時間，位置依實例（感測器 0／8、畫面 24／32、音訊 48／56、自我診斷 72／80、媒體 160／144）；
  // 值 1＝全部良好、3 只出現在有項目沒判定時（手冊：黃色＝有未判定項目），其他值照原數字列出。其他類型只計數。
  function parseJrcCheck(bytes, path) {
    const bad = (position) => { throw coreError('vdr.checkFormat', { path, position }); };
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 6 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10 || !suffix(bytes.length - 4)) bad(0);
    const le32 = (o) => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
    const stamp = (o) => /^\d{16}$/.test(ascii(bytes, o, o + 16)) ? stampUtc(ascii(bytes, o, o + 16)) : null;
    const count = (bytes[30] << 8) | bytes[31], end = bytes.length - 4, items = [];
    const KIND = { 2: 'sensor', 3: 'image', 4: 'mic', 5: 'vhf', 6: 'micTest' };
    let summary = null, other = 0, n = 0;
    for (let i = 44; i < end; n++) {
      if (i + 28 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 3] !== 0) bad(i);
      const type = bytes[i + 2], length = be32(bytes, i + 4), body = i + 28, next = body + length + 4, t = stamp(i + 8);
      if (next > end || t == null || !suffix(body + length)) bad(i);
      if (type === 1 && length === 168 && !summary) {
        const part = (result, time) => ({ result: le32(body + result), t: stamp(body + time) });
        summary = { sensor: part(0, 8), image: part(24, 32), audio: part(48, 56), micTest: part(72, 80), medium: part(160, 144) };
      } else if (KIND[type] && length === 8) {
        const id = KIND[type] === 'sensor' ? (bytes[i + 24] << 8) | bytes[i + 25] : ascii(bytes, i + 24, i + 26);
        if (KIND[type] === 'sensor' ? bytes[i + 26] || bytes[i + 27] : !/^[A-Z]\d$/.test(id) || bytes[i + 26] || bytes[i + 27]) bad(i + 24);
        items.push({ kind: KIND[type], id, t, result: le32(body) });
      } else if (type === 7 && length === 16) {
        items.push({ kind: 'medium', id: (bytes[i + 24] << 8) | bytes[i + 25], t, result: le32(body), recorded: be32(bytes, body + 4) / 10, required: be32(bytes, body + 8) / 10 });
      } else other++;
      i = next;
    }
    if (n !== count) bad(30);
    return { t: stampUtc(ascii(bytes, 12, 28)), summary, items, other };
  }

  // init/vdrinfo.dat（依已觀察的 JCY-1900 匯出）：容器同畫面檔（44 bytes 檔頭，第 28–29 byte 為 08 00、第 30–31 byte 為紀錄數），每筆紀錄是一個設定檔：
  // FF FF 01 00＋4 bytes 長度＋16 位數 UTC 時間＋4 bytes 編號＋內容（32 bytes 檔名、64 bytes 路徑，都以 0 補齊，之後是檔案本身）。
  // 只讀聲道設定（vdr_audio_static／vdr_audio_setup：M1–M12、V1–V4 的位置、說明與是否啟用）與感測器設定
  // （vdr_sensor_setup：感測器編號＝Log 的來源編號，設備名稱與型號）。段落依欄位組合辨認，不依段落編號；
  // 船名、IMO 等識別資料所在的系統設定不讀。框架不符就整個不用，不猜測。
  function parseJrcConfig(bytes, path) {
    const bad = (position) => { throw coreError('vdr.configFormat', { path, position }); };
    if (bytes instanceof Uint8Array && /^JCY-18[05]0 /.test(ascii(bytes, 0, 9))) return parseSysInfo(bytes, path, bad);
    const suffix = (o) => bytes[o] === 0 && bytes[o + 1] === 0 && bytes[o + 2] === 13 && bytes[o + 3] === 10;
    const cstr = (a, b) => { const z = bytes.subarray(a, b).indexOf(0); return ascii(bytes, a, z < 0 ? b : a + z); };
    if (!(bytes instanceof Uint8Array) || bytes.length < 48 || ascii(bytes, 0, 12) !== 'VoyageDtRec ' || stampUtc(ascii(bytes, 12, 28)) == null
        || bytes[28] !== 8 || bytes[29] !== 0 || be32(bytes, 32) !== bytes.length - 48 || bytes[42] !== 13 || bytes[43] !== 10 || !suffix(bytes.length - 4)) bad(0);
    const count = (bytes[30] << 8) | bytes[31], end = bytes.length - 4, files = new Map();
    let n = 0;
    for (let i = 44; i < end; n++) {
      if (i + 28 > end || bytes[i] !== 0xFF || bytes[i + 1] !== 0xFF || bytes[i + 2] !== 1 || bytes[i + 3] !== 0) bad(i);
      const length = be32(bytes, i + 4), body = i + 28, next = body + length + 4;
      if (length < 96 || next > end || stampUtc(ascii(bytes, i + 8, i + 24)) == null || !suffix(body + length)) bad(i);
      const name = cstr(body, body + 32);
      if (!/^[\w.-]+$/.test(name)) bad(body);
      files.set(name, bytes.subarray(body + 96, body + length));
      i = next;
    }
    if (n !== count) bad(44);
    const json = (name) => {
      const b = files.get(name);
      if (!b) return null;
      try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b)); } catch { return bad(0); }
    };
    // 段落：值是一組物件、每個物件的欄位剛好是指定的那幾個。
    const section = (doc, keys) => {
      for (const v of Object.values(doc && typeof doc === 'object' ? doc : {})) {
        const items = v && typeof v === 'object' ? Object.values(v) : [];
        if (items.length && items.every((x) => x && typeof x === 'object' && Object.keys(x).sort().join(',') === keys)) return items;
      }
      return [];
    };
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const audio = json('vdr_audio_setup.conf'), names = section(json('vdr_audio_static.conf'), 'ArbChNo,AudioChId');
    const on = new Map(section(audio, 'ArbChNo,Enabled').map((x) => [String(x.ArbChNo), x.Enabled]));
    const place = new Map(section(audio, 'ArbChNo,Comment,Location,Manufacturer,MicType,Model,SerialNo').map((x) => [String(x.ArbChNo), x]));
    const inputs = {};
    for (const x of names) {
      if (!/^[MV]\d{1,2}$/.test(x.AudioChId || '')) continue;
      const p = place.get(String(x.ArbChNo)), enabled = on.get(String(x.ArbChNo));
      inputs[x.AudioChId] = { enabled: typeof enabled === 'boolean' ? enabled : null, location: str(p?.Location), comment: str(p?.Comment) };
    }
    const sensor = json('vdr_sensor_setup.conf');
    const sensorOn = new Map(section(sensor, 'Enabled,SensorId').map((x) => [String(x.SensorId).toUpperCase(), x.Enabled]));
    const sensors = [];
    for (const x of section(sensor, 'Comment,Equipment,Manufacturer,Model,SensorId,SerialNo,Version')) {
      if (!/^[0-9A-F]{8}$/i.test(x.SensorId || '') || !(str(x.Equipment) || str(x.Model))) continue;
      const enabled = sensorOn.get(x.SensorId.toUpperCase());
      sensors.push({ id: parseInt(x.SensorId, 16), enabled: typeof enabled === 'boolean' ? enabled : null, equipment: str(x.Equipment), model: str(x.Model), comment: str(x.Comment) });
    }
    // vdr_system_dynamic.conf：只取各單元的軟體日期（鍵 SoftDate.<單元>、值為 16 位數時間；手冊以日期辨識程式版本）。同檔的帳號資料不讀。
    const software = [];
    for (const v of Object.values(json('vdr_system_dynamic.conf') || {})) {
      for (const x of Object.values(v && typeof v === 'object' ? v : {})) {
        const m = x && typeof x === 'object' && typeof x.Key === 'string' ? /^SoftDate\.([A-Z]{2,5}\d?)$/.exec(x.Key) : null;
        if (m && typeof x.Value === 'string' && /^\d{16}$/.test(x.Value) && stampUtc(x.Value) != null) software.push({ unit: m[1], date: stampUtc(x.Value) });
      }
    }
    return { model: 'JCY-1900', inputs, sensors: sensors.sort((a, b) => a.id - b.id), software };
  }

  // Init/SysInfo.dat（JCY-1800／1850；依已觀察的實例，欄位對照 JRC 維護軟體手冊 7ZPNA4014 第 4.3–4.8 節的設定畫面）：
  // 固定長度 199936 bytes，開頭是 MCB 的機型字串（手冊 9.4：SysInfo.dat 收著各單元的設定）。只讀：
  // - 麥克風 MIC 1–9：0x980 起每 2 bytes 一個型別（實例中 '0' 的位置都空白、'2' 都在室外翼台，推定為未裝、室內型、防水型），
  //   0x992 起每 32 bytes 一個位置文字（手冊的 Place）。
  // - VHF 1–3：0xB20 起每 2 bytes 一個旗標（'1' 接上），0xB26 起每 0x40 bytes 一筆（型號 24、廠商 24、序號 16；只讀型號）。
  // - NMEA 輸入 CH01–CH32：0xFBF 起每 0x1C0 bytes 一筆，第 1 byte '0'＝停用、'1'＝啟用；+0x121 設備名稱（32）、+0x141 型號（24）、
  //   實例中也有 '3'（GPS 那一筆；Log 該埠有資料、句子與設定完全對上），所以也算啟用，'3' 本身的意義不推定。
  //   +0x41 起 12 格、每格 8 bytes 的設定接收句子（"??GGA"；實例也有 "?????"，推定為不限句型）。Log 的埠號＝這裡的筆次（從 0 起算），
  //   實例中啟用且有資料的輸入，句子都完全對上。
  // - NSK（CH33 艏向、CH34 航速；同步／步進與脈衝訊號由 VDR 轉成 NMEA）：接在 32 筆之後，每筆 0x80 bytes，
  //   第 1 byte '1'＝啟用，+3 設備名稱（32）、+0x23 型號（24）。Log 埠號不在這裡，見 vrPort。
  // 其他區段（含船名等識別資料、序號）不讀。欄位必須是可列印字元後接 0，型別碼與旗標必須是已知值，否則整份不用。
  function parseSysInfo(bytes, path, bad) {
    if (bytes.length !== 199936) bad(0);
    const field = (a, size) => {
      const z = bytes.subarray(a, a + size).indexOf(0), cut = z < 0 ? size : z;
      for (let i = 0; i < size; i++) { const c = bytes[a + i]; if (i < cut ? c < 0x20 || c > 0x7e : c !== 0) bad(a + i); }
      return ascii(bytes, a, a + cut).trim();
    };
    const model = field(0, 16);
    if (!/^JCY-18[05]0\b/.test(model)) bad(0);
    const inputs = {};
    for (let i = 0; i < 9; i++) {
      const type = bytes[0x980 + 2 * i];
      if (type < 0x30 || type > 0x32 || bytes[0x981 + 2 * i] !== 0) bad(0x980 + 2 * i);
      inputs['M' + (i + 1)] = { enabled: type !== 0x30, location: field(0x992 + 32 * i, 32), comment: '' };
    }
    for (let i = 0; i < 3; i++) {
      const flag = bytes[0xB20 + 2 * i];
      if ((flag !== 0x30 && flag !== 0x31) || bytes[0xB21 + 2 * i] !== 0) bad(0xB20 + 2 * i);
      inputs['V' + (i + 1)] = { enabled: flag === 0x31, location: '', comment: '', model: field(0xB26 + 0x40 * i, 24) };
    }
    const sensors = [];
    for (let k = 0; k < 32; k++) {
      const a = 0xFBF + 0x1C0 * k, flag = bytes[a + 1];
      if (flag !== 0x30 && flag !== 0x31 && flag !== 0x33) bad(a + 1);
      const name = field(a + 0x121, 32), model = field(a + 0x141, 24), sentences = [];
      for (let j = 0; j < 12; j++) {
        const x = field(a + 0x41 + 8 * j, 8);
        if (x && !/^(?:\?\?|[A-Z]{2})(?:[A-Z]{3}|\?\?\?)$/.test(x)) bad(a + 0x41 + 8 * j);
        if (x) sentences.push(x.slice(2));
      }
      if (name || model) sensors.push({ id: k, enabled: flag !== 0x30, equipment: name, model, comment: '', sentences });
    }
    const nsk = [['heading', 'HDT'], ['speed', 'VBW']].map(([kind, sentence], j) => {
      const a = 0xFBF + 0x1C0 * 32 + 0x80 * j, flag = bytes[a + 1];
      if (flag !== 0x30 && flag !== 0x31) bad(a + 1);
      return { channel: 33 + j, kind, sentence, enabled: flag === 0x31, equipment: field(a + 3, 32), model: field(a + 0x23, 24) };
    });
    return { model: model.slice(0, 8), inputs, sensors, nsk };
  }

  // JCY-1800／1850 的 NSK 轉出的句子以 VDR 自己的發話者 VR 送出（實例：$VRHDT、$VRVBW，Log 埠 770、771）。手冊沒有給埠號，
  // 所以只在「CH01–32 以外、所有句子都是 $VR＋這個句型」的埠恰好一個時才對上，否則回傳 null、不標名稱。
  function vrPort(records, type) {
    const ports = new Map();
    for (const r of records) {
      if (typeof r.port !== 'number' || r.port < 32 || typeof r.s !== 'string') continue;
      const o = ports.get(r.port) || ports.set(r.port, { ok: 0, other: 0 }).get(r.port);
      if (r.s.startsWith('$VR' + type + ',')) o.ok++; else o.other++;
    }
    const hits = [...ports].filter(([, o]) => o.ok && !o.other).map(([p]) => p);
    return hits.length === 1 ? hits[0] : null;
  }

  function hexDigit(c) {
    if (c >= 48 && c <= 57) return c - 48;
    c |= 32;
    return c >= 97 && c <= 102 ? c - 87 : -1;
  }
  function checksumOk(s) {
    const star = s.lastIndexOf('*');
    if (star < 0) return true;
    if (star + 3 !== s.length) return false;
    const hi = hexDigit(s.charCodeAt(star + 1)), lo = hexDigit(s.charCodeAt(star + 2));
    if (hi < 0 || lo < 0) return false;
    let x = 0;
    for (let k = 1; k < star; k++) x ^= s.charCodeAt(k);
    return x === hi * 16 + lo;
  }
  // The page makes several passes over one immutable list. Only its final
  // summary reuses these results, indexed by the original input position
  // including rejected records. Zero means the sentence still needs checking.
  function recordChecksum(s, checks, count) {
    const valid = checksumOk(s);
    if (checks) checks[count - 1] = valid ? 1 : 2;
    return valid;
  }
  function fields(s) {
    const star = s.indexOf('*');
    return (star < 0 ? s : s.slice(0, star)).split(',');
  }

  function nmeaLatLon(v, h, negative) {
    const latitude = negative === 'S', max = latitude ? 90 : 180;
    if (!v || !(latitude ? ['N', 'S'] : ['E', 'W']).includes(h)
        || !(latitude ? /^\d{4}(?:\.\d+)?$/ : /^\d{5}(?:\.\d+)?$/).test(v)) return null;
    const d = Math.floor(+v / 100), m = +v - d * 100;
    if (m >= 60 || d > max || (d === max && m !== 0)) return null;
    let x = d + m / 60;
    if (h === negative) x = -x;
    return Number.isFinite(x) ? x : null;
  }
  function finiteField(value, min, max) {
    if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
    const n = +value;
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }
  const navMode = (mode) => !mode || /^[ADEFMPRS]+$/.test(mode);
  // 定位設備自己報的狀態：ok 衛星定位、none 無定位、estimated 推算、manual 手動輸入、simulator 模擬。沒有寫的回 null。
  const MODE_STATE = { N: 'none', E: 'estimated', M: 'manual', S: 'simulator' };
  function fixState(type, f) {
    if (type === 'GGA') return { 0: 'none', 1: 'ok', 2: 'ok', 3: 'ok', 4: 'ok', 5: 'ok', 6: 'estimated', 7: 'manual', 8: 'simulator' }[f[6]] ?? null;
    // GNS 每個衛星系統一個字母，有一個在定位就算定位；RMC 的狀態欄 V 是資料無效。
    if (type === 'GNS') return !/^[ADEFMNPRS]+$/.test(f[6] || '') ? null : /[ADFPR]/.test(f[6]) ? 'ok' : MODE_STATE[/[EMS]/.exec(f[6])?.[0] || 'N'];
    if (type === 'RMC') return MODE_STATE[f[12]] || (f[2] === 'A' ? 'ok' : f[2] === 'V' ? 'none' : null);
    return null;
  }
  /**
   * The changes in what each positioning device says of its own position, in time order. The first one only when it is no satellite fix.
   * A device that sends several sentences is judged by one of them, so that a difference between two is not taken for a change.
   * @param {{ t: number, port: any, talker: string, sentence: string, state: string }[]} reports
   */
  function fixChanges(reports) {
    const kinds = new Map(), out = [];
    for (const r of [...reports].sort((a, b) => a.t - b.t)) {
      const source = JSON.stringify([r.port, satellite(r.talker) ? 'GN' : r.talker]), own = kinds.get(source) || new Map();
      kinds.set(source, own);
      const log = own.get(r.sentence);
      if (!log) { own.set(r.sentence, { list: [{ ...r, quiet: [] }], seen: r.t, repeats: false }); continue; }
      const last = log.list[log.list.length - 1], same = last.state === r.state;
      if (r.t - log.seen > ALERT_STALE_MS) last.quiet.push({ from: log.seen, to: r.t, repeats: log.repeats });
      else if (same) log.repeats = true;
      if (!same) log.list.push({ ...r, quiet: [] });
      log.seen = r.t;
    }
    for (const own of kinds.values()) {
      const { list, seen, repeats } = own.get('GGA') || own.get('GNS') || [...own.values()][0];
      list[list.length - 1].quiet.push({ from: seen, to: Infinity, repeats });
      list.forEach((r, i) => { if (i || r.state !== 'ok') out.push({ ...r, kind: 'fix', prev: i ? { state: list[i - 1].state } : null }); });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  /**
   * A position is held for some seconds when nothing newer comes, but not once its own device reports no fix: `lost` on the last
   * position before gives that time.
   * @param {any[]} reports own positions in time order @param {any[]} changes of the positioning devices (fixChanges)
   */
  function markLost(reports, changes) {
    const device = (port, talker) => JSON.stringify([port, satellite(talker) ? 'GN' : talker]);
    for (const c of changes) {
      if (c.state !== 'none') continue;
      let lo = 0, hi = reports.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (reports[m].t <= c.t) lo = m + 1; else hi = m; }
      const p = reports[lo - 1];
      if (p && p.t < c.t && !(p.lost <= c.t) && device(p.port, p.tag.slice(0, 2)) === device(c.port, c.talker)) p.lost = c.t;
    }
    return reports;
  }
  const NAV_TYPES = new Set(['GGA','GNS','RMC','VTG','HDT','THS','VBW','VHW','ZDA']);

  // 同一種數值常有兩台設備在送（衛星定位與計程儀的對地航速、電羅經與衛星羅經的艏向、兩台衛星定位的船位），讀數差一點，
  // 混在一起會每秒來回跳。所以每種數值只用一台：先看設備種類（發送端代碼），同類再依輸入埠順序；
  // 用的那台超過 NAV_HOLD 沒有資料才換下一台，恢復後換回來。只看當時已收到的句子，不往後看。
  // 對水航速另有一層：VBW 有方向（後退為負），VHW 只有大小，夾進來後退就成了前進。所以有方向的一律在前（同一台輪流送也一樣，送得慢也一樣），
  // 超過 SIGN_HOLD 都沒有才用沒有方向的。
  const NAV_HOLD = 6000, SIGN_HOLD = 120000;
  const satellite = (talker) => /^(?:G[ABILNPQ]|BD)$/.test(talker), speedLog = (talker) => /^V[DMW]$/.test(talker);
  const overGround = (talker) => satellite(talker) ? 0 : speedLog(talker) ? 2 : 1;
  const NAV_PREFER = { position: overGround, sog: overGround, cog: overGround, stw: (talker) => speedLog(talker) ? 0 : 1,
    // 電羅經（HE、HN）；衛星羅經、計程儀、自動操舵儀（AG、AP）與磁羅經（HC）轉送的在最後。
    hdg: (talker) => /^H[EN]$/.test(talker) ? 0 : satellite(talker) || speedLog(talker) || /^(?:A[GP]|HC)$/.test(talker) ? 2 : 1 };
  /**
   * Which reports to use when several devices send the same quantity: their places in `ts`, in time order. Null means all, already in order.
   * @param {number[]} ts @param {number[]} from the device of each report, as a place in `devices`
   * @param {{ port: any, talker: string, plain?: boolean }[]} devices plain: its speed without a direction @param {(talker: string) => number} prefer
   * @returns {{ kept: number[] | null, first: number }}
   */
  function oneDevice(ts, from, devices, prefer) {
    const sorted = !ts.some((x, i) => i && x < ts[i - 1]), alone = from.every(id => id === from[0]);
    if (sorted && alone) return { kept: null, first: from[0] };
    const order = ts.map((_, i) => i);
    if (!sorted) order.sort((a, b) => ts[a] - ts[b] || a - b);
    if (alone) return { kept: order, first: from[0] };
    const times = new Map();
    for (const i of order) { const list = times.get(from[i]); if (list) list.push(ts[i]); else times.set(from[i], [ts[i]]); }
    // 平常就隔 NAV_HOLD 以上才送一次的設備排在後面，否則每次都要等它逾時，數值又會來回換。
    const slow = (list) => { const gaps = Float64Array.from({ length: list.length - 1 }, (_, i) => list[i + 1] - list[i]).sort(); return !gaps.length || gaps[Math.floor(gaps.length * .75)] > NAV_HOLD; };
    const ranked = [...times].map(([id, list]) => ({ id, plain: Number(!!devices[id].plain), slow: Number(slow(list)), kind: prefer(devices[id].talker) }))
      .sort((a, b) => a.plain - b.plain || a.slow - b.slow || a.kind - b.kind || byPort(devices[a.id].port, devices[b.id].port) || a.id - b.id);
    // 錄音開頭幾秒內就會收到的設備，不先用別台墊檔，免得第一秒就換一次。
    const place = new Map(ranked.map((x, i) => [x.id, i])), start = ts[order[0]];
    const last = Float64Array.from(ranked, x => times.get(x.id)[0] - start <= NAV_HOLD ? start : -Infinity);
    const kept = order.filter(i => {
      const own = place.get(from[i]);
      last[own] = ts[i];
      for (let k = 0; k < own; k++) if (ts[i] - last[k] <= (ranked[own].plain > ranked[k].plain ? SIGN_HOLD : NAV_HOLD)) return false;
      return true;
    });
    return { kept, first: ranked[0].id };
  }

  /**
   * How far the positions of the other devices lie from those of the device in use, in metres. Each is compared with
   * the device in use at its own receive time, between two of its positions at most 10 s apart.
   * @param {{ t: number, lat: number, lon: number, port: any, tag: string }[]} fixes @param {number[]} from Device of each fix.
   * @param {number} main Device in use.
   * @returns {{ port: any, tag: string, main: { port: any, tag: string }, n: number, median: number, high: number, max: number, at: number }[]}
   */
  function positionChecks(fixes, from, main) {
    const byDevice = new Map();
    fixes.forEach((f, i) => { const list = byDevice.get(from[i]); if (list) list.push(f); else byDevice.set(from[i], [f]); });
    for (const list of byDevice.values()) list.sort((a, b) => a.t - b.t);
    const own = byDevice.get(main), out = [];
    for (const [id, list] of byDevice) {
      if (id === main) continue;
      const found = [];
      let k = 0, at = 0, max = -1;
      for (const f of list) {
        while (k < own.length && own[k].t <= f.t) k++;
        const a = own[k - 1], b = own[k];
        if (!a || !(b || a.t === f.t) || b && b.t - a.t > 10000) continue;
        const q = b ? (f.t - a.t) / (b.t - a.t) : 0, turn = (/** @type {number} */ d) => d - 360 * Math.round(d / 360);
        const lat = b ? a.lat + (b.lat - a.lat) * q : a.lat, lon = b ? a.lon + turn(b.lon - a.lon) * q : a.lon;
        const metres = Math.hypot(f.lat - lat, turn(f.lon - lon) * Math.cos(lat * Math.PI / 180)) * 60 * 1852;
        found.push(metres);
        if (metres > max) { max = metres; at = f.t; }
      }
      if (!found.length) continue;
      const sorted = Float64Array.from(found).sort(), part = (/** @type {number} */ p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
      out.push({ port: list[0].port, tag: list[0].tag, main: { port: own[0].port, tag: own[0].tag }, n: sorted.length, median: part(.5), high: part(.95), max, at });
    }
    return out;
  }

  // 逐秒航行資料：{utc（秒）, lat, lon, sog, cog, hdg, stw}；同秒多筆取最後一筆（畫圖與航跡用）。
  // points：艏向、對地航向、對地與對水速度的每一筆原值與收到時間（依時間排序），給「播放位置當下」的數字用（見 navAt）。
  // Standalone parsers are synchronous. The page can instead advance the
  // same iterator in short tasks, retaining all cross-record state (notably
  // multipart AIS, alarm history and same-time sentence order).
  function collectSeries(steps, yieldTask) {
    if (typeof yieldTask !== 'function') {
      for (;;) { const next = steps.next(); if (next.done) return next.value; }
    }
    return (async () => {
      let due = performance.now() + 8;
      for (;;) {
        const next = steps.next();
        if (next.done) return next.value;
        if (performance.now() < due) continue;
        await yieldTask();
        due = performance.now() + 8;
      }
    })();
  }
  function navSeries(records, pause, checks) { return collectSeries(navSteps(records, checks), pause); }
  function* navSteps(records, checks) {
    const by = new Map();
    const zda = [], devices = [];
    // 每一筆的時間、數值、原句與設備。
    const raw = { position: [[], [], [], []], hdg: [[], [], [], []], cog: [[], [], [], []], sog: [[], [], [], []], stw: [[], [], [], []] };
    const states = [];
    const get = (t) => { const k = Math.floor(t / 1000); let o = by.get(k); if (!o) { o = { utc: k }; by.set(k, o); } return o; };
    let count = 0;
    for (const r of records) {
      if (++count % 2048 === 0) yield;
      if (!Number.isFinite(r.t) || typeof r.s !== 'string' || r.s[0] !== '$' || !NAV_TYPES.has(r.s.slice(3, 6)) || !recordChecksum(r.s, checks, count)) continue;
      const f = fields(r.s), type = f[0].slice(3);
      const push = (key, value, plain = false) => {
        // 一台多系統接收機會用 GN、GP、GL 等代碼送不同句子，同一個埠上的算同一台。每台占兩格，第二格是它沒有方向的航速。
        const talker = satellite(f[0].slice(1, 3)) ? 'GN' : f[0].slice(1, 3);
        let id = devices.findIndex(d => d.port === r.port && d.talker === talker);
        if (id < 0) id = devices.push({ port: r.port, talker }, { port: r.port, talker, plain: true }) - 2;
        const list = raw[key];
        list[0].push(r.t); list[1].push(value); list[2].push(r); list[3].push(plain ? id + 1 : id);
      };
      const assign = (key, value, min, max, plain = false) => {
        const n = finiteField(value, min, max);
        if (n != null) push(key, n, plain);
      };
      // 有設備把正北寫成 360.0。
      const direction = (key, value) => { const n = finiteField(value, 0, 360); if (n != null) push(key, n % 360); };
      const fix = (i) => {
        const lat = nmeaLatLon(f[i], f[i + 1], 'S'), lon = nmeaLatLon(f[i + 2], f[i + 3], 'W');
        if (lat != null && lon != null) push('position', { t: r.t, lat, lon, port: r.port, tag: f[0].slice(1), ...(state && state !== 'ok' ? { fix: state } : {}) });
      };
      const state = fixState(type, f);
      if (state) states.push({ t: r.t, port: r.port, talker: f[0].slice(1, 3), sentence: type, state });
      if (type === 'GGA' && /^[1-8]$/.test(f[6] || '')) fix(2);
      else if (type === 'GNS' && state && state !== 'none') fix(2);
      else if (type === 'RMC' && f[2] === 'A' && navMode(f[12])) { fix(3); assign('sog', f[7], 0, 200); direction('cog', f[8]); }
      else if (type === 'VTG' && navMode(f[9])) { if (f[2] === 'T') direction('cog', f[1]); if (f[6] === 'N') assign('sog', f[5], 0, 200); }
      else if (type === 'HDT' && f[2] === 'T') direction('hdg', f[1]);
      else if (type === 'THS' && f[2] === 'A') direction('hdg', f[1]);
      else if (type === 'VBW' && f[3] === 'A') assign('stw', f[1], -200, 200);
      else if (type === 'VHW' && f[6] === 'N') assign('stw', f[5], 0, 200, true);
      else if (type === 'ZDA' && f[1] && f[4]) {
        const tm = /^(\d{2})(\d{2})(\d{2})(?:\.(\d+))?$/.exec(f[1]);
        if (!tm || !/^\d{4}$/.test(f[4]) || !/^\d{1,2}$/.test(f[2]) || !/^\d{1,2}$/.test(f[3])) continue;
        const z = strictUtc(+f[4], +f[3], +f[2], +tm[1], +tm[2], +tm[3], +((tm[4] || '').padEnd(3, '0').slice(0, 3)));
        if (z != null) zda.push((r.t - z) / 1000);
      }
    }
    const points = {};
    let fixes = [], otherHeadings = [], positions = [];
    for (const [key, [ts, vs, reports, from]] of Object.entries(raw)) {
      yield;
      const { kept, first } = oneDevice(ts, from, devices, NAV_PREFER[key]), used = kept && kept.length < ts.length ? new Uint8Array(ts.length) : null;
      if (used) for (const i of kept) used[i] = 1;
      // 同秒多筆取輸入順序的最後一筆。
      for (let i = 0; i < ts.length; i++) {
        if (used && !used[i]) continue;
        const o = get(ts[i]);
        if (key === 'position') { o.lat = vs[i].lat; o.lon = vs[i].lon; } else o[key] = vs[i];
      }
      if (key === 'position') {
        fixes = kept ? kept.map(i => vs[i]) : vs;
        if (used) positions = positionChecks(vs, from, first);
        continue;
      }
      points[key] = kept ? { t: Float64Array.from(kept, i => ts[i]), v: Float64Array.from(kept, i => vs[i]), reports: kept.map(i => reports[i]) }
        : { t: new Float64Array(ts), v: new Float64Array(vs), reports };
      // 沒被採用的艏向另外列在「操船」，兩台羅經的差別看得到。
      if (key === 'hdg' && used) otherHeadings = ts.map((t, i) => ({ t, port: reports[i].port, talker: reports[i].s.slice(1, 3), type: reports[i].s.slice(3, 6), ref: 'T', heading: vs[i] }))
        .filter((_, i) => from[i] !== first).sort((a, b) => a.t - b.t);
    }
    const series = [...by.values()].sort((a, b) => a.utc - b.utc);
    return { series, zdaOffsets: zda, points, fixes, fixChanges: fixChanges(states), otherHeadings, positions };
  }

  // Evidence queries only use reports already received at the requested instant.
  function navSampleAt(nav, key, ms, windowMs = 6000) {
    const p = nav && nav.points && nav.points[key];
    if (!p || !p.t.length || !Number.isFinite(ms)) return null;
    let lo = 0, hi = p.t.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (p.t[m] <= ms) lo = m + 1; else hi = m; }
    if (!lo || ms - p.t[lo - 1] > windowMs) return null;
    const r = p.reports?.[lo - 1];
    return { t: p.t[lo - 1], value: p.v[lo - 1], port: r?.port, tag: r?.s.slice(1, 6) };
  }
  /** Whether the ship goes astern over the ground: half a knot or more of the speed is against her heading. Less is the scatter of the positions. */
  function goesAstern(nav, ms) {
    const [sog, cog, hdg] = ['sog', 'cog', 'hdg'].map(key => navSampleAt(nav, key, ms)?.value);
    return sog * Math.cos((cog - hdg) * Math.PI / 180) <= -.5;
  }
  // Nearest report on either side, for models that already interpolate between reports (the map hull and
  // hull distance). The ship-state panel must keep using navSampleAt, which never looks ahead.
  function navNearestAt(nav, key, ms, windowMs) {
    const p = nav && nav.points && nav.points[key];
    if (!p || !p.t.length || !Number.isFinite(ms)) return null;
    let lo = 0, hi = p.t.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (p.t[m] <= ms) lo = m + 1; else hi = m; }
    const before = lo ? ms - p.t[lo - 1] : Infinity, after = lo < p.t.length ? p.t[lo] - ms : Infinity;
    const i = before <= after ? lo - 1 : lo;
    if (Math.min(before, after) > windowMs) return null;
    const r = p.reports?.[i];
    return { t: p.t[i], value: p.v[i], port: r?.port, tag: r?.s.slice(1, 6) };
  }
  function navAt(nav, key, ms, windowMs = 6000) {
    const sample = navSampleAt(nav, key, ms, windowMs);
    if (!sample) return null;
    const age = ms - sample.t;
    return [sample.value, age < 1500 ? 0 : -Math.floor(age / 1000)];
  }

  // ---- 操船資料與警報 ----
  // 依公開的 IEC 61162-1（NMEA 0183）欄位定義解讀，不用原廠設定或程式。每筆保留 VDR 收到時間（t）與來源（port）。
  // 數值只取狀態有效（A）的；俥鐘、操舵模式與各種警報只在狀態變化時列為事件（俥鐘第一次收到的、警報第一次出現時正在發生的也列）。
  // 回傳 { values: { rudder, order, steer, telegraph, thruster, rpm, prc, rot, wind, depth }（各依時間排序）, events }。
  // 代碼保留原值（例如俥鐘 '05'），文字由介面依語言對照。
  // alerts：作動中警報數隨時間的變化 [{t, n, stale}]，依每一句 ALR、ALF、ALA、FIR（含重送）推算；
  // stale＝其中超過 ALERT_STALE_MS 沒再收到同一則警報的數目（設備可能已不再送出，不一定仍在發生）。
  const ALERT_STALE_MS = 600000;
  /** Ten recorded minutes after `from`: from then on an item that has not been received since counts as silent. A time in which the whole
   *  recording has no data (`holes`) says nothing about it. @param {number} from @param {number[][]} [holes] in time order */
  function quietAfter(from, holes) {
    let at = from + ALERT_STALE_MS;
    for (const [start, end] of holes || []) { if (start > at) break; if (end > from) at += end - Math.max(start, from); }
    return at;
  }
  /** Does a silence mean that the item had stopped, as seen from a period up to endMs? One that goes on beyond it, when the item had been sent
   *  again and again; one that ended by then, when the alarm came back as another occurrence. */
  const quietCounts = (q, endMs) => endMs < q.to ? q.repeats : !!q.heard;
  // Reports within this time are one report: some equipment sends each sentence twice.
  const ONE_REPORT_MS = 2000;
  // A number in the text of an alarm is a reading when it has a decimal point or a unit, or takes more than READING_VALUES different values
  // in the recording; any other belongs to the text ("STAGE 1", "NO.2"). Units that can be another word are left out: "TANK 2C", "NO.1 RPM LOW",
  // "TANK 2 MIN LEVEL". Two alarms taken for one would lose a state.
  const READING_VALUES = 12;
  const READING_UNIT = /^\s*(?:[%°℃℉]|(?:DEG|DEGC|DEGF|BAR|MBAR|KPA|MPA|PSI|KG|KN|KNOTS?|KTS|NM|KM|CM|MM|KHZ|MHZ|PPM)(?![\p{L}\p{N}]))/iu;
  /** Tells the texts of alarms apart without their readings. All texts are added first. `scope`: the item the text belongs to. */
  function alarmTexts() {
    /** @type {Map<string, { known: Map<string, string | null>, values: Map<string, Set<string>[]> }>} */
    const scopes = new Map();
    const parse = text => {
      const numbers = [], shape = text.replace(/\d+(?:\.\d+)*/g, (m, at) => m.includes('.') || READING_UNIT.test(text.slice(at + m.length)) ? ' ' : (numbers.push(m), '\u0001'));
      return { shape, numbers };
    };
    const of = scope => { let x = scopes.get(scope); if (!x) scopes.set(scope, x = { known: new Map(), values: new Map() }); return x; };
    return {
      add(scope, text) {
        const { known, values } = of(scope);
        if (known.has(text)) return;
        known.set(text, null);
        const { shape, numbers } = parse(text), seen = values.get(shape) || numbers.map(() => new Set());
        values.set(shape, seen);
        numbers.forEach((n, i) => { if (seen[i].size <= READING_VALUES) seen[i].add(n); });
      },
      words(scope, text) {
        const { known, values } = of(scope);
        let words = known.get(text);
        if (words == null) {
          const { shape, numbers } = parse(text), seen = values.get(shape);
          let i = 0;
          words = shape.replace(/\u0001/g, () => { const n = numbers[i], many = seen?.[i++].size > READING_VALUES; return many ? ' ' : n; }).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
          known.set(text, words);
        }
        return words;
      },
    };
  }
  /** Field n of a sentence without its checksum, as split gives it, where only one is wanted of very many. */
  function fieldAt(s, n) {
    let from = 0;
    for (; n > 0; n--) { from = s.indexOf(',', from) + 1; if (!from) return ''; }
    const to = s.indexOf(',', from);
    return to >= 0 ? s.slice(from, to) : s.slice(from).replace(/\*[0-9A-Fa-f]{2}$/, '');
  }
  // 分區訊息（S）附動作中的數目：數目是 0 就沒有動作，不論狀態欄寫什麼（實例：火警系統定時送「動作、0 處」）。
  const some = (s) => s.count == null || s.count > 0;
  const ALERT_ON = { pump: (s) => s.alarms.length > 0, alr: (s) => s.cond === 'A', alf: (s) => /^[VSAO]$/.test(s.state), ala: (s) => /^[HJLKX]$/.test(s.cond), fir: (s) => s.cond === 'A' && some(s) };
  /** How many alarms a report says are active: a steering gear pump can have several. */
  const alarmsOn = (kind, state) => kind === 'pump' ? state.alarms.length : ALERT_ON[kind] ? +ALERT_ON[kind](state) : 0;
  const ACTIVE_FIRST = { pump: (s) => s.alarms.length > 0, alr: (s) => s.cond === 'A', alf: (s) => s.state !== 'N', ala: (s) => /^[HJLKX]$/.test(s.cond),
    fir: (s) => /^[AX]$/.test(s.cond) && some(s), wat: (s) => s.cond !== '' && !/^[NV]$/.test(s.cond) && some(s), dor: (s) => /^[OX]$/.test(s.cond) && some(s), alc: (s) => s.list.length > 0 };
  const CONNING_TYPES = new Set(['RSA', 'ROR', 'HTD', 'ETL', 'TRC', 'TRD', 'RPM', 'PRC', 'ROT', 'MWV', 'MWD', 'DPT', 'DBT', 'DBS', 'DBK', 'ALR', 'ALF', 'ALA', 'ALC', 'FIR', 'WAT', 'DOR', 'EVE', 'TXT', 'VBW', 'VHW', 'VLW']);
  // Alert identifiers that every maker shares: IEC 62923-2:2018, Annex A, table A.1. Numbers in one group are the same alert at different
  // priorities, which the last digit gives. From 10000 up a number belongs to its maker; so does any number behind a maker's code.
  const STANDARD_ALERTS = new Map([[1], [4], [7], [11], [14], [3002, 3003], [3005, 3006], [3007, 3008, 3009], [3012, 3013], [3014, 3015, 3016], [3019],
    [3021, 3022, 3023], [3024, 3025, 3026], [3027, 3028], [3031, 3032], [3035, 3036], [3038], [3042, 3043], [3044], [3048], [3052], [3055, 3056],
    [3061, 3062], [3065], [3067], [3071], [3074], [3077, 3078, 3079], [3081], [3084], [3087], [3091], [3094], [3097], [3101], [3104], [3108], [3113],
    [3115, 3116], [3119], [3122, 3123]].flatMap(ids => ids.map(id => [id, ids[0]])));
  /** What a standard alert identifier stands for: the number its text goes by and the priority; null when the number says nothing by itself.
   *  Emergency alarms (below 100) count only when the sentence also gives that priority: older equipment numbered its own alerts from 1. */
  function standardAlert(maker, id, priority) {
    const n = /^\d{1,7}$/.test(id) ? +id : 0, text = maker ? undefined : STANDARD_ALERTS.get(n);
    if (text === undefined || n < 100 && priority !== 'E') return null;
    return { text, priority: n < 100 ? 'E' : 'CAW'[n % 10 % 3] };
  }
  /** An alert in a list, and the key of its title: one device (port and talker) gives an alert the same number in ALF and ALC. */
  const alertItem = (maker, id, instance) => (maker ? maker + ' ' : '') + id + (instance ? '/' + instance : '');
  const alertTitleKey = (e, item) => (e.port ?? '') + '|' + e.talker + '|' + item;
  // 只有錄音自帶版面說明得了的操舵句子（版面內容由 vee_directory.js 的 steeringLayout 讀出，沒有就不解讀）：
  // $PDANA 是類比輸入的原始數值，其中一路是舵令，依版面的兩點校正換算成角度，正值為右；$PRMS 是一台舵機泵的狀態位元。
  // $PMTMRDRM 是 VDR 向舵機控制箱讀來的 Modbus 暫存器，版面的舵角表寫明哪一個是舵角、哪一個是舵令。
  function steeringReport(s, port, layout) {
    const f = s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','), { order, pumps } = layout;
    const scaled = ([[x1, y1], [x2, y2]], raw) => { const angle = y1 + (raw - x1) * (y2 - y1) / (x2 - x1); return Math.abs(angle) <= 90 ? angle : null; };
    if (f[0] === '$PDANA') {
      const raw = order && port === order.port && f[1] === order.group && f.length === 4 + Number(f[3]) ? f[order.field - 1] : '';
      const angle = /^-?\d{1,6}$/.test(raw || '') ? scaled(order.scale, Number(raw)) : null;
      return angle == null ? null : { order: angle };
    }
    if (f[0] === '$PMTMRDRM') {
      const wanted = (layout.registers || []).filter(x => x.port === port), held = wanted.length && f[2] === 'A' ? modbusRegisters(f[1]) : null;
      const angles = held ? wanted.filter(x => x.register <= held.length).map(x => ({ kind: x.kind, name: x.name, angle: scaled(x.scale, held[x.register - 1]) })).filter(x => x.angle != null) : [];
      return angles.length ? { angles } : null;
    }
    const p = f[0] === '$PRMS' && pumps.find(x => x.port === port && x.id === f[3]);
    if (!p) return null;
    const used = [p.run, p.toPort, p.toStbd, ...p.alarms.map(a => a[0])].filter(n => n != null);
    if (!used.every(n => /^[01]$/.test(f[n - 1] || ''))) return null;
    const on = n => n != null && f[n - 1] === '1';
    return { pump: { id: p.id, run: on(p.run), toPort: on(p.toPort), toStbd: on(p.toStbd), alarms: p.alarms.filter(a => on(a[0])).map(a => a[1]) } };
  }
  const isSteeringReport = s => s.startsWith('$PDANA,') || s.startsWith('$PRMS,') || s.startsWith('$PMTMRDRM,');
  // Modbus RTU 的回覆，十六進位：站號、功能（3 或 4 是讀暫存器）、起始位址、個數、位元組數、各暫存器（高位在前）、CRC-16。
  // 版面從 1 編號。實例的起始位址都是 0，其他起點沒有見過，不讀。
  function modbusRegisters(hex) {
    if (!/^(?:[0-9a-f]{2}){9,250}$/i.test(hex || '')) return null;
    const b = Uint8Array.from(hex.match(/../g), x => parseInt(x, 16)), count = b[4] << 8 | b[5];
    let crc = 0xffff;
    for (const x of b) { crc ^= x; for (let i = 0; i < 8; i++) crc = crc & 1 ? crc >> 1 ^ 0xa001 : crc >> 1; }
    if (crc || (b[1] !== 3 && b[1] !== 4) || b[2] || b[3] || !count || b[6] !== 2 * count || b.length !== 9 + 2 * count) return null;
    return Array.from({ length: count }, (_, i) => (b[7 + 2 * i] << 8 | b[8 + 2 * i]) << 16 >> 16);
  }
  // XDR：感測器量測，四欄一組（種類、數值、單位、代號）。只取兩種：種類 T、單位 R 是轉速（rpm），代號由設備自訂，照原樣列；
  // 種類 S 是開關，有一種主機遙控系統每個俥鐘檔位送一個，代號就是檔位（BR＝駕駛台俥令，RE＝回令），1 的那一個是當下的檔位。
  // 前進、後退各五檔和停俥，與 ETL 的代碼一一對應。
  const BELL_STEPS = { STOP: '00', 'AH.D.S': '01', 'AH.S': '02', 'AH.H': '03', 'AH.F': '04', 'AH.NAV': '05', 'AS.D.S': '11', 'AS.S': '12', 'AS.H': '13', 'AS.F': '14', 'AS.MAX': '15' };
  const isBellStep = name => /^(?:BR|RE) /.test(name) && Object.hasOwn(BELL_STEPS, name.slice(3));
  // 有的警報監視系統用 $P?ALR，欄位和標準的 ALR 相同；P 開頭的其他句子是廠商自訂。
  const isAlarm = s => /^\$P.ALR,[^,]*,[^,]*,[AV],[AV],/.test(s);
  // 設備自己的句子，依實例推定（FORMATS.md 有判斷依據）：
  // $RYRCS 主機遙控：（像是轉速指令）、主機轉速、軸轉速、操作位置、狀態、狀態；0800＝離合器接進俥，1000＝接倒俥。檢查碼一律寫 00。
  // $LDXA 舵角指示器：讀檔時已核對總和，只留文字部分；右為正。
  const REMOTE = /^\$RYRCS, *\d{1,4}, *(\d{1,4}), *(\d{1,4}),\d,([0-9A-F]{4}),[0-9A-F]{4}\*00$/, INDICATOR = /^\$LDXA([+-]\d\d\.\d)$/;
  const ownReport = s => s.startsWith('$RYRCS,') ? REMOTE.exec(s) : s.startsWith('$LDXA') ? INDICATOR.exec(s) : null;
  const isEngineReport = s => s.startsWith('XDR,', 3) && (s.includes(',T,') || s.startsWith('XDR,T,', 3) || s.includes(',BR ') || s.includes(',RE '));
  function engineReport(f) {
    const out = [];
    for (let i = 1; i + 3 < f.length; i += 4) {
      const value = f[i + 1].trim(), id = f[i + 3].trim();
      if (f[i] === 'T' && f[i + 2] === 'R' && id) {
        const rpm = finiteField(value, -100000, 100000);
        // 欄位編號從句子名稱算起是 1，和 .vee 版面裡的寫法相同。
        if (rpm != null) out.push({ kind: 'rpm', id, rpm, field: i + 2 });
      } else if (f[i] === 'S' && isBellStep(id) && /^1(?:\.0*)?$/.test(value)) {
        out.push({ kind: 'bell', order: id.startsWith('BR') ? 'O' : 'A', lever: BELL_STEPS[id.slice(3)] });
      }
    }
    return out;
  }
  /** A sentence with an engine speed or a step of the telegraph. @param {string} s */
  const hasEngineReport = s => isEngineReport(s) && engineReport(s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',')).length > 0;
  // 有的主機遙控把 ETL 的檔位代碼放進 XDR，編號 1、2 各一個。句子沒有寫這是俥鐘，所以只讀錄音設定裡名稱是俥鐘的埠；
  // 副俥鐘的代碼沒有記載，不讀。
  // Some engine remote controls put the position codes of ETL into XDR, under the identifiers 1 and 2. The sentence does not say
  // that it is a telegraph: only inputs that the recording's settings call one are read, and no auxiliary telegraph.
  const BELL_CODES = /^\$..XDR,A?,(\d\d),,1,A?,(?:\d,)?(\d\d),,2(?:,A?,(?:\d,)?\d{1,2},,3)?(?:\*|$)/, LEVERS = new Set(Object.values(BELL_STEPS));
  const bellPorts = serials => new Set(serials.filter(x => /TELEG|\bTELE\b/i.test(x.name) && !/\b(?:AUX|SUB|EM)/i.test(x.name)).map(x => x.port));
  const bellCodes = s => { const m = BELL_CODES.exec(s); return m && LEVERS.has(m[1]) && LEVERS.has(m[2]) ? [m[1], m[2]] : null; };
  /** Which of the two is the order: the one that leaves a common position first. The first, unless the second does so more often. */
  function bellOrder(rows) {
    const lead = [0, 0];
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = rows[i], [was, also] = rows[i - 1];
      if (was === also && (a === was) !== (b === was)) lead[a === was ? 1 : 0]++;
    }
    return lead[1] > lead[0] ? 1 : 0;
  }
  // 實例：轉速指令一改變就先送一筆 1639（16 位元的上限 32768 乘 0.05，取整數），下一筆才是新的指令。它不是轉速。
  // 只在同一代號的其他數值都不到它的四分之一時才算無效，免得把真的高速軸也去掉。
  const RPM_LIMIT = 32768 * 0.05;
  function dropOverRange(list) {
    const most = new Map(), key = x => x.port + '\u0001' + x.n, over = x => Math.abs(Math.abs(x.rpm) - RPM_LIMIT) < 1;
    for (const x of list) if (x.source === 'X' && !over(x)) most.set(key(x), Math.max(most.get(key(x)) || 0, Math.abs(x.rpm)));
    for (const x of list) if (x.source === 'X' && over(x) && most.get(key(x)) < RPM_LIMIT / 4) { x.invalid = x.rpm; x.rpm = null; }
  }
  // 一句裡正好兩個轉速時，從數值看哪個是指令：指令先跳到新的值並停在那裡，實際轉速隨後跟上，而且有波動。
  // 每次變動 10% 以上算一步。先到的一方占多數、又明顯比較穩定才標，其餘不標（兩個都是實際轉速、一直定速、變動太少）。
  const ROLE = { step: 0.1, least: 10, gap: 3, followed: 3, leads: 5, ratio: 3, turning: 10 };
  function speedRoles(pairs) {
    const shared = new Map();
    for (const [first] of pairs) for (const x of first) shared.set(x.port + '\u0001' + x.n, (shared.get(x.port + '\u0001' + x.n) || 0) + 1);
    for (const all of pairs) {
      const rows = all.filter(([a, b]) => a.rpm != null && b.rpm != null);
      if (rows.length <= ROLE.turning || all[0].some(x => shared.get(x.port + '\u0001' + x.n) > 1)) continue;
      const most = rows.reduce((m, [a, b]) => Math.max(m, Math.abs(a.rpm), Math.abs(b.rpm)), 0), step = most * ROLE.step;
      if (most < ROLE.least) continue;
      const waits = rows.slice(1).map((x, i) => x[0].t - rows[i][0].t).sort((a, b) => a - b), limit = ROLE.gap * waits[waits.length >> 1];
      const lead = [0, 0], followed = [0, 0], moved = [0, 0], turning = [0, 0];
      for (let i = 1; i < rows.length; i++) {
        if (rows[i][0].t - rows[i - 1][0].t > limit) continue;
        for (const a of [0, 1]) {
          const b = 1 - a, from = rows[i - 1][a].rpm, to = rows[i][a].rpm, there = j => Math.abs(rows[j][b].rpm - to) < Math.abs(rows[j][b].rpm - from);
          if (Math.abs(from) >= step && Math.abs(to) >= step) { turning[a]++; if (from !== to) moved[a]++; }
          if (Math.abs(to - from) < step) continue;
          if (there(i - 1) && there(i)) { lead[b]++; continue; }
          if (there(i - 1) || there(i)) continue;
          for (let j = i + 1; j < rows.length && Math.abs(rows[j][a].rpm - to) < step; j++) if (there(j)) { lead[a]++; followed[a]++; break; }
        }
      }
      const order = [0, 1].find(a => followed[a] >= ROLE.followed && lead[a] >= ROLE.leads && lead[a] >= ROLE.ratio * lead[1 - a]
        && turning[a] >= ROLE.turning && moved[a] * 2 <= turning[a] && moved[a] * 2 <= moved[1 - a]);
      if (order != null) for (const pair of all) { pair[order].role = 'order'; pair[1 - order].role = 'actual'; }
    }
  }
  // 延伸格式的 VLW：對水、對地各有累計與歸零後兩個航程，單位都是海里。欄位數或單位不同的只留在原始句子。
  function distanceLog(f) {
    if (f.length !== 9 || ![2, 4, 6, 8].every(i => f[i] === 'N')) return null;
    const values = [1, 3, 5, 7].map(i => finiteField(f[i], 0, Number.MAX_SAFE_INTEGER));
    if (values.includes(null)) return null;
    const [water, waterReset, ground, groundReset] = values;
    return { water, waterReset, ground, groundReset };
  }
  /**
   * What already stood when the period began, from the records before it: alarms and other states that are listed when first
   * seen active, and the last position of each telegraph. Not one whose source had sent it again and again and then no more.
   * `known` says that the time it began is in the recording.
   * @param {any[]} events in time order @param {{ alertQuiet: Map<string, any[]>, holes: number[][], first: number } | null | undefined} conning
   * @param {number} startMs @param {number} endMs @returns {{ event: any, known: boolean }[]}
   */
  function standingAt(events, conning, startMs, endMs) {
    const last = new Map(), first = conning?.first ?? startMs;
    for (const e of events) {
      if (e.t >= startMs) break;
      if (e.kind === 'etl' || e.kind === 'fix' || ACTIVE_FIRST[e.kind]) last.set(e.key ?? JSON.stringify([e.kind, e.port, satellite(e.talker) ? 'GN' : e.talker, e.sentence]), e);
    }
    const silent = e => (e.quiet || conning?.alertQuiet?.get(e.key) || []).some(q => startMs < q.to && (q.at ?? quietAfter(q.from, conning?.holes)) < startMs && quietCounts(q, endMs));
    return [...last.values()].filter(e => (e.kind === 'etl' || (e.kind === 'fix' ? e.state !== 'ok' : ACTIVE_FIRST[e.kind](e))) && !(e.over <= startMs) && !silent(e))
      .map(event => ({ event, known: !!event.prev || !!event.begun || event.t - first >= 60000 }));
  }
  // Keep raw repetitions so moving the audio clock can change which reports
  // belong to the visible window without losing first/last timestamps.
  function eventsInWindow(events, startMs, endMs) {
    const rows = [], repeated = new Map(), latest = new Map();
    for (const e of events) {
      if (e.t < startMs || e.t > endMs) continue;
      if (e.kind !== 'eve' && e.kind !== 'txt' && e.kind !== 'ais') { rows.push(e); continue; }
      // One radio message often reaches the VDR on two inputs: an AIS text counts as the same one on any of them.
      const key = JSON.stringify(e.kind === 'ais' ? [e.kind, e.tag, e.text] : [e.kind, e.port, e.talker, e.tag, e.text]);
      // "Open", "closed" and "open" again within a minute are three messages: only a message its item sent last is a repetition.
      const item = JSON.stringify(e.kind === 'ais' ? [e.kind, e.tag] : [e.kind, e.port, e.talker, e.tag, e.part || '']);
      const prev = repeated.get(key);
      if (prev && e.t - prev.last <= 60000 && latest.get(item) === prev) { prev.count++; prev.last = e.t; continue; }
      const row = { ...e, count: 1, last: e.t };
      repeated.set(key, row);
      latest.set(item, row);
      rows.push(row);
    }
    return mergeRegular(rows);
  }
  // 有設備每隔固定時間送一次同樣的一般事件或文字訊息，只表示還在運作：同一則連續四次以上、間隔相差不到兩秒的併成一列，
  // every 是間隔（毫秒）。各則分開算，所以輪流重送的兩則（例如左、右舷各一則）各成一列；中間同一來源送了不是固定重送的內容，或間隔變了，就分開。
  const REGULAR_MIN = 4, REGULAR_JITTER_MS = 2000;
  function mergeRegular(rows) {
    /** @type {Map<string, any[]>} */
    const open = new Map(), runs = [], steady = new Set(), gone = new Set(), others = new Map();
    const mine = row => row.kind === 'eve' || row.kind === 'txt', source = row => [row.kind, row.port, row.talker].join('\u0001');
    for (const row of rows) {
      if (!mine(row)) continue;
      const key = [source(row), row.tag, row.text].join('\u0001'), run = open.get(key), last = run?.[run.length - 1];
      if (run && (run.length < 2 || Math.abs(row.t - last.t - (run[1].t - run[0].t)) < REGULAR_JITTER_MS)) { run.push(row); continue; }
      // Where the interval changed, the last one may begin the next stretch, unless the stretch it ends is long enough to be merged.
      const next = run && run.length < REGULAR_MIN ? [last, row] : [row];
      open.set(key, next); runs.push(next);
    }
    const long = runs.filter(run => run.length >= REGULAR_MIN);
    for (const run of long) for (const row of run) steady.add(row);
    // How many messages outside every steady stretch the same source had sent before each row: a stretch is cut where that number changes.
    const before = new Map();
    for (const row of rows) if (mine(row)) { const n = others.get(source(row)) || 0; if (steady.has(row)) before.set(row, n); else others.set(source(row), n + 1); }
    for (const run of long) for (let i = 0, j; i < run.length; i = j) {
      for (j = i + 1; j < run.length && before.get(run[j]) === before.get(run[i]);) j++;
      if (j - i < REGULAR_MIN) continue;
      const first = run[i], last = run[j - 1];
      first.every = (last.t - first.t) / (j - i - 1);
      first.last = last.last;
      for (const row of run.slice(i + 1, j)) { first.count += row.count; gone.add(row); }
    }
    return gone.size ? rows.filter(row => !gone.has(row)) : rows;
  }
  // layout：錄音自帶版面說明的操舵資料（可省略）。bells：以代碼送俥鐘檔位的埠（bellPorts）。
  function conningSeries(records, pause, checks, layout = null, bells = null) { return collectSeries(conningSteps(records, checks, layout, bells), pause); }
  function* conningSteps(records, checks, layout, bells) {
    const values = { rudder: [], order: [], steer: [], telegraph: [], thruster: [], rpm: [], prc: [], rot: [], wind: [], depth: [] }, events = [];
    const alfExtra = new Map(), alcParts = new Map(), alertTitles = new Map(), scaledOrder = [], scaledRudder = [], speedPairs = new Map();
    // 有設備把數字補空格到固定寬度。
    const num = (v, min, max) => finiteField(typeof v === 'string' ? v.trim() : v, min, max);
    // 各儀器自己報的艏向（VHW、HTD 的本艏向），和地圖用的艏向、HTD 的設定艏向分開。
    const reportHeading = (base, type, field, ref) => {
      const heading = num(field, 0, 360);
      if (heading != null && (ref === 'T' || ref === 'M')) (values.instrumentHeading ||= []).push({ ...base, type, ref, heading });
    };
    const signed = (v, side) => { const n = num(v, 0, 180); return n == null ? null : side === 'L' ? -n : side === 'R' ? n : null; };
    // 同一個 key 的狀態變了才記；state 相同（含只是重送）不記。第一次出現：first(state) 為真才記，沒有前一個狀態。
    const items = new Map(), alertDelta = [];
    // Per item: the times over ten minutes in which it was active but not received; until Infinity when nothing came after.
    /** @type {Map<string, { from: number, at: number, to: number, repeats: boolean, heard: boolean }[]>} */
    const alertQuiet = new Map();
    /** @type {number[][]} */
    const holes = [];   // where the recording itself has no sentence for over a minute
    let hole = -1;      // the last one before the sentence being read
    const silence = (key, item, t, heard) => {
      const at = t - item.seen > ALERT_STALE_MS ? quietAfter(item.seen, holes) : t;
      if (at >= t) return false;
      if (!alertQuiet.has(key)) alertQuiet.set(key, []);
      alertQuiet.get(key).push({ from: item.seen, at, to: t, repeats: item.repeats, heard });
      if (item.on) { alertDelta.push([at, 0, item.on]); if (t < Infinity) alertDelta.push([t, 0, -item.on]); }
      return true;
    };
    const again = (item, t) => { if (t - item.turn >= ONE_REPORT_MS) { item.repeats = true; item.turn = t; } item.seen = t; };
    /**
     * A silence of an active alarm means that it had stopped (heard: until when it was received) when it had been sent again and again before,
     * or comes back as it was. Any other change after a silence is the same alarm going on: equipment that sends an alarm only on change.
     * from, begun, seen: for one text of several under a number, the state before it, that its beginning is known, and when the number was received last.
     * old: when a telegraph was last received at the position before; it can have been moved at any time since.
     */
    const change = (key, state, ev, first, { from = null, begun = false, seen = undefined } = {}) => {
      const item = items.get(key), sig = JSON.stringify(state);
      if (item && item.sig === sig && !item.over && ev.t - item.seen <= ALERT_STALE_MS) { again(item, ev.t); return null; }
      const was = item && !item.over ? item : null, on = alarmsOn(ev.kind, state), told = !!was?.on && (was.sig === sig || was.repeats);
      const heard = was?.live && silence(key, was, ev.t, told) && told ? was.seen : null;
      if (on !== (was?.on || 0)) alertDelta.push([ev.t, on - (was?.on || 0), 0]);
      const next = { sig, state, seen: ev.t, turn: ev.t, repeats: !!item?.repeats, on, live: !!ACTIVE_FIRST[ev.kind]?.(state), over: false, event: item?.event };
      items.set(key, next);
      if (was ? was.sig === sig && heard == null : !item && !first?.(state)) return null;
      // Found changed within a minute after the whole recording had stopped: it may have changed at any time in between.
      const late = hole >= 0 && ev.t - holes[hole][1] < 60000 && (seen ?? item?.seen ?? -Infinity) <= holes[hole][0];
      const e = { ...ev, ...state, key, prev: was ? was.state : from, ...(was && ev.kind === 'etl' ? { old: was.seen } : {}), ...(heard == null ? {} : { heard }), ...(begun ? { begun } : {}), ...(late ? { late } : {}) };
      events.push(e); next.event = e;
      return e;
    };
    /** Another text took the place of this one at t: no longer active, though nothing said so. received: until when it is counted. */
    const replaced = (key, item, t) => {
      const silent = silence(key, item, t, item.repeats) && item.repeats;
      Object.assign(item.event, { over: t, received: silent ? item.seen : t });
      alertDelta.push([t, -item.on, 0]);
      Object.assign(item, { on: 0, live: false, over: true });
    };
    const telegraphId = (r, f) => [r.port, f[0], f[2], f[6]].join('\u0001');
    const sorted = [], orders = [], alarms = [];
    let scanned = 0, ordered = true, minute = null;
    const minutes = new Map();   // the first and the last sentence of each minute, whatever the order of the inputs
    for (const r of records) {
      if (++scanned % 4096 === 0) yield;
      const m = Math.floor(r.t / 60000);
      if (minute?.m !== m) { minute = minutes.get(m) || { m, from: r.t, to: r.t }; minutes.set(m, minute); }
      if (r.t < minute.from) minute.from = r.t; else if (r.t > minute.to) minute.to = r.t;
      if (Number.isFinite(r.t) && typeof r.s === 'string' && r.s[0] === '$' && (ownReport(r.s) || (r.s[6] === ',' && CONNING_TYPES.has(r.s.slice(3, 6)) || layout && isSteeringReport(r.s) || isEngineReport(r.s) || bells?.has(r.port) && bellCodes(r.s)) && recordChecksum(r.s, checks, scanned))) {
        if (sorted.length && sorted[sorted.length - 1].t > r.t) ordered = false;
        sorted.push(r);
        if (r.s.startsWith('ETL,', 3)) orders.push(r);
        else if (r.s.startsWith('ALR,', 3) || r.s.startsWith('ALA,', 3)) alarms.push(r);
      }
    }
    if (!ordered) for (const list of [sorted, orders, alarms]) list.sort((a, b) => a.t - b.t);
    const recorded = [...minutes.values()].filter(x => Number.isFinite(x.m)).sort((a, b) => a.m - b.m), first = recorded[0]?.from ?? Infinity;
    recorded.forEach((x, i) => { if (i && x.from - recorded[i - 1].to > 60000) holes.push([recorded[i - 1].to, x.from]); });
    const texts = alarmTexts(), numbers = new Map();
    for (const r of alarms) {
      const type = r.s.slice(3, 6), text = fieldAt(r.s, type === 'ALR' ? 5 : 8);
      if (!/\d/.test(text)) continue;
      let id = type + '\u0001' + (r.port ?? '') + '\u0001' + r.s.slice(1, 3);   // as k() below gives it
      for (let i = 2; i <= (type === 'ALR' ? 2 : 5); i++) id += '\u0001' + fieldAt(r.s, i);
      texts.add(id, text);
    }
    const bellFirst = new Map([...bells || []].map(port => [port, bellOrder(sorted.filter(r => r.port === port).map(r => bellCodes(r.s)).filter(Boolean))]));
    // 輪流替幾個操作位置各送一筆的俥鐘：中間送過別的位置，一分鐘內又重送原來那個位置的同一格，十次以上。換手操作不會這樣重複。
    const levers = new Map();
    for (const r of orders) {
      const f = r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','), id = telegraphId(r, f), loc = f[5] || '', lever = f[3] + ',' + f[4];
      if (!levers.has(id)) levers.set(id, { turns: 0, loc, places: new Map() });
      const x = levers.get(id), own = x.places.get(loc);
      if (x.loc !== loc && own?.lever === lever && r.t - own.t <= 60000) x.turns++;
      x.loc = loc; x.places.set(loc, { t: r.t, lever });
    }
    const shafts = new Map();
    for (const r of sorted) {
      if (++scanned % 2048 === 0) yield;
      while (hole + 1 < holes.length && holes[hole + 1][1] <= r.t) hole++;
      const own = ownReport(r.s);
      if (own) {
        const [, value, shaft, states] = own, base = { t: r.t, port: r.port ?? null, talker: r.s.slice(1, 3) };
        if (!states) { if (Math.abs(+value) <= 90) values.rudder.push({ ...base, stbd: +value, portSide: null, loc: '' }); continue; }
        values.rpm.push({ ...base, source: 'E', n: 0, rpm: +value, pitch: null });
        // Here the sign is ahead or astern, not the direction of rotation: the shaft turns the way the clutch was last engaged, also while it runs down after the clutch lets go. Its speed is
        // measured every few seconds: right after a clutch change the number is still the old one, with the old direction.
        const seen = shafts.get(base.port) || { rpm: -1, way: 0, next: 0 }, clutch = parseInt(states, 16) & 0x1800;
        shafts.set(base.port, seen);
        if (clutch === 0x800) seen.next = 1; else if (clutch === 0x1000) seen.next = -1;
        if (seen.rpm !== +shaft) { seen.rpm = +shaft; seen.way = seen.next; }
        if (!seen.rpm || seen.way) values.rpm.push({ ...base, source: 'S', n: 0, rpm: seen.rpm && seen.rpm * seen.way, pitch: null, ahead: true });
        continue;
      }
      const f = r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(','), tag = f[0].slice(1);
      const steering = layout && tag[0] === 'P' ? steeringReport(r.s, r.port, layout) : null;
      if (steering?.order != null) scaledOrder.push({ t: r.t, port: r.port, talker: '', tag, stbd: steering.order, portSide: null, loc: '' });
      // An order gauge that says more than "order" (one case: only from the autopilot) keeps those words beside the value.
      else if (steering?.angles) for (const { kind, name, angle } of steering.angles)
        (kind === 'order' ? scaledOrder : scaledRudder).push({ t: r.t, port: r.port, talker: '', tag, stbd: angle, portSide: null, loc: kind === 'order' && !/^(?:RUDDER )?ORDER$/i.test(name) ? name : '' });
      else if (steering?.pump) {
        const { id, run, alarms } = steering.pump, report = { t: r.t, port: r.port, talker: '', tag };
        (values.pump ||= []).push({ ...report, ...steering.pump });
        change([tag, r.port, id].join('\u0001'), { run, alarms }, { ...report, kind: 'pump', id }, ACTIVE_FIRST.pump);
      }
      if (tag.length !== 5 || tag[0] === 'P' && !isAlarm(r.s)) continue;
      const talker = tag.slice(0, 2), type = tag.slice(2), src = r.port ?? null, base = { t: r.t, port: src, talker };
      const k = (...parts) => [type, src, talker, ...parts].join('\u0001');
      if (type === 'RSA' || type === 'ROR') {
        const a = f[2] === 'A' ? num(f[1], -90, 90) : null, b = f[4] === 'A' ? num(f[3], -90, 90) : null;
        if (a != null || b != null) values[type === 'RSA' ? 'rudder' : 'order'].push({ ...base, stbd: a, portSide: b, loc: type === 'ROR' ? f[5] || '' : '' });
      } else if (type === 'HTD') {
        if (f.length === 18) reportHeading(base, type, f[17], f[13]);
        const mode = /^[MSHTR]$/.test(f[4] || '') ? f[4] : null;
        if (!mode) continue;
        values.steer.push({ ...base, mode, rudder: signed(f[2], f[3]), heading: num(f[10], 0, 360), track: num(f[12], 0, 360), ...(f[13] === 'M' ? { ref: 'M' } : {}) });
        change(k(), { mode }, { ...base, kind: 'steer' });
      } else if (type === 'VHW') {
        if (f.length !== 9) continue;
        if (f[2] === 'T') reportHeading(base, type, f[1], 'T');
        if (f[4] === 'M') reportHeading(base, type, f[3], 'M');
      } else if (type === 'VBW') {
        // 舊版只有前六欄，沒有船艉橫向。
        if (f.length !== 11 && f.length !== 7) continue;
        // 對水、對地的縱向與橫向共用一個有效旗標；船艉橫向各有自己的旗標。
        const speed = (i, status) => f[status] === 'A' ? num(f[i], -200, 200) : null;
        const water = [speed(1, 3), speed(2, 3), speed(7, 8)], ground = [speed(4, 6), speed(5, 6), speed(9, 10)];
        if (water.some(v => v != null) || ground.some(v => v != null)) (values.speedLog ||= []).push({ ...base, water, ground });
      } else if (type === 'VLW') {
        const distances = distanceLog(f);
        if (distances) (values.distanceLog ||= []).push({ ...base, ...distances });
      } else if (type === 'ETL') {
        const order = f[2] === 'O' ? 'O' : f[2] === 'A' ? 'A' : null, lever = /^\d{2}$/.test(f[3] || '') ? f[3] : '', sub = /^\d{2}$/.test(f[4] || '') ? f[4] : '';
        if (!order || (!lever && !sub)) continue;
        const engine = /^\d{1,2}$/.test(f[6] || '') ? +f[6] : 0, loc = f[5] || '';
        // 操作權換到別的位置再換回來，仍是同一具俥鐘的下一個動作；只有幾個位置輪流送的設備才各看各的（place）。
        const inTurn = levers.get(telegraphId(r, f)).turns >= 10;
        values.telegraph.push({ ...base, order, lever, sub, loc, engine, ...(inTurn ? { place: loc } : {}) });
        // 有些俥鐘只在操作時才送，第一次收到的就是第一個動作，所以也列。
        change(inTurn ? k(order, engine, loc) : k(order, engine), { lever, sub, loc }, { ...base, kind: 'etl', order, engine }, () => true);
      } else if (type === 'TRC' || type === 'TRD') {
        const n = /^\d{1,2}$/.test(f[1] || '') ? +f[1] : null;
        if (n == null) continue;
        // 有設備只送四欄：編號、空白、數值、狀態 A。沒有寫是轉速或螺距，也沒有單位，照原值列。
        if (f.length === 5 && f[2] === '' && f[4] === 'A') {
          const value = num(f[3], -1000, 1000);
          if (value != null) values.thruster.push({ ...base, n, kind: type === 'TRC' ? 'order' : 'response', value, rpm: null, rpmUnit: '', pitch: null, pitchUnit: '', az: null, loc: '' });
          continue;
        }
        const rpm = /^[PR]$/.test(f[3] || '') ? num(f[2], -10000, 10000) : null, pitch = /^[PD]$/.test(f[5] || '') ? num(f[4], -1000, 1000) : null, az = num(f[6], 0, 360);
        if (rpm == null && pitch == null && az == null) continue;
        values.thruster.push({ ...base, n, kind: type === 'TRC' ? 'order' : 'response', rpm, rpmUnit: rpm == null ? '' : f[3], pitch, pitchUnit: pitch == null ? '' : f[5], az, loc: type === 'TRC' ? f[7] || '' : '' });
      } else if (type === 'RPM') {
        // 轉速：來源 S＝軸、E＝主機；編號 0＝單機或中心線，奇數右舷、偶數左舷。轉速負值是反轉；螺距是最大值的百分比，負值是倒俥。
        const source = /^[SE]$/.test(f[1] || '') ? f[1] : null, n = /^\d{1,2}$/.test(f[2] || '') ? +f[2] : null;
        const rpm = f[5] === 'A' ? num(f[3], -100000, 100000) : null, pitch = f[5] === 'A' ? num(f[4], -100, 100) : null;
        if (source && n != null && (rpm != null || pitch != null)) values.rpm.push({ ...base, source, n, rpm, pitch });
      } else if (type === 'PRC') {
        // 推進遙控指令：俥鐘手柄位置（-100～100 %，狀態 A 才用）、轉速指令（P＝%、R＝rpm）、螺距指令（P＝%、D＝度）、操作位置、主機或軸編號。
        const lever = f[2] === 'A' ? num(f[1], -100, 100) : null;
        const rpm = /^[PR]$/.test(f[4] || '') ? num(f[3], -100000, 100000) : null, pitch = /^[PD]$/.test(f[6] || '') ? num(f[5], -1000, 1000) : null;
        // 有設備省略操作位置，最後一欄就是主機編號。
        const short = f.length === 8 && /^\d{1,2}$/.test(f[7]), n = short ? +f[7] : /^\d{1,2}$/.test(f[8] || '') ? +f[8] : 0;
        if (lever != null || rpm != null || pitch != null) values.prc.push({ ...base, n, lever, rpm, rpmUnit: rpm == null ? '' : f[4], pitch, pitchUnit: pitch == null ? '' : f[6], loc: short ? '' : f[7] || '' });
      } else if (type === 'XDR') {
        const speeds = [], codes = bellFirst.has(src) && bellCodes(r.s);
        const bell = (order, lever) => {
          values.telegraph.push({ ...base, order, lever, sub: '', loc: '', engine: 0 });
          change(k(order), { lever, sub: '' }, { ...base, kind: 'etl', order, engine: 0, loc: '' });
        };
        if (codes) codes.forEach((lever, i) => bell(i === bellFirst.get(src) ? 'O' : 'A', lever));
        for (const x of engineReport(f)) {
          if (x.kind === 'rpm') {
            const name = layout?.speeds?.find(s => s.port === src && s.field === x.field)?.name;
            values.rpm.push({ ...base, source: 'X', n: x.id, rpm: x.rpm, pitch: null, ...(name ? { name } : {}) });
            speeds.push(values.rpm[values.rpm.length - 1]);
          } else bell(x.order, x.lever);
        }
        if (speeds.length === 2 && speeds[0].n !== speeds[1].n) {
          const id = [src, speeds[0].n, speeds[1].n].join('\u0001'), pair = speedPairs.get(id);
          if (pair) pair.push(speeds); else speedPairs.set(id, [speeds]);
        }
      } else if (type === 'ROT') {
        const v = f[2] === 'A' ? num(f[1], -10000, 10000) : null;
        if (v != null) values.rot.push({ ...base, rot: v });
      } else if (type === 'MWV') {
        const angle = num(f[1], 0, 360), speed = num(f[3], 0, 500);
        if (f[5] === 'A' && /^[RT]$/.test(f[2] || '') && angle != null && speed != null && /^[KMNS]$/.test(f[4] || '')) values.wind.push({ ...base, ref: f[2], angle, speed, unit: f[4] });
      } else if (type === 'MWD') {
        const angle = f[2] === 'T' ? num(f[1], 0, 360) : null, ms = f[8] === 'M' ? num(f[7], 0, 300) : null, kn = f[6] === 'N' ? num(f[5], 0, 500) : null;
        if (angle != null && (ms != null || kn != null)) values.wind.push({ ...base, ref: 'N', angle, speed: ms ?? kn, unit: ms != null ? 'M' : 'N' });
      } else if (type === 'DPT') {
        const m = num(f[1], 0, 12000);
        if (m != null) values.depth.push({ ...base, m, offset: num(f[2], -100, 100), ref: 'T' });
      } else if (type === 'DBT' || type === 'DBS' || type === 'DBK') {
        // 水深的基準：DBT 換能器下、DBK 龍骨下、DBS 水面下；各自一筆，不互相換算。
        const m = f[4] === 'M' ? num(f[3], 0, 12000) : null;
        if (m != null) values.depth.push({ ...base, m, offset: null, ref: type === 'DBT' ? 'T' : type[2] });
      } else if (type === 'ALR') {
        // 沒有編號的警報只能靠文字分辨。
        const state = { cond: f[3] || '', ack: f[4] || '' }, event = { ...base, kind: 'alr', id: f[2] || '', text: f[5] || '' }, id = k(f[2] || ''), words = texts.words(id, event.text);
        if (!f[2]) { change(k('', words), state, event, ACTIVE_FIRST.alr); continue; }
        // One number can have several texts, one after the other or in turn: each has a state of its own. raised: it was active at some time;
        // normal: it said itself that it was not.
        const number = numbers.get(id) || { texts: new Map(), on: new Set(), last: null, idle: null, seen: undefined }, on = ALERT_ON.alr(state), blank = !event.text.trim(), seen = number.seen;
        numbers.set(id, number);
        number.seen = r.t;
        let one = blank && number.last || number.texts.get(words);
        if (!one) number.texts.set(words, one = { key: k(f[2], words), text: '', raised: false, normal: false });
        if (blank) event.text = one.text; else { one.text = event.text; number.last = one; }
        const own = items.get(one.key);
        // This text again, and another one not since the last time: this one has taken its place.
        if (own && !(blank && !on) && r.t - own.turn >= ONE_REPORT_MS) for (const x of number.on) {
          if (x === one || items.get(x.key).seen >= own.turn) continue;
          replaced(x.key, items.get(x.key), own.turn);
          number.on.delete(x);
        }
        if (on) {
          const fresh = !own || own.over, from = fresh && !number.on.size ? number.idle : null;
          change(one.key, state, event, ACTIVE_FIRST.alr, { from, begun: fresh && !from && (number.on.size > 0 || !!own), seen });
          one.raised = true; number.on.add(one);
          continue;
        }
        // Normal, without a text or with one that never was an alarm ("PUMP OK"): that goes for every text that does not say so itself.
        const cleared = blank ? [...number.on] : one.raised ? [] : [...number.on].filter(x => !x.normal);
        for (const x of cleared) { change(x.key, state, { ...event, text: x.text }, ACTIVE_FIRST.alr, { seen }); number.on.delete(x); }
        if (!cleared.length) { change(one.key, state, event, ACTIVE_FIRST.alr, { from: own?.over ? own.state : null, seen }); number.on.delete(one); }
        if (!blank) one.normal = true;
        if (!number.on.size) number.idle = state;
      } else if (type === 'ALF') {
        // 一則警報可分兩句：第 1 句有狀態，第 2 句只有補充說明。兩句用同一序號、收到時間相差 1 秒內配對（先後都可）。
        const id = k(f[8] || '', f[9] || '', f[10] || ''), seq = k('seq', f[3] || ''), pair = alfExtra.get(seq);
        const near = pair && Math.abs(pair.t - r.t) <= 1000;
        if (f[2] === '1') {
          if (!/^[VSAOUN]$/.test(f[7] || '')) continue;
          // The description belongs to this occurrence: one that is raised anew does not take over that of the last.
          if (near && pair.text) alfExtra.set(id, pair.text);
          else if (ALERT_ON.alf({ state: f[7] }) && !items.get(id)?.on) alfExtra.delete(id);
          if (f[13]) alertTitles.set(alertTitleKey(base, alertItem(f[8] || '', f[9] || '', f[10] || '')), f[13]);
          const e = change(id, { state: f[7], priority: f[6] || '' }, { ...base, kind: 'alf', category: f[5] || '', maker: f[8] || '', id: f[9] || '', instance: f[10] || '', text: f[13] || '', more: alfExtra.get(id) || '' }, ACTIVE_FIRST.alf);
          if (near && pair.text || f[1] === '1') alfExtra.delete(seq); else alfExtra.set(seq, { t: r.t, id, e });
        } else if (f[13]) {
          if (near && pair.id) { alfExtra.set(pair.id, f[13]); if (pair.e) pair.e.more = f[13]; alfExtra.delete(seq); }
          else alfExtra.set(seq, { t: r.t, text: f[13] });
        }
      } else if (type === 'ALA') {
        const id = k(f[2] || '', f[3] || '', f[4] || '', f[5] || '');
        change(id, { cond: f[6] || '', ack: f[7] || '', words: texts.words(id, f[8] || '') },
          { ...base, kind: 'ala', system: f[2] || '', sub: f[3] || '', instance: f[4] || '', alarm: f[5] || '', text: f[8] || '' }, ACTIVE_FIRST.ala);
      } else if (type === 'FIR' || type === 'WAT' || type === 'DOR') {
        // 狀態、確認（門是水密門開關模式）、說明是最後三欄；有些設備省略時間欄，中間的位置欄照原樣列出。
        // 後面多送幾欄的，時間欄在就照標準的位置讀，多的都是說明。
        const timed = /^\d{6}(?:\.\d*)?$/.test(f[2] || ''), n = f.length > 10 && (timed || !f[2]) ? 10 : f.length, middle = f.slice(timed || !f[2] ? 3 : 2, n - 3);
        if (n < 5) continue;
        // 分區訊息（S）的最後一個位置欄是動作中的探測器、水位點或開著的門的數目，是狀態，不是位置。
        const kind = type.toLowerCase(), cond = f[n - 3] || '', section = f[1] === 'S' && cond !== '' && /^\d+$/.test(middle[middle.length - 1] || ''), count = section ? +middle.pop() : undefined;
        // 省略確認欄的設備把說明往前送一欄。
        const words = f.slice(n - 1), early = (f[n - 2] || '').length > 1;
        change(k(f[1] || '', ...middle), { cond, ack: early ? '' : f[n - 2] || '', ...(section ? { count } : {}) },
          { ...base, kind, message: f[1] || '', where: middle.filter(Boolean).join(' '), text: [early ? f[n - 2] : '', ...words].filter(Boolean).join(' ') }, ACTIVE_FIRST[kind]);
      } else if (type === 'EVE') {
        // 有設備在後面多送項目編號與名稱（非隨動操舵的左右各一項）。照原文列出，名稱不同就是不同的事件。
        events.push({ ...base, kind: 'eve', tag: f[2] || '', text: f.slice(3).filter(Boolean).join(' '), prev: null });
      } else if (type === 'TXT') {
        // 文字訊息（例如 AIS 的運作狀態）：每句單獨列，不併多句。
        events.push({ ...base, kind: 'txt', part: f[2] || '', tag: f[3] || '', text: f[4] || '', prev: null });
      } else if (type === 'ALC') {
        // 目前警報清單（定期送）：每筆是製造商代碼、警報代碼、序號、版次，可分數句。收齊才比對，有警報增減才列；
        // 版次不比對，因為有設備每秒加一（實例），清單裡的警報其實沒變。
        const total = +f[1], no = +f[2], count = +f[4], key = k(), entries = [];
        // A single-part, explicitly empty list may retain one blank four-field slot.
        const emptySlot = total === 1 && no === 1 && /^0+$/.test(f[4]) && f.length === 9 &&
          f.slice(5).every(v => v === '') && r.s.indexOf('*') === r.s.length - 3;
        if (!(Number.isInteger(total) && Number.isInteger(no) && no >= 1 && no <= total && Number.isInteger(count) &&
              (f.length === 5 + 4 * count || emptySlot))) { alcParts.delete(key); continue; }
        for (let i = 5; i < 5 + 4 * count; i += 4) entries.push([f[i], f[i + 1], f[i + 2]]);
        const part = no === 1 ? { seq: f[3] || '', entries: [] } : alcParts.get(key);
        if (!part || part.seq !== (f[3] || '') || part.next !== undefined && part.next !== no) { alcParts.delete(key); continue; }
        part.entries.push(...entries); part.next = no + 1;
        if (no < total) { alcParts.set(key, part); continue; }
        alcParts.delete(key);
        change(key, { list: [...new Set(part.entries.map(x => alertItem(...x)))].sort() }, { ...base, kind: 'alc' }, ACTIVE_FIRST.alc);
        // An alert is sent on change, the list again and again: an alert in the list is still there, and repeats when the list does.
        for (const x of part.entries) {
          const id = ['ALF', src, talker, ...x].join('\u0001'), alert = items.get(id);
          if (!alert?.live) continue;
          silence(id, alert, r.t, false);
          alert.seen = r.t; alert.repeats ||= items.get(key).repeats;
        }
      }
    }
    // The standard sentence for a rudder order (ROR) goes first; the scaled input fills in only where there is none.
    if (!values.order.length) values.order = scaledOrder;
    if (!values.rudder.length) values.rudder = scaledRudder;
    dropOverRange(values.rpm);
    speedRoles([...speedPairs.values()]);
    // Every value and event carries its current (already sorted) report time.
    yield;
    for (const [key, item] of items) if (item.live) silence(key, item, Infinity, false);
    alertDelta.sort((a, b) => a[0] - b[0]);
    const alerts = [];
    let n = 0, stale = 0;
    for (const [t, dn, ds] of alertDelta) {
      n += dn; stale += ds;
      if (alerts.length && alerts[alerts.length - 1].t === t) Object.assign(alerts[alerts.length - 1], { n, stale });
      else alerts.push({ t, n, stale });
    }
    return { values, events: eventsInWindow(events, -Infinity, Infinity), rawEvents: events, alerts, alertQuiet, holes, alertTitles, first };
  }
  // 每種警報一筆：從發生到解除算一次；舵機泵的每種警報各一筆。視窗前就在發生的（before：開始有資料後一分鐘內第一次收到時就已在發生也算）
  // 從視窗開始或收到時算起，更晚才第一次收到的當作那時發生，因為有設備只在有警報時才送。解除前錄音就結束的算到視窗結束；
  // 一再重送的警報超過 ALERT_STALE_MS 沒再收到，只算到最後一次收到為止（設備可能已不再送出），之後又收到算另一次。這段時間仍可能在發生：
  // lasts 是到何時才確定沒有。視窗前就沒再收到的不算一次，只留在 spans 供標示此刻發生中，那一筆的 count 可能是 0。
  // acks：確認幾次；waited：最久多久沒有確認，沒確認就解除的算到解除。第一次收到時就已確認的不知道等了多久，不算；沒有確認欄位的警報（舵機泵）為 null。
  function alarmTable(events, conning, startMs, endMs) {
    const alarms = new Map(), first = conning?.first ?? startMs;
    const take = (name, e, on, event) => {
      let alarm = alarms.get(name);
      if (!alarm) alarms.set(name, alarm = { name, key: e.key, spans: [], seen: [] });
      alarm.seen.push(e);
      // One that only comes along with the clearing is no acknowledgment.
      const acknowledged = e.kind === 'alf' ? /^[AO]$/.test(e.state) : e.ack === 'A' && (on || !!e.prev && !ALERT_ON[e.kind](e.prev) && e.prev.ack !== 'A');
      let span = alarm.spans[alarm.spans.length - 1];
      const end = (to, lasts) => { span.open = false; span.to = to; span.lasts = lasts; };
      if (span?.open && e.heard != null) end(e.heard, e.t);
      if (on && !span?.open) alarm.spans.push(span = { from: e.t, to: endMs, lasts: Infinity, open: true, before: !e.prev && !e.begun && e.t - first < 60000, again: e.heard != null, acks: [], event });
      else if (span?.open && !on) end(e.t, e.t);
      if (!span) return;
      if (on && e.kind === 'alf') span.event = event;   // its priority can change
      if ((on || acknowledged) && span.acks[span.acks.length - 1]?.[1] !== acknowledged) span.acks.push([e.t, acknowledged]);
      if (e.over <= endMs) end(e.received, e.over);
    };
    for (const e of events) {
      if (!ALERT_ON[e.kind] || e.t > endMs) continue;
      if (e.kind !== 'pump') take(e.key, e, ALERT_ON[e.kind](e), e);
      else for (const text of new Set([...e.alarms, ...(e.prev?.alarms || [])])) take(e.key + '\u0002' + text, e, e.alarms.includes(text), { ...e, alarms: [text] });
    }
    const rows = [];
    for (const alarm of alarms.values()) {
      const silent = (conning?.alertQuiet?.get(alarm.key) || []).find(q => q.at < endMs && endMs < q.to && quietCounts(q, endMs));
      const spans = alarm.spans.filter(x => x.lasts >= startMs).map(x => {
        const to = x.open && silent ? silent.from : x.to, from = Math.max(x.from, startMs), before = x.before || x.from < startMs;
        let since = NaN, acks = 0;   // unacknowledged since
        const waits = [];
        for (const [i, [t, done]] of x.acks.entries()) {
          if (x.acks[i + 1]?.[0] <= from) continue;
          if (done) { acks++; if (t > from) waits.push((to < x.lasts ? Math.min(t, to) : t) - since); else if (!before && !x.again) waits.push(0); }
          since = done ? NaN : Math.max(t, from);
        }
        if (since <= to) waits.push(to - since);
        return { ...x, from, to: Math.max(from, to), before, counted: to >= startMs, acks, waits };
      });
      if (!spans.length) continue;
      const counted = spans.filter(x => x.counted), last = counted[counted.length - 1], none = spans[0].event.kind === 'pump', waits = counted.flatMap(x => x.waits);
      rows.push({ ...alarm, spans, event: (last || spans[spans.length - 1]).event, count: counted.length, first: counted[0]?.from ?? null, last: last?.from ?? null,
        before: !!counted[0]?.before, open: !!last?.open, total: counted.reduce((sum, x) => sum + x.to - x.from, 0),
        acks: none ? null : counted.reduce((sum, x) => sum + x.acks, 0), waited: none || !waits.length ? null : Math.max(...waits) });
    }
    return rows;
  }
  /** Is the alarm active at ms? One that never cleared stays so. */
  function alarmSpanAt(spans, ms) {
    let lo = 0, hi = spans.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (spans[mid].from <= ms) lo = mid + 1; else hi = mid; }
    const span = spans[lo - 1];
    return !!span && (span.open || ms < span.lasts);
  }

  function stats(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    return { n: s.length, median: s[Math.floor(s.length / 2)], min: s[0], max: s[s.length - 1],
             mean: s.reduce((a, b) => a + b, 0) / s.length };
  }

  // ---- AIS ----
  // Each validated symbol carries six bits. Read only the requested field,
  // keeping at most 30 significant bits even for unaligned longitude/MMSI.
  function symbol(payload, i) {
    const x = payload.charCodeAt(i) - 48;
    return x > 40 ? x - 8 : x;
  }
  function U(b, a, n) {
    let p = Math.floor(a / 6), left = 6 - a % 6;
    let value = symbol(b.payload, p++) & ((1 << left) - 1);
    if (n <= left) return value >>> (left - n);
    for (n -= left; n >= 6; n -= 6) value = (value << 6) | symbol(b.payload, p++);
    return n ? (value << n) | (symbol(b.payload, p) >>> (6 - n)) : value;
  }
  const I = (b, a, n) => { const v = U(b, a, n); return v >= 2 ** (n - 1) ? v - 2 ** n : v; };
  const TXT = '@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_ !"#$%&\'()*+,-./0123456789:;<=>?';
  const T = (b, a, n) => { let o = ''; for (let k = 0; k + 6 <= n && a + k + 6 <= b.length; k += 6) o += TXT[U(b, a + k, 6)]; return o.replace(/@/g, '').trim(); };

  // 回傳 {positions:{mmsi:[[tMs,lat,lon,sog,cog,hdg|null,own]]}, statics:{mmsi:{name,callsign,A,B,C,D,own}}, ownMmsi}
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
  const portOrder = (p) => p == null ? ['~', 0] : typeof p === 'number' ? ['', p] : [String(p).replace(/\d+$/, ''), +(/\d+$/.exec(String(p)) || [0])[0]];
  const byPort = (a, b) => { const x = portOrder(a), y = portOrder(b); return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]; };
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
  // JRC 設備自己送出的 $PJRCL,VR,1 句（實例中一個埠上的設備約每 5 分鐘一句）：機型與兩個程式版本。最後一欄是序號，不取、不顯示。
  function jrcVersionSentences(records) {
    const out = new Map();
    for (const r of records) {
      if (typeof r.s !== 'string' || !r.s.startsWith('$PJRCL,VR,1,')) continue;
      const f = r.s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',');
      if (f.length !== 9 || !/^[A-Z]{2,4}-\d{2,4}[A-Z]?$/.test(f[3]) || !/^\d{1,3}\.\d{1,3}$/.test(f[5]) || !/^\d{1,3}\.\d{1,3}$/.test(f[6])) continue;
      const key = [r.port, f[3], f[5], f[6]].join('|');
      if (!out.has(key)) out.set(key, { port: r.port ?? null, model: f[3], versions: [f[5], f[6]] });
    }
    return [...out.values()];
  }
  // 句內的 UTC（衛星定位的時間）。RMC、ZDA 有日期；GGA、GNS、GLL 只有時分秒，日期取最接近 VDR 時間的那一天。
  // RMC、GLL 要有效（A），GGA、GNS 要有定位。看不懂或檢查碼不符的不算。
  const TIME_TYPES = new Set(['RMC', 'ZDA', 'GGA', 'GNS', 'GLL']);
  function sentenceUtc(s, t, valid = checksumOk(s)) {
    const type = s.slice(3, 6);
    if (!TIME_TYPES.has(type) || !valid) return null;
    const f = s.replace(/\*[0-9A-Fa-f]{2}$/, '').split(',');
    const at = type === 'GLL' ? 5 : 1, tm = /^(\d{2})(\d{2})(\d{2})(?:\.(\d{1,3})\d*)?$/.exec(f[at] || '');
    if (!tm) return null;
    const ms = +((tm[4] || '').padEnd(3, '0')), hms = [+tm[1], +tm[2], +tm[3], ms];
    if (type === 'RMC') {
      if (f[2] !== 'A' || !/^\d{6}$/.test(f[9] || '')) return null;
      const yy = +f[9].slice(4, 6);
      return strictUtc(yy < 80 ? 2000 + yy : 1900 + yy, +f[9].slice(2, 4), +f[9].slice(0, 2), ...hms);
    }
    if (type === 'ZDA') return /^\d{4}$/.test(f[4] || '') && /^\d{1,2}$/.test(f[2] || '') && /^\d{1,2}$/.test(f[3] || '') ? strictUtc(+f[4], +f[3], +f[2], ...hms) : null;
    if (type === 'GLL' && f[6] !== 'A') return null;
    if (type === 'GGA' && !/^[1-8]$/.test(f[6] || '')) return null;
    if (type === 'GNS' && !/[ADFPR]/.test(f[6] || '')) return null;
    const day = new Date(t), x = strictUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), ...hms);
    if (x == null) return null;
    return [x - 86400000, x, x + 86400000].reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a);
  }
  // VDR 時間減句內 UTC（秒）：句內是定位當時的時間，所以含設備與傳輸的延遲；只作核對 VDR 時鐘的參考，不自動校時。
  // 跳動：前 30 句與後 30 句的中位數相差超過 CLOCK_STEP_S 秒，且跳動那一句已是新的差值，記一次（最多 20 次）。
  // 實例：JRC 匯出中 VDR 時間與 GPS 句子的差中途跳了約 2 秒，約一小時後又跳回；
  // 另一份匯出的 ZDA 有幾秒偏了 1 秒又回來，窗口太短（5 句）會誤報，所以取 30 句。
  // VDR 時間只到整秒時（resolution_s 1），差值以 1 秒為單位，時鐘慢慢漂移跨過半秒時會在相鄰兩值間來回翻；
  // 所以門檻再加 1 秒，1 秒以內的變化不列為跳動（實例：Danelec 匯出的差在約 7 小時內從 +8 秒漂到 +9 秒）。
  // GPS 週數翻轉：舊型接收機的週數計數器（10 位元）歸零後，句內日期早 1024 週（約 19.6 年），時分秒仍正確。
  // 中位數離 1024 週的整數倍不到一天就記下週數（rollover_weeks）與扣除後的差（rest_s）；實例：FURUNO 匯出一個序列埠的
  // ZDA 早了恰好 1024 週，扣除後與同來源 GGA 只差 0.2 秒。
  const CLOCK_STEP_S = 0.9, TIME_ORDER = { RMC: 0, ZDA: 1, GNS: 2, GGA: 3, GLL: 4 }, ROLLOVER_S = 1024 * 7 * 86400;
  function* timeCheck(list) {
    list.sort((a, b) => a[0] - b[0]);
    const v = new Float64Array(list.length);
    for (let i = 0; i < v.length; i++) v[i] = list[i][1];
    v.sort();
    const q = (p) => +(v[Math.min(v.length - 1, Math.floor(p * v.length))] / 1000).toFixed(3);
    const window = new Float64Array(30), steps = [];
    function med(first) {
      for (let k = 0; k < 30; k++) window[k] = list[first + k][1];
      return window.sort()[15];
    }
    const whole = list.every((x) => x[0] % 1000 === 0), limit = (CLOCK_STEP_S + (whole ? 1 : 0)) * 1000;
    // Neither window median can lie outside the full observed range.
    const possible = v[v.length - 1] - v[0] > limit;
    for (let i = 30; possible && i + 30 <= list.length && steps.length < 20; i++) {
      if (i % 2048 === 0) yield;
      const before = med(i - 30);
      if (Math.abs(list[i][1] - before) <= limit) continue;
      const after = med(i);
      if (Math.abs(after - before) > limit) {
        steps.push({ t: list[i][0], delta_s: +((after - before) / 1000).toFixed(2) }); i += 29;
      }
    }
    const out = { n: v.length, median_s: q(0.5), p05_s: q(0.05), p95_s: q(0.95), steps, ...(whole ? { resolution_s: 1 } : {}) }, k = Math.round(out.median_s / ROLLOVER_S);
    if (k >= 1 && Math.abs(out.median_s - k * ROLLOVER_S) <= 86400) Object.assign(out, { rollover_weeks: 1024 * k, rest_s: +(out.median_s - k * ROLLOVER_S).toFixed(3) });
    return out;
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

  // Count complete groups by the six-bit type before applying any field
  // validity checks. One VDM/VDO line need not be one message or one fix.
  const AIS_LAYOUT = { 1: 'A', 2: 'A', 3: 'A', 4: 'base', 5: 'static', 9: 'sar', 12: 'text', 14: 'text', 18: 'B', 19: 'B', 21: 'aid', 24: 'parts' };
  // Aids to navigation, base stations and search and rescue aircraft are not vessels: they are kept apart from
  // `positions`, so they are never offered as the other vessel. Rows: aid [t, lat, lon, off position or null],
  // base [t, lat, lon], sar [t, lat, lon, altitude m, SOG, COG]. `texts` are the safety messages (types 12 and 14).
  // `details` holds what a vessel says about itself besides its name and size: IMO number, ship type code, and every
  // change of destination as [t, text].
  // `shoreTimes` compares VDR time with the UTC that each base station broadcasts, a clock outside the ship: the same
  // figures as timeCheck, and `direct` when the station says it takes UTC directly (synchronization state 0 of
  // ITU-R M.1371). Without that its time may be anything (in one export: a day out, spread over a minute). The message
  // carries whole seconds. A repeated message (repeat indicator above 0) is late and does not count.
  const mmsi9 = (value) => String(value).padStart(9, '0');
  function decodeAis(records, pause, checks, inventory = false) {
    return collectSeries(aisSteps(records, checks, inventory), pause);
  }
  function* aisSteps(records, checks, inventory) {
    const coverage = inventory ? { total: 0, raw: 0, rawTypes: {} } : null;
    const pos = {}, st = {}, parts = new Map(), ownFixes = [], ownStates = [];
    const stations = { aid: {}, base: {}, sar: {} }, texts = [], details = {};
    const shore = new Map();
    const ownCount = {};
    let count = 0;
    for (const r of records) {
      if (++count % 2048 === 0) yield;
      if (!Number.isFinite(r.t) || typeof r.s !== 'string' || !/^!..VD[MO],/.test(r.s) || !recordChecksum(r.s, checks, count)) continue;
      const own = r.s.slice(3, 6) === 'VDO';
      const f = fields(r.s);
      if (f.length < 7) continue;
      const total = +f[1], num = +f[2], seq = f[3], payload = f[5], fill = +(f[6] || 0);
      if (!Number.isInteger(total) || total < 1 || total > 9 || !Number.isInteger(num) || num < 1 || num > total
          || !Number.isInteger(fill) || fill < 0 || fill > 5 || (num < total && fill !== 0)
          // Some receivers close a message that fills its sentence with an empty last part.
          || !payload && !(num > 1 && num === total) || !/^[0-W`-w]*$/.test(payload)) continue;
      let message = payload, padding = fill;
      if (total > 1) {
        const key = seq + '|' + f[4] + '|' + own + '|' + (r.port ?? '');
        let g = parts.get(key);
        if (!g || g.total !== total || Math.abs(r.t - g.t) > 10000 || num === 1) g = { total, t: r.t, pieces: {} };
        g.pieces[num] = [payload, fill];
        parts.set(key, g);
        if (Object.keys(g.pieces).length < total) continue;
        parts.delete(key);
        // Exactly 'total' distinct keys in 1..total. Only the final piece
        // may have fill bits, even when that piece arrived out of order.
        message = '';
        for (let k = 1; k <= total; k++) message += g.pieces[k][0];
        padding = g.pieces[total][1];
      }
      const b = { payload: message, length: message.length * 6 - padding };
      if (b.length < 38) continue;
      const mt = U(b, 0, 6), layout = AIS_LAYOUT[mt];
      if (coverage) {
        coverage.total++;
        if (!layout) {
          coverage.raw++;
          coverage.rawTypes[mt] = (coverage.rawTypes[mt] || 0) + 1;
        }
      }
      const mmsi = String(U(b, 8, 30));
      if (+mmsi < 1 || +mmsi > 999999999) continue;
      if (own) ownCount[mmsi] = (ownCount[mmsi] || 0) + 1;
      const previousCount = pos[mmsi]?.length || 0;
      if (mt === 4 && !own && b.length >= 168 && U(b, 6, 2) === 0) {
        const utc = strictUtc(U(b, 38, 14), U(b, 52, 4), U(b, 56, 5), U(b, 61, 5), U(b, 66, 6), U(b, 72, 6));
        if (utc != null) {
          const id = mmsi9(mmsi), one = shore.get(id) || { direct: [], other: [] };
          shore.set(id, one);
          one[U(b, 149, 2) === 0 ? 'direct' : 'other'].push([r.t, r.t - utc]);
        }
      }
      if (layout === 'A' && b.length >= 168) {
        const lon = I(b, 61, 28) / 600000, lat = I(b, 89, 27) / 600000, hd = U(b, 128, 9);
        const speed = U(b, 50, 10), course = U(b, 116, 12);
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) (pos[mmsi] ||= []).push([r.t, lat, lon, speed === 1023 ? null : speed / 10, course >= 3600 ? null : course / 10, hd >= 360 ? null : hd, own]);
      } else if (layout === 'B' && b.length >= 168) {
        const lon = I(b, 57, 28) / 600000, lat = I(b, 85, 27) / 600000, hd = U(b, 124, 9);
        const speed = U(b, 46, 10), course = U(b, 112, 12);
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) (pos[mmsi] ||= []).push([r.t, lat, lon, speed === 1023 ? null : speed / 10, course >= 3600 ? null : course / 10, hd >= 360 ? null : hd, own]);
      } else if (layout === 'static' && b.length >= 420) {
        st[mmsi] = Object.assign(st[mmsi] || {}, { name: T(b, 112, 120), callsign: T(b, 70, 42), A: U(b, 240, 9), B: U(b, 249, 9), C: U(b, 258, 6), D: U(b, 264, 6), own });
        const more = details[mmsi] ||= {}, imo = U(b, 40, 30), kind = U(b, 232, 8), destination = T(b, 302, 120);
        if (imo) more.imo = imo;
        if (kind) more.type = kind;
        const said = more.destinations ||= [];
        if (said.length ? said[said.length - 1][1] !== destination : destination) said.push([r.t, destination]);
      } else if (layout === 'parts' && b.length >= 160) {
        const d = st[mmsi] ||= { own };
        if (U(b, 38, 2) === 0) d.name = T(b, 40, 120);
        else if (U(b, 38, 2) === 1 && b.length >= 168) {
          d.callsign = T(b, 90, 42);
          // 母船的附屬艇（MMSI 98 開頭）在這一段送的是母船的 MMSI，不是尺寸。
          if (!/^98/.test(mmsi9(mmsi))) Object.assign(d, { A: U(b, 132, 9), B: U(b, 141, 9), C: U(b, 150, 6), D: U(b, 156, 6) });
          const kind = U(b, 40, 8);
          if (kind) (details[mmsi] ||= {}).type = kind;
        }
      } else if (layout === 'text' && b.length >= (mt === 12 ? 72 : 40)) {
        texts.push({ t: r.t, talker: r.s.slice(1, 3), port: r.port, kind: 'ais', sentence: r.s.slice(3, 6),
          tag: mmsi9(mmsi) + (mt === 12 ? ' → ' + mmsi9(U(b, 40, 30)) : ''), text: T(b, mt === 12 ? 72 : 40, b.length), prev: null });
      } else if (!own && (layout === 'base' || layout === 'sar') && b.length >= 134 || !own && layout === 'aid' && b.length >= 219) {
        const at = layout === 'base' ? 79 : layout === 'sar' ? 61 : 164;
        const lon = I(b, at, 28) / 600000, lat = I(b, at + 28, 27) / 600000;
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          const one = stations[layout][mmsi9(mmsi)] ||= { track: [] };
          if (layout === 'aid') {
            // A name longer than 20 characters continues after the fixed part. The off-position flag counts only with a valid second.
            const name = T(b, 43, 120), rest = T(b, 272, b.length - 272);
            Object.assign(one, { type: U(b, 38, 5), name: rest ? name + (name.length < 20 ? ' ' : '') + rest : name, virtual: b.length >= 270 && U(b, 269, 1) === 1 });
            one.track.push([r.t, lat, lon, b.length >= 260 && U(b, 253, 6) < 60 ? U(b, 259, 1) === 1 : null]);
          } else if (layout === 'base') one.track.push([r.t, lat, lon]);
          else {
            const altitude = U(b, 38, 12), speed = U(b, 50, 10), course = U(b, 116, 12);
            one.track.push([r.t, lat, lon, altitude === 4095 ? null : altitude, speed === 1023 ? null : speed, course >= 3600 ? null : course / 10]);
          }
        }
      }
      if (own && (layout === 'A' || layout === 'B') && b.length >= 168) {
        // 時間欄 61 手動輸入、62 推算、63 定位設備不可用；沒有船位（經緯度 181／91）就是無定位。
        const second = U(b, layout === 'A' ? 137 : 133, 6), known = pos[mmsi]?.length > previousCount;
        const state = !known ? 'none' : { 61: 'manual', 62: 'estimated', 63: 'none' }[second] || 'ok';
        ownStates.push({ mmsi, t: r.t, port: r.port, talker: r.s.slice(1, 3), sentence: 'VDO', state });
        if (known) {
          const point = pos[mmsi][previousCount];
          ownFixes.push({ mmsi, t: r.t, lat: point[1], lon: point[2], port: r.port, tag: r.s.slice(1, 6), ...(state !== 'ok' ? { fix: state } : {}) });
        }
      }
    }
    for (const k of Object.keys(pos)) pos[k].sort((a, c) => a[0] - c[0]);
    for (const kind of Object.values(stations)) for (const one of Object.values(kind)) one.track.sort((a, c) => a[0] - c[0]);
    const shoreTimes = [];
    for (const [mmsi, { direct, other }] of shore) shoreTimes.push({ mmsi, direct: direct.length > 0, ...(yield* timeCheck(direct.length ? direct : other)) });
    // The reference is the first one: direct, a right date before one with a GPS week rollover, then the most messages.
    shoreTimes.sort((a, b) => +b.direct - +a.direct || +!!a.rollover_weeks - +!!b.rollover_weeks || b.n - a.n || (a.mmsi < b.mmsi ? -1 : 1));
    const ownMmsi = Object.entries(ownCount).sort((a, c) => c[1] - a[1])[0]?.[0] || null;
    return { positions: pos, statics: st, details, stations, shoreTimes, texts, ownMmsi, ownFixes: ownFixes.filter(r => r.mmsi === ownMmsi).sort((a, b) => a.t - b.t),
      fixChanges: fixChanges(ownStates.filter(r => r.mmsi === ownMmsi).map(({ mmsi, ...r }) => r)),
      ...(coverage ? { coverage } : {}) };
  }

  const api = { READ_CONCURRENCY, mapLimit, orderedReads, classify, findSources, sourceEntries, explainNoAudio, indexEntries, recognizedPath, screenPath, configPath, listedPath, parseScreen, parseOldScreen, screenImage, parseJrcConfig, eventPath, parseJrcEvents, jrcEventMeaning, jrcOldEventMeaning, jrcPanelCode, jrcEventLog, checkPath, parseJrcCheck, jrcVersionSentences, vrPort, readAudioRecord, parseAudioRecord, inferRate, parseLog, navSeries, markLost, navAt, navSampleAt, goesAstern, navNearestAt, ALERT_STALE_MS, bellPorts, conningSeries, eventsInWindow, standingAt, alarmTable, alarmSpanAt, standardAlert, alertTitleKey, alertItem, decodeAis, stats, checksumOk, streamSummary, sourceIndex, sentenceUses, isBellStep, hasEngineReport };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VDR = api;
})(typeof self !== 'undefined' ? self : this);
