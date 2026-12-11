# VDR acceptance / 實檔與公司電腦驗收

This is a blank acceptance checklist, **not a completed acceptance report**.
已實作格式、合成測試及機型／實機通過是三件不同的事。不得用這張空表宣稱驗收。
Do not put completed real-case records, filenames or transcript excerpts in Git.

## Model and format matrix

| Model | Current format evidence | MIC + VHF | Minute boundary / midnight | Independent clock / vendor playback | 8 GB end-to-end |
| --- | --- | --- | --- | --- | --- |
| JCY-1800 | Observed the same G.726 layout and offset-timed log as JCY-1850 on one export; one minute per channel decoded identically to FFmpeg; `Visual/` radar PNG files (no image time, placed by stored time) and the microphone, VHF, NMEA-input and NSK tables of `Init/SysInfo.dat` read on the same export; channel grouping A1–A3 = MIC 1–3/4–6/7–9 and C1 = VHF 1–3 per the JRC JCY-1800/1850 Installation Guide (7ZPJD0387C, 12.5); not a full model pass | Pending | Pending | Pending | Pending |
| JCY-1850 | Observed G.726 layout and decoder comparisons; not a full model pass | Pending | Pending | Pending | Pending |
| JCY-1900 | Observed `Internal_Storage` AAC-LC audio (each record repeats the previous record's last 128 ms of frames) and time-stamped `L_` log layout on one export; `visual/` screens and `init/vdrinfo.dat` settings read on two exports; on one export the ship-state strip (position, heading, water speed, rudder, telegraph, engine speed, wind, depth), the AIS target list (heading, SOG, COG equal; bearing within 0.2°, range within 0.5 % because the vendor uses Mercator sailing) and the alert and telegraph-change times matched JCY-1900 VDR Playback 1.00.0008 at five moments, its values lagging the raw sentences by about 1 s; the log reader matched the vendor converter's text export line for line (5,625 sentences in 4 minutes); 4 minutes of audio matched the vendor converter's WAVs with no offset after treating the AAC decoder's first frame as codec delay (VHF identical, microphones identical below 4 kHz, noise-filled bands above differ by design); `event/event###.evt` read on one export, its undocumented codes matched by time to the VDR's own alert sentences (to 0.03 s), screen gaps and the 12-hourly microphone self-test, then by meaning to the alert and information lists of the JCY-1900 Instruction Manual (7ZPNA4384K, 6.3.2-6.3.3); shutdown and start records inferred from 43 shutdowns each followed only by the next start-up burst (about 2 min later, matching the manual's boot time); the 8 `test/` data-check files (OP) decoded against the manual's DATA CHECK screen (4.6), all items Good, media hours read; the A/C channel pairing follows the CYC-826 playback software manual (8.4); not a full model pass | Pending | Pending | Pending | Pending |
| JCY-1950 | AAC-LC route exists; JRC's operation guide (7ZPNA4478B) covers it as the S-VDR version of JCY-1900, but no export has been observed, so its layout must still be checked | Pending | Pending | Pending | Pending |

Record locally for each run: tool source/build SHA, browser/OS version, physical
RAM, export method, model/firmware when known, record/container format, channel
sample rates, source identity, actual coverage, vendor-player version and result.
Unknown stays unknown. A model name alone cannot select or validate a decoder.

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
   source, reopen that JSON and check text, speakers, times and reviewed status.
6. Export the investigation bundle. Verify WAV duration/sample count, source and
   output SHA values, SRT alignment and full case JSON.
7. Separately check a 90/120-second enhanced clip with different audio levels on
   either side of the 60-second boundary; inspect all processing segments.

Observe the total browser processes' memory, not just JavaScript heap or one
32 MiB decoded-record cache. Record peak memory, swap pressure, responsiveness,
source length/channels and any crash. The 32 MiB cache is **not** a browser RAM cap.
Actual continuous 4-hour listening, if required, is a separate duration test;
short seeks across a 4-hour timeline are not continuous 4-hour playback.

Record failures before retesting. A failed/cancelled save, permission restriction,
missing interval or unsupported AAC decoder must remain visible in the result.
Approval must name the tested model/layout/device/browser combination; do not
extend one passing combination to all four models or all company computers.
