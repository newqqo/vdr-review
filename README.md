# VDR Audio Review

English · [繁體中文](README.zh-TW.md)

Review the recording of a ship's Voyage Data Recorder (VDR) in Chrome or Edge: listen to every channel on one timeline, see the ship's track, AIS targets and radar/ECDIS screens at the same moment, and type the transcript as you listen. It is one HTML file that works offline, with nothing to install.

**Recordings and case files stay on your computer. Nothing is uploaded.**

**[Open it online](https://newqqo.github.io/vdr-review/)** · **[Download the offline version](https://github.com/newqqo/vdr-review/releases/latest/download/vdr-review.html)** · [Does it open my recording?](#supported-vdr-data) · [Quick guide](https://newqqo.github.io/vdr-review/manual.en.html#quick) · [Full manual](https://newqqo.github.io/vdr-review/manual.en.html)

**First time? Transcribe seven lines of English bridge dialogue.** See how to use a second monitor, save three lines, resume the next day on the same or a different computer and export the finished transcript. The voices are AI-generated.

- [English video (MP4)](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-first-case.en.mp4) · [English practice kit (ZIP)](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-practice-kit.en.zip)
- [Mandarin video with a Traditional Chinese interface (MP4)](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-first-case.zh-TW.mp4) · [Traditional Chinese practice kit (ZIP)](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-practice-kit.zh-TW.zip)

Each kit includes the video, the tool (v1.68.1) and the recording. Extract the ZIP and open `START.html` in Chrome or Edge.

![The tool with the synthetic sample open: the own ship and another vessel on the map, a radar and an ECDIS screen, the waveforms of two channels and the transcript editor](docs/vdr-review.png)

*The tool showing the separate two-minute sample. The ships, tracks and screens are synthetic.*

## Features

- **[Listen](scripts/vdr_review/GUIDE.en.md#playback-and-timeline)**: switch channels at the same moment, or hear several together, each in the left or right ear. Skip silence, stop after each stretch of speech, or repeat a passage until you can make it out. "Enhanced sound" lowers steady engine and wind noise and lifts quiet speech.
- **See the ship and the traffic**: own ship and AIS targets on the [map](scripts/vdr_review/GUIDE.en.md#map-and-ais) and the [radar/ECDIS screens](scripts/vdr_review/GUIDE.en.md#radar-and-ecdis-screens) at the playback position, with heading, speed, rudder angle, telegraph, RPM, wind, depth and active alerts. The [AIS target list](scripts/vdr_review/GUIDE.en.md#ais-targets) gives range, bearing, CPA and TCPA, and when each vessel was closest.
- **Find the moment**: [transcript lines, telegraph changes, alarms and switches](scripts/vdr_review/GUIDE.en.md#events) in one list in time order, or one row for each alarm with how often it came up, how long it lasted and how long until it was acknowledged; lost position fixes and estimated positions are marked; standard alert numbers and the event logs of JRC recorders come with their meaning; [curves](scripts/vdr_review/GUIDE.en.md#speed--heading) for the whole period, and a [search](scripts/vdr_review/GUIDE.en.md#conning) for astern orders, large rudder angles and sudden losses of speed.
- **[Transcribe](scripts/vdr_review/GUIDE.en.md#transcript)**: each line takes its times from the speech you have just heard and, with several channels on, goes to the one somebody spoke on. Mark speakers, readbacks, overlapping and unclear speech. To [prepare a draft transcript](scripts/vdr_review/GUIDE.en.md#starting-from-a-transcription-tool), export "Transcription WAV (ZIP)" to skip long silences. Press Ctrl+S after the download and keep each WAV with its time-alignment JSON to match the subtitles to the original recording. If the tool also gives a TXT with [speaker numbers](scripts/vdr_review/GUIDE.en.md#speaker-numbers), all lines of one speaker can be named at once.
- **[Check the clock](scripts/vdr_review/GUIDE.en.md#time-correction)**: check the VDR clock against the time broadcast by AIS base stations, a source outside the ship, and against the GPS sentences; clock jumps and GPS week rollovers are listed. You enter the correction; the tool never shifts time by itself.
- **[Hand over](scripts/vdr_review/GUIDE.en.md#handover-and-export)**: one JSON case file, which a colleague can merge into theirs; a results package with the audio of each channel, transcript, events and a SHA-256 list; any stretch of time on the channels you tick, as WAV with subtitles; the transcript and the event list as tables for Word or Excel; ship data and raw NMEA sentences as CSV; screens, curves and the map as PNG; up to 10 minutes as an MP4 video.
- **[Arrange the screen](scripts/vdr_review/GUIDE.en.md#layout-and-keyboard).** Choose a layout for transcribing, radar screens, conning or an overview, or make your own. For two monitors, choose "Layout" → "[Second window](scripts/vdr_review/GUIDE.en.md#second-window)". The transcript stays in the main window.
- **Languages**: English, Traditional Chinese, Japanese and Simplified Chinese. The names of exported files follow the interface language; your transcript is never translated.

## Supported VDR data

| Recorder or export | Folder to choose | Audio | Screens |
| --- | --- | --- | --- |
| JRC JCY-1800/1850 | The raw folder that contains `Audio` and `Log` | G.726 | Radar |
| JRC JCY-1900 | The raw folder that contains `Internal_Storage` | AAC-LC | Radar/ECDIS |
| FURUNO VR-7000/7000S | The folder Live Player extracted in Furuno Format, with `block.*` and `Track.txt` | Ogg Vorbis | Radar/ECDIS |
| FURUNO older models, such as the VR-3000 series (per-stream export) | The folder with `audio0.*`, `serial.*` and `Track.txt` | 16-bit PCM | Radar |
| Highlander HLD-B2 and HLD-S2 (HLD-B export, one folder per hour) | The level that holds the hourly folders (10 digits: year, month, day, hour) | Ogg Vorbis | H.264 video |
| NSR NVR-9000 and others that name files `yymmdd,hhmmss,kind,sequence` | The whole export, with the date folders and the settings folder | MPEG-2 Layer II or Speex | Screenshots |
| Danelec download file (`.vee`), also from the Sperry Marine VoyageMaster IV | The folder with the `.vee` file, or drop the file on its own | MPEG Layer III | Radar/ECDIS |
| Exports with one folder per minute (make unknown) | The level that holds the minute folders (year-month-day-hour-minute) and `sys.ini` | G.722.1 (`.itu`) | — |

- Any folder above it also works. If it holds several recordings, the tool lists them and you pick one.
- Extract archives first, and copy discs and USB sticks to the computer's drive.
- You can add AIS tracks from GateHouse (CSV or ZIP) and chart layers (SHP in a ZIP, WGS84 latitude/longitude); see [Adding other data](scripts/vdr_review/GUIDE.en.md#adding-other-data).
- Without a VDR recording, GateHouse files alone can be opened to play the tracks of the ships; see [AIS files without a recording](scripts/vdr_review/GUIDE.en.md#ais-files-without-a-recording).
- How each format is read is in the [format notes](scripts/vdr_review/FORMATS.en.md). How far each one has been checked is under [Limitations](#limitations).
- If your recorder is not listed, describe its export in an issue; see [Feedback](#feedback).

## Getting started

You need Chrome or Edge.

- **Online**: open <https://newqqo.github.io/vdr-review/>.
- **Offline**: from [Releases](https://github.com/newqqo/vdr-review/releases/latest), download `vdr-review.html`, or `vdr-review-colleague.zip` to pass on: the same file with `README.txt`, short instructions in four languages. Extract the ZIP first.
- **To try the controls**, download the [two-minute synthetic sample](https://github.com/newqqo/vdr-review/releases/latest/download/vdr-review-sample.zip). Extract it and choose `SYNTHETIC_SAMPLE_FURUNO`. Its voices contain no words. For the seven spoken lines, use `DEMO_VDR` in the practice kit above.

1. Press "Choose VDR folder" and choose the folder in the table above, or drag it in. The browser calls this an "upload", but it only lets the tool read the files.
2. Enter the incident time if you know it (leave it empty for the whole recording) and press "Load recording". If the ship's clock and this computer use different time zones, first open "Custom range / time zone / case name" and change "Display time zone".
3. Press "Play", type what you hear in the typing box and press Enter to finish each line.
4. If you already have subtitles, choose "Import" → "Import SRT". Select the SRT, check the channel, audio file and times, then press "Import into M1" (your channel may differ). Press "[Review by ear](scripts/vdr_review/GUIDE.en.md#confirming-imported-lines)". Playback pauses after each line. Once you have checked it, press Enter to confirm it and play the next one.
5. Before closing, press "Save case" (Ctrl+S). Keep the `.vdr.json` case file and the original recording. If your browser downloads a new copy each time, check that the download has finished.
6. Next time, press "Continue: folder name" if shown, or choose the same VDR folder again. Check the time range and press "Load recording". If your lines are missing, press "Open case" and choose the latest `.vdr.json` file. Press "Review by ear" to resume checking subtitles.
7. To share your work, open "Export". Choose "Printable transcript" to read or print, "Copy for Word/Excel" to paste into a report, or "Export investigation results (ZIP)" to include audio from channels with transcript lines.

Choose **Manual** at the top right to read the quick guide or the full instructions offline in the language of the tool. The [user manual](scripts/vdr_review/GUIDE.en.md) covers every screen, the exports and [troubleshooting](scripts/vdr_review/GUIDE.en.md#troubleshooting). The web editions below include screenshots from the synthetic sample.

| Language | One printable page | Full manual with screenshots |
| --- | --- | --- |
| 繁體中文 | [一頁速查](https://newqqo.github.io/vdr-review/manual.html#quick) | [完整手冊](https://newqqo.github.io/vdr-review/manual.html) |
| English | [Quick guide](https://newqqo.github.io/vdr-review/manual.en.html#quick) | [Full manual](https://newqqo.github.io/vdr-review/manual.en.html) |
| 日本語 | [クイックガイド](https://newqqo.github.io/vdr-review/manual.ja.html#quick) | [操作マニュアル](https://newqqo.github.io/vdr-review/manual.ja.html) |
| 简体中文 | [一页速查](https://newqqo.github.io/vdr-review/manual.zh-CN.html#quick) | [完整手册](https://newqqo.github.io/vdr-review/manual.zh-CN.html) |

**To update the offline version**, press "Check for updates", "Download new version" and "Save file", and replace the HTML file you have open. The tool refuses a download whose SHA-256 does not match. The online version has "Download offline version" instead.

## Limitations

- This is a personal project. It does not represent any authority or VDR maker, and it is not a certified forensic tool. Before formal use, check the result against the maker's player and an independent clock.
- Most formats were worked out from real exports, not from the makers' documents. No model has passed the [acceptance checklist](scripts/vdr_review/ACCEPTANCE.md) yet.
- Parts of these recordings have been compared with the maker's playback software: one from the JCY-1900, two from the VR-7000, and three each from the JCY-1800/1850, the older FURUNO models, HLD-B and `.vee`. Exports with the NVR-9000 file names or one folder per minute have not been compared with that software, and no JCY-1950 export has been available. The [validation report](scripts/vdr_review/VALIDATION.md#validation-report-english) lists what was compared, the results and what is still open.
- The VDR clock of nine recordings has been checked against the time broadcast by AIS base stations, to about a second; the [validation report](scripts/vdr_review/VALIDATION.md#validation-report-english) has the results. The time stamps of sound and screens have not been checked against a source outside the ship, such as a VTS recording of the same call.
- AAC (JCY-1900) and Ogg Vorbis (VR-7000, HLD-B) are decoded by the browser and have been checked only in Chrome.
- Enhanced sound is a listening aid. It cannot prove unclear words or who was speaking.
- A gap in the recording is not evidence of silence. Hashes and processing records do not replace keeping the original data.

## Data and network

- Recordings, transcripts, AIS data and case files are processed only in your browser. Original VDR files are read, never changed.
- The tool uses the network only when you choose to:
  - **Basemap**: none by default. If you choose an NLSC basemap (Taiwan only), the map downloads tiles from Taiwan's National Land Surveying and Mapping Center, which can then see the area you are looking at and your IP address. The tool remembers the choice.
  - **"Check for updates" or "Download offline version"**: connects to `newqqo.github.io` and sends no case data.
  - **Web links** you click.
- For recovery after a crash, the browser keeps transcripts and settings. It also remembers the folders you opened, the incident time, time range, time zone and case name you last entered, where the last case file is, the place where you stopped and an index of the files, but no audio. On a shared computer, press "Clear all case copies in this browser" under "About" when you are done. Case files you saved are not affected.

## Feedback

Problems, questions and suggestions are welcome: open an [issue](https://github.com/newqqo/vdr-review/issues/new/choose). The forms are in English and Chinese.

This repository is public. Never attach real recordings, VDR files, transcripts, case files, AIS exports or screenshots of real cases, and never mention vessel names, people, MMSI numbers or case dates. For a format the tool cannot read yet, describe the folder structure and the file names, with made-up dates.

## Development

AI agents and scripts that work with the exported files should start from [`llms.txt`](https://newqqo.github.io/vdr-review/llms.txt), the [contents of the exports](scripts/vdr_review/GUIDE.en.md#contents-of-the-exports) and the [rules for processing](scripts/vdr_review/GUIDE.en.md#rules-for-processing).

To build and test, you need Python 3.13, Node.js (CI uses 22) and FFmpeg. Without Node.js or FFmpeg the tests fail; they are never skipped.

```sh
python -m venv .venv
# Activate .venv: .venv\Scripts\activate on Windows, source .venv/bin/activate on macOS/Linux
python -m pip install -r scripts/vdr_review/requirements-test.txt
python scripts/vdr_review/build.py
python scripts/vdr_review/run_tests.py --root .
python scripts/vdr_review/check_public.py
```

`build.py` writes `output/vdr-review.html` and `output/vdr-review-colleague.zip`.

- [CONTRIBUTING.md](CONTRIBUTING.md#contributing): data rules, workflow, releases, tests, helper scripts and the [public-content check](CONTRIBUTING.md#public-content-check)
- [ARCHITECTURE.md](scripts/vdr_review/ARCHITECTURE.md#architecture-english): modules, data flow and how to add a VDR format

## Licenses

Original code: [MIT License](LICENSE), Copyright (c) 2026 newqqo.

### Third-party code and data

| Part | Source | License |
| --- | --- | --- |
| [`src/speex.js`](scripts/vdr_review/src/speex.js) | Ported from libspeex 1.2.1 | BSD; see [COPYING](scripts/vdr_review/vendor/speex/COPYING) |
| [`src/mp3.js`](scripts/vdr_review/src/mp3.js) | Ported from [minimp3](https://github.com/lieff/minimp3) | CC0 1.0 (public domain) |
| [`vendor/leaflet/`](scripts/vdr_review/vendor/leaflet) | Leaflet 1.9.4 | BSD 2-Clause; see [LICENSE](scripts/vdr_review/vendor/leaflet/LICENSE) |
| Basemap tiles | Taiwan's National Land Surveying and Mapping Center | [Terms of use](https://maps.nlsc.gov.tw/pro/use_clause.jsp) |

### Decoders written from the standards

These three decoders were written independently from the text of the standards and are MIT-licensed with this repository. Each author worked in an isolated environment and had only the material listed here. The comparisons are in the [validation report](scripts/vdr_review/VALIDATION.md#validation-report-english).

- **G.726**, [`src/g726.js`](scripts/vdr_review/src/g726.js)
  - Contains no code from any existing implementation. Material: the text of CCITT Recommendation G.726 (12/1990), and input/output data from the FFmpeg decoder (synthetic signals, signals loud enough to overflow, and random code words, one set each for 2 to 5 bits).
  - The decoder was first matched to that output. FFmpeg departs from the Recommendation in some places, mainly the rounding of the scale factor and loud signals that wrap to the opposite polarity. The decoder now follows the Recommendation there, and limits linear output to 14 bits multiplied by 4.
  - Its output equals [`tests/g726_ref.js`](tests/g726_ref.js), a plain test decoder written block by block from the Recommendation, and the WAV files of the JCY-1800/1850 vendor converter, sample for sample, except the last 32 bytes of each minute file, which that converter does not read.
- **G.722.1**, [`src/g7221.js`](scripts/vdr_review/src/g7221.js)
  - Written without the reference code, which the author never saw. Material: the text of ITU-T Recommendation G.722.1 (05/2005), the numeric tables extracted from its annexes, a description of the behavior in someone else's words, and input/output data from the reference decoder (the ITU test vectors and decodings of synthetic signals).
  - Integer details the Recommendation leaves open (scaling, rounding, saturation) were worked out by comparing with that output. The decoder's output equals the reference output of the ITU test vectors sample for sample.
  - The table values come from the Recommendation and are data needed for interoperability. [`tests/g7221_encoder.js`](tests/g7221_encoder.js) is a test encoder written the same way.
  - G.722.1 may be covered by Polycom patents. Polycom also offers a royalty-free license.
- **H.264**, [`src/h264.js`](scripts/vdr_review/src/h264.js), only what HLD-B screens use (CABAC, I and P pictures, 4:4:4 and so on)
  - Contains no code from the reference software or any other decoder. Material: the text of the 2003 H.264 standard (JVT-G050r1) and its 2004 FRExt amendment (JVT-L047d12), and input/output data from the JM 9.2 reference decoder (streams, and their decoded pictures or a per-picture MD5). The table values come from the standard.
  - Later JM versions and FFmpeg follow the revised 4:4:4 specification and cannot decode these streams; JM 9.2 follows the 2004 text. The decoder's output equals JM 9.2's byte for byte.
  - `tests/fixtures/h264_*.h264.b64` are synthetic test streams, made with the JM 9.2 encoder from generated patterns and stored as base64 text.
  - H.264 may be covered by patents.

[`src/mp2.js`](scripts/vdr_review/src/mp2.js) (MPEG-2 Layer II) is also original code, written from ISO/IEC 11172-3 and 13818-3. The values of its synthesis window (Table B.3 of ISO/IEC 11172-3) were measured from the output of FFmpeg's decoder.

The built HTML contains the complete source code. The MIT, Speex and Leaflet license texts are under "About" at the top right of the tool. The WebAssembly cores are binary inside the HTML; their source is in [`scripts/vdr_review/wasm/`](scripts/vdr_review/wasm).
