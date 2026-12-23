# VDR Audio Review

English · [繁體中文](README.zh-TW.md)

A single HTML file that runs offline in Chrome or Edge, for reviewing the recordings of a Voyage Data Recorder (VDR):

- every recorded channel on one timeline, listened to one at a time and switched whenever you like;
- see the track, AIS targets, radar/ECDIS screens and the ship's state at the same moment;
- check the transcript line by line.

Recordings and case files are processed on your computer and are never uploaded.

**[Open the online version](https://newqqo.github.io/vdr-review/)** · **[Download the offline version](https://github.com/newqqo/vdr-review/releases/latest)**

![The tool with the synthetic sample open: the own ship and another vessel on the map, a radar and an ECDIS screen, the waveforms of two channels and the transcript editor](docs/vdr-review.png)

*The downloadable synthetic sample in the tool. Everything in the picture is generated; none of it is a real recording.*

This is a personal project. It does not represent any authority or VDR manufacturer, and it is not a certified forensic tool. Feedback is welcome; see [Feedback](#feedback).

## Features

- **Listen**
  - All channels share one timeline: listen to one, switch to another at the same moment, and find speech on the voice-activity waveform.
  - Hear several channels together, each in the left or right ear, with their transcripts in one list in time order; turn on enhanced sound during playback: it lowers steady engine and wind noise and lifts quiet speech.
  - Skip silence of two seconds or more, or stop after each stretch of speech to write it down.
- **See**: while playing, the tool shows
  - radar/ECDIS screens;
  - your own ship, AIS targets, buoys and base stations on a map (click a target to compare it with your ship);
  - distance and bearing between two points, on the map or on an enlarged screen;
  - a table of AIS targets with range, bearing, CPA, TCPA, ship type and destination, and for the whole period when each vessel was closest;
  - the ship's state at that moment: position, heading, course and speed over ground, rudder angle, steering mode, engine telegraph, RPM, wind, depth and active alarms;
  - curves of the rudder angle, telegraph, engine orders and RPM, thrusters, rate of turn and depth for the whole period, on the same time axis as the transcript;
  - a search for conning moves, such as full astern or 30° of rudder, for sudden losses of speed, and for the periods with the most orders and talk.
- **Arrange**: pick a layout for transcribing, conning or an overview, or make your own; put panels in a second window on another screen.
- **Line up times**: "Events" lists transcript lines, engine telegraph and steering-mode changes, alarms from each device, digital inputs such as watertight doors and pumps under the names in the recording, the VDR event log and your notes in time order.
  - Click a time to jump there;
  - filter by category, search the text and export CSV;
  - "Streams" shows the difference between the VDR clock and the UTC in GPS sentences, jumps in that difference and GPS week rollovers, to help you correct the time. With several position devices on board, it also shows how far apart their positions are.
- **Transcribe**
  - Type the transcript line by line, timed to the speech just heard; mark speakers, readbacks, overlapping and unclear speech; split, merge and undo.
  - Or export WAV clips and a time map for any transcription tool that writes SRT, then import the SRT.
- **Hand over**
  - Save the case as one JSON master file, and merge someone else's progress without overwriting what is there.
  - "Handover check" lists lines to confirm, unclear lines and gaps.
  - "Export investigation results" builds a delivery package with a SHA-256 list.
  - "Copy table" puts the transcript on the clipboard as a table (time, recorded speech, remarks) to paste into Word or Excel.
  - Save position, speed, rudder, telegraph and more as a values CSV, filtered raw NMEA sentences as a file, and radar/ECDIS
    screens as PNG with their source and time.
  - Turn a stretch of time into a video (MP4) with the screens, an AIS plot, the ship's state, the transcript and the sound together.
- **Pick up later**: Chrome and Edge remember the folders you opened, so one click continues where you stopped.
- **Languages**: English, Traditional Chinese, Japanese and Simplified Chinese. The tool opens in your browser's language (English if it is none of these) and remembers the language you pick. Switching the language never changes transcripts or case content.

## Supported VDR data

| Source | Audio | Screens | Folder to choose |
| --- | --- | --- | --- |
| JRC JCY-1800/1850 | G.726 | Radar | The raw folder that contains `Audio` and `Log` |
| JRC JCY-1900 | AAC-LC | Radar/ECDIS | The raw folder that contains `Internal_Storage` |
| FURUNO VR-7000/7000S (Live Player extract) | Ogg Vorbis | Radar | The folder with `block.*` and `Track.txt` |
| FURUNO older models, per-stream export | 16-bit PCM | Radar | The folder with `audio0.*`, `serial.*` and `Track.txt` |
| HLD-B (one folder per hour) | Ogg Vorbis | H.264 (built-in decoder) | The level that holds the hourly folders (10 digits: year, month, day, hour) |
| Per-file exports named `yymmdd,hhmmss,kind,sequence` (Danelec DM100 and others) | MPEG-2 Layer II or Speex | Screenshots | The whole export (with the date folders and the settings folder) |
| Danelec download file (`.vee`) | MPEG Layer III | Screenshots | The folder with the `.vee` file |
| Exports with one folder per minute (make unknown) | G.722.1 (`.itu`) | — | The level that holds the minute folders (year-month-day-hour-minute) and `sys.ini` |

You can also add:
- a VDR track log;
- GateHouse AIS CSV/ZIP files;
- chart layers as SHP (coordinates must be WGS84 latitude/longitude).

Choose one export at a time. Most of these layouts were inferred from real exports, not from vendor format documents:
- the [format notes](scripts/vdr_review/FORMATS.en.md) give the details and known limits of each format;
- the [validation report](scripts/vdr_review/VALIDATION.md#validation-report-english) says what each format and decoder was compared with, the results, and what has not been checked;
- the [acceptance checklist](scripts/vdr_review/ACCEPTANCE.md) is the blank list a model has to pass; no model has passed it yet.

The main gaps, from the validation report:
- only the JCY-1900, the JCY-1800/1850, the FURUNO VR-7000 and one `.vee` download have been compared with the vendor's own playback software, one recording each;
- there is no JCY-1950 export to test, and JCY-1800 and 1850 have not been checked separately;
- the FURUNO VR-7000/7000S extraction method, firmware and playback clock still need independent confirmation;
- AAC and Vorbis use the browser's own decoders and have been checked only in Chrome; Speex has been compared with FFmpeg but not yet with libspeex itself;
- no format has been checked against an independent time source, such as a VTS recording of the same call.

## Getting started

You only need Chrome or Edge: nothing to install, no Python.

- **Online**: open <https://newqqo.github.io/vdr-review/>. Once the page has loaded, everything runs inside your browser.
- **Offline**: download one of these from [Releases](https://github.com/newqqo/vdr-review/releases/latest) and open it in Chrome or Edge:
  - `vdr-review.html` (a single file);
  - `vdr-review-colleague.zip` (with short instructions in four languages; extract all of it first).
- **No VDR export at hand?** Download [`vdr-review-sample.zip`](https://github.com/newqqo/vdr-review/releases/latest/download/vdr-review-sample.zip): two minutes in which everything is synthetic (voices without words, a made-up ship, AIS targets and screens). Extract it and choose its `SYNTHETIC_SAMPLE_FURUNO` folder in step 1; its `README.txt` says what happens in it.

1. Choose the folder shown in the table above, or any folder above it. If it holds several recordings (ships, exports or makers), the tool lists them and you pick one. You can also drag the folder onto the start screen. The browser calls this an "upload", but it only grants read access; the files never leave your computer.
2. Press "Load recording". The default layout, "Transcribing", shows the track, the radar and ECDIS screens and the transcript side by side; type lines in "Type what you hear".
   - Enter finishes a line; Shift+Enter starts a new line inside it. While typing, press −3/+3 on the playback bar or Alt+←/→ to go back and listen again; the line you are typing stays open. The speed menu goes from 0.5× to 8×; the menu beside it skips silence, or stops after each stretch of speech so that you can type it.
   - While typing, press "Speaker" above the typing box to set who said this line (or the line you just finished). You can also click the speaker on a line to change it. Only a few keys matter, and they are shown below the typing box; everything else is a button.
   - Drag the dividers to resize. Open "Events" or "Waves" below the map. "Layout" at the top switches to larger radar screens or to your own arrangement; "⋯" on each area chooses what it shows, splits it or removes it, and a layout can be saved to a file for another computer. With two screens, "Second window" in the same menu puts the map, the radar and the conning panel on the other one. Above the map you can turn "Follow" on or off and add "Charts"; "Layers" holds the speed vectors and the trail. Dragging the map stops following; "Back to own ship" resumes it. Without a basemap the map draws a latitude/longitude grid, with a scale bar at the bottom left. "Reset layout" at the top restores the arrangement.
   - "Radar / ECDIS screens" can show one source or several side by side, and can be enlarged for a while. Click a picture to enlarge it; then zoom, drag, play/pause, or step back or forward 3 seconds.
   - If you chose the wrong folder or time range, press "Change folder / time range" at the top.
3. Press "Save case" (or Ctrl+S) to save a JSON master file, and keep saving to that same file. A yellow dot on the button means there are unsaved changes. The browser's own copy is only for recovery after a crash; it is not a saved case.
4. To continue on another computer or browser, load the same VDR folder first, then press "Open case" and choose the master file.
   - If there are no lines on screen yet, "Open case" loads everything, including event notes and the time offset.
   - If there is already content, the main button is "Merge", which adds lines only.

The [user manual](scripts/vdr_review/GUIDE.en.md) covers every screen, the keyboard shortcuts, the columns of the exports and troubleshooting. "Manual" at the top right of the tool opens the same text and works offline.

For AI agents and scripts: [`llms.txt`](https://newqqo.github.io/vdr-review/llms.txt) on the site lists the Markdown versions of the manual and the format notes, the [contents of the exports](scripts/vdr_review/GUIDE.en.md#contents-of-the-exports), and the rules for processing them.

## Data and network

- Recordings, transcripts, AIS and case JSON are processed only in your browser and are never uploaded.
- By default the map has no basemap: it draws a latitude/longitude grid and a scale bar, and makes no requests. If you choose an NLSC basemap under "Basemap" before loading, or under the map's "Layers" afterwards, the map downloads tiles from the WMTS service of Taiwan's National Land Surveying and Mapping Center (NLSC), which covers Taiwan only. Tile addresses correspond to places, so that server can see which area you are looking at, and your IP address. The tool remembers the choice.
- For crash recovery the browser keeps each recording's transcript and settings. It also remembers the folders you opened and the recording index (file names, recording times and SHA-256; no audio). On a shared computer, press "Clear all case copies in this browser" in "About" at the top right when you are done; this also clears the remembered folders and indexes. To clear only the current case, use "Export and manage" → "⋯ Import and clear". Clearing never touches case files you saved.
- The tool never checks for updates when it opens. It connects to `newqqo.github.io` only when you press "Check for updates" or "Download offline version", and it sends no case data.
- Original VDR files are only read, never changed.

## Updates

In the offline version, press "Check for updates" at the top right. If there is a newer version, it shows the version, the date and a link to the release notes. After "Download new version" the tool checks the SHA-256 and refuses the file if it does not match. Then press "Save file": the save dialog suggests the name of the file you have open (for example the HTML file in the colleague package). Save it in the same folder and choose to replace it, and the next time you open that file it is the new version. If you save it under another name, the old file stays the old version. The tool never overwrites a file by itself; you confirm the replacement in the save dialog. If there are unsaved review changes, it reminds you before downloading.

In the online version the same button is "Download offline version", with the same download and check.

## Limitations

- Filtering and amplification are listening aids. They cannot prove words that were unclear, who was speaking, or that clocks were in sync.
- A format being implemented does not mean every JCY-1800/1850/1900/1950 model has been verified on real equipment. See the [acceptance checklist](scripts/vdr_review/ACCEPTANCE.md).
- A gap is not evidence of silence. Source hashes and processing records trace derived files, but they do not replace preserving the original media.
- This tool is not a certified forensic result. Before formal use, check against the vendor's player and an independent clock.
- How each format was inferred, its time base and its known limits are in the [format notes](scripts/vdr_review/FORMATS.en.md).

## Feedback

Bug reports, questions and suggestions are welcome: open an [issue](https://github.com/newqqo/vdr-review/issues/new/choose); the forms are in English and Chinese.

This repository is public. Never attach real recordings, VDR files, transcripts, case files, AIS exports or screenshots of real cases, and never mention vessel names, people, MMSI numbers or case dates. Describe the format and what happens instead, or reproduce it with synthetic data. If your VDR writes a layout the tool cannot read yet, describe the folder structure and file names (with made-up dates) rather than sending files. See [CONTRIBUTING.md](CONTRIBUTING.md#contributing).

## Development

You need Python 3.13, Node.js (CI uses 22) and FFmpeg (the tests compare the MPEG audio and Speex decoders with FFmpeg's output and use FFmpeg to encode G.726 test signals). Without Node.js or FFmpeg the tests fail; they are never skipped and reported as passed.

```sh
python -m venv .venv
# Activate .venv: .venv\Scripts\activate on Windows, source .venv/bin/activate on macOS/Linux
python -m pip install -r scripts/vdr_review/requirements-test.txt
python scripts/vdr_review/build.py
python scripts/vdr_review/run_tests.py --root .
python scripts/vdr_review/check_public.py
```

- The source is in `scripts/vdr_review/src/`. `build.py` embeds all modules and license texts into one HTML file, without minifying or obfuscating, and writes `output/vdr-review.html` and `output/vdr-review-colleague.zip`.
- [ARCHITECTURE.md](scripts/vdr_review/ARCHITECTURE.md) (Traditional Chinese) describes the modules, data flow, build, tests and how to add a VDR format. `node scripts/vdr_review/check_types.js` type-checks the modules that start with `// @ts-check`. It needs TypeScript: `npm install --no-save --no-package-lock typescript@6.0.3`, or point the `VDR_TYPESCRIPT` environment variable at an existing TypeScript package folder.
- `scripts/vdr_review/VERSION` is the only source of the version number. `build.py --site <folder>` writes the GitHub Pages folder: `index.html`, `vdr-review.html` (both byte for byte the same), the colleague ZIP, `version.json`, and the user manual made from `GUIDE*.md` and `FORMATS*.md` (`manual*.html`, the Markdown versions and `llms.txt`).
- Changes go through issues and pull requests; see [CONTRIBUTING.md](CONTRIBUTING.md#contributing). Pushing to `main` only runs CI. A release happens only when a `vX.Y.Z` tag matching `VERSION` is pushed: `vdr-release.yml` runs the checks and tests, deploys Pages and creates the Release.
- The tests use synthetic data, and ordinary tests need no browser. CI and tagged releases also run `verify_integrity.py` in Chrome, which checks deleting a readback, reopening across sessions, event paging, refusing a download when a source cannot be read, and that no network request is made while offline, and `verify_sample.py`, which loads the downloadable sample in the tool just built. The browser checks are listed in the [acceptance checklist](scripts/vdr_review/ACCEPTANCE.md).
- `readme_screenshot.py` makes the picture at the top of this page (`docs/vdr-review.png`) from the synthetic sample in the tool just built; rerun it when the interface changes. `check_public.py` allows only PNG files in `docs/`, with pixel data and no text or metadata.
- Every build reads the HTML and the ZIP back and checks the embedded build information, `VERSION` and the file contents. Rebuild before you hand a copy to someone, compare the HTML's SHA-256 and keep a record of what you delivered.
- The Speex, MPEG audio, G.722.1, G.726, H.264 and voice-activity waveform cores, and the MD5, SHA-256 and CRC-32 cores, are WebAssembly, embedded as base64 in the `src/` modules. Their source is in `scripts/vdr_review/wasm/`: `emit.js` is a small assembler written for this project, and each `*.kernel.js` describes one core, so no external compiler is needed. After changing a core, run `node scripts/vdr_review/wasm/build.js`; a test checks that the embedded bytes equal a fresh build from the source.
- `python scripts/vdr_review/benchmark.py <old.html> <new.html> --scratch <empty scratch folder>` compares the speed of two builds on synthetic data and checks that their output is the same. It runs the code embedded in the HTML, so use it only on files you built yourself.
- `scripts/vdr_audio_export.py` is an optional command-line tool that uses FFmpeg to rewrap JRC AAC recordings into review copies without re-encoding. The web tool does not need it.

### Public-content check

This repository is public. It holds only the tool's source code and synthetic test data, never real recordings, transcripts, case files or AIS exports.

`check_public.py` checks that every file tracked by git is on the allowlist and is UTF-8 text, and scans for local paths, e-mail addresses, keys and other generic sensitive patterns. CI runs it on every push and pull request.

Words from real cases (vessel names, people, MMSI numbers, dates and so on) must not be written into the public check. Put them in `local/sensitive_patterns.txt`, which is not tracked, one regular expression per line (`#` starts a comment), and run `check_public.py` locally before you push.

## Licenses

- Original code: [MIT License](LICENSE), Copyright (c) 2026 newqqo.
- `scripts/vdr_review/src/g726.js`: a G.726 decoder written independently from the text of CCITT Recommendation G.726 (12/1990), without code from any existing implementation. Working in an isolated environment, its author had only the text of the Recommendation and input/output data from the FFmpeg decoder (synthetic signals, signals loud enough to overflow, and random code words, one set each for 2 to 5 bits). The decoder was first matched to that output. FFmpeg departs from the Recommendation in some places (mainly the rounding of the scale factor, and loud signals that wrap to the opposite polarity); the decoder now follows the Recommendation there, and limits linear output to 14 bits multiplied by 4. Its output equals `tests/g726_ref.js`, a plain test decoder written block by block from the Recommendation, and the JCY-1800/1850 vendor converter's WAV files, sample for sample (except the last 32 bytes of each minute file, which that converter does not read). MIT-licensed with this repository.
- `scripts/vdr_review/src/speex.js`: ported from libspeex 1.2.1, BSD license; see [vendor/speex/COPYING](scripts/vdr_review/vendor/speex/COPYING).
- `scripts/vdr_review/src/mp3.js`: ported from [minimp3](https://github.com/lieff/minimp3) (CC0 1.0, public domain).
- `scripts/vdr_review/src/g7221.js`: a G.722.1 decoder written independently from the text of ITU-T Recommendation G.722.1 (05/2005), without the reference code. Working in an isolated environment, its author had only the text of the Recommendation, the numeric tables extracted from its annexes, a description of the behavior in someone else's words, and input/output data from the reference decoder (the ITU test vectors and decodings of synthetic signals); the author never saw the reference code. Integer details the Recommendation leaves open (scaling, rounding, saturation) were worked out by comparing with that output. Its output equals the reference output of the ITU test vectors sample for sample. MIT-licensed with this repository; the table values are data needed for interoperability and come from the Recommendation. G.722.1 may be covered by Polycom patents (Polycom also offers a royalty-free license). `tests/g7221_encoder.js` is a test encoder written the same way.
- `scripts/vdr_review/src/h264.js`: an H.264 decoder (only what HLD-B screens use: CABAC, I and P pictures, 4:4:4 and so on), written independently from the text of the 2003 H.264 standard (JVT-G050r1) and its 2004 FRExt amendment (JVT-L047d12), without code from the reference software or any other decoder. Working in an isolated environment, its author had only these two texts and input/output data from the JM 9.2 reference decoder (streams, and their decoded pictures or a per-picture MD5); the table values come from the standard. Later JM versions and FFmpeg follow the revised 4:4:4 specification and cannot decode these streams; JM 9.2 follows the 2004 text. Its output equals JM 9.2's byte for byte. MIT-licensed with this repository. H.264 may be covered by patents. `tests/fixtures/h264_*.h264.b64` are synthetic test streams encoded with the JM 9.2 encoder from generated patterns (stored as base64 text).
- `scripts/vdr_review/vendor/leaflet/`: Leaflet 1.9.4, BSD 2-Clause License; see [LICENSE](scripts/vdr_review/vendor/leaflet/LICENSE).
- Basemap tiles are provided by Taiwan's National Land Surveying and Mapping Center under its [terms of use](https://maps.nlsc.gov.tw/pro/use_clause.jsp).

The built HTML contains the complete source code and the full texts of these licenses; open "About" at the top right of the tool. The WebAssembly cores are binary inside the HTML; their source is in `scripts/vdr_review/wasm/` in this repository.
