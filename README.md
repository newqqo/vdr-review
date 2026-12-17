# VDR 核聽工具

單一 HTML 檔，在 Chrome 或 Edge 裡離線執行，用來核聽船舶航行資料紀錄器（VDR）的錄音。

- 多聲道同步播放；
- 對照航跡、AIS、雷達／ECDIS 畫面與當下船況；
- 逐句校對逐字稿。

錄音與案件資料只在你的電腦上處理，不會上傳。

**[開啟線上版](https://newqqo.github.io/vdr-review/)**　·　**[下載離線版](https://github.com/newqqo/vdr-review/releases/latest)**　·　[English](#english)

## 功能

- **聽**
  - 多聲道同步播放，以聲音活動波形定位、跳聽。
  - 濾波與放大可輔助聽辨。
- **看**：播放時同步顯示：
  - 雷達／ECDIS 畫面；
  - 地圖上的本船與 AIS 目標；
  - 當下船況：船位、艏向、對地航向與航速、舵角、操舵模式、車鐘、轉速、風、水深與作動中警報。
- **對時間**：「事件」依時間列出逐字稿、車鐘與操舵模式變化、各設備警報、數位輸入、VDR 事件紀錄與筆記。
  - 點時間就跳到該處；
  - 可依類別篩選並匯出 CSV；
  - 「資料流」列出 VDR 時鐘和 GPS 句子 UTC 的差、跳動與 GPS 週數翻轉，供校時參考。
- **寫**
  - 逐句輸入逐字稿，標記講者與已核狀態，可分割、合併、復原。
  - 也可匯出 WAV 片段與時間對照給支援 SRT 的轉錄工具，再匯回 SRT。
- **交接**
  - 案件存成 JSON 主檔，可合併他人進度而不覆蓋現有內容。
  - 「交接檢查」列出未核與缺段。
  - 「匯出調查成果」產出附 SHA-256 清單的交付包。
- **續做**：Chrome 和 Edge 會記住開過的資料夾，下次按一下就接著做。
- **語言**：介面有繁體中文、English、日本語、简体中文。第一次開啟時依瀏覽器的語言（其他語言顯示英文），之後記住使用者選的語言。切換語言不會改寫字幕或案件內容。

## 支援的 VDR 資料

| 來源 | 錄音 | 畫面 | 要選的資料夾 |
| --- | --- | --- | --- |
| JRC JCY-1800／1850 | G.726 | 雷達 | 含 `Audio`／`Log` 的原始資料夾 |
| JRC JCY-1900 | AAC-LC | 雷達／ECDIS | 含 `Internal_Storage` 的原始資料夾 |
| FURUNO VR-7000／7000S（Live Player 抽取） | Ogg Vorbis | 雷達 | 含 `block.*` 與 `Track.txt` 的資料夾 |
| FURUNO 較舊機型的分檔匯出 | 16 位元 PCM | 雷達 | 含 `audio0.*`、`serial.*` 與 `Track.txt` 的資料夾 |
| HLD-B（每小時一個資料夾） | Ogg Vorbis | H.264（內建解碼器） | 含各小時資料夾（年月日時，10 位數字）的那一層 |
| 「年月日,時分秒,種類,序號」分檔匯出（Danelec DM100 等） | MPEG-2 Layer II 或 Speex | 截圖 | 整份匯出（含各日期資料夾與設定檔資料夾） |
| Danelec 下載檔（.vee） | MPEG Layer III | 截圖 | 放 .vee 檔的資料夾（一個資料夾只放一個 .vee） |
| 每分鐘一個資料夾的匯出（廠牌不明） | G.722.1（.itu） | — | 含各分鐘資料夾（年-月-日-時-分）與 `sys.ini` 的那一層 |

另外可以加入：
- VDR 航跡紀錄；
- GateHouse AIS 的 CSV／ZIP；
- SHP 版海圖圖層（座標須為 WGS84 經緯度）。

一次選一份匯出。各格式多半是依實際匯出推定的，不是原廠格式文件：
- 各格式的細節與已知限制見[格式說明](scripts/vdr_review/FORMATS.md)；
- 各格式與解碼器跟什麼比過、結果與還沒驗的部分見[驗證報告](scripts/vdr_review/VALIDATION.md)；
- 各機型的驗收狀態見[驗收清單](scripts/vdr_review/ACCEPTANCE.md)。

## 開始使用

只需要 Chrome 或 Edge，不需安裝程式或 Python。

- **線上版**：開啟 <https://newqqo.github.io/vdr-review/>。頁面載入後，所有處理都在你的瀏覽器內完成。
- **離線版**：到 [Releases](https://github.com/newqqo/vdr-review/releases/latest) 下載以下其中一個，用 Chrome 或 Edge 開啟：
  - `vdr-review.html`（單一檔案）；
  - `vdr-review-colleague.zip`（含使用說明，請先完整解壓縮）。

1. 依上表選擇資料夾。瀏覽器顯示的「上傳」只是授權讀取，檔案不會離開電腦。
2. 按「開始載入」。預設「雙區」同時顯示航跡與逐字稿，在「直接打字」輸入句子。
   - Enter 完成一句，Shift+Enter 換行。打字中按播放列的 −3／＋3 或 Alt+←／→ 倒回重聽，正在打的句子不會被收起。Alt+,／Alt+. 可減速／加速（0.5×–2×）。
   - 打字時按 Alt+1–9 指定這一句（或剛記下那句）的講者；也可點句子上的講者或「未核」直接改。完整快捷鍵在打字框下方的「快捷鍵」。
   - 拖曳分隔線調整大小。從地圖下方開啟「事件」或「波形」，按工具列右端的「固定」可並看兩項工具。地圖上方可切換跟隨、船影與加入海圖圖層；拖曳地圖會取消跟隨，按「回到本船」恢復；不載入底圖時地圖會畫經緯線，左下角有比例尺。上方的「還原版面」會恢復預設配置。
   - 雷達／ECDIS 畫面可只看一台或並排比較幾台，也可暫時收起地圖。點圖放大後可縮放、拖曳，並直接播放／暫停、倒退或前進 3 秒。
   - 選錯資料夾或時段時，按上方「換資料夾／時段」重選。
3. 按「儲存案件」（或 Ctrl+S）存成 JSON 主檔，之後持續更新同一個檔案。有未存的內容時，按鈕上會出現黃點。瀏覽器暫存只供故障復原，不是正式存檔。
4. 換電腦或瀏覽器續做時，先載入同一份 VDR 資料夾，再按「開啟案件」選主檔。
   - 畫面上還沒有句子時，按「開啟案件」完整載入，包括事件筆記與校時。
   - 已有內容時，主要按鈕是「合併」，只加入句子。

核聽、校時、交接與匯出的詳細操作見[操作說明](scripts/vdr_review/GUIDE.md)。

## 資料與網路

- 錄音、逐字稿、AIS 與案件 JSON 只在本機瀏覽器處理，不會上傳。
- 地圖底圖預設向國土測繪中心 WMTS 下載圖磚。圖磚網址對應地理位置，對方可得知你瀏覽的地區與連線 IP。敏感案件請在開始載入前把「地圖底圖」選成「不載入底圖」，工具會記住選擇；載入後也可在地圖圖層切換。
- 瀏覽器會暫存每份錄音的逐字稿與設定，供故障復原；也會記住開過的資料夾和錄音索引（檔名、錄音時間與 SHA-256，不含錄音內容）。共用電腦用完後，按右上角「關於」裡的「清除此瀏覽器的所有案件暫存」，記住的資料夾和索引會一併清除；只清本案可用「匯出／其他 → ⋯ 其他」。清除不影響已存的案件主檔。
- 開啟工具時不會檢查更新。只有按下「檢查更新」或「下載離線版」才會連到 `newqqo.github.io`，不會送出任何案件資料。
- 原始 VDR 檔唯讀，工具不會修改。

## 更新

離線版按右上角「檢查更新」，有新版時會顯示版號、日期與更新內容連結。按「下載新版」後，工具會先驗證 SHA-256，不符就拒絕；通過後再按「儲存檔案」，存檔視窗預設的檔名就是目前開著的這個檔（例如同事包裡的「開啟VDR核聽工具.html」）；存到它所在的資料夾並選擇取代，下次開同一個檔就是新版。另存成別的名稱的話，舊檔還是舊版。工具不會自動覆蓋檔案，取代與否由你在存檔視窗確認。如果有尚未儲存的核聽內容，下載前會先提醒。

線上版的同一個按鈕是「下載離線版」，走相同的下載與驗證流程。

## 使用限制

- 濾波、放大只是聽辨輔助，不能證明原本聽不清楚的字句、講者身分或時鐘同步。
- 已實作的格式不代表 JCY-1800／1850／1900／1950 各機型都已實機驗證。驗收清單見 [ACCEPTANCE.md](scripts/vdr_review/ACCEPTANCE.md)。
- 缺段不是靜音的證據。來源雜湊與處理紀錄可追溯衍生檔，但不取代原始載體的保全。
- 本工具不是經認證的鑑定結果。正式引用前，請以原廠播放器與獨立時鐘核對。
- 各格式的推定方式、時間基準與已知限制見 [格式說明](scripts/vdr_review/FORMATS.md)。

## 開發

需要 Python 3.13、Node.js（CI 用 22）與 FFmpeg（測試以 FFmpeg 的輸出對照 G.726、MPEG 音訊與 Speex 的解碼）。缺少 Node.js 或 FFmpeg 時測試直接失敗，不會跳過後顯示通過。

```sh
python -m venv .venv
# 啟用 .venv：Windows 為 .venv\Scripts\activate，macOS／Linux 為 source .venv/bin/activate
python -m pip install -r scripts/vdr_review/requirements-test.txt
python scripts/vdr_review/build.py
python scripts/vdr_review/run_tests.py --root .
python scripts/vdr_review/check_public.py
```

- 原始碼在 `scripts/vdr_review/src/`。`build.py` 把各模組與授權全文內嵌成單一 HTML，不壓縮、不混淆，產出 `output/VDR核聽工具.html` 與 `output/VDR核聽工具_同事版.zip`。
- 模組分工、資料流、建置、測試與新增 VDR 格式的步驟見[架構說明](scripts/vdr_review/ARCHITECTURE.md)。`node scripts/vdr_review/check_types.js` 對開頭標了 `// @ts-check` 的模組做型別檢查，需要 TypeScript：`npm install --no-save --no-package-lock typescript@6.0.3`，或以環境變數 `VDR_TYPESCRIPT` 指向已有的 TypeScript 套件資料夾。
- 版本號的單一來源是 `scripts/vdr_review/VERSION`。`build.py --site <目錄>` 產出 GitHub Pages 目錄：`index.html`、`vdr-review.html`（兩者位元組相同）、同事版 ZIP 與 `version.json`。
- 改動流程見 [CONTRIBUTING.md](CONTRIBUTING.md)：先開 issue，再以 PR 合併。推送 main 只跑 CI。推送與 `VERSION` 相同的 `vX.Y.Z` 標籤才發版：`vdr-release.yml` 通過檢查與測試後，部署 Pages 並建立 Release。
- 測試使用合成資料。一般測試不需安裝瀏覽器。CI 與標籤發版另外用 Chrome 執行 `verify_integrity.py`，驗證覆誦刪除、跨工作階段重開、事件分頁、來源讀取失敗拒絕下載和離線期間無網路請求。瀏覽器測試項目見 [驗收清單](scripts/vdr_review/ACCEPTANCE.md)。
- 每次建置都會讀回 HTML 與 ZIP，核對內嵌建置資訊、`VERSION` 和檔案內容。分送前請重新建置，核對 HTML 的 SHA-256 並留存交付紀錄。
- Speex、MPEG 音訊、G.722.1、G.726、H.264、聲音活動波形，以及 MD5、SHA-256 與 CRC-32 的運算核心是 WebAssembly，以 base64 內嵌在 `src/` 的各模組。原始碼在 `scripts/vdr_review/wasm/`：`emit.js` 是本專案自寫的小型組譯器，各 `*.kernel.js` 描述一個核心，不需要外部編譯器。改了核心後執行 `node scripts/vdr_review/wasm/build.js` 重建；測試會確認內嵌的位元組與原始碼重建的結果完全相同。
- `python scripts/vdr_review/benchmark.py <舊版.html> <新版.html> --scratch <空的暫存目錄>` 用合成資料比較兩個建置的速度，並核對兩邊的輸出相同。它會執行 HTML 內嵌的程式，只用於自己建置的檔案。
- `scripts/vdr_audio_export.py` 是選用的命令列工具，用 FFmpeg 把 JRC AAC 紀錄重新封裝成核聽副本，不重新編碼；使用網頁工具不需要它。

### 公開內容檢查

本 repo 公開，只放工具原始碼與合成測試資料，不放任何真實錄音、逐字稿、案件檔或 AIS 匯出。

`check_public.py` 檢查所有 git 追蹤檔是否在白名單內、是否為 UTF-8 文字檔，並掃描本機路徑、電子郵件、金鑰等通用敏感字樣。CI 在每次 push 與 PR 都會執行。

真實案件用語（船名、人名、MMSI、日期等）不能寫進公開的檢查程式。請放在不進版控的 `local/sensitive_patterns.txt`，每行一個正規表示式（`#` 開頭為註解），推送前在本機執行 `check_public.py`。

## 授權

- 原創程式碼：[MIT License](LICENSE)，Copyright (c) 2026 newqqo。
- `scripts/vdr_review/src/g726.js`：G.726 解碼器，依 CCITT G.726（12/1990）建議書的文字獨立撰寫，沒有使用既有實作的程式碼。撰寫者在隔離的環境中只拿到建議書本文，以及 FFmpeg 解碼器的輸入與輸出資料（合成訊號、很大聲到會溢位的訊號、隨機碼字，2 到 5 位元各一組）；VDR 用的線性輸出換算（乘 4、限制在 ±65535 再取 16 位元）是比對這些輸出推得的。結果與 FFmpeg 的解碼逐樣本相同。程式碼依本 repo 的 MIT 授權。
- `scripts/vdr_review/src/speex.js`：移植自 libspeex 1.2.1，BSD 授權，見 [vendor/speex/COPYING](scripts/vdr_review/vendor/speex/COPYING)。
- `scripts/vdr_review/src/mp3.js`：移植自 [minimp3](https://github.com/lieff/minimp3)（CC0 1.0，公眾領域）。
- `scripts/vdr_review/src/g7221.js`：G.722.1 解碼器，依 ITU-T G.722.1（05/2005）建議書的文字獨立撰寫，沒有使用參考程式碼。撰寫者在隔離的環境中只拿到建議書本文、從建議書附件抽出的純數值碼表、一份用自己的話描述的行為說明，以及參考解碼器的輸入與輸出資料（ITU 測試向量，以及合成訊號的解碼結果），從沒看過參考程式碼。建議書沒寫明的整數運算細節（縮放、捨入、飽和），是比對這些輸出推得的。結果和 ITU 測試向量的參考輸出逐樣本相同。程式碼依本 repo 的 MIT 授權；碼表數值是互通必需的資料，取自建議書。G.722.1 可能涉及 Polycom 的專利（Polycom 另提供免權利金授權）。`tests/g7221_encoder.js` 是用同樣方式寫的測試用編碼器。
- `scripts/vdr_review/src/h264.js`：H.264 解碼器（只支援 HLD-B 畫面用到的 CABAC、I／P 畫面、4:4:4 等），依 H.264 標準 2003 年版（JVT-G050r1）與 2004 年 FRExt 修訂（JVT-L047d12）的文字獨立撰寫，沒有使用參考軟體或其他解碼器的程式碼。撰寫者在隔離的環境中只拿到這兩份標準文字，以及參考軟體 JM 9.2 解碼器的輸入與輸出（串流，與其解碼畫面或每張畫面的 MD5）；碼表數值取自標準。後來的 JM 版本與 FFmpeg 都依改版後的 4:4:4 規格，解不了這些串流，JM 9.2 依的正是 2004 年的文字。結果與 JM 9.2 的輸出逐位元組相同。程式碼依本 repo 的 MIT 授權。H.264 可能涉及專利。`tests/fixtures/h264_*.h264.b64` 是用 JM 9.2 編碼器從程式產生的圖案編出的合成測試串流（以 base64 文字存放）。
- `scripts/vdr_review/vendor/leaflet/`：Leaflet 1.9.4，BSD 2-Clause License，見 [LICENSE](scripts/vdr_review/vendor/leaflet/LICENSE)。
- 底圖圖磚由國土測繪中心提供，依其[使用條款](https://maps.nlsc.gov.tw/pro/use_clause.jsp)。

建置後的 HTML 內含完整原始碼與上述授權全文，見工具右上角「關於」；WebAssembly 核心在 HTML 裡是二進位，原始碼在本 repo 的 `scripts/vdr_review/wasm/`。

## English

A single-file, in-browser workbench for reviewing Voyage Data Recorder (VDR) audio. It shows the vessel track, AIS,
radar/ECDIS screens and the ship's state alongside, and lets you check transcripts sentence by sentence.

It runs entirely in Chrome or Edge, and recordings, transcripts and case files are never uploaded. It connects only in
these cases:
- for basemap tiles from Taiwan's National Land Surveying and Mapping Center, which the "No basemap" layer switches off;
- when you press "Check for updates" or "Download offline version". Downloads are SHA-256 verified and saved only where
  you choose.

Chrome and Edge remember the folders you open. An unchanged folder reuses the index kept in the browser instead of
reading every recording again; playback and export still re-hash each file they use. The interface is available in
Traditional Chinese, English, Japanese and Simplified Chinese.

Supported recordings:
- JRC JCY-1800/1850 (G.726) and JCY-1900 (AAC-LC) raw folders;
- FURUNO VR-7000/7000S Live Player extracts (Ogg Vorbis) and older FURUNO per-stream exports (16-bit PCM);
- HLD-B hourly folders (Ogg Vorbis audio, H.264 screens);
- per-file exports named `yymmdd,hhmmss,kind,sequence` (Danelec DM100 naming; MPEG-2 Layer II or Speex audio);
- Danelec `.vee` download files (MPEG Layer III);
- exports with one folder per minute (G.722.1 `.itu`).

Most of these layouts were inferred from real exports rather than vendor documentation. See the table above and the
format notes in [FORMATS.md](scripts/vdr_review/FORMATS.md) (Traditional Chinese). What each decoder was compared with,
on how much real data and with what result, is in [VALIDATION.md](scripts/vdr_review/VALIDATION.md) (with an English summary).

Open <https://newqqo.github.io/vdr-review/> or download the single HTML file from
[Releases](https://github.com/newqqo/vdr-review/releases/latest). Build and test with Python 3.13, Node.js and FFmpeg
as shown above;
[ARCHITECTURE.md](scripts/vdr_review/ARCHITECTURE.md) describes the modules, data flow, build and tests.

To report a problem or contribute, see [CONTRIBUTING.md](CONTRIBUTING.md); never attach real case data.

Filtering and amplification are listening aids, and the tool is not a certified forensic result.

Licences:
- Original code is MIT-licensed. That includes three decoders written independently from the standards' text, without
  code from any existing implementation:
  - The G.726 decoder was written from the text of CCITT Recommendation G.726.
  - The G.722.1 decoder (for exports with `.itu` audio) was written from the text of ITU-T Recommendation G.722.1 and
    its table values, without the reference code. G.722.1 may be covered by Polycom patents.
  - The H.264 decoder for HLD-B screens was written from the text of the 2003 H.264 standard and its 2004 FRExt
    amendment, without code from the reference software or any other decoder. It matches the JM 9.2 reference decoder
    byte for byte. H.264 may be covered by patents.
- The Speex decoder is a BSD-licensed port of libspeex.
- The MPEG Layer III decoder is a port of minimp3 (CC0).
- Leaflet is BSD-2-Clause.
