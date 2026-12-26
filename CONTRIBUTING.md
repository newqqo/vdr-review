# Contributing

English · [中文](#參與方式)

Bug reports and suggestions are welcome. This is a public repository, so please read the data rules first.

## Data rules

- Never attach real recordings, VDR files, transcripts, case files, AIS exports or screenshots of real cases, and never mention vessel names, people, MMSI numbers or case dates.
- To reproduce a problem, describe the format and the behavior, or use synthetic data. All test data in this repository is generated (for example by `scripts/vdr_review/*_fixture.py`).
- Comparisons with real files happen only on the maintainer's machine. Issues and pull requests report statistics only.

## Workflow

1. Open an issue with the "Bug report" or "Feature request" form: the problem, the goal and how to check the result.
2. Make the change on a branch from `main`. The pull request says `Closes #N` and lists the checks you ran, following the template.
3. CI runs the tests, the browser checks and the public-content check on every pull request. Changes are squash-merged once it passes.
4. For a release, change `scripts/vdr_review/VERSION` in a pull request. After the merge, push the matching `vX.Y.Z` tag: `vdr-release.yml` runs the checks and tests, deploys GitHub Pages and creates the Release, whose notes list the merged pull requests. Pushing to `main` only runs CI.

## Build and test

The requirements and the basic commands are in the [README](README.md#development). The modules, the data flow and the steps for a new VDR format are in [ARCHITECTURE.md](scripts/vdr_review/ARCHITECTURE.md#architecture-english). The project's working rules are in [AGENTS.md](AGENTS.md) (Traditional Chinese).

### Build

- `build.py` joins the modules in `scripts/vdr_review/src/` and the license texts into one HTML file, without minifying or obfuscating. It writes `output/vdr-review.html` and `output/vdr-review-colleague.zip`, then reads both back and checks the build information, `VERSION` and the contents.
- `scripts/vdr_review/VERSION` is the only source of the version number.
- `build.py --site <folder>` writes the GitHub Pages folder: `index.html` and `vdr-review.html` (the same bytes), the colleague ZIP, the synthetic sample, `version.json`, and the user manual made from `GUIDE*.md` and `FORMATS*.md` (`manual*.html`, the Markdown versions and `llms.txt`).
Update the [Traditional Chinese](scripts/vdr_review/GUIDE.md), [English](scripts/vdr_review/GUIDE.en.md), [Japanese](scripts/vdr_review/GUIDE.ja.md) and [Simplified Chinese](scripts/vdr_review/GUIDE.zh-CN.md) manuals together, including the matching `FORMATS*.md` appendices when the formats change. The first section, up to the first `###` heading, is also the printable quick guide (`#quick`). For changes to first steps or exported fields, check both READMEs, the four-language package note in `build.py`, the agent index in `manual.py` and the [acceptance checklist](scripts/vdr_review/ACCEPTANCE.md). Test the built pages and the embedded manuals. Check the captions against the screenshots that `manual_pictures.py` makes from the synthetic sample in each language.
- The decoders and the cores for the waveforms, HLD-B picture colors, MD5, SHA-256 and CRC-32 use WebAssembly, embedded as base64 in the `src/` modules. The source is in `scripts/vdr_review/wasm/`: `emit.js` is a small assembler written for this project, and each `*.kernel.js` describes one core, so no outside compiler is needed. After changing a core, run `node scripts/vdr_review/wasm/build.js`; a test checks that the embedded bytes equal a fresh build.
- Before you hand a copy to someone, rebuild, compare the SHA-256 of the HTML and keep a record of what you delivered.

### Tests

- `run_tests.py` uses synthetic data only and needs no browser. `--jobs 4` runs four test files at a time; `--only <file>` runs one.
- `python scripts/vdr_review/browser_checks.py --html output/vdr-review.html [group]` runs the browser checks. It needs Playwright and Chrome; see the [acceptance checklist](scripts/vdr_review/ACCEPTANCE.md#synthetic-regression-checks). CI runs every group. Releases run `verify_integrity.py` (case handoff and failed exports, offline) and `verify_sample.py` (the downloadable sample) again on the files to be published.
- `node scripts/vdr_review/check_types.js` type-checks the modules that start with `// @ts-check`. It needs TypeScript: `npm install --no-save --no-package-lock typescript@6.0.3`, or point the `VDR_TYPESCRIPT` environment variable at an existing TypeScript package folder.
- `python scripts/vdr_review/benchmark.py <old.html> <new.html> --scratch <empty folder>` compares the speed of two builds on synthetic data and checks that their output is the same. It runs the code embedded in the HTML, so use it only on files you built yourself.

### Other scripts

- `readme_screenshot.py` makes the picture in the README (`docs/vdr-review.png`) from the synthetic sample in the tool just built. Run it again when the interface changes.
- `manual_pictures.py` makes the pictures of the manual from the same sample. Each release makes them again and publishes them on the site; they are not in the repository.
- `scripts/vdr_audio_export.py` is an optional command-line tool. It uses FFmpeg to rewrap JRC AAC recordings into review copies without re-encoding. The web tool does not need it.

## Public-content check

The repository holds only the tool's source code and synthetic test data.

- `check_public.py` checks that every file git tracks or would add is on the allowlist and is UTF-8 text, and looks for local paths, e-mail addresses, keys and similar patterns. In `docs/` it allows only PNG files with pixel data and no text or metadata. CI runs it on every pull request and every push to `main`.
- Words from real cases (vessel names, people, MMSI numbers, dates and so on) must not be written into the public check. Put them in `local/sensitive_patterns.txt`, which is not tracked, one regular expression per line (`#` starts a comment), and run `check_public.py` locally before you push.

## AI assistance

AI coding assistants such as Codex and Claude Code help implement and verify changes. Commits with AI involvement carry a `Co-Authored-By` trailer, and verification or review comments written by AI say so at the top. The maintainer reviews every change before it is merged.

---

# 參與方式

[English](#contributing) · 中文

歡迎回報問題與提出建議。這是公開 repo，請先讀資料規則。

## 資料規則

- 不得附上真實錄音、VDR 檔、逐字稿、案件檔、AIS 匯出或真實案件的畫面截圖，也不得寫船名、人名、MMSI 或案件日期。
- 需要重現問題時，請描述格式與現象，或用合成資料。本 repo 的測試資料都由程式產生（例如 `scripts/vdr_review/*_fixture.py`）。
- 與真實檔案的比對只在維護者本機進行，issue 與 PR 只寫統計結果。

## 流程

1. 先開 issue，用「問題回報」或「功能建議」表單寫出問題、目標與驗證方式。
2. 從 `main` 開分支修改。PR 說明寫 `Closes #編號`，並依範本列出跑過的檢查。
3. CI 在每個 PR 執行測試、瀏覽器檢查與公開內容檢查，通過後以 squash 合併。
4. 發版時以 PR 調整 `scripts/vdr_review/VERSION`，合併後推送相同版本的 `vX.Y.Z` 標籤：`vdr-release.yml` 執行檢查與測試、部署 GitHub Pages 並建立 Release，說明會列出合併的 PR。推送 `main` 只跑 CI。

## 建置與測試

需要的環境與基本指令見 [README](README.zh-TW.md#開發)。模組、資料流與新增 VDR 格式的步驟見[架構說明](scripts/vdr_review/ARCHITECTURE.md)。專案的工作規則見 [AGENTS.md](AGENTS.md)。

### 建置

- `build.py` 把 `scripts/vdr_review/src/` 的模組與授權全文合成單一 HTML，不壓縮、不混淆，產出 `output/vdr-review.html` 與 `output/vdr-review-colleague.zip`，再讀回兩個檔，核對建置資訊、`VERSION` 與內容。
- 版本號的單一來源是 `scripts/vdr_review/VERSION`。
- `build.py --site <目錄>` 產出 GitHub Pages 目錄：`index.html` 與 `vdr-review.html`（位元組相同）、同事版 ZIP、合成範例、`version.json`，以及由 `GUIDE*.md` 與 `FORMATS*.md` 產生的操作手冊（`manual*.html`、Markdown 版與 `llms.txt`）。
- 操作手冊要同步更新[繁中](scripts/vdr_review/GUIDE.md)、[英文](scripts/vdr_review/GUIDE.en.md)、[日文](scripts/vdr_review/GUIDE.ja.md)和[簡中](scripts/vdr_review/GUIDE.zh-CN.md)，格式有變時也要更新對應的 `FORMATS*.md` 附錄。第一節到首個 `###` 標題前的內容也用於可列印的「一頁速查」（`#quick`）。入門流程或匯出欄位有變時，請核對兩份 README、`build.py` 的四語同事版說明、`manual.py` 的 agent 索引及[驗收清單](scripts/vdr_review/ACCEPTANCE.md)，並測試建置出的網頁和內嵌手冊。請對照 `manual_pictures.py` 用合成範例產生的各語截圖核對圖說。
- 各解碼器，以及波形、HLD-B 畫面顏色、MD5、SHA-256 與 CRC-32 的運算核心使用 WebAssembly，以 base64 內嵌在 `src/` 的模組。原始碼在 `scripts/vdr_review/wasm/`：`emit.js` 是本專案自寫的小型組譯器，每個 `*.kernel.js` 描述一個核心，不需要外部編譯器。改了核心後執行 `node scripts/vdr_review/wasm/build.js`；測試會確認內嵌的位元組與重新建置的結果相同。
- 分送前請重新建置，核對 HTML 的 SHA-256，並留存交付紀錄。

### 測試

- `run_tests.py` 只用合成資料，不需要瀏覽器。`--jobs 4` 同時跑四個測試檔，`--only <檔名>` 只跑一個。
- `python scripts/vdr_review/browser_checks.py --html output/vdr-review.html [組名]` 執行瀏覽器檢查，需要 Playwright 與 Chrome，見[驗收清單](scripts/vdr_review/ACCEPTANCE.md#synthetic-regression-checks)。CI 會跑全部各組。發版時對要發布的檔案再跑一次 `verify_integrity.py`（離線的案件交接與匯出失敗）和 `verify_sample.py`（可下載的範例）。
- `node scripts/vdr_review/check_types.js` 對開頭標了 `// @ts-check` 的模組做型別檢查，需要 TypeScript：`npm install --no-save --no-package-lock typescript@6.0.3`，或以環境變數 `VDR_TYPESCRIPT` 指向已有的 TypeScript 套件資料夾。
- `python scripts/vdr_review/benchmark.py <舊版.html> <新版.html> --scratch <空的目錄>` 用合成資料比較兩個建置的速度，並核對輸出相同。它會執行 HTML 內嵌的程式，只用於自己建置的檔案。

### 其他程式

- `readme_screenshot.py` 用剛建置的工具開啟合成範例，產生 README 的畫面（`docs/vdr-review.png`）。介面改了就重新產生。
- `manual_pictures.py` 用同一份範例產生手冊的圖。每次發版重新產生並放到網站，不進 repo。
- `scripts/vdr_audio_export.py` 是選用的命令列工具，用 FFmpeg 把 JRC AAC 錄音重新封裝成核聽副本，不重新編碼。使用網頁工具不需要它。

## 公開內容檢查

本 repo 只放工具原始碼與合成測試資料。

- `check_public.py` 檢查 git 已追蹤或會加入的每個檔案是否在白名單內、是否為 UTF-8 文字，並掃描本機路徑、電子郵件、金鑰等字樣。`docs/` 只允許 PNG，而且只能有像素資料，不能有文字或中繼資料。CI 在每個 PR 與每次推送 `main` 時執行。
- 真實案件用語（船名、人名、MMSI、日期等）不得寫進公開的檢查程式。請放在不進版控的 `local/sensitive_patterns.txt`，每行一個正規表示式（`#` 開頭為註解），推送前在本機執行 `check_public.py`。

## AI 協作

本專案使用 AI 程式助理（例如 Codex 與 Claude Code）協助實作與驗證。AI 參與的 commit 加上 `Co-Authored-By`；AI 寫的驗證或審查留言會在開頭註明。合併前由維護者確認。
