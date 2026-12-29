# 驗證報告

這份報告說明本工具「驗到什麼程度」：每種格式與解碼器跟什麼比過、用了多少資料、結果如何，以及還沒驗的部分。

- 解碼器重跑的基準版本為 1.17.0（commit `ebb8e4f`）。後續比對範圍見各節。解碼、讀取或時間處理的程式改動後，要重跑並更新這份報告。
- 實際案件資料不放進 repo。實檔結果只列統計數字，不列檔名、船名、日期或路徑。
- 這不是驗收報告。各機型在指定電腦與瀏覽器上的驗收見[驗收清單](ACCEPTANCE.md)，目前沒有任何機型完成驗收。
- 濾波放大只是聽辨輔助，不在本報告的比對範圍內；比對一律用未加工的解碼輸出。

## 1. 驗證層級

| 層級 | 意思 | 在哪裡做 |
| --- | --- | --- |
| A 合成測試 | 程式產生的資料，由 CI 在 PR 或推送至 `main` 時執行 | `tests/`、`verify_*.py` |
| B 實檔讀取 | 用實際匯出確認讀得出來，結構與推定一致 | 本機，只記統計 |
| C 參考比對 | 同一份輸入，與 FFmpeg、ITU-T 參考程式、JM 參考解碼器或原廠轉出的 WAV 逐樣本比對 | 本機，只記統計 |
| D 原廠播放軟體比對 | 同一時刻的船況、事件時間與畫面，與原廠播放軟體顯示的一致 | 本機，只記統計 |
| E 機型驗收 | 依驗收清單，在指定機型、電腦與瀏覽器上完整走過 | 尚未進行 |

「已實作」不等於「已驗證」。下面每一項都註明做到哪一層。

## 2. 解碼器

自行撰寫的解碼器都依標準文字或公開的參考程式撰寫，再與獨立的參考實作比對。「1.17.0 重跑」一欄是用 1.17.0 的程式（含 WebAssembly 加速核心）在本機重新比對的結果。

| 編碼 | 用於 | 實作 | 參考 | 1.17.0 重跑（實檔） | CI 合成測試 |
| --- | --- | --- | --- | --- | --- |
| G.726（3 位元） | JRC JCY-1800／1850 | 依 CCITT G.726（1990）建議書文字撰寫 | ① 原廠轉出的 16 位元 WAV；② 依建議書另寫的參考解碼器（`tests/g726_ref.js`） | #110 修正後重新比對（不是 1.17.0）：① 1 份匯出的 45 個分鐘檔（3 支麥克風各 15 分鐘，3,780 萬個樣本）逐樣本相同，只有每檔最後 32 位元組（86 個樣本）不同，原廠沒有讀到這一段；② 3 份匯出共 4,052 個分鐘檔，每 16 檔取 1 檔，254 檔（1.9 億個樣本）逐樣本相同（註 3） | `test_vdr_review.py`、`test_vdr_wasm.py`（與參考解碼器比對） |
| MPEG-2 Layer II | NVR-9000 命名（MPEG） | 內建 | FFmpeg `mp2float` | 1 份匯出的全部 120 檔（5.76 億個樣本）：樣本數相同；浮點最大差 7.1×10⁻⁶ 滿刻度（約 0.23 個 16 位元單位），各檔中位數 1.2×10⁻⁶；轉成 16 位元後最大差 2 個單位（註 1） | `test_vdr_dm100.py` |
| Speex 寬頻 | NVR-9000 命名（Speex） | 移植 libspeex 1.2.1 浮點解碼器 | FFmpeg `speex` | 1 份匯出的全部 332 個有內容的檔（約 16 億個樣本）：樣本數相同；只把低頻段的輸出高通濾波換成 FFmpeg 的做法時，相關係數最低 0.99992；換入 FFmpeg 已知的全部不同處時，最大差 3 個 16 位元單位（0.049% 的樣本）（註 2） | `test_vdr_speex.py` |
| MPEG-2 Layer III | Danelec `.vee` | 移植 minimp3 | FFmpeg `mp3float` | 2 份下載檔的全部 1,443 個時段、各 6 聲道（約 21 億個樣本）：依本工具的播放方式（每個時段先解前一時段的最後 5 個音框）與 FFmpeg 的連續解碼相比，長度相同，最大差 1 個 16 位元單位 | `test_vdr_mp3.py`、`test_vdr_vee.py` |
| G.722.1 | 每分鐘一個資料夾 | 依 ITU-T G.722.1 建議書文字撰寫 | ① 原廠轉出的 16 位元 WAV；② ITU-T 參考程式的移植（`tests/g7221_ref.js`） | 1 份匯出的全部 636 檔（6.1 億個樣本）與參考程式逐樣本相同，沒通過位元流檢查的同樣是那 13 個音框；24 個原廠 WAV 全部逐樣本相同 | `test_vdr_g7221.py`、`test_vdr_g7221_ref.py` |
| H.264（profile 144，4:4:4） | HLD-B 畫面（`.hlv`） | 依 2003 年版與 2004 年 FRExt 的標準文字撰寫，在 worker 解碼 | JM 9.2 參考解碼器 | 3 份匯出的全部 812 檔、12,856 張畫面：Y、Cb、Cr 全部相同；直接跳到各檔最後一張也相同（812／812） | `test_vdr_h264.py` |
| Ogg Vorbis | HLD-B、FURUNO VR-7000 | 瀏覽器內建 | 檔內最後的 granule position | HLD-B 3 份匯出的全部 3,591 個有內容的檔：解碼長度都等於最後的 granule（Chrome 158） | `test_vdr_hldb.py`、`test_vdr_furuno.py`（容器檢查） |
| AAC-LC | JRC JCY-1900 | 瀏覽器內建 | 原廠轉檔程式的 WAV | 這次沒有重跑（原廠 WAV 不在本機）。先前在 1 份匯出比對 4 分鐘：去掉第一個音框的編碼延遲後沒有時間差；VHF 完全相同，麥克風在 4 kHz 以下相同（以上是雜訊填補的頻段，依設計不同） | `test_vdr_formats.py`（容器與時間） |
| 16 位元 PCM | FURUNO 分檔匯出 | 直接讀取樣本 | — | 不需解碼 | `test_vdr_furuno_split.py` |

- 上表六種自行撰寫或移植的解碼器，1.17.0（WebAssembly 核心）在每個比對的檔案上，與加速前最後一版 1.13.0（純 JavaScript）輸出完全相同；在 Node 裡執行實際的 worker 訊息處理程式，結果也與直接解碼相同（不含瀏覽器裡 worker 的排程）。G.726 的輸出在 #110 改過（註 3），其他五種不變。
- 註 1：本工具把浮點轉成 16 位元時，負值乘 32768、正值乘 32767；FFmpeg 兩邊都乘 32768，所以最多差 2 個單位。Layer III 兩邊用同一倍數，最多差 1 個單位。
- 註 2：本工具依 libspeex 解碼。FFmpeg 的 Speex 解碼器在低頻段高通濾波等處與 libspeex 不同，所以不做調整直接比，相關係數最低只有 0.43；只換掉這個濾波就到 0.99992，差異來自這裡。本機沒有 libspeex，還沒有直接與它比對。
- 註 3：1.27.0 以前的 G.726 解碼與 FFmpeg 逐樣本相同，但 FFmpeg 有幾處與建議書不同：量化步階混合時保留了建議書要先截掉的小數，還原的訊號超出範圍時溢位成相反極性（聽起來是爆音）。與原廠 WAV 比對後改照建議書，所以不再與 FFmpeg 相同。

- CI 檢查內嵌的 WebAssembly 核心能由原始碼逐位元組重建（`test_vdr_wasm.py`）。
- AAC-LC 與 Ogg Vorbis 用瀏覽器內建的解碼器，結果可能隨瀏覽器版本不同；本機檢查用 Chrome。

## 3. 時間

各格式記錄時間的方式不同，本工具不自動改時間：資料檢核列出「VDR 時間 − 句內 UTC」，使用者在「錄音時間校正」自行決定。下表是在實際匯出上量到的關係（B 層）。

| 格式 | 時間依據 | 量到的關係 |
| --- | --- | --- |
| JRC JCY-1900 | 每筆錄音的時間戳 | 去掉 AAC 第一個音框的編碼延遲後，與原廠轉檔程式的 WAV 沒有時間差（4 分鐘）；船況數值比原始句子晚約 1 秒顯示，與原廠播放軟體相同 |
| JRC JCY-1800／1850 | 分鐘檔與記錄檔 | 記錄檔每筆的時間（秒＋5 毫秒的個數）與原廠播放軟體匯出的 CSV 相差 5 毫秒以內（1 份匯出、約 130 萬列；1.27.0 以前把單位當成 1/256 秒，最多早 0.22 秒）；雷達畫面沒有影像時間，依存放時間排列（存放的年份在 3,698 張畫面、跨三年上核對） |
| FURUNO 分檔匯出 | 15 秒區塊 | 依樣本數接續後，與區塊時間相差 0.6 秒以內；一份匯出的 GPS 日期早 1024 週（週數翻轉），會標出並扣除 |
| HLD-B | 檔名時間、NMEA 行首的 VDR 時間 | VDR 時間與 ZDA 相差 0.5 秒以內；音效卡漂移 14–114 ppm，因此每段連續錄音首尾相接、對齊檔名秒數（最大偏差 0.96 秒） |
| NVR-9000 命名（MPEG） | 檔名秒數、`Time :` 行 | 首尾相接 2 小時內與檔名秒數相差 0.1 秒以內；VDR 時間比 RMC 的 UTC 晚 0.9 秒 |
| NVR-9000 命名（Speex） | 檔名秒數、整秒 `TIME:` 行 | VDR 時間比 RMC 的 UTC 早 8–9 秒 |
| Danelec `.vee` | 15 秒時段頭（到微秒） | 首尾相接後與時段時間相差 0.25 秒以內；VDR 時間比 ZDA 的 UTC 晚約 0.4 秒；一份檔案記有一次 VDR 時鐘校正 |
| 每分鐘一個資料夾（G.722.1） | 資料夾名稱、`mNN.txt` 行首整秒 | VDR 時間比 RMC 的 UTC 晚 5 秒整 |

句內 UTC 含感測器輸出與傳輸延遲，所以上表是「VDR 時鐘與 GPS 句子」的差，不是與真實時間的差。

AIS 岸台會廣播自己的 UTC，錄音裡留有這些訊息，可以用船外的時間核對 VDR 時鐘。手上的錄音有九份收得到「直接取得 UTC」的岸台。下表是「VDR 時間 − UTC」，單位是秒；岸台那欄列出各岸台中位數的範圍，GPS 那欄列出各種句子中位數的範圍（B 層）。岸台只報到整秒，所以精度約 1 秒。

| 錄音 | 岸台數 | 減岸台 UTC | 減 GPS 句內 UTC |
| --- | --- | --- | --- |
| JRC JCY-1800／1850 | 4 | −0.48～+0.19 | −0.47～+0.15 |
| FURUNO VR-7000 | 3 | −0.32～−0.10 | −0.59～+0.56 |
| HLD-B | 7 | −0.69～+0.51 | −0.72～−0.30 |
| NVR-9000 命名（MPEG） | 3 | −1.23～−0.83 | −2.13～−0.50 |
| NVR-9000 命名（Speex），VDR 時間只到秒 | 2 | −1 | +6～+8.94 |
| `.vee`（一） | 4 | −1.12～−0.92 | −0.87～−0.37 |
| `.vee`（二），抽一半的時段 | 3 | −0.85～−0.75 | −4.43～−0.35 |
| `.vee`（三），抽三分之一的時段 | 2 | +0.49～+1.19 | −0.41～+0.39 |
| 每分鐘一個資料夾（G.722.1），VDR 時間只到秒 | 1 | −4 | −5 |

- 八份的 VDR 時鐘與岸台相差在 1.3 秒以內。G.722.1 那份慢 4～5 秒，岸台與 GPS 句子的結果一致。
- NVR-9000（Speex）那份，GPS 句子與 VDR 時間差 6～9 秒，岸台只差 1 秒：不準的是 GPS 句子。`.vee`（二）的 RMC 與 GGA 也差 4 秒多，ZDA 和岸台則相符。照這些句子校時會校錯。
- JRC 那份有兩座岸台的日期早 1024 週（GPS 週數翻轉），上表已扣除。
- 不是直接取得 UTC 的岸台不能用：九份錄音裡各有一座，差值的中間 90% 寬 7～61 秒，其中一座日期差一天。
- FURUNO VR-7000 那份另外和岸上 AIS 系統的原始紀錄（GateHouse CSV）比對。本船 AIS 的船位、航速、航向在整份錄音裡只出現一次的有 88 筆，VDR 時間與岸上收到同一筆的時間相差 −0.99～+0.87 秒，中位數 −0.37 秒。
- 兩艘船在同一時段的兩份錄音（JCY-1900 與 JCY-1800／1850）互相核對：一艘在航行中送出的 AIS 船位有 627 筆，另一艘的 VDR 收到其中 624 筆，內容完全相同；兩台 VDR 時間相差的中位數是 0.33 秒（含 AIS 傳送）。分別從兩份錄音算出的兩船最近時刻是同一秒。

這裡核對的是 AIS 句子的 VDR 時間。聲音與畫面另有自己的時間戳，還沒有用船外的來源（例如同一通話的 VTS 錄音）核對過。收不到岸台的錄音只能和 GPS 句子比較。

## 4. 船況、事件與畫面

六種格式曾與原廠播放軟體比對（D 層）。本節列出四種，FURUNO 分檔匯出與 HLD-B 的結果見第 5 節。

JRC JCY-1900 使用一份匯出與 JCY-1900 VDR Playback 1.00.0008 比對。

- 五個時刻的船況列（船位、艏向、對水航速、舵角、俥鐘、轉速、風、水深）一致；原廠數值比原始句子晚約 1 秒。
- AIS 目標清單：艏向、SOG、COG 相同；方位差 0.2° 以內、距離差 0.5% 以內（原廠用麥卡托航法計算）。
- 警報與俥鐘變化的時間一致。
- 記錄檔讀取與原廠轉檔程式的文字輸出逐行相同（4 分鐘、5,625 句）。
- 事件紀錄（event.evt）的代碼沒有公開：先依時間與 VDR 自己的警報句子對上（0.03 秒內），再依意義對照原廠使用說明書的警報與資訊清單。

JRC JCY-1800／1850（一份匯出、12.5 小時，JCY-1800／1850 VDR Investigative Software 2.0.0）：

- 十三個時刻、共 141 個畫面讀數（船位、艏向、相對風、對水與對地航速、船艏橫向航速、舵角、轉速、水深、俥鐘）全部一致；原廠畫面比記錄晚約 0–2 秒，水深最多晚 3.4 秒。
- 原廠匯出的 CSV（每一筆都匯出，約 130 萬列）：船位、艏向、風、航速、舵角、轉速、轉速指令、操舵模式、水深、俥鐘的有效數值逐筆相同，時間差在 5 毫秒以內（原廠只寫到百分之一秒）。差別只有兩種：匯出時勾了「包含無效」，所以原廠另列出記錄裡標為無效的值與空的水深句；原廠 CSV 的自動舵舵令不分左右。
- 警報（ALA）與事件（EVE）的列數相同，沒有逐筆比對內容。
- VDR 自己的事件紀錄（`Event` 資料夾）以錄音內容核對：序列埠輸入的恢復與該埠第一句同一秒，中斷在最後一句之後約 15 秒；雷達畫面中斷在最後一張之後 15 秒，恢復在第一張之後 0.8 秒。兩份錄音共約 560 次輸入與畫面中斷，沒有一次在恢復前又記一次中斷。
- 半小時內 120 張雷達畫面都讀得出來；抽一張比對，影像與時間相同。
- 聲音只比對了三個麥克風聲道，VHF 沒有比對。

JRC JCY-1800／1850（另外兩份匯出，同一套原廠軟體的 CSV）：

- 一份：艏向 56,401 筆、相對風 172,157 筆、轉速與轉速指令各 11,278 筆、船位 11,280 筆、計程儀 11,116 筆、水深 5,323 筆、舵角與操舵模式各 5,424 筆、俥鐘 214 筆全部相同。差別只有 233 筆原廠另列、記錄裡標為無效的對地航速，以及原廠 CSV 的自動舵舵令不分左右。
- 事件（EVE）逐列比對內容時，發現本工具沒有列出項目編號與名稱（#137 起列出）。
- 另一份：船位 2,419 筆相同；本工具另有 4,800 筆艏向與 9,600 筆對水航速，原廠 CSV 沒有列出。

FURUNO VR-7000（一份 Live Player 抽取資料，Live Player V5）：

- 四分鐘內抽看的相對風方向與速度、真風方向一致。真風速度兩邊不同：原廠把節數欄標成 m/s，本工具讀 m/s 欄。
- 一個時刻的 23 個輸入埠（序列 8、網路 15），最新一句的時間、句首與檢查碼全部一致；107 個數位輸入的狀態與文字全部一致。
- 警報歷史逐筆一致，時間差 1 毫秒以內。
- 雷達畫面選到同一張；原廠標的是 VDR 收到的時間，比本工具標的雷達自身時間晚約 2 秒。
- 這份錄音的原廠版面沒有顯示俥鐘與舵角，無從比對。

FURUNO VR-7000（另一份 Live Player 抽取資料、約 3 小時，Live Player V5，使用錄音自帶的版面）：

- 八個時刻（含慢速與半速倒俥、滿舵），船位、對地航速、對地航向、艏向、舵令、兩個來源的舵角、操舵模式、主機轉速與指令轉速、兩台計程儀、水深、相對風都一致（時間差 1 秒內；原廠的轉速捨去小數）。
- 錄到兩台以上設備時，這八個時刻原廠畫面的船位、航速、航向與艏向都和本工具選的同一台相同。
- 俥鐘有三個時刻不同：原廠在跳轉後先留著跳轉前的值，連續播放收到下一句才更新。更新後相同。
- 整段逐句比對：用 Live Player 自己的文字解讀規則（29 條）和本工具各讀一次 777,595 句，兩邊都有值的 353,462 個結果全部相同，包括側推器的指令與回應各 9,675 筆、推進指令 10,281 筆、主機轉速 10,283 筆、俥鐘 422 筆。原廠版面沒有顯示側推器，所以只有這種比對。
- 較舊機型（VR-3000）的分檔匯出不含版面，Live Player V4 顯示哪一台由使用者自己設定，沒有原廠的選擇可比。

Danelec `.vee`（一份 Sperry Marine VoyageMaster IV 的 LongTerm 下載檔、約 1 小時，VDR Explorer 5.24，使用錄音自帶的版面）：

- 五個時刻的艏向、轉向率、兩個來源的舵角、操舵系統、主機轉速、推進指令、側推器、計程儀、航程、對水與對地速度、水深都一致；艏向與轉向率在同一秒內各有對應的原始句子。
- 三個時刻的相對風一致。俥鐘在原廠有顯示的兩個時刻一致；另外三個時刻是跳轉後原廠空白，無從比對。
- 錄音起訖時間與一個雷達畫面的時間一致。
- 舵令：原廠整數顯示四個時刻，與換算值四捨五入後相同。全部 3,615 筆與實際舵角相比，實際舵角約晚 3 秒，相關係數 0.97。
- 舵機泵：原廠警報頁兩台泵的標籤與狀態一致。有左舵令時舵往左動的占 76%，有右舵令時往右的占 78%。這一小時兩台泵都在運轉、沒有警報，所以停止與警報只用合成資料測過。

Danelec `.vee`（另一份 LongTerm 下載檔、約 3 小時，同一版 VDR Explorer，使用錄音自帶的版面）：

- 九個時刻的兩個主機轉速（XDR）與原廠長條一致，側推器一個時刻一致；對地航速與艏向抽看相同。
- 其中一個時刻原始值是 1639，原廠畫成滿格前進，本工具列為無效。
- 原廠版面把兩個轉速標為 RESPONSE 與 ORDERS，但標為 RESPONSE 的先變，標示可能對調；沒有船方文件可以確認。工具從數值推定它是指令（#142）。

Danelec `.vee`（第三份下載檔、約 3 小時，同一版 VDR Explorer，使用錄音自帶的版面）：

- 抽看的時刻，艏向、轉向率、對水與對地航速、軸轉速、螺距與兩者的指令一致。
- 舵角由 Modbus 暫存器換算（#137）：六個時刻，換算值與原廠整數顯示在同一秒內一致（−10.3° 到 +14.4°）。全部 21,616 筆回覆的 CRC 都正確；和 10 秒後轉向率的方向一致，但相關係數只有 0.36（這段多在低速操船）。
- 舵令表標明只來自自動操舵，全程停在約 0.8°（手動操舵），所以沒有驗到變化。
- 同一批設備的開關狀態，版面把第 1–24 個位元各接到兩、三個不同的名稱，原廠的操舵與水密門頁不可能都對；本工具不解讀。

整段逐秒檢查（B 層，七份錄音、共約 14 小時：JRC 兩份、FURUNO 三份、Danelec 兩份）：

- 上面的原廠對照多半只抽看幾個時刻，看不出同一欄在兩台設備之間來回跳。所以另用每秒一列的數值 CSV，整段比較「一欄只用一台設備」（#168）改動前後。
- 來回跳的次數（前後兩秒一升一降，航速 0.15 節以上、角度 1° 以上）：一份的艏向 268 次、對地航向 2,076 次、對地航速 8 次，另一份的對地航速 816 次，第三份的對地航向 2 次，改動後都是 0。
- 第三份錄有兩套船位，最多差 20 公尺；改用同一套後，每秒位移的平均變化從 0.80 公尺降為 0.18 公尺。
- 另外四份的船位、航速、航向與艏向和改動前逐列相同。七份的其他既有欄位數值也都相同。
- 推進指令與側推器的新欄（#169）在四份裡有內容。和原廠的比對見上面的 VR-7000 與 `.vee`。

採 NVR-9000 命名的兩種格式及每分鐘一個資料夾的格式，船況、事件與畫面只做到 B 層（讀得出來、結構一致）。各格式尚未比對的項目見第 6 節。

## 5. 完整性

| 項目 | 做法 | 結果 |
| --- | --- | --- |
| 原始檔 | 載入時計算 SHA-256，記在案件與匯出的來源清單 | CI：`test_vdr_stream_hash.py`、`verify_integrity.py` |
| HLD-B 隨附的 `digest.txt` | 逐檔核對 MD5 | 實檔：全部相符，只有一個複本裡 0 位元組的音檔（列出並略過） |
| FURUNO 隨附的檢查清單 | 依原廠的文字模式 MD5 核對（遇 0x1A 停止，所以二進位檔只核對到第一個 0x1A） | 實檔：六份匯出的每一筆都相符 |
| NVR-9000 命名的畫面 | gzip 的 CRC-32 與長度 | 實檔：一份匯出的畫面檔都正確 |
| 匯出的調查成果 ZIP | 每個檔案的 SHA-256 與 `SHA256SUMS.txt` | CI：`verify_integrity.py` |
| Danelec `.vee` 沒讀的部分 | 建索引時把已讀段落以外的每個位元組歸類：時段頭其餘與不讀的已知區塊、填充、時段以外的檔頭與檔尾、不屬於任何已知區段的資料（在資料夾摘要列出） | 實檔：三份都沒有不屬於已知區段的資料；把附標記的畫面當成沒讀時，各檔約 42%–64% 會被列為認不得（#64 修正前漏讀的就是這些）。CI：`test_vdr_vee.py`、`verify_vee.py` |

**LongTerm 的檢查範圍**。未辨認的位元組為零仍可能漏讀整個子段，或只解到序列輸入的前幾筆。請分別比對時段目錄、檔尾索引、區塊長度與非音訊 CRC、各輸入的筆數、句子的檢查碼與跨時段接續。合成測試 `test_vdr_vee.py` 另驗證時刻交錯、異常輸入、快取重建及重新讀取時的雜湊。時間差須依各檔核對。

FURUNO 分檔匯出（三份 VR-3000 系列匯出，Live Player V4）：

- 抽看的輸入編號（序列標籤換算後）、各輸入最新一句與時間（到 1 毫秒）、數位輸入狀態、雷達畫面時間都一致；聲音沒有比對。
- 類比輸入的電壓和原廠顯示一致。換算後的舵角在兩份錄音裡和 RSA 句子走勢相同（相關 0.998、0.999，差距中位數約 1.2°）；這是兩套感測器各自的讀數，不是換算誤差。
- 另外兩份抽看各輸入最新一句與時間（到 1 毫秒），輸入編號也都一致。其中一份把原廠的儀表指定到對應輸入後，在七個時間點對照：俥鐘指令與回令（全速、半速、慢速前進）和當時最後一筆相同，主機轉速與對地航向等於前 2 秒內的讀數。
- 逐句比對：Live Player V4 的解碼規則是可以在播放器裡編輯的文字檔。照原文改寫後，和本工具一起跑三份匯出（一份原廠不能播，見下）的俥鐘、轉速、推進指令、舵角、轉向率、風、水深、對水航速與航向控制句子；兩邊都有值的約 41 萬筆全部相同。涵蓋每個俥鐘、副俥鐘與操作位置代碼的合成句也都相同。
- 兩個差別：句子裡空白的欄位，原廠顯示 0 或只有單位，本工具當成沒有資料；有設備省略操作位置的推進指令句，原廠不顯示手柄位置，本工具會讀（25,697 筆）。
- 以 XDR 送的兩個轉速，工具從數值推定哪個是指令（#142）。送這種句子的兩份錄音（這裡一份、上面的 `.vee` 一份）都判得出來：先到的次數是 32 比 0 與 23 比 4。切成 10 到 90 分鐘的片段重跑，不是相同結果就是不標，沒有相反的。另拿句子本身有標明的推進指令（PRC）與主機轉速（RPM）當成兩個沒標的轉速，也判出 PRC 是指令。沒有船方文件可以核對這兩份的代號。
- Danelec `.vee` 的接點（#234）：四份錄音各讀出 9、18、28、34 個有名稱的接點。`$PDAND` 兩份的變化次數和另一支獨立程式對原始位元的統計一致；水密門一小時共 45 次變化，和先前逐句核對的次數相同，原廠畫面有兩個時刻也對過。舵機泵的左右舵令接點作動後 3 秒內，實際舵角往該側走的有 234 次、往反方向 17 次、不動 5 次。其餘沒有和原廠播放軟體比對。長期儲存檔的索引（#235）181 筆與時段頭全部相符。
- 沒有比對的：以 XDR 送的俥鐘與轉速，因為原廠沒有對應的規則。另有一份匯出缺了清單上的大部分檔案，原廠以 MD5 不符拒絕播放，本工具照樣開啟並列出缺的檔。

HLD-B（三份匯出，HLD-B2 Playback）：

- 抽看的艏向、航向、航速、轉向率，各接點的名稱與狀態文字，以及畫面檔的影像內容都一致；聲音沒有比對。另外兩份也抽看了對水航速、風與水深，一致。原廠畫面的顏色略亮，因為兩邊用的影像色階範圍不同，還沒確認哪一邊和船上顯示相同。

## 6. 還沒驗的

- **原廠播放軟體比對（D 層）**：JCY-1900 做過一份，FURUNO VR-7000 兩份，JCY-1800／1850、FURUNO 分檔匯出、HLD-B 與 `.vee` 各三份；`.vee` 的 AIS 目標與警報、JCY-1800／1850 的 AIS 目標與 VHF 聲音、FURUNO 分檔匯出與 HLD-B 的聲音沒有比對。NVR-9000 命名（兩種）、每分鐘一個資料夾都還沒有。
- **機型**：JCY-1950 沒有實檔；JCY-1800 與 1850 沒有分開核對；FURUNO VR-7000／7000S 的抽取方法、韌體、涵蓋範圍與播放時鐘還要獨立確認。
- **機型驗收（E 層）**：都還沒做，包括在公司 8 GB 電腦上完整跑 4 小時的資料。
- **獨立時間來源**：聲音與畫面的時間戳，見第 3 節。
- **瀏覽器**：AAC 與 Vorbis 依賴瀏覽器內建解碼器；只在 Chrome 上檢查過。AAC 這次沒有重跑，與原廠 WAV 的比對只有先前的 4 分鐘。
- **Speex**：只與 FFmpeg 比對過，還沒有直接與 libspeex 比對。
- **介面**：中文輸入法實際打字、螢幕閱讀器都還沒有實際測試。

## 7. 怎麼重跑

- 合成測試見[驗收清單](ACCEPTANCE.md#synthetic-regression-checks)。CI 在 PR 或推送至 `main` 時執行完整的 pytest 與 Chrome 檢查，也可以手動執行。
- 實檔比對：本機程式把實檔的解碼結果與上表的參考逐樣本比對，記錄檔數、樣本數、最大差與相關係數。輸入是實際匯出，所以程式與結果不放進 repo。1.17.0 的重跑在 2026-12-17 進行，使用 Node 24.22.1、FFmpeg 8.1.2、JM 9.2 與 Chrome 158，同時解碼 1.13.0 以確認加速前後輸出相同。實檔只讀不寫，解碼結果比對後即刪除。

---

# Validation report (English)

The decoder rerun used 1.17.0 (`ebb8e4f`). The individual sections describe the scope of subsequent checks. Repeat the checks when decoding, reading or timing code changes. Real case data stays out of the repository. Only aggregate results are reported. No model has passed the [acceptance checklist](ACCEPTANCE.md).

**Levels.** A: synthetic tests in CI. B: real exports read and found consistent with the inferred layout. C: the same input compared sample by sample with FFmpeg, the ITU-T reference, the JM reference decoder or the vendor's own WAV export. D: the same moments compared with the vendor's playback software. E: model acceptance on a named computer and browser (not done for any model).

**Decoders.** Re-run on 1.17.0 on real exports (aggregates): MPEG-2 Layer II, all 120 files, equal sample counts, float difference at most 7.1e-6 of full scale (2 steps at 16 bits, from asymmetric float-to-int scaling); Speex, all 332 non-empty files, equal sample counts, correlation at least 0.99992 with FFmpeg once FFmpeg's different low-band high-pass is matched (not yet compared with libspeex itself); MPEG Layer III, both `.vee` files (1,443 periods x 6 channels) within one 16-bit step of FFmpeg as the tool plays them; G.722.1, all 636 files identical to the ITU-T reference port and 24/24 vendor WAVs identical; H.264 profile 144, all 812 files and 12,856 pictures identical to JM 9.2; Ogg Vorbis (browser), decode length equals the last granule on all 3,591 files. On every compared file the WebAssembly decoders of 1.17.0 equal the pure JavaScript decoders of 1.13.0. AAC-LC (browser) was not re-run; the earlier 4-minute comparison with the vendor converter is in section 2. G.726 was changed after 1.27.0 (#110) and compared again: 45 minute files (three microphones, 37.8 million samples) equal the vendor converter's WAV files except in the last 32 bytes of each file, which that converter does not read, and 254 of the 4,052 minute files (every 16th) equal `tests/g726_ref.js`, a decoder written separately from the Recommendation. Up to 1.27.0 the decoder equalled FFmpeg, which keeps scale factor bits the Recommendation truncates and lets loud signals wrap to the opposite polarity.

**Timing.** The tool never shifts time by itself; the "Data check" tab shows VDR time minus sentence UTC per source and the reviewer applies a correction. Measured offsets per format are in section 3. Nine recordings hold the UTC broadcast by AIS base stations that take it directly, a time from outside the ship good to about a second (table in section 3). In eight of them the VDR clock agrees with the shore to within 1.3 s; in the per-minute G.722.1 export it is 4 to 5 s slow, as the GPS sentences also say. In the NVR-9000-named Speex export the GPS sentences are 6 to 9 s off while the shore station differs by 1 s, so the sentences are wrong, not the clock; in one `.vee` file RMC and GGA are more than 4 s off in the same way. One FURUNO VR-7000 export was also compared with a shore AIS system's raw log (GateHouse CSV): 88 own-ship reports whose position, speed and course occur only once differ by −0.99 to +0.87 s, median −0.37 s. Two recordings made on two ships at the same time (JCY-1900 and JCY-1800/1850) were checked against each other: of 627 AIS positions one ship sent under way, the VDR of the other holds 624, all with the same contents; the two VDR times differ by 0.33 s in the median, AIS transmission included, and the closest approach worked out from either recording falls in the same second. This checks the VDR time of AIS sentences; the time stamps of sound and screens have not been checked against a source outside the ship, such as a VTS recording of the same call. JCY-1800/1850 log times agree with the vendor player's CSV within 5 ms over about 1.3 million rows; up to 1.27.0 the fraction was read in the wrong unit and times were up to 0.22 s early.

**Ship state, events and screens.** Six formats have been compared with the vendor's playback software. JCY-1900: five moments; values, AIS targets, alert and telegraph times, the log reader line for line, and the undocumented event codes by time and meaning. JCY-1800/1850 (one 12.5-hour export, Investigative Software 2.0.0): all 141 readings at thirteen moments agree; every valid position, heading, wind, speed, rudder, engine, steering mode, depth and telegraph value in the player's full CSV export (about 1.3 million rows) is identical; alarm and event rows were compared by count only; one radar picture compared, same image and time; the player's CSV drops the side of the autopilot rudder order. The VDR's own event log was checked against the recording itself: inputs are recorded as restored in the second of their first sentence and as lost about 15 s after the last, radar pictures as lost 15 s after the last one and as restored 0.8 s after the first, and in two recordings, with about 560 losses, none is recorded twice before it is restored. In two more exports the player's CSV holds the same valid values as well (in one, 56,401 headings, 172,157 winds, 11,278 engine speeds and as many speed orders, 11,280 positions, 5,424 rudder angles and 214 telegraph values; in the other, 2,419 positions, while the CSV leaves out 4,800 headings and 9,600 water speeds that the tool lists). Comparing the event rows one by one showed that the tool left out the item number and name (listed since #137). FURUNO VR-7000 (one Live Player extract, Live Player V5): relative wind and true wind direction, the latest sentence of 23 input ports, 107 digital inputs and the alert history (within 1 ms) agree; the player labels true wind in knots as m/s, and its layout for that recording showed no telegraph or rudder. In a second extract of about three hours, played with the recording's own layout, position, SOG, COG, heading, rudder order, both rudder sources, steering mode, engine speed and speed order, two speed logs, depth and relative wind agree at eight moments, slow and half astern and full rudder among them (within 1 s), and the player shows the same device as the tool wherever several send a value. The telegraph differed at three moments because the player keeps the value from before a jump until the next sentence arrives; after that it agrees. Reading all 777,595 sentences with the player's own text rules (29 of them) and with the tool gives 353,462 results on both sides, all identical, among them 9,675 orders and 9,675 responses of the thruster, 10,281 propulsion orders, 10,283 engine speeds and 422 telegraph values. Per-stream exports of the older VR-3000 hold no layout, so Live Player V4 shows whichever device its user wires up. Danelec `.vee` (one LongTerm file of about an hour from a Sperry Marine VoyageMaster IV, VDR Explorer 5.24 with the recording's own layout): at five moments heading, rate of turn, both rudder inputs, heading control, engine speed, propulsion demand, thrusters, speed and distance logs and depths agree; relative wind agrees at three; the telegraph agrees at the two moments where the player showed it. The rudder order agrees with the player's whole degrees at four moments, and over all 3,615 values the rudder follows about 3 s later (correlation 0.97). Labels and states of both steering gear pumps agree with the player's alarm page; both ran all hour without an alarm, so stopping and alarms were tested on synthetic data only. In another LongTerm file (3 hours, same player) both engine speeds sent as XDR agree with the player's bars at nine moments and the thruster at one; at one of them the raw value is the over-range 1639, which the player draws as full ahead and the tool marks invalid. The layout names the two speeds RESPONSE and ORDERS, but the one named RESPONSE moves first, so the names may be the wrong way round; no ship document was available to settle it. The tool now infers which of two such speeds is the order (#142). In both recordings that send them (this one and one FURUNO per-stream export) the result is clear: one speed was first 23 times against 4, and 32 against 0. Stretches of 10 to 90 minutes gave the same result or none, never the opposite. Given a propulsion demand (PRC) and an engine speed (RPM) without their names, it also picked the demand. In a third file (3 hours, same player) heading, rate of turn, water and ground speed, shaft speed, pitch and both orders agree at the moments looked at. Its rudder angle is converted from Modbus registers (#137): at six moments the converted value agrees with the player's whole degrees within the same second (−10.3° to +14.4°), and the CRC is right in all 21,616 answers; the angle and the rate of turn 10 seconds later go the same way, though the correlation is only 0.36, as much of the period is slow maneuvering. The order gauge says it shows the autopilot only and stayed at about 0.8° throughout, so changes in it were not checked. The layout gives each of the first 24 on/off states of the same devices two or three different names, so the player's steering and door pages cannot all be right and the tool leaves those states raw. AIS targets and alerts of `.vee` were not compared. FURUNO per-stream export (three VR-3000 series exports, Live Player V4): the input numbers, latest sentences and times (to 1 ms), digital states, radar times and analog voltages looked at agree; the rudder angle converted from an analog input follows the RSA sentences in two recordings (correlation 0.998 and 0.999, median difference about 1.2° between two separate sensors). In two more exports the input numbers, latest sentences and times (to 1 ms) agree as well; in one of them the player's gauges were assigned to the matching inputs, and at seven moments the telegraph order and answer (full, half and slow ahead) equal the last ones received, and engine speed and course over ground equal a reading from the last 2 seconds. The player's decoding rules are text files that can be edited in the player. Rewritten line for line and run next to the tool on every telegraph, engine speed, propulsion order, rudder, rate of turn, wind, depth, water speed and heading control sentence of three exports (one of which the player cannot play, see below), they give the same result for all of the roughly 410,000 values that both sides have, and for synthetic sentences with every telegraph, sub-telegraph and control location code. Two differences: for an empty field the player shows 0 or a bare unit while the tool treats it as no data, and the player does not show the lever position when the equipment leaves out the control location, which the tool reads (25,697 sentences). Telegraph and engine speed sent as XDR have no rule in the player and were not compared. One export lacks most of the files on its own list; the player refuses to play it because of the MD5 check, and the tool opens it and lists what is missing. HLD-B (three exports, HLD-B2 Playback): the heading, course, speed and rate of turn, contact names and state labels, and screen pictures looked at agree, and in two of them water speed, wind and depth as well; the player shows the pictures slightly brighter because it uses another video range. Audio of these two was not compared. The other formats are read and consistent (level B) but not compared with a vendor player. Contacts in Danelec recordings (#234): 9, 18, 28 and 34 named contacts in four recordings. In the two with `$PDAND` the numbers of changes equal a separate count of the raw bits, and the watertight doors changed 45 times in an hour, as counted earlier sentence by sentence; two moments were also checked on the vendor's screen. Within 3 s after a port or starboard order contact of a steering gear pump operated, the rudder moved to that side 234 times, to the other side 17 times and not at all 5 times. The rest has not been compared with the vendor's player. In the long-term file all 181 index entries agree with the period headers (#235).

**Unread parts of a .vee.** While indexing, every byte outside the sections read is counted as the rest of a period header or a known unread block, padding, outside the periods, or data in no known section, which the folder summary lists. On the three real files none is in no known section; with the tagged screens left unread (what was missed before #64) the same count flags about 42–64% of each file.

**LongTerm checks.** Zero unrecognized bytes can coexist with a skipped inner stream or a truncated serial parse. Check the directory, independent index, lengths, non-audio CRCs, input counts, sentence checksums and cross-period joins separately. The synthetic cases in `test_vdr_vee.py` cover interleaved clocks, damaged inputs, cache invalidation and digest checks on reread. Measure clock offsets for each recording.

**Not yet checked.** Vendor-player comparison for both NVR-9000-named formats and the one-folder-per-minute format; audio of the FURUNO per-stream export and HLD-B against the vendor players; AIS targets and VHF audio of the JCY-1800/1850; AAC re-run against the vendor WAVs; Speex against libspeex itself; JCY-1950 (no export seen); JCY-1800 vs 1850; the FURUNO VR-7000 extraction path; model acceptance including a 4-hour run on an 8 GB office computer; the time stamps of sound and screens against a source outside the ship; browsers other than Chrome for AAC and Vorbis; real IME typing and screen readers.
