// @ts-check
// 匯出聲道 WAV ＋ 同名字幕 ＋ 轉錄時間對照 ＋ 來源清單（ZIP）：逐分鐘解碼、雜湊、零填補缺段，來源清單寫明各格式的解碼與對時依據。
// Channel WAV export with its subtitles, the alignment file and the source receipt (manifest). The receipt text states, per format,
// how the audio was decoded and timed; it is evidence, so keep it next to the code that produces the export.
const VDRExportWav = (() => {
'use strict';
/**
 * Wires the export buttons; returns what the transcript editor calls (bundle, clip, large-file download).
 * @param {VDRViewContext & { au: any, decodeChannel: (...args: any[]) => any, radarClock: any, radarUnits: any[],
 *   range: any, osel: any, usedSource: () => string | null, versionInfo: () => any, exportHistory: () => any[], setExportHistory: (list: any[]) => void,
 *   decoderLimit: number, downloaded: (name: string, key?: string) => void, subtitles: (ch: string, start: number, end: number) => string | undefined }} deps decoderLimit: how many decoders the page has;
 *   downloaded: says which file the buttons in "Export" made; subtitles: what is said on a channel in a range of the recording, as a subtitle file that begins with it
 */
function create(deps) {
  const { $, tr, esc, html, text, errorText, uiError, fmtDT, chInputs, S, CHS, W0, W1, DUR, NAME, tz, ofs, ofsBasis, reviewStart, reviewEnd, saveExtra,
    au, decodeChannel, decoderLimit, range, radarClock, radarUnits, osel, usedSource, versionInfo, exportHistory, setExportHistory, downloaded, subtitles } = deps;
  const { download, lastAtOrBefore } = VDRViewUtil;
  // ---- 匯出整段聲道 WAV ＋ 來源清單 ----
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
    retry.href = URL.createObjectURL(blob); retry.download = $('archiveName').textContent = name; notice.hidden = false;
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
            ...(f.ownTime != null ? { image_clock_not_used_utc: new Date(f.ownTime).toISOString() } : {}),
            delay_ms: timed ? f.recv - f.time : null, no_input: !!f.placeholder });
        }
        return { member: u.member, frame_count: frames.length, frames };
      })
    };
  }
  function manifest(ch, startUTC, endUTC) {
    const c = CHS[ch];
    // What could not be read in the loaded period, and within this export where it goes beyond.
    const unread = [...new Set([...S.unreadWithin(W0, W1, ofs()), ...S.unreadWithin(startUTC, endUTC, ofs())])];
    return { tool: 'VDR核聽工具', tool_build: BUILD_INFO, recording_id: S.identity, recording_id_method: 'v2: SHA256 of sorted relative inventory including content SHA256 of every recognized audio/log record; unrelated evidence files excluded',
      recording_id_hashes: S.indexReuse ? { reused_from_browser_index: true, first_computed_utc: new Date(S.indexReuse.computedAt).toISOString(), note: 'Per-file SHA-256 values were computed when this folder was first read in full and reused because every recording and log file kept the same path, size and modified time. Every record decoded for review or export is hashed again and must match.' } : { reused_from_browser_index: false },
      ...(radarUnits.length ? { screen_selection: screenSelection(startUTC + ofs() * 1000, endUTC + ofs() * 1000) } : {}),
      channel: ch, sample_rate: c.rate, codec: c.codec,
      decoder: c.codec === 'aac' ? 'Browser WebAudio AAC, mono; no time stretch; per-record decoded sample counts below'
        : c.codec === 'vorbis' ? 'Browser WebAudio Ogg Vorbis, stereo member split into its two inputs; each 15-second block is decoded with the previous block\'s last Vorbis packet prepended so its first samples are recovered; no time stretch; per-record decoded sample counts below'
        : c.codec === 'pcm' ? '16-bit little-endian PCM read as stored (one mono channel per file); no decoding, no time stretch'
        : c.codec === 'ogg' ? 'Browser WebAudio Ogg Vorbis, one whole mono stream per file decoded at its own sample rate; decoded length must equal the stream\'s final granule position; no time stretch'
        : c.codec === 'mp2' ? 'Built-in MPEG-2 Layer II decoder (ISO/IEC 13818-3 low sampling frequencies, mono): 1152 samples per frame, decoded length must equal frames x 1152; a file that continues the previous file of the same run is decoded after that file\'s last frame (checked by SHA-256) so the synthesis filter carries across the join; output rounded to 16-bit; matched FFmpeg\'s mp2float decoder to about 2e-6 of full scale on observed files; no time stretch'
        : c.codec === 'speex' ? 'Built-in Speex decoder ported from the libspeex 1.2.1 floating-point decoder (narrowband and wideband, perceptual enhancer on as in libspeex; BSD licence in the About section): raw frames, one byte-aligned packet each; decoded length must equal frames x 320 (wideband) or x 160; a file that continues the previous file of the same run is decoded after that file (checked by SHA-256): the decoder state that never decays is replayed over its earlier frames and its last frames are decoded in full, then discarded; output rounded and clipped to 16-bit as speex_decode_int; differs from FFmpeg\'s decoder where FFmpeg departs from libspeex (for wideband mainly the low-band high-pass filter); no time stretch'
        : c.codec === 'mp3' ? 'Built-in MPEG audio Layer III decoder (ported from minimp3, CC0; MPEG-2 low sampling frequencies, mono): 576 samples per frame, decoded length must equal frames x 576; each 15-second period is decoded after the same channel\'s last frames of the previous period (checked by SHA-256) when that period directly precedes it and was read whole, so the bit reservoir and the transform overlap carry across; per-record decoded sample counts below'
        : c.codec === 'g7221' ? 'G.722.1 decoder written from the text of ITU-T Recommendation G.722.1 (05/2005) and its table values, its integer arithmetic inferred from the reference decoder\'s output (32 kbit/s, 16-bit words low byte first; equal to the ITU test vectors): each file is decoded on its own from a fresh decoder state, output kept to 14 bits (lowest 2 bits cleared) as by the ITU reference decode program; a frame that fails the bit-stream checks is decoded from its bits rather than replaced by the previous frame; with these choices the output equalled every one of the manufacturer\'s own PCM copies (.wav) in the observed export sample for sample; blocks whose 6-byte header is not 00 7D 00 00 00 50 are decoded as lost frames (the previous frame\'s coefficients once, then zero coefficients); three or more such blocks in a row are a gap instead, zero-filled and listed in gaps_s; per-record decoded sample counts below'
        : 'G.726 3-bit big-endian; decoder reset per 60-second record; written from the text of CCITT Recommendation G.726; linear output limited to 14 bits and multiplied by 4 (+/-32764); equal sample for sample to the manufacturer\'s own converted WAV files of an observed JCY-1800/1850 export, except the last 32 bytes of each record, which that converter does not read', decoder_records: c.decoder,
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
      ...(S.cls.dm100 ? { source_format: 'Per-file export named yymmdd,hhmmss,kind,sequence in date/hour/kind folders (A# MPEG-2 Layer II or raw Speex audio, DD NMEA, R# screens, CF settings) as in two observed export layouts, one of them an NSR NVR-9000; not certified for every model or version',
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
      ...(S.cls.vee ? { source_format: S.cls.vee.structure
        ? 'Danelec VDR download file (.vee). Inferred sector directory, per-period serial, network and diagnostic records, images, chart lists and MPEG-2 Layer III audio. Directory validation covers non-audio CRC-32 only.'
        : 'Danelec VDR download file (.vee, the single file read by VDR Explorer) as observed in three real downloads: 15-second periods with a VDR time header, screens (PNG, or PNG and JPEG with a VDRI tag naming the source), chart-in-use text records, NMEA records and interleaved MPEG-2 Layer III audio, plus blocks that are not read; the layout was inferred from the data, not from a manufacturer specification',
        channel_config: S.cls.channelInfo[ch] || null,
        vee: { file: S.cls.vee.file, bytes: S.cls.vee.bytes, periods: S.cls.vee.periods, periods_used: S.cls.vee.periods_used, bad_periods_not_used: S.cls.vee.bad_periods,
          damaged_sections: S.cls.vee.bad_sections, sections_read_up_to_damage: { audio: S.cls.vee.broken_audio_sections, nmea: S.cls.vee.broken_nmea_sections },
          ...(S.cls.vee.structure ? { structure: S.cls.vee.structure,
            diagnostics_in_scope: (S.cls.veeDiagnostics || []).filter(f => f.start < S.streams.scope[1] && f.start + 60000 > S.streams.scope[0])
              .map(f => ({ file: f.path, bytes: f.size, sha256: f.sha256 })) } : {}),
          unread_bytes: S.cls.vee.unread ? { ...S.cls.vee.unread, note: S.cls.vee.structure
            ? 'Within periods, read counts period headers and accepted records. The known count covers framing and reserved areas. Padding excludes nonzero data. Outside counts all bytes before and after the periods, including the independent index and configuration. Unrecognized includes rejected blocks.'
            : 'Bytes of the file by what the tool did with them. read: the sections read (period header fields, screens, chart records, NMEA, audio). period_head_rest_and_known_blocks: the rest of each 1028-byte period header and the blocks marked 3F 06 FC 4A 30 07 FC 4A, 7F 01 FC 4A 70 01 FC 4A and 5F 01 FC 4A 50 01 FC 4A, which are not read. padding: zeros between them. outside_periods: before the first period and after the last one. unrecognized: other non-zero data (damage, or records the tool does not know), in unrecognized_places runs.' } : null,
          audio_format: S.cls.vee.audio_format, screens: S.cls.vee.screens, screen_units: S.cls.vee.screen_units, audio_alignment: S.cls.vee.alignment[ch] || null,
          alignment_rule: 'Each period header holds the VDR system time of the period start (Unix seconds and microseconds); each audio record holds its tenth of a second within the period. Within a run, the periods of a channel are laid end to end by their sample counts (the recorder writes one continuous stream per channel) and the run is shifted to the middle of the deviations from the period times (max_off_s); a new run starts where the spread would exceed ' + VDRVee.MAX_SPREAD_S + ' s (observed: the audio clock ran 110-160 ppm off the VDR clock) or after a damaged record. This is an inference, not a manufacturer specification.',
          channel_mapping: S.cls.vee.structure
            ? 'Audio channels use recorded channel numbers (A1 = 0). position and enabled in channel_config, when present, come from the recorder settings for the same input of audio controller 1. Physical wiring is unverified.'
            : 'Channels are numbered by the channel number stored with each audio record (A1 = 0). Which microphone or VHF input each channel carries is not stated in the file.',
          navigation_timing: S.cls.vee.structure
            ? 'Receive time is period start plus the recorded tenths. Serial fragments are joined by input in write order and timed at completion. Network records have independent timestamps. Raw view preserves missing MWV delimiters and verified secondary ETL checksums. Only checked MWV sentences receive a delimiter for decoding. The recording ID uses the original serial and audio slices. Network and diagnostic slices have separate hashes.'
            : 'Each NMEA record carries the input number and its tenth of a second within the period; a sentence takes the time of the record holding its end. A sentence that began in the previous period is joined from that period\'s NMEA section. In both observed files this clock ran about 0.4 s behind the UTC in ZDA sentences (records are stamped to 0.1 s).' } } : {}),
      ...(!S.cls.furuno && S.jrcConfig ? { jrc_settings: { file: S.jrcConfig.path, model: S.jrcConfig.model, bytes: S.jrcConfig.bytes, sha256: S.jrcConfig.sha256,
        inputs: Object.fromEntries(Object.entries(S.jrcConfig.inputs).filter(([k]) => (k[0] === 'V') === (ch[0] === 'C') && chInputs(ch).includes(+k.slice(1)))),
        note: S.jrcConfig.model === 'JCY-1900'
          ? 'Input positions as set in init/vdrinfo.dat when the data was exported; the channel-to-input pairing (A1 mixes MIC CH1 and CH2 ... A6 MIC CH11 and CH12, C1 VHF CH1 and CH2, C2 VHF CH3 and CH4) follows the JRC CYC-826 playback software manual (8.4). Settings describe the installation, not what was recorded.'
          : 'Microphone positions and VHF models as set in Init/SysInfo.dat when the data was exported (an input with no microphone type or VHF connection set is marked not enabled); the grouping A1 = MIC 1-3, A2 = MIC 4-6, A3 = MIC 7-9, C1 = VHF 1-3 follows the JRC JCY-1800/1850 Installation Guide (7ZPJD0387C, 12.5). Settings describe the installation, not what was recorded.' } } : {}),
      ...(!S.cls.furuno && S.jrcEvents?.files.length ? { jrc_event_log: { files: S.jrcEvents.files, records_in_window: S.jrcEvents.rows.length,
        ...(S.jrcEvents.parsed.some((f) => f.old) ? { other_records_in_window: S.jrcEvents.other } : {}),
        note: S.jrcEvents.parsed.some((f) => f.old) ? 'Event/event###.evt as observed in JCY-1800/1850 exports: 16-byte records without a header (year - 1900, month, day, hour, minute, second, 5 ms steps, 0, category, code, parameter). The layout and its numbering are undocumented. Meanings were matched by time with the recorded sentences and radar pictures of the same recordings: an input is recorded as lost about 15 s after its last sentence and as restored in the second of its first one, a radar picture 15 s after the last and within 1 s of the first. The four digits of a panel code and their meanings follow the JRC JCY-1800/1850 Installation Guide (7ZPJD0387C, tables 7-1 and 7-2). These records lie between the loss of the same input and its restoration, by less than a second to several hours, and are inferred to be written when ALARM ACK is pressed, not when the alarm sounds. Records with no known meaning are counted only.' : 'event/event###.evt as observed in a JCY-1900 export. The file layout and its numbering are undocumented; meanings shown in the event sequence were matched by time with the VDR\'s own alert sentences (ALF/ALC), screen gaps and the microphone self-test schedule, then to the alert and information lists of the JCY-1900 Instruction Manual (7ZPNA4384K, 6.3.2 and 6.3.3) by meaning; the numbers in the file are not the codes shown on the operation panel. Unmatched records are listed by code only. VDR shutdown and start (category 2 codes 02 and 01) are inferred: after each shutdown record the next record is the start-up burst, with no records in between however long the gap, and the gap of about two minutes matches the manual\'s boot time; start-up records that change nothing or concern unconfigured inputs, unrecorded screens or undecoded codes are not listed in the sequence.' } } : {}),
      ...(!S.cls.furuno && S.jrcChecks?.items.length ? { jrc_data_checks: { files: S.jrcChecks.items.map((c) => ({ file: c.file, bytes: c.bytes, sha256: c.sha256, saved_utc: new Date(c.t).toISOString(),
          summary: c.summary && Object.fromEntries(Object.entries(c.summary).map(([k, v]) => [k, { code: v.result, last_utc: v.t ? new Date(v.t).toISOString() : null }])),
          items: c.items.map((i) => ({ kind: i.kind, id: i.id, result_code: i.result, ...(i.kind === 'medium' ? { recorded_h: i.recorded, required_h: i.required } : {}) })), other_records: c.other })),
        note: 'test/<time>/OP_<time>.dat as observed in a JCY-1900 export: judgments saved from the DATA CHECK screen of the operation panel (Instruction Manual 7ZPNA4384K, 4.6); they are the crew\'s judgments at that time, not checks made by this tool. The layout is undocumented. Item result 1 = Good (the only value observed); summary code 1 = all Good, 3 = some items not judged (observed only when items were left unjudged; the manual\'s yellow). Kind micTest (record type 6) is inferred to be the microphone self-diagnosis run from the check screen. Media are named from their required hours (48, 48 and 720 h: fixed, float-free and long-term recording media in IEC 61996-1).' } } : {}),
      ...(versionInfo() ? { vdr_software: versionInfo() } : {}),
      window_utc: [new Date(W0).toISOString(), new Date(W1).toISOString()], local_tz_hours: tz() / 3600,
      navigation_window_utc: [new Date(reviewStart()).toISOString(), new Date(reviewEnd()).toISOString()],
      navigation_read_scope_utc: S.streams.scope.map(t => new Date(t).toISOString()),
      navigation_scope: 'Navigation sources cover the loaded review window with a 70-minute guard for clock correction and alert history. This does not establish coverage for an entire-source audio export.',
      timing: 'G.726 uses filename UTC; AAC uses container header UTC; FURUNO uses Track.txt block times with the alignment rule above. Independent clock verification required. Missing intervals are zero-filled, not evidence of silence. An AAC record whose stamp falls 1-4 whole frames (within 10 ms) inside the previous record repeats those frames; it is placed right after the previous record and its repeated lead samples (lead_duplicate_samples in sources) are taken from the previous record, whose copy decoded with full history. Other overlaps: later records overwrite overlapping samples.',
      time_correction: { offset_s: ofs(), basis: ofsBasis(), note: 'corrected display time = source timestamp + offset_s; audio samples unchanged' },
      clock_check: { sources: S.streams.nmea.filter((o) => o.utc.length).map((o) => ({ source: o.port, sentences: o.utc })),
        shore_stations: S.streams.shoreTimes || [],
        shore_rule: 'VDR time minus the UTC broadcast by an AIS base station (message 4, first-hand only: repeat indicator 0), in seconds. The message carries whole seconds, so the value is good to about a second. direct is true when the station reports UTC direct synchronization (ITU-R M.1371 synchronization state 0); only such a station is a time reference outside the ship. For a station with direct messages only those are counted. Never applied automatically.',
        rule: 'VDR time minus the UTC carried in the sentence, in seconds: RMC and ZDA with their date, GGA/GNS/GLL time of day on the nearest day; valid fixes with good checksums only, within the navigation read scope. A sentence carries its fix time, so the value also includes the sensor output and transmission delay. When VDR time is in whole seconds (resolution_s 1), a change must exceed 1.9 s to be listed as a step. A median within one day of a whole multiple of 1024 weeks is a GPS week-number rollover of the sentence date: rollover_weeks gives the weeks and rest_s the difference after removing them. Reference for checking the VDR clock; never applied automatically.' },
      gaps_s: c.qa.gaps, overlaps_s: c.qa.overlaps, rejected_files: c.qa.bad, omitted_channels: S.skippedChannels,
      ...(unread.length ? { unreadable_files_not_used: unread.map((/** @type {any} */ f) => ({ file: f.path, reason: f.error.message })) } : {}),
      sources: c.sources, navigation_sources: S.logSources, external_ais_sources: S.csvSources,
      ais_source: { mode: $('aisSource').value, other_mmsi: osel.value || null, used: usedSource(), note: 'VDR-received AIS and GateHouse tracks are kept separate and never merged; vdr-first uses GateHouse only for vessels the VDR did not receive' },
      ais_filter: 'invalid/unavailable values removed; every position of the external files is kept, positions that cannot be one ship\'s way are left out of distances; model distances are estimates, not survey measurements' };
  }
  let exportBusy = false;
  /** The name of a sound file or of a ZIP of them: channels, start and end in the displayed time, with milliseconds where they are no whole second. A subtitle file is matched to its sound by this name. */
  const clipName = (/** @type {string} */ who, /** @type {number} */ start, /** @type {number} */ end, offset = ofs()) => NAME + '_' + who + '_'
    + [start, end].map(t => fmtDT(Math.round(t + offset * 1000)).replace(/[-: .]/g, '')).join('-');
  /** Whether the sound of these channels goes into one ZIP. */
  const fits = (/** @type {string[]} */ channels, /** @type {number} */ from, /** @type {number} */ to) =>
    channels.reduce((bytes, ch) => bytes + (to - from) / 1000 * CHS[ch].rate * 2, 0) < 0xffffffff;
  /** The sound from sample `i` on, a minute at most. A source that cannot be read ends the export.
   * @param {any} store @param {string} ch @param {number} i @param {number} samples @param {() => void} check @returns {Promise<Int16Array<ArrayBuffer>>} */
  async function minute(store, ch, i, samples, check) {
    const { rate, qa } = store.channels[ch], stop = Math.min(samples, i + rate * 60);
    check();
    const { pcm } = await store.readRange(ch, i / rate, stop / rate);
    check();
    if (qa.bad.length) throw uiError('exportReadError', { file: qa.bad[0].file, reason: qa.bad[0].reason });
    if (pcm.length !== stop - i) throw uiError('exportSampleMismatch');
    return pcm;
  }
  // Read, verify and decode every source once. What is kept of the sound is certain once the seconds after it are known, so
  // each reading begins with the last seconds of the one before. The parts wait in Blobs, outside the memory of the page:
  // a WAV header needs their exact sample count up front.
  /** @param {any} store @param {string} ch @param {number} samples @param {() => void} check @param {(p: number) => void} say @returns {Promise<{ intervals: number[][], parts: Blob[] }>} */
  async function transcriptionCopy(store, ch, samples, check, say) {
    const c = store.channels[ch], near = 2 * VDRStretch.REST * c.rate, parts = [];
    const plan = (/** @type {number} */ from, /** @type {number} */ to) =>
      VDRStretch.transcription({ rate: c.rate, from, samples: to, env: c.env, known: c.envKnown, gaps: c.qa.gaps });
    for (let at = 0, size = 44; at < samples;) {
      const pcm = await minute(store, ch, at, samples, check), read = at + pcm.length, stop = read < samples ? read - near : read;
      const inside = (/** @type {number} */ i) => Math.max(at, Math.min(stop, i)) - at;
      const part = new Blob(plan(Math.max(0, at - near), read).map(([a, b]) => pcm.subarray(inside(a), inside(b))));
      parts.push(part); size += part.size; at = stop;
      if (size >= 0xffffffff) throw uiError('exportWavLimit');
      say(Math.round(80 * at / samples));
      await VDRProject.yieldTask();
    }
    const intervals = plan(0, samples);
    if (!intervals.length) throw uiError('asrQuiet');
    if (intervals.length > 120000) throw uiError('asrShorter');
    return { intervals, parts };
  }
  /** Decodes the range of each channel to a WAV with its subtitles, alignment and manifest, and hands all of them to `deliver` at once.
   * spare: for the results package, which has subtitles of its own: a channel without sound there or with a damaged file is left out and handed over with its error; with none left it is an error as well. */
  async function audioEntries(channels, startUTC, endUTC, enhanced, deliver, { spare = false, compact = false } = {}) {
    // The button to cancel is there while anything is being exported, the video too.
    if (exportBusy || $('exportCancel').hidden === false) throw uiError('exportBusy');
    if (channels.some(ch => !S.cls.audio[ch]) || !Number.isFinite(startUTC) || !Number.isFinite(endUTC) || endUTC <= startUTC || startUTC < S.cover[0] - 1000 || endUTC > S.cover[1] + 1000) throw uiError('exportInvalidRange');
    if (enhanced && endUTC - startUTC > 120000) throw uiError('exportEnhancedLimit');
    // Several channels share one ZIP: say that it is too much before minutes of decoding.
    // A compact export can fit even when a continuous copy would not. ZIP assembly checks the actual sizes.
    if (!compact && channels.length > 1 && !fits(channels, startUTC, endUTC)) throw uiError('exportZipLimit');
    clearArchive(); exportBusy = true; au.pause();
    const history = exportHistory(), cancel = $('exportCancel');
    // Every channel has a store and a checksum of its own, so up to three are decoded side by side, with one decoder left for playing.
    const together = Math.max(1, Math.min(3, decoderLimit - 1)), running = new Set(), jobs = /** @type {Promise<any>[]} */ ([]);
    const said = channels.map(() => /** @type {any[]} */ ([]));
    let cancelled = false, front = 0, next = 0;
    const check = () => { if (cancelled) throw uiError('exportCancelled'); };
    const progress = (/** @type {any} */ params) => text('exportstatus', 'exportProgress', params);
    cancel.hidden = false;
    cancel.onclick = () => { cancelled = true; for (const job of running) job.wav?.close(); cancel.disabled = true; text('exportstatus', 'exportCancelling'); };
    const buttons = [$('exportRange'), $('exportWhole'), $('exportAsr'), $('exBundle'), $('packNow'), $('exportVideo')];
    buttons.forEach(b => { b.disabled = true; });
    try {
      // A long export may outlive a change to the displayed clock or the AIS selection.
      const offset = ofs(), basis = ofsBasis(), snapshots = compact ? [] : channels.map(ch => manifest(ch, startUTC, endUTC)), words = compact || spare ? [] : channels.map(ch => subtitles(ch, startUTC, endUTC)), entries = [], alignments = [], receipts = [], missing = [];
      /** The sound file of one channel with its alignment and manifest. */
      const decodeOne = async (/** @type {number} */ index) => {
        const ch = channels[index], job = { store: /** @type {any} */ (null), wav: /** @type {any} */ (null) };
        const say = (/** @type {number} */ percent) => { if (index === front) progress({ channel: ch, percent }); else said[index].push({ channel: ch, percent }); };
        running.add(job);
        try {
          const store = job.store = VDRStream.createStore({ audio: { [ch]: S.cls.audio[ch] }, W0: startUTC, W1: endUTC,
            // HLD-B decodes a whole 5-minute file at a time (about 13 MB at 22.05 kHz); keep one so each file is decoded once.
            // 4 counts RMS in 16-bit PCM (about −78 dBFS). Codec noise around digital zero
            // otherwise appears loud on a channel with a nearly silent background.
            decodeAudio: decodeChannel, straight: true, decoderLimit: Math.floor(decoderLimit / Math.min(together, channels.length)), collectEnvelopes: compact, minEnvelopeRms: compact ? 4 : 0,
            maxCacheBytes: Math.max(4 * 1024 * 1024, ...S.cls.audio[ch].filter((f) => f.codec === 'ogg' || f.codec === 'mp2' || f.codec === 'speex').map((f) => 2 * f.samples)) });
          const c = store.channels[ch];
          if (!c) throw uiError('exportNoAudio');
          const rate = c.rate, samples = Math.round((endUTC - startUTC) / 1000 * rate);
          say(0);
          const { intervals, parts } = compact ? await transcriptionCopy(store, ch, samples, check, say) : { intervals: [[0, samples]], parts: null };
          const total = intervals.reduce((n, [a, b]) => n + b - a, 0);
          let processing = /** @type {any} */ ({ kind: 'decoded_original', gain: 1 });
          const processingChunks = [];
          if (total * 2 + 44 >= 0xffffffff) throw uiError('exportWavLimit');
          const wav = job.wav = VDRProject.createWavBuilder({ background: total * 2 > 4 * 1024 * 1024 });
          wav.append(DSP.wavHeader(total, rate));
          let hashing, written = 0, percent = compact ? 80 : 0;
          while (parts ? parts.length : written < total) {
            let pcm = parts ? new Int16Array(await /** @type {Blob} */ (parts.shift()).arrayBuffer()) : await minute(store, ch, written, total, check);
            if (enhanced) {
              const clip = VDRMedia.clipPCM(pcm, rate, 0, pcm.length / rate, true);
              if (clip.pcm.length !== pcm.length) throw uiError('exportSampleMismatch');
              pcm = clip.pcm; processingChunks.push({ start: written, end: written + pcm.length, processing: clip.processing });
            }
            // Verify the preceding immutable part in parallel with just this
            // read. Do not queue a growing backlog of decoded minutes.
            if (hashing) { await hashing; check(); }
            hashing = wav.append(pcm);
            written += pcm.length;
            const current = compact ? 80 + Math.round(written / total * 20) : Math.round(written / total * 100);
            if (!compact || current !== percent) { say(current); percent = current; }
            await VDRProject.yieldTask();
          }
          check();
          if (hashing) { await hashing; check(); }
          const actual = store.exportCoverage(ch);
          if (!actual.covered_samples) throw uiError('exportNoAudio');
          // No missing source sample may be silently turned into padding in a transcription copy: what was not read is what its cuts left out as a gap.
          const absent = compact ? c.qa.gaps.reduce((n, [a, b]) => n + Math.round(b * rate) - Math.round(a * rate), 0) : total - actual.covered_samples;
          if (written !== total || actual.zero_filled_samples !== absent) throw uiError('exportSampleMismatch');
          if (enhanced) processing = VDRMedia.enhancedProcessing(rate, startUTC, total, processingChunks);
          const { blob, hash } = wav.finish(), suffix = enhanced ? tr('fileEnhanced') : '';
          const source = { kind: 'vdr-transcription-export', version: compact ? 2 : 1, recording_id: S.identity, ...VDRProject.contentBinding(S.contents), channel: ch,
            source_start_utc: new Date(Math.round(startUTC)).toISOString(), source_end_utc: new Date(Math.round(endUTC)).toISOString(),
            corrected_start_utc: new Date(Math.round(startUTC + offset * 1000)).toISOString(), display_tz_hours: tz() / 3600,
            time_correction: { offset_s: offset, basis } };
          if (compact) {
            // Only the WAV is for the transcriber. Keep the local timing file separate from any source manifest.
            const map = { ...source, audio_sha256: hash, time_map: { sample_rate: rate, output_samples: total, intervals } };
            const name = VDRSrt.compactName(map);
            const alignment = { ...map, audio_file: name,
              subtitle_zero: 'SRT 0 s is the first retained sample. Intervals are [start, end) samples from source_start_utc, in order.',
              note: 'Transcription copy only. Quiet audio and missing data were omitted. Check every line against the original recording.' };
            return { alignment, receipt: alignment, files: [{ name, data: blob }, { name: name.slice(0, -4) + tr('fileAlignment'), data: JSON.stringify(alignment) }] };
          }
          const base = clipName(ch, startUTC, endUTC, offset) + suffix;
          const alignment = { ...source, audio_file: base + '.wav', audio_sha256: hash,
            subtitle_zero: 'SRT 0 s = first sample of audio_file = source_start_utc; SRT times are not a clock', processing,
            note: 'Machine transcripts must be checked by ear, line by line. Nothing is uploaded by this tool. Zero-filled gaps are not evidence of silence.' };
          const receipt = { ...snapshots[index], window_utc: [alignment.source_start_utc, alignment.source_end_utc],
            sources: c.sources, decoder_records: c.decoder, gaps_s: actual.gaps, overlaps_s: actual.overlaps, rejected_files: c.qa.bad,
            covered_samples: actual.covered_samples, zero_filled_samples: actual.zero_filled_samples, verified_blocks: actual.verified_blocks,
            processing, output_wav_sha256: hash, decoded_samples: total, indexed_only: c.qa.indexedOnly, pending_records: c.qa.pending_records, cache_verification: store.stats() };
          return { alignment, receipt, files: [{ name: base + '.wav', data: blob }, ...(words[index] ? [{ name: base + '.srt', data: '\uFEFF' + words[index] }] : []), { name: base + tr('fileAlignment'), data: JSON.stringify(alignment, null, 2) }, { name: base + tr('fileManifest'), data: JSON.stringify(receipt, null, 2) }] };
        } finally {
          if (running.delete(job)) { job.wav?.close(); job.store?.destroy(); }
        }
      };
      const leftOut = (/** @type {any} */ e) => compact ? e.uiKey === 'asrQuiet' || e.uiKey === 'exportNoAudio' || e.i18nKey === 'core.stream.noAudio'
        : spare && (e.uiKey === 'exportNoAudio' || e.uiKey === 'exportReadError');
      /** Begins the next channel, and another one when it is done. An error is told below, in its turn; after one that ends the export nothing more begins. */
      const begin = () => {
        if (cancelled || next === channels.length) return;
        const job = jobs[next] = decodeOne(next); next++;
        job.then(begin, e => { if (leftOut(e)) begin(); });
      };
      for (let i = 0; i < together; i++) begin();
      // What is shown, handed over and failing comes in the order of the channels, as if they were decoded one after the other.
      for (const [index, ch] of channels.entries()) try {
        front = index; said[index].forEach(progress); check();
        const { files, alignment, receipt } = await jobs[index];
        entries.push(...files); alignments.push(alignment); receipts.push(receipt);
      } catch (e) {
        if (channels.length > 1) e.exportChannel = ch;
        if (!leftOut(e)) throw e;
        missing.push({ channel: ch, error: e });
      }
      if (!entries.length) throw missing[0].error;
      text('exportstatus', 'exportPacking');
      // Give the browser a chance to dispatch a pending cancel click before
      // a synchronous ZIP assembly hands the file to the download manager.
      await deliver(entries, async () => {
        await VDRProject.yieldTask();
        check();
      }, receipts, missing);
      // Importing another case during packaging must not append to its history.
      if (history === exportHistory()) {
        const prior = compact ? history.filter(r => !alignments.some(a => a.audio_file === r?.audio_file)) : history;
        setExportHistory([...prior, ...alignments].slice(-100)); saveExtra();
      }
      if (compact) {
        const seconds = alignments.reduce((sum, a) => sum + a.time_map.output_samples / a.time_map.sample_rate, 0);
        text('exportstatus', missing.length ? 'asrSkipped' : 'asrReady', {
          time: VDRViewUtil.duration(seconds, tr), channels: missing.map(m => m.channel).join(', ') });
      } else text('exportstatus', 'exportReady');
    } finally {
      next = channels.length; // after a failure or a cancel nothing begins, and what still runs is stopped
      for (const { wav, store } of running) { wav?.close(); store?.destroy(); }
      running.clear(); exportBusy = false;
      cancel.hidden = true; cancel.disabled = false; cancel.onclick = null;
      buttons.forEach(b => { b.disabled = false; });
    }
  }
  async function bundleEntries(channels, deliver) { return downloadAudio(channels, W0, W1, { deliver }); }
  async function downloadAudio(channels, start, end, { enhanced = false, deliver = null, compact = false } = {}) {
    if (exportBusy) throw uiError('exportBusy');
    const offset = ofs(); // as in the names of the sound files inside
    let name = '';
    try {
      await audioEntries(channels, start, end, enhanced, deliver || (async (entries, check, receipts) => {
        const zip = await VDRProject.zipEntries(entries);
        if (!compact) name = clipName(channels.join('-'), start, end, offset) + tr('fileAudioZip');
        else if (receipts.length === 1) name = receipts[0].audio_file.replace(/\.wav$/, '.zip');
        else {
          const tracks = receipts.map(r => r.channel).join('-');
          const hash = await VDRProject.sha256(new TextEncoder().encode(receipts.map(r => r.audio_file).join('\n')));
          name = 'VDR-ASR_' + tracks + '_' + hash.slice(0, 16) + '.zip';
        }
        await check();
        downloadArchive(name, zip);
      }), { spare: !!deliver, compact });
      return name;
    } catch (e) {
      if (e.uiKey === 'exportCancelled') text('exportstatus', 'exportCancelled');
      else html('exportstatus', () => esc(tr('exportFailed', { message: (e.exportChannel ? e.exportChannel + ' · ' : '') + errorText(e) })));
      throw e;
    }
  }
  // Nothing ticked, or a time that cannot be read, is told where the other messages of an export are.
  const picked = (times, compact = false) => {
    let channels, part;
    try { channels = range.channels(); part = times(); }
    catch (e) { html('exportstatus', () => esc(tr('exportFailed', { message: errorText(e) }))); return undefined; }
    if (compact) part = part.map(Math.round); // the JSON origin and the decoded window must be identical
    return downloadAudio(channels, part[0], part[1], { compact }).then(name => downloaded(name, compact ? 'appui.asrDownloaded' : undefined), () => {});
  };
  $('exportRange').onclick = () => picked(range.times);
  $('exportAsr').onclick = () => picked(range.times, true);
  $('exportWhole').onclick = () => picked(() => S.cover);
  async function exportClip(ch, start, end, enhanced) {
    return downloadAudio([ch], W0 + Math.max(0, start) * 1000, W0 + Math.min(DUR, end) * 1000, { enhanced });
  }
  return { downloadArchive, bundleEntries, bundleFits: channels => fits(channels, W0, W1), exportClip };
}
return { create };
})();
