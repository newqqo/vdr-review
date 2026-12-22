# VDR acceptance / 實檔與公司電腦驗收

This is a blank acceptance checklist, **not a completed acceptance report**.
已實作格式、合成測試及機型／實機通過是三件不同的事。不得用這張空表宣稱驗收。
Do not put completed real-case records, filenames or transcript excerpts in Git.

What each decoder and format has been compared with, and the numbers from the latest re-run, are in the [validation report](VALIDATION.md) (Traditional Chinese, with an English summary).

## Transcript review and handoff (1.8.0)

- [ ] On a single channel, include a typed cue, an imported cue, an unclear cue, a timing flag, a readback flag and an out-of-window cue. Use Next to confirm with a conflicting filter. Check pause, focus, wrap and in-window totals. Confirm that neither cue text nor marks change, and that the button is gone once nothing is left. Repeat with a second channel and during IME composition.
- [ ] Cross midnight with a nonzero correction. Compare the displayed date, zone and both UTC values with a separate calculation. Check all 12 CSV columns. Captions and recording-anchored notes move with correction. Instrument events and fixed observations keep their timestamps and blank recording fields.
- [ ] Hide notes and paginate over 500 events. Only the screen export should respect the filter. Compare the bundled event table with all categories, including the last row. Find unresolved note lines in the case JSON. Verify the warning for excluded cues and confirm that a crossing cue retains full text.
- [ ] Open Handover check in each language. Compare per-channel gaps, pending decode counts, rejected files, cues to confirm, unclear cues and the selected audio channel. Print the standalone sheet offline at A4 landscape. Inspect long text, overlapping speech, speaker labels, repeated page headings and escaped markup.
- [ ] Verify the ZIP contains exactly ten unique files. Hash the nine payloads independently against a separately retained SHA256SUMS.txt. Compare WAV hash and zero-filled samples in the enclosed sheet with the manifest. Mutate a copy of one payload and confirm a mismatch. Check that cancellation or a failed download can be recovered without changing the source.

## VDR clock check against GPS sentences (1.10.0)

- [ ] On an export with an independent time reference (for example a VTS recording of the same call), compare the stream list's VDR time − sentence UTC median with the offset found from that reference. Record how far apart they are; the sentence value includes sensor output and transmission delay.
- [ ] On an export where the VDR clock is known to have been reset, check that the jump list names that time and size, and that no jump is listed on a steady clock. Check that a contradiction between two sentence types of one source is named as such, not as a VDR clock error.
- [ ] Confirm that the reference line in Recording time calibration never changes the offset by itself, and that the manifest's `clock_check` matches the stream list.
- [ ] On a FURUNO per-stream export whose GPS reports a rolled-over date (one real export has a ZDA dated exactly 1024 weeks early), check that the stream list names the rollover, shows the difference after removing it, and does not call it a contradiction; compare with the vendor player's displayed date.
- [ ] On FURUNO per-stream exports, compare the stream list's serial channel names (converted from tags 65-72 and 1-8) with the vendor player's or the VDR's own channel list.
- [ ] On the Danelec DM100 export (VDR time in whole seconds, 8-9 s ahead of RMC), check the clock offset and its drift against the vendor player or another time reference.
- [ ] On a Danelec `.vee` download file, compare the screen times and audio placement with the vendor player. Check VDR time against ZDA and any listed corrections against the vendor's event log.
- [ ] For LongTerm, compare serial and network sentence counts, wind input, diagnostic entries, and the chart lists for each radar and ECDIS source. Check input settings against the installation records.
- [ ] On the export with one folder per minute (VDR time 5 s behind RMC), check whether the vendor player shows folder times as UTC or local time, and compare a sound event's time with it.
- [ ] Where an export carries DBK or DBS, compare the conning depth below the keel and below the surface with the vendor player.

## Model and format matrix

| Model | Current format evidence | MIC + VHF | Minute boundary / midnight | Independent clock / vendor playback | 8 GB end-to-end |
| --- | --- | --- | --- | --- | --- |
| JCY-1800 | Observed the same G.726 layout and offset-timed log as JCY-1850 on one export, and on three more JCY-1800/1850 exports (models not told apart); 15 minutes of three microphone channels equal the vendor converter's WAV files sample for sample, except the last 32 bytes of each minute file, which that converter does not read; `Visual/` radar PNG files (no image time, placed by stored time; the stored year is byte 12 = year − 1900, checked on 3,698 screens over three years) and the microphone, VHF, NMEA-input and NSK tables of `Init/SysInfo.dat` read (input flag `3` seen on a live GPS input, a `?????` sentence slot seen as any sentence); `Event/event###.evt` 16-byte records recognized but not interpreted (no public code table); channel grouping A1–A3 = MIC 1–3/4–6/7–9 and C1 = VHF 1–3 per the JRC JCY-1800/1850 Installation Guide (7ZPJD0387C, 12.5); not a full model pass | Pending | Pending | Pending | Pending |
| JCY-1850 | Observed G.726 layout and decoder comparisons; not a full model pass | Pending | Pending | Pending | Pending |
| JCY-1900 | Observed `Internal_Storage` AAC-LC audio (each record repeats the previous record's last 128 ms of frames) and time-stamped `L_` log layout on one export; `visual/` screens and `init/vdrinfo.dat` settings read on two exports; on one export the ship-state strip (position, heading, water speed, rudder, telegraph, engine speed, wind, depth), the AIS target list (heading, SOG, COG equal; bearing within 0.2°, range within 0.5 % because the vendor uses Mercator sailing) and the alert and telegraph-change times matched JCY-1900 VDR Playback 1.00.0008 at five moments, its values lagging the raw sentences by about 1 s; the log reader matched the vendor converter's text export line for line (5,625 sentences in 4 minutes); 4 minutes of audio matched the vendor converter's WAVs with no offset after treating the AAC decoder's first frame as codec delay (VHF identical, microphones identical below 4 kHz, noise-filled bands above differ by design); `event/event###.evt` read on one export, its undocumented codes matched by time to the VDR's own alert sentences (to 0.03 s), screen gaps and the 12-hourly microphone self-test, then by meaning to the alert and information lists of the JCY-1900 Instruction Manual (7ZPNA4384K, 6.3.2-6.3.3); shutdown and start records inferred from 43 shutdowns each followed only by the next start-up burst (about 2 min later, matching the manual's boot time); the 8 `test/` data-check files (OP) decoded against the manual's DATA CHECK screen (4.6), all items Good, media hours read; the A/C channel pairing follows the CYC-826 playback software manual (8.4); not a full model pass | Pending | Pending | Pending | Pending |
| JCY-1950 | AAC-LC route exists; JRC's operation guide (7ZPNA4478B) covers it as the S-VDR version of JCY-1900, but no export has been observed, so its layout must still be checked | Pending | Pending | Pending | Pending |
| FURUNO VR-7000 / 7000S | The reader handles block extracts with Track data. The 64-byte check structure and the companion utility's 48-byte structure have separate validation rules. Independently confirm the extraction method, firmware, member coverage and playback clock before accepting another source. | Pending | Pending | Pending | Pending |
| FURUNO per-stream export (older model) | Read on six exports from four sources, one a partial copy: one file per content item and 15-second block; `configure` Codec 1 / 16bit read as 16-bit little-endian mono PCM (15625 Hz observed), `M1/M2` inputs mixed into one file; every `VdrCheckList.dat` and `VdrCheckFile.dat` entry matched the MD5 of the file as read in Windows text mode (stops at 0x1A, CRLF as LF), so binary files are covered only up to their first 0x1A; radar files are a receive time plus a PNG (no image time); per-run layout by sample count stayed within 0.6 s of the block times; the alarm log's fields were inferred from its lines; not compared with a vendor player; not a full model pass | Pending | Pending | Pending | Pending |
| HLD-B (Highlander HLD-B2 VDR / HLD-S2 S-VDR) | Read on three exports (one with 57 hour folders): hour folders `YYYYMMDDhh`, per 5 minutes four whole mono Ogg Vorbis files (22.05 kHz, about 300 s; Audio 1–4 = mixer outputs per the vendor playback manual), NMEA text `mm:ss.ss;S<port>;sentence` (VDR clock, within 0.5 s of ZDA), `.hlv` screens (H.264 with profile_idc 144, the old High 4:4:4 profile removed from the standard, 1280x1024, 15–20 pictures per 5-minute file, one slice per picture, each picture's time stored in the file; neither browsers nor FFmpeg decode it, and JM 10 and later follow the revised 4:4:4 text, while JM 9.2 decodes every file; the tool's own decoder written from the 2003/2004 text matched JM 9.2 byte for byte on the sampled files, and every `.hlv` matched its digest MD5), `.ini` settings (only `[Audio]` line names and `[Serials]` names read) and an md5sum `digest.txt` per folder; every file matched its MD5 except one audio file that was 0 bytes on the copy (left out and listed); sound-card drift 14–114 ppm, so files are laid end to end per run and centered on their named seconds (max 0.96 s); browser decode length equalled the last granule on every probed file; not compared with a vendor player | Pending | Pending | Pending | Pending |
| Per-file export named `yymmdd,hhmmss,kind,sequence` (Danelec DM100 naming) | Read on one export with MPEG audio (24 five-minute periods, 5 channels): `<yyyymmdd>/<hh>/<kind>/` folders; `A1`-`A5` `.spx` files are whole MPEG-2 Layer II frames (16 kHz mono, 32 kbit/s, no CRC; 4168 or 4164 frames) plus 4 trailing bytes; no file repeats the previous file's last frames and joins decoded after the previous file's last frame are as smooth as the inside of a file (median ratio 0.99 on 30 joins), so each channel is one continuous stream cut into files; laid end to end per channel the files stay within 0.1 s of their named seconds over 2 hours; the built-in decoder matched FFmpeg's mp2float to 2.3e-6 of full scale with equal sample counts on three real files; `DD` `.dat` NMEA blocks (`Recv Data!` plus binary bytes, `Time : yyyy-mm-dd hh:mm:ss.mmm` VDR time about every 0.1 s, then `CH##:sentence`; the time ran 0.9 s behind RMC UTC), `CH##` = the settings file's serial `com`; `R1`/`R2` `.zip` screens are one gzip member (CRC-32 and size correct) holding a 1680x1050 16-bit BMP, followed by 4 unknown bytes and the capture's milliseconds (0-999; name second plus these gives a 14.6 s spacing to a few ms on 872 files), shown by capture time; `CF` `.xml` settings (only standard serial names and equipment and audio input type and position read). A second export with the same naming (Danelec DM100, 83 periods) has raw Speex wideband audio: every frame one byte-aligned packet, narrowband submode 5 plus wideband submode 2 (412 bits) padded with libspeex's terminator bits to 52 bytes, 20 ms; files of about 15000 frames with no repeated frames at joins (one continuous stream per channel); channel A4 is 0 bytes in every period and is listed, not used; the built-in decoder (port of the libspeex 1.2.1 float decoder) gave FFmpeg's sample counts on real files and, with only the low-band output high-pass filter switched to FFmpeg's choice, a correlation of 1.000 with FFmpeg's output (with FFmpeg's ten known departures switched in, synthetic frames match FFmpeg to one step); NMEA in `Data` (`TIME:yyyy-mm-dd hh:mm:ss UTC` whole seconds, `COM##:sentence`, COM = the settings' DAU serial `com`); settings under `CheckList/DAU` and `CheckList/Audio` (channel numbers shown as written); not compared with a vendor player | Pending | Pending | Pending | Pending |
| Danelec download file (`.vee`) | Read on three download files (181, 722 and 721 periods; 6 channels on the two longer files): one file of 15-second periods, each with a 1028-byte header holding the VDR system time to the microsecond in its first 48 bytes; audio sections of records holding 9 MPEG-2 Layer III frames per channel (16 kHz mono, 24 kbit/s, 108-byte frames) and the record's 0.1 s within the period; NMEA sections of `[port][length][0.1 s]` records whose sentences continue across periods; screen records with a 32-byte header holding the 0.1 s and the source number, either a bare PNG (1360x1024 and 1024x768; two and three sources on the two longer files) or a VDRI tag in JSON naming the source (`ECDIS.n`, `Xband.n`, `Sband.n`), location, standby and a screen time, followed by a PNG or a JPEG (every ECDIS screen, and every screen of the shortest file); tagged text records with the charts in use, about every 10 minutes and on each change; three unread blocks per period and a file head or tail outside the periods; every byte is counted as read, known but unread, padding, outside the periods or in no known section (none on the three files; the same count with the tagged screens left unread flags about 42-64% of each file); marker bytes also occur inside image and audio data, so only candidates whose fixed header fields are right and that parse to the end are used (no damaged section on any file); each channel laid end to end and centered on the period times (max 0.25 s); VDR time about 0.4 s behind ZDA UTC with one VDR clock correction listed on one file; the built-in Layer III decoder (port of minimp3) matched FFmpeg's mp3float to one 16-bit step on synthetic streams, and decoding each period after the previous period's last 5 frames reproduces the continuous decode; not compared with a vendor player | Pending | Pending | Pending | Pending |
| Export with one folder per minute (`yyyy-mm-dd-hh-mm`, G.722.1 `.itu`; make unknown) | Read on one export (241 minutes, channels 1, 2 and 4): `N.itu` is a RIFF WAVE (format tag 0x7221, 16 kHz mono, 32 kbit/s, block align 86) of 6-byte block headers plus 80-byte G.722.1 frames with the 16-bit words low byte first, 3000 frames per file (channel 4 has 59-second files about every 20 minutes, which start a new run); 87 files are counting numbers from the first byte (no RIFF header), listed and not used; each file decoded on its own (output cut to 14 bits, frames failing the bit-stream checks decoded from their bits) with the decoder written from the Recommendation text: equal to all 24 vendor `.wav` copies of the same minutes sample for sample, and over all 636 files equal sample for sample to a local port of the ITU-T reference decoder, with the same 13 frames failing the checks; `mNN.txt` is serial port NN, each line prefixed with the VDR time to the second (exactly 5 s behind RMC UTC); `sys.ini` read only for `[comN]` and `[micN]`; not compared with a vendor player | Pending | Pending | Pending | Pending |

Record locally for each run: tool source/build SHA, browser/OS version, physical
RAM, export method, model/firmware when known, record/container format, channel
sample rates, source identity, actual coverage, vendor-player version and result.
Unknown stays unknown. A model name alone cannot select or validate a decoder.

## Synthetic regression checks

Use a separate, empty temporary directory for each test run. Build the standalone HTML first. The portable test suite needs Python, Node and FFmpeg. The browser scripts additionally need Playwright and a local Chrome installation. CI runs the offline handoff test and loads the downloadable sample on the built file. The handoff test uses a virtual project handle, so native picker permissions require a separate manual check.

```sh
python -m pip install playwright==1.61.0
python scripts/vdr_review/verify_integrity.py --html output/VDR核聽工具.html
python scripts/vdr_review/verify_sample.py --html output/VDR核聽工具.html
python scripts/vdr_review/verify_furuno.py
python scripts/vdr_review/verify_hldb.py
python scripts/vdr_review/verify_dm100.py
python scripts/vdr_review/verify_vee.py
python scripts/vdr_review/verify_itu.py
python scripts/vdr_review/smoke_browser.py
python scripts/vdr_review/verify_i18n.py
python scripts/vdr_review/verify_multitrack.py
python scripts/vdr_review/verify_workbench.py
python scripts/vdr_review/verify_workbench.py --layout-only
python scripts/vdr_review/verify_workbench.py --cue-click-only
python scripts/vdr_review/verify_layout.py
python scripts/vdr_review/verify_update.py
python scripts/vdr_review/verify_longform.py --fractional-offset --whole-export
```

- [ ] At laptop and desktop sizes, resize with the mouse and the keyboard. Give Waves an area of its own, open Events and scroll the event table. Swap, split and remove areas, lock the sizes, and export and import a layout file. Check that tracks, radar, playback and the typing area stay in place. Reopen and reset the layout, then verify case bytes with a fixed clock.
- [ ] Delete the source of a readback, save, and reopen in a new browser context. Check the review flag, text, speaker and source references. Test both an old inline SRT descriptor and the shared descriptor table. A failed save must leave the previous file intact and the current case marked dirty.
- [ ] Import a project after a time-zone change. Verify that a source-anchored note beyond hour 12 follows clock correction, while a fully dated external observation stays fixed. Check unresolved time-only notes spanning more than one day.
- [ ] Inspect the ship strip and CSV immediately before and after each synthetic sensor sample. Confirm source times cannot exceed the query time. Repeat after changing the correction. Compare event group counts and the final page with the filtered CSV.
- [ ] Switch between image and receive time. Seek before the first image and trigger a decode error while enlarged. Neither view may retain an obsolete frame. Verify the exported image times, selection rule and source hashes.
- [ ] Compare AAC cuts against the same samples from a complete unenhanced decode. Check positive and negative stamp rounding, duplicate frames, and the end of the shorter channel. Require exact equality at sample-aligned boundaries. Reject an entirely uncovered cut.
- [ ] After a successful export, simulate a changed or unreadable FURUNO block, including the previous block used for stitching. Require export failure even with a warm cache. Compare actual coverage, padding, decoder receipts, and verified blocks. Test both checklist variants with missing, duplicate and corrupted entries.
- [ ] Exercise same-second digital changes, a mid-recording label change, unreadable serial lines, AIS source selection, and an antimeridian crossing. Check that changing the source updates the candidate list.
- [ ] For a ZIP of at least 64 MiB, confirm that a local retry link is available after packaging. Verify the saved WAV bytes and SHA-256, then close the link and confirm that its Blob URL is removed. If the browser canceled the first automatic download, record that the retry was used.
- [ ] Hold ZIP assembly open, cancel and simulate a packaging error. Check that each stops the download, releases the controls and leaves export history unchanged. Verify a fresh export succeeds afterward.
- [ ] Check the 4-hour WAV against both JSON manifests and the ZIP CRC. The export decoder cache must stay within 4 MiB. Record total browser memory separately.
- [ ] Switch cases while a staged write is pending. Verify that the old write aborts before close. If close has already begun, inspect the resulting file. When two import previews resolve out of order, the latest choice must win.
- [ ] Cross midnight with clock correction. Check date-required jumps, off-window timestamps, event filters and the last page. Verify that a collapsed radar decodes no new images and an expanded one shows the current time.
- [ ] Interleave over 2,000 reports from one engine with a quiet second engine. Verify that its last report remains visible with its own age. Check the order and answer timestamps independently in the CSV.
- [ ] Confirm the packaged HTML is byte-identical to the tested build. Archive the SHA-256, version and source commit outside the public repository. Record synthetic results separately from model acceptance.

## Minimum real-source checks

- [ ] Preserve originals and source hashes; do not alter/re-encode evidence to pass.
- [ ] Check both MIC and VHF at the beginning, middle and end of the source.
- [ ] Listen across adjacent minute boundaries; record gaps/overlaps separately.
- [ ] Check cross-midnight ordering and complete dates, not only time-of-day.
- [ ] Compare the same identifiable event across channels and the vendor player.
- [ ] At the same moments, compare the ship-state strip (heading, speeds, rudder, telegraph,
      active alerts) and the event-sequence times with the vendor player.
- [ ] Verify the independent clock basis; document offset and uncertainty.
- [ ] Test the actual export layout; mark unsupported layouts as unsupported.

## Company 8 GB end-to-end run

Use the actual colleague's 8 GB workstation and ordinary company policy/account.
Do not reduce a 4-hour source to a short source and call that a 4-hour pass.

1. Load a 4-hour source and retain the coverage/indexing receipt.
2. Seek beginning/middle/end, cross minute/midnight boundaries and switch all
   relevant tracks while playing; verify time and waveform synchronization.
3. Export an ordinary WAV segment, import its SRT with the corresponding time
   alignment file, edit, split, merge, delete and undo without losing text.
4. Merge another progress JSON while keeping current front/mid/later content.
5. Save to the actual case file. Close the browser, reopen the tool and original
   source, reopen that JSON and check text, speakers, times and marks.
6. Export the investigation bundle. Verify WAV duration/sample count, source and
   output SHA values, SRT alignment and full case JSON.
7. Separately check a 90/120-second enhanced clip with different audio levels on
   either side of the 60-second boundary; inspect all processing segments.

Observe the total browser processes' memory, not just JavaScript heap or one
32 MiB decoded-record cache. Record peak memory, swap pressure, responsiveness,
source length/channels and any crash. The 32 MiB cache is **not** a browser RAM cap.
Actual continuous 4-hour listening, if required, is a separate duration test;
short seeks across a 4-hour timeline are not continuous 4-hour playback.

Record failures before retesting. A failed/canceled save, permission restriction,
missing interval or unsupported AAC decoder must remain visible in the result.
Approval must name the tested model/layout/device/browser combination; do not
extend one passing combination to all four models or all company computers.
