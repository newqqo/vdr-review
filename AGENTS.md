# AGENTS.md

VDR 核聽工具：瀏覽器內單一 HTML，離線讀取 VDR 錄音、AIS 航跡與字幕，供核聽與逐字稿校對。

本機若有未追蹤的 `HANDOFF.local.md`，讀完本檔接著讀它：目前狀態、待辦與這台電腦的限制寫在那裡。

## 這是公開 repo

- 只放工具原始碼與合成測試資料。**不得**加入任何真實錄音、VDR 檔、逐字稿、案件 JSON、AIS 匯出、公文、人名、船名、MMSI、案件日期或本機路徑。
- 測試一律用程式產生的合成資料；真實案件只在本機用建置後的 HTML 開啟，不複製進本資料夾。
- `.gitignore` 已擋常見媒體與案件檔；新增檔案前仍要逐檔確認。新種類的檔案要在 `scripts/vdr_review/check_public.py` 的 `ALLOWED` 加白名單。
- 真實船名、人名、MMSI、案件日期、內部系統名只能寫在未追蹤的 `local/sensitive_patterns.txt`（每行一個正規表示式），不得寫進任何追蹤檔，包括檢查程式與測試。
- commit 身分用 GitHub noreply 信箱（本 repo 的 git config 已設定）。squash 合併的 commit 由 GitHub 建立，信箱取自帳號：維護者要在 GitHub 的 Email 設定開啟「Keep my email addresses private」，否則會帶出主要信箱。
- 推送、打標籤、改 Pages 設定前先問使用者。

## 工作流程

- 每件工作先開 issue（問題、目標、驗證方式），改動走分支與 PR；PR 說明寫 `Closes #編號` 與驗證結果，CI 通過後 squash 合併。流程與表單見 `CONTRIBUTING.md` 與 `.github/`。
- issue、PR 與留言都是公開的：只用合成資料與合成截圖；真實檔比對只寫統計，不寫資料夾名、船名或日期。
- AI 參與的 commit 加 `Co-Authored-By`；AI 寫的驗證或審查留言開頭註明是哪個工具寫的。
- 發版：`VERSION` 的調整也走 PR，合併後推送標籤；Release 說明由 GitHub 依合併的 PR 自動產生。
- 只為真實的工作開 issue，不為了累積紀錄補開已完成的事。

## 先分清要讀的說明

- **協助操作**先用操作者的介面語言，從 [繁中](https://newqqo.github.io/vdr-review/manual.html#quick)、[English](https://newqqo.github.io/vdr-review/manual.en.html#quick)、[日本語](https://newqqo.github.io/vdr-review/manual.ja.html#quick) 或[简体中文](https://newqqo.github.io/vdr-review/manual.zh-CN.html#quick)的速查開始。離線時先選介面語言，再點右上角「手冊」讀取同版本的速查與完整說明。
- **帶第一次使用的人練習**可用速查裡的繁中或英文練習包。解壓縮後開啟 `START.html`，七句對話用 `DEMO_VDR`。要從三句接續，先載入錄音，再開啟 `DAY1` 裡的案件。一般合成範例的人聲沒有字詞。
- **處理匯出檔**先讀 [llms.txt](https://newqqo.github.io/vdr-review/llms.txt) 和[匯出檔的內容](scripts/vdr_review/GUIDE.md#匯出檔的內容)。以授權的副本唯讀查詢，核對[待確認的句子](scripts/vdr_review/GUIDE.md#判斷待確認的句子)和[時間換算](scripts/vdr_review/GUIDE.md#時間怎麼換算)。不要把案件資料帶進開發環境或公開討論。
- **修改工具**遵守本檔及 [CONTRIBUTING.md](CONTRIBUTING.md)，先查[程式架構](scripts/vdr_review/ARCHITECTURE.md)與[驗收清單](scripts/vdr_review/ACCEPTANCE.md)。案件格式見 `src/case_file.js`，待確認判斷見 `src/heard.js`，字幕時間對照見 `src/export_wav.js` 與 `src/srt.js`，均在 `scripts/vdr_review/` 下。

## 開發

```sh
py -3.13 -m venv .venv
.venv/Scripts/python.exe -m pip install -r scripts/vdr_review/requirements-test.txt
.venv/Scripts/python.exe scripts/vdr_review/build.py          # 產出 output/vdr-review.html 與同事版 ZIP
.venv/Scripts/python.exe scripts/vdr_review/run_tests.py --root .
.venv/Scripts/python.exe scripts/vdr_review/check_public.py     # 白名單與敏感字掃描；推送前必跑
```

需要 Node.js 與 FFmpeg；缺少時測試必須失敗，不得靜默跳過。

版本號的單一來源是 `scripts/vdr_review/VERSION`（`X.Y.Z`）。`build.py --site <目錄>` 產出 Pages 目錄（HTML、ZIP、`version.json`、操作手冊與 `llms.txt`），目錄內有其他檔案就拒絕，避免一起被發布。

## 介面

- 主要用途是一邊看 AIS／航跡、一邊聽打逐字稿。雷達／ECDIS、波形、事件、操船資料、資料檢核與匯出是輔助資訊，改版面時不能讓它們擠掉主要用途。
- 仍是單一 HTML，從 `file://` 離線開啟，在 Chrome 與 Edge 執行；不引入外部框架、CDN 或網路字型。
- 版面偏好只存在瀏覽器的 `localStorage`，鍵名以 `vdrreview:` 開頭，並且要能還原預設；不得寫進案件主檔或匯出檔。
- 改介面不得改變任何輸出：案件主檔、匯出 ZIP、WAV、CSV、SRT 須與改動前逐位元組相同（建置資訊除外）。
- `scripts/vdr_review/` 下的 `GUIDE*.md` 和 `FORMATS*.md` 各有四份。繁中不加後綴，英文用 `.en`、日文用 `.ja`、簡中用 `.zh-CN`。操作、按鈕、快捷鍵、欄位、檔名或格式說明有變時，同步更新四語並核對實際介面及匯出檔。詳細說明寫在手冊。`manual.py` 支援標題、段落、清單、表格、連結、指定的截圖、粗體與行內程式碼。
- 各語速查取自手冊第一個二級標題到第一個三級標題之前的內容，應可印在一張 A4 上。更動入門流程或資料欄位時，一併檢查兩份 README、`build.py` 的 `write_package`、`manual.py` 的 `index`（`llms.txt`）及驗收說明。用 `tests/test_vdr_manual.py` 和 `verify_sample.py` 核對網站與離線版。`manual_pictures.py` 發版時只用合成範例產生各語截圖，檢查圖中文字、編號與圖說是否相符。
- 新字串四語系同步。快捷鍵只留常用的幾個（空白鍵、Enter、Esc、Alt+←／→、Ctrl+S、Ctrl+Z）：使用者兩三個月才用一次，新功能一律做成按鈕，不加快捷鍵。每個按鈕都能用 Tab 走到，並有可讀的名稱。
- 瀏覽器檢查用 `python scripts/vdr_review/browser_checks.py --html <建好的 HTML> [組名]`（需 Playwright 與本機 Chrome），依元素 id 操作；每個 PR 由 CI 分組跑完全部。改 id 或結構時同步更新檢查，檢查項目不能變少。`smoke_browser.py` 會用合成資料存截圖到 `output/playwright/vdr/`，可用來對照改動前後。

## 原則

- 工具開啟時不得發出網路請求；預設不載入底圖，只有使用者選了國土底圖才下載圖磚。任何更新檢查只能由使用者按按鈕觸發。
- 原始 VDR 檔唯讀；濾波放大只是聽辨輔助，不是證據結論。
- 介面字串四語系（zh-TW、en、ja、zh-CN）同步，`verify_i18n.py` 須通過。
- 原創程式碼 MIT；`vendor/speex`（BSD）與 `vendor/leaflet`（BSD-2-Clause）聲明完整保留；`src/mp3.js` 移植自 minimp3（CC0 1.0，公眾領域），保留來源註明。G.726、G.722.1 與 H.264 解碼器是依標準文字獨立撰寫的（MIT），不可再引入既有實作或參考軟體的程式碼。
- 解碼核心的 WebAssembly 由 `scripts/vdr_review/wasm/*.kernel.js` 經自寫的 `emit.js` 產生，不用外部編譯器或下載的工具鏈；改了核心要執行 `node scripts/vdr_review/wasm/build.js`，`tests/test_vdr_wasm.py` 會確認內嵌版本與原始碼一致。改動解碼器時，輸出須與改動前逐位元組相同（含錯誤與狀態），先用合成資料比對，再在本機真實檔上比對（只印統計）。
- 音訊解碼共用一個背景 worker 池，上限 4，且不超過邏輯處理器數減 1；雷達畫面與 WAV 校驗另有 worker。改動排程、快取或 worker 時，輸出須與序列執行逐位元相同（含錯誤、警告與順序）。`scripts/vdr_review/benchmark.py` 用合成資料比較兩個建置的速度並核對輸出；`verify_longform.py` 另以 2 個邏輯處理器跑一次序列模式。
- 推 main 只跑 CI；只有 `vX.Y.Z` 標籤才發版（Pages 與 Release）。標籤須與 `VERSION` 一致，否則發版失敗。
- `github-pages` 環境預設只允許預設分支部署，標籤發版前要在環境設定加標籤規則；這是 repo 設定，改之前先問使用者。
