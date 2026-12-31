# VDR 核聽工具

[English](README.md) · 繁體中文

在 Chrome 或 Edge 裡核聽船舶航行資料紀錄器（VDR）的錄音：所有聲道對齊在同一條時間軸，同時看當下的航跡、AIS 目標與雷達／ECDIS 畫面，邊聽邊打逐字稿。整個工具是一個 HTML 檔，可離線使用，不需安裝。

**錄音與案件檔只留在你的電腦，不會上傳。**

**[開啟線上版](https://newqqo.github.io/vdr-review/)** · **[下載離線版](https://github.com/newqqo/vdr-review/releases/latest/download/vdr-review.html)** · [能開我的錄音嗎？](#支援的-vdr-資料) · [一頁速查](https://newqqo.github.io/vdr-review/manual.html#quick) · [完整手冊](https://newqqo.github.io/vdr-review/manual.html)

**第一次用？跟著聽打七句。** 開雙螢幕，先打三句存檔，隔天用原電腦或換電腦接著打，再匯出七句核聽表。英文駕駛台對話與旁白都由 AI 合成。

- [國語旁白、繁中畫面（MP4，3 分 27 秒）](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-first-case.zh-TW.mp4) · [繁中練習包（ZIP）](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-practice-kit.zh-TW.zip)
- [英文旁白、英文畫面（MP4）](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-first-case.en.mp4) · [英文練習包（ZIP）](https://github.com/newqqo/vdr-review/releases/download/v1.68.2/VDR-practice-kit.en.zip)

練習包已含影片、工具（v1.68.1）和錄音。完整解壓縮後，用 Chrome 或 Edge 開啟 `START.html`。

![工具開啟合成範例：地圖上的本船與對方船、雷達與 ECDIS 畫面、兩個聲道的波形與逐字稿編輯區](docs/vdr-review.png)

*圖中是另附的兩分鐘合成範例（英文介面），船舶、航跡與畫面都是虛構的。*

## 功能

- **[聽](scripts/vdr_review/GUIDE.md#播放與時間軸)**：隨時切到同一時刻的另一個聲道，也可以幾個聲道一起聽，各自放左耳或右耳。可略過靜音，或每說完一段就停；聽不清楚的那段，按一下就一直重播。「加強音」壓低主機聲與風聲，並放大小聲的話。
- **看本船與周圍的船**：[地圖](scripts/vdr_review/GUIDE.md#地圖與-ais)上的本船與 AIS 目標、[雷達／電子海圖（ECDIS）](scripts/vdr_review/GUIDE.md#雷達電子海圖ecdis)跟著播放位置走，同時列出艏向、航速、舵角、俥鐘、轉速、風、水深與作動中警報。[AIS 目標表](scripts/vdr_review/GUIDE.md#ais-目標)列出距離、方位、CPA、TCPA，以及每艘船最接近的時刻。
- **找關鍵時刻**：[逐字稿、俥鐘變化、警報與開關](scripts/vdr_review/GUIDE.md#事件)依時間排在同一份清單，也可改成每種警報一列，看響過幾次、持續多久、多久才確認；定位中斷與推算船位會標明；各廠共用的警報代碼與 JRC 錄音機自己的事件紀錄附上意義；[曲線](scripts/vdr_review/GUIDE.md#航行曲線)涵蓋整段錄音；可[搜尋](scripts/vdr_review/GUIDE.md#操船)倒俥、大舵角與航速驟降。
- **[寫逐字稿](scripts/vdr_review/GUIDE.md#逐字稿)**：每句的起訖取自剛聽到的聲音；幾個聲道一起聽時，記在有人說話的那個。可標記講者、覆誦、疊話與聽不清楚。想[用轉錄工具產生初稿](scripts/vdr_review/GUIDE.md#用轉錄工具產生初稿)，可匯出「轉錄用 WAV（ZIP）」略過長靜音。下載後按 Ctrl+S 儲存案件，並保留每個 WAV 隨附的時間對照 JSON，匯入字幕時可用它把每句對回原錄音。轉錄工具另外給了有[講者編號](scripts/vdr_review/GUIDE.md#講者編號)的 TXT 時，同一位講者的句子可以一次取名。
- **[校時](scripts/vdr_review/GUIDE.md#校時)**：用 AIS 岸台廣播的時間（船外來源）和 GPS 句子核對 VDR 時鐘，列出時鐘跳動與 GPS 週數翻轉。校正量由你填，工具不會自己改時間。
- **[交接](scripts/vdr_review/GUIDE.md#交接與匯出)**：案件存成一個 JSON 主檔，同事可以合併進自己的案件；成果包含各聲道的聲音、逐字稿、事件與 SHA-256 清單；任一段時間可勾選聲道存成 WAV，附字幕；逐字稿與事件清單可複製成表格貼到 Word 或 Excel；船況與原始 NMEA 句子可存成 CSV，雷達／ECDIS 畫面、航行曲線與地圖可存成 PNG；也可把一段時間（最長 10 分鐘）做成 MP4 影片。
- **[排版面](scripts/vdr_review/GUIDE.md#版面與快捷鍵)**　可選聽打、雷達畫面、操船、總覽或自訂版面。用雙螢幕時，按「版面」→「[第二個視窗](scripts/vdr_review/GUIDE.md#第二個視窗)」，逐字稿留在主視窗。
- **語言**：繁體中文、English、日本語、简体中文。匯出檔的檔名跟著介面語言；逐字稿不會被翻譯。

## 支援的 VDR 資料

| 機型或匯出方式 | 要選的資料夾 | 錄音 | 畫面 |
| --- | --- | --- | --- |
| JRC JCY-1800／1850 | 含 `Audio`、`Log` 的原始資料夾 | G.726 | 雷達 |
| JRC JCY-1900 | 含 `Internal_Storage` 的原始資料夾 | AAC-LC | 雷達／ECDIS |
| FURUNO VR-7000／7000S | Live Player 以 Furuno Format 抽取出的資料夾，含 `block.*` 與 `Track.txt` | Ogg Vorbis | 雷達／ECDIS |
| FURUNO 較舊機型，例如 VR-3000 系列（分檔匯出） | 含 `audio0.*`、`serial.*` 與 `Track.txt` 的資料夾 | 16 位元 PCM | 雷達 |
| Highlander HLD-B2、HLD-S2（HLD-B 匯出，每小時一個資料夾） | 含各小時資料夾（年月日時，10 位數字）的那一層 | Ogg Vorbis | H.264 影像 |
| NSR NVR-9000 等，檔名為「年月日,時分秒,種類,序號」 | 整份匯出，含各日期資料夾與設定檔資料夾 | MPEG-2 Layer II 或 Speex | 截圖 |
| Danelec 下載檔（`.vee`），也包括 Sperry Marine VoyageMaster IV | 放 `.vee` 檔的資料夾，或單獨拖進 `.vee` 檔 | MPEG Layer III | 雷達／ECDIS |
| 每分鐘一個資料夾的匯出（廠牌不明） | 含各分鐘資料夾（年-月-日-時-分）與 `sys.ini` 的那一層 | G.722.1（`.itu`） | — |

- 選它的上層也可以。裡面有多份錄音時，工具會列出來讓你挑一份。
- 壓縮檔請先解壓縮；光碟和隨身碟請先複製到電腦硬碟。
- 可另外加入 GateHouse 的 AIS 航跡（CSV 或 ZIP）和海圖圖層（SHP 版 ZIP，WGS84 經緯度），見[加入其他資料](scripts/vdr_review/GUIDE.md#加入其他資料)。
- 沒有 VDR 錄音、只有 GateHouse 的檔案時，也能播放船舶航跡，見[沒有 VDR，只看 AIS](scripts/vdr_review/GUIDE.md#沒有-vdr只看-ais)。
- 各格式怎麼讀，見[格式說明](scripts/vdr_review/FORMATS.md)；驗證到什麼程度，見[使用限制](#使用限制)。
- 表上沒有你的機型時，請開 issue 描述它的匯出，見[回報問題](#回報問題)。

## 開始使用

需要 Chrome 或 Edge。

- **線上版**：開啟 <https://newqqo.github.io/vdr-review/>。
- **離線版**：到 [Releases](https://github.com/newqqo/vdr-review/releases/latest) 下載 `vdr-review.html`；要轉給同事，用 `vdr-review-colleague.zip`，裡面是同一個檔，加上四種語言的簡短說明 `README.txt`。ZIP 請先解壓縮。
- **只想試操作**，可下載[兩分鐘合成範例](https://github.com/newqqo/vdr-review/releases/latest/download/vdr-review-sample.zip)，解壓縮後選 `SYNTHETIC_SAMPLE_FURUNO`。這份範例的人聲沒有字詞。要聽打七句，請選上方練習包裡的 `DEMO_VDR`。

1. 按「選擇 VDR 資料夾」，選上表所列的資料夾，也可以直接拖進來。瀏覽器寫「上傳」只是授權工具讀取檔案。
2. 知道事故時間就填上（不填就是整份錄音），按「開始載入」。船上時鐘和這台電腦的時區不同時，先展開「指定起訖／時區／案件名稱」，改「顯示時區」。
3. 按「播放」，在打字框輸入聽到的內容，按 Enter 記下一句。
4. 已有字幕可直接按「匯入」→「匯入 SRT」選字幕，核對聲道、音檔和時間後按「匯入到 M1」（依聲道而定）。按「[逐句核聽](scripts/vdr_review/GUIDE.md#確認匯入的句子)」，每句播完會停。核對好再按 Enter 確認本句並播放下一句。
5. 關閉前按「儲存案件」（Ctrl+S），保留案件主檔 `.vdr.json` 和原錄音。若瀏覽器改用下載，每次儲存都會多一份，請確認下載完成。
6. 下次看到「繼續：資料夾名稱」就按它，否則重選原來的 VDR 資料夾。核對時段後按「開始載入」。若沒看到上次的句子，按「開啟案件」選最新的 `.vdr.json`。要接著核對字幕，再按「逐句核聽」。
7. 交付時按「匯出」，選「可列印核聽表」給人看或列印、「複製到 Word／Excel」貼進報告，或「匯出調查成果（ZIP）」連同有逐字稿的聲道錄音一起交。

點工具右上角的「手冊」，就能離線看目前介面語言的速查和完整說明。[操作手冊](scripts/vdr_review/GUIDE.md)涵蓋每個畫面、匯出檔與[疑難排解](scripts/vdr_review/GUIDE.md#疑難排解)。下方各語言的線上版另附合成範例的操作截圖。

| 語言 | 可列印一頁 | 完整圖文版 |
| --- | --- | --- |
| 繁體中文 | [一頁速查](https://newqqo.github.io/vdr-review/manual.html#quick) | [完整手冊](https://newqqo.github.io/vdr-review/manual.html) |
| English | [Quick guide](https://newqqo.github.io/vdr-review/manual.en.html#quick) | [Full manual](https://newqqo.github.io/vdr-review/manual.en.html) |
| 日本語 | [クイックガイド](https://newqqo.github.io/vdr-review/manual.ja.html#quick) | [操作マニュアル](https://newqqo.github.io/vdr-review/manual.ja.html) |
| 简体中文 | [一页速查](https://newqqo.github.io/vdr-review/manual.zh-CN.html#quick) | [完整手册](https://newqqo.github.io/vdr-review/manual.zh-CN.html) |

**更新離線版**：依序按「檢查更新」、「下載新版」、「儲存檔案」，取代目前開著的 HTML 檔。下載檔的 SHA-256 不符時，工具會拒絕。線上版的同一個按鈕是「下載離線版」。

## 使用限制

- 這是個人專案，不代表任何機關或 VDR 廠商，也不是經認證的鑑定工具。正式引用前，請以原廠播放軟體與獨立時鐘核對。
- 格式多半是依實際匯出推定的，不是原廠文件。目前沒有任何機型完成[驗收清單](scripts/vdr_review/ACCEPTANCE.md)。
- 下列錄音有一部分內容和原廠播放軟體比對過：JCY-1900 一份、VR-7000 兩份，JCY-1800／1850、FURUNO 較舊機型、HLD-B 與 `.vee` 各三份。NVR-9000 命名與每分鐘一個資料夾的匯出還沒和原廠播放軟體比對；JCY-1950 沒有匯出檔可以測試。比對了什麼、結果如何、還有哪些沒驗，見[驗證報告](scripts/vdr_review/VALIDATION.md)。
- 九份錄音的 VDR 時鐘用 AIS 岸台廣播的時間核對過，精度約 1 秒，結果見[驗證報告](scripts/vdr_review/VALIDATION.md)。聲音與畫面的時間戳還沒有用船外的來源（例如同一通話的 VTS 錄音）核對過。
- AAC（JCY-1900）與 Ogg Vorbis（VR-7000、HLD-B）由瀏覽器解碼，只在 Chrome 上檢查過。
- 加強音只供聽辨，不能證明聽不清楚的字句或講者是誰。
- 缺段不是靜音的證據。雜湊與處理紀錄不能取代原始資料的保全。

## 資料與網路

- 錄音、逐字稿、AIS 與案件檔只在你的瀏覽器處理。原始 VDR 檔只讀取，不會修改。
- 只有你選擇下列項目時才會連網：
  - **地圖底圖**：預設不載入。選國土底圖（只涵蓋臺灣）時，會向國土測繪中心下載圖磚，對方可得知你瀏覽的地區與連線 IP。工具會記住選擇。
  - **「檢查更新」或「下載離線版」**：連到 `newqqo.github.io`，不會送出案件資料。
  - **點開網頁連結**。
- 瀏覽器會暫存逐字稿與設定，供故障復原；也會記住開過的資料夾、上次填的事故時間、時段、時區與案件名稱、上次的主檔位置、停下的位置與檔案索引，不含聲音。共用電腦用完後，按「關於」裡的「清除此瀏覽器的所有案件暫存」。已存的案件主檔不受影響。

## 回報問題

歡迎回報問題、提問與建議，請開 [issue](https://github.com/newqqo/vdr-review/issues/new/choose)，表單有中英文。

本 repo 公開。請不要附上真實錄音、VDR 檔、逐字稿、案件檔、AIS 匯出或真實案件的畫面截圖，也不要寫船名、人名、MMSI 或案件日期。遇到工具還讀不了的格式，請描述資料夾結構與檔名，日期用虛構的。

## 開發

AI agent 與程式要處理匯出檔時，請從 [`llms.txt`](https://newqqo.github.io/vdr-review/llms.txt)、[匯出檔的內容](scripts/vdr_review/GUIDE.md#匯出檔的內容)與[處理時請遵守](scripts/vdr_review/GUIDE.md#處理時請遵守)開始。

建置與測試需要 Python 3.13、Node.js（CI 用 22）與 FFmpeg。缺少 Node.js 或 FFmpeg 時測試直接失敗，不會跳過。

```sh
python -m venv .venv
# 啟用 .venv：Windows 為 .venv\Scripts\activate，macOS／Linux 為 source .venv/bin/activate
python -m pip install -r scripts/vdr_review/requirements-test.txt
python scripts/vdr_review/build.py
python scripts/vdr_review/run_tests.py --root .
python scripts/vdr_review/check_public.py
```

`build.py` 產出 `output/vdr-review.html` 與 `output/vdr-review-colleague.zip`。

- [CONTRIBUTING.md](CONTRIBUTING.md#參與方式)：資料規則、流程、發版、測試、輔助程式與[公開內容檢查](CONTRIBUTING.md#公開內容檢查)
- [ARCHITECTURE.md](scripts/vdr_review/ARCHITECTURE.md)：模組、資料流與新增 VDR 格式的步驟

## 授權

原創程式碼：[MIT License](LICENSE)，Copyright (c) 2026 newqqo。

### 第三方程式碼與資料

| 項目 | 來源 | 授權 |
| --- | --- | --- |
| [`src/speex.js`](scripts/vdr_review/src/speex.js) | 移植自 libspeex 1.2.1 | BSD，見 [COPYING](scripts/vdr_review/vendor/speex/COPYING) |
| [`src/mp3.js`](scripts/vdr_review/src/mp3.js) | 移植自 [minimp3](https://github.com/lieff/minimp3) | CC0 1.0（公眾領域） |
| [`vendor/leaflet/`](scripts/vdr_review/vendor/leaflet) | Leaflet 1.9.4 | BSD 2-Clause，見 [LICENSE](scripts/vdr_review/vendor/leaflet/LICENSE) |
| 底圖圖磚 | 國土測繪中心 | [使用條款](https://maps.nlsc.gov.tw/pro/use_clause.jsp) |

### 依標準文字撰寫的解碼器

下面三個解碼器依標準的文字獨立撰寫，依本 repo 的 MIT 授權。撰寫者各在隔離的環境中工作，只拿到這裡列出的資料。比對結果見[驗證報告](scripts/vdr_review/VALIDATION.md)。

- **G.726**，[`src/g726.js`](scripts/vdr_review/src/g726.js)
  - 沒有使用既有實作的程式碼。拿到的資料：CCITT G.726（12/1990）建議書本文，以及 FFmpeg 解碼器的輸入與輸出資料（合成訊號、很大聲到會溢位的訊號、隨機碼字，2 到 5 位元各一組）。
  - 解碼器起初對齊這些輸出。FFmpeg 有幾處與建議書不同，主要是量化步階的取整，以及太大聲時會溢位成相反極性；這些地方現在改照建議書，線性輸出則限制在 14 位元再乘 4。
  - 輸出與 [`tests/g726_ref.js`](tests/g726_ref.js)（依建議書逐區塊另寫的測試用解碼器）以及 JCY-1800／1850 原廠轉檔程式的 WAV 逐樣本相同；每個分鐘檔最後 32 位元組除外，原廠程式沒有讀到。
- **G.722.1**，[`src/g7221.js`](scripts/vdr_review/src/g7221.js)
  - 沒有使用參考程式碼，撰寫者也從沒看過。拿到的資料：ITU-T G.722.1（05/2005）建議書本文、從建議書附件抽出的純數值碼表、一份由他人用自己的話寫的行為說明，以及參考解碼器的輸入與輸出資料（ITU 測試向量，以及合成訊號的解碼結果）。
  - 建議書沒寫明的整數運算細節（縮放、捨入、飽和），是比對這些輸出推得的。輸出和 ITU 測試向量的參考輸出逐樣本相同。
  - 碼表數值取自建議書，是互通必需的資料。[`tests/g7221_encoder.js`](tests/g7221_encoder.js) 是用同樣方式寫的測試用編碼器。
  - G.722.1 可能涉及 Polycom 的專利。Polycom 另提供免權利金授權。
- **H.264**，[`src/h264.js`](scripts/vdr_review/src/h264.js)，只支援 HLD-B 畫面用到的部分（CABAC、I／P 畫面、4:4:4 等）
  - 沒有使用參考軟體或其他解碼器的程式碼。拿到的資料：H.264 標準 2003 年版（JVT-G050r1）與 2004 年 FRExt 修訂（JVT-L047d12）的文字，以及參考解碼器 JM 9.2 的輸入與輸出資料（串流，與其解碼畫面或每張畫面的 MD5）。碼表數值取自標準。
  - 後來的 JM 版本與 FFmpeg 都依改版後的 4:4:4 規格，解不了這些串流；JM 9.2 依的是 2004 年的文字。輸出與 JM 9.2 逐位元組相同。
  - `tests/fixtures/h264_*.h264.b64` 是合成測試串流，用 JM 9.2 編碼器從程式產生的圖案編出，以 base64 文字存放。
  - H.264 可能涉及專利。

[`src/mp2.js`](scripts/vdr_review/src/mp2.js)（MPEG-2 Layer II）也是原創程式碼，依 ISO/IEC 11172-3 與 13818-3 撰寫；其中合成窗（ISO/IEC 11172-3 表 B.3）的數值是從 FFmpeg 解碼器的輸出量得。

建置後的 HTML 內含完整原始碼；MIT、Speex 與 Leaflet 的授權全文在工具右上角的「關於」。WebAssembly 核心在 HTML 裡是二進位，原始碼在 [`scripts/vdr_review/wasm/`](scripts/vdr_review/wasm)。
