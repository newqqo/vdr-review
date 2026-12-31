# 架構說明

給要維護或擴充本工具的人：模組各管什麼、資料怎麼從資料夾走到畫面、怎麼建置與測試，以及新增一種 VDR 格式要改哪些地方。
操作方式見 [GUIDE.md](GUIDE.md)，各格式的推定與限制見 [FORMATS.md](FORMATS.md)，驗收狀態見 [ACCEPTANCE.md](ACCEPTANCE.md)。

English version below.

## 整體

- 工具是單一 HTML 檔，全部在瀏覽器裡執行：讀本機資料夾、解碼、顯示、匯出，都不上傳。只有使用者選了國土底圖時的圖磚，與使用者按下「檢查更新」時連網；預設不載入底圖。
- 原始碼在 `src/`，每個檔是一個模組。`build.py` 依固定順序把模組放進 `src/app.html` 的 `<script>`，每個模組只有一份，連同 Leaflet 與授權全文內嵌，不壓縮、不混淆。
- 樣式在 `src/styles/`，一個檔管頁面的一部分，第一行寫明屬於哪些模組。`app.html` 依序列出檔名，建置時接成一個 `<style>`。順序決定哪條規則有效，所以依視窗大小調整的 `sizes.css` 放在各部分之後。
- 模組之間不用 `import`。兩種寫法：
  - 能在 Node 測試的模組用 UMD：有 `module.exports` 時匯出，否則掛在全域（例 `VDR`、`DSP`、`VDRViewUtil`）。
  - 只在瀏覽器用的模組是 `const 名稱 = (() => { … })();`，例 `VDRLayout`、`VDRMapView`。
- 格式讀取與解碼的模組不碰 DOM；畫面模組不直接讀檔，只用載入時已解析好的資料。

## 模組

| 類別 | 檔案 | 負責 |
| --- | --- | --- |
| 介面語言 | `i18n.js`、`i18n_core.js`、`i18n_ui.js`、`i18n_editor.js`、`i18n_app.js` | 四種語言（繁中、英、日、簡中）的介面文字。只翻介面，不翻證據、逐字稿或案件內容。四種語言的鍵要同步。要給人看的錯誤用 `i18n.js` 的 `error()` 產生，換語言後能重新顯示。 |
| 格式辨識與讀取 | `vdr.js` | 從資料夾到紀錄：辨識是哪種格式、建立索引（`indexEntries`、`classify`），把 Log 讀成句子（`parseLog`），列出每個輸入送了哪些句子（`streamSummary`）。其他部分只用 `VDR` 這一個名稱：下面四個檔給別人用的函式也由它交出去。 |
| | `nmea.js` | NMEA 句子共用的部分：檢查碼、欄位、句內的時間與時鐘核對；重複的句子只算一次（`remembered`）；本船的船位、艏向與航速各用哪一台設備（`navSeries`、`navAt`）。 |
| | `ais.js` | AIS 訊息的解碼（`decodeAis`）：各船、岸台、助航設施、安全訊息與本船。 |
| | `conning.js` | 操船資料與警報：舵角、俥鐘、轉速等數值，俥鐘與警報每次改變的事件（`conningSeries`），時段內的事件，以及每種警報的發生與解除（`alarmTable`）。 |
| | `jrc.js` | JRC 的檔案：G.726 分鐘檔與 AAC 紀錄、兩種 Log、螢幕畫面、VDR 的事件紀錄、資料檢查與設定檔。 |
| | `furuno.js`、`hldb.js`、`dm100.js`、`vee.js`、`itu.js` | 各廠牌、各匯出格式的檔案結構、錄音紀錄、畫面與設定。格式不符就停止或計數略過，不猜測。 |
| | `vee_directory.js` | Danelec LongTerm 匯出檔每個時段的區段目錄、檔尾另存的索引與 CRC 核對，以及錄音自帶設定裡的聲道、操舵句子與接點名稱。只由 `vee.js` 使用。 |
| | `alignment.js` | 把一段連續錄音的各檔依樣本數接起來，再依檔名或檔頭時間整段平移的共用規則。 |
| | `gatehouse.js`、`charts.js` | 外部 AIS 航跡 CSV：另列的船名、呼號與長寬併入航跡，岸台與航標分開，重複的報位去掉；使用者自選的海圖 Shapefile ZIP。 |
| 解碼器 | `g726.js`、`mp2.js`、`mp3.js`、`speex.js`、`g7221.js`、`h264.js` | 音訊與 HLD-B 畫面的解碼。運算核心是內嵌的 WebAssembly，原始碼在 `wasm/`。 |
| 音訊與背景工作 | `stream.js` | 錄音索引（不把整段展開成 PCM）、依需要解碼與快取、缺段與重疊的品質統計。FURUNO 區塊與 `.vee` 錄音段含全部聲道，各聲道共用一次讀取與核對；每次匯出都重新讀。 |
| | `player.js` | 播放器：把 `stream.js` 讀出的短段接成一條連續的時間軸，管跳轉、換聲道、預先讀下一段，並告訴其他部分位置為什麼變了。可在 Node 測試。 |
| | `workers.js`、`worker.js`、`hlv_worker.js`、`integrity_worker.js` | Worker 池；音訊解碼、HLD-B 畫面解碼、畫面清單核對、FURUNO 區塊的索引和讀取與 HLD-B 檔的索引，各在自己的 Worker 執行。 |
| | `jobs.js` | 主執行緒從這裡派發音訊、畫面與驗證工作。音訊池、畫面解碼器與播放時解開 FURUNO 區塊的工作池跟著頁面，驗證用的工作池在每次掃描後關閉。`mix` 將背景工作傳回的音訊緩衝區包成 `Int16Array`，播放器以樣本數計算播放長度和 WAV 檔頭。 |
| | `dsp.js`、`media.js` | WAV 檔頭、音量包絡與有聲段、頻譜轉換、船體幾何；片段擷取與匯出的加強音。 |
| | `listen.js` | 播放用的混音與加強音：壓低穩定的底噪、拉近音量落差。加強音在音訊 Worker 執行，不影響匯出。可在 Node 測試。 |
| 案件與交接 | `case_file.js` | 案件檔的內容：讀進來的檔是否有效、舊版怎麼轉換、覆誦連到哪一句，以及寫出去的文字。只處理資料，可在 Node 測試。 |
| | `speakers.js` | 轉錄工具分出的講者：讀它的 TXT、和字幕對起來、替同一編號的句子取名，以及兩句併成一句時留下誰。只處理資料，可在 Node 測試。 |
| | `merge.js` | 兩份案件檔怎麼合成一份：哪些句子相同、誰改過或刪過、設定與事件筆記取哪一邊。只處理資料，可在 Node 測試。 |
| | `package.js` | 成果包：SHA-256、CRC-32 與 `SHA256SUMS.txt`，以及寫出 WAV 與 ZIP。錄音檔與檔案清單的雜湊、長時間工作中讓出時間給畫面也在這裡。可在 Node 測試。 |
| | `project.js` | 案件檔存到磁碟；也把前三個檔的函式集合成 `VDRProject`，主頁面的其他模組只用這個名稱。 |
| | `review_state.js`、`report.js` | 時間與事件筆記的規則，以及瀏覽器裡留著哪些逐字稿；核聽報表。 |
| | `local.js`、`update.js` | 瀏覽器記住的資料夾與索引（IndexedDB），以及由檔案內容算出的錄音識別碼（`recordingIdentity`）；檢查更新與離線下載。 |
| 主畫面 | `start.js` | 開始頁，從打開工具到按「開始載入」：選或拖入資料夾、找到哪幾份錄音、資料夾裡有什麼、事故時間與起訖、時區、案件名稱、開過的資料夾，以及瀏覽器裡還留著的逐字稿。`begin()` 交出選好的時段，不能載入時說明原因；載入期間鎖住本頁，失敗時由 `failed()` 帶著原因回來。可在 Node 載入。 |
| | `app.js` | 載入（AIS 與海圖檔、把選好的檔案變成工作階段），以及 `startMain`：建立各畫面、播放、把各部分接在一起。 |
| | `ships.js` | 沒有錄音、只有 AIS 檔時的主畫面，代替 `startMain`：自己走的時鐘、本船與對方船、船舶表與地圖。沿用 `view_map.js`、`view_targets.js`、`view_clock.js`、`view_seek.js` 與 `layout.js`，版面另外記住。`shipAt`（船在兩次報位之間的位置）、`pieces` 與 `silent` 可在 Node 測試。 |
| | `sources.js` | 依來源順序讀取及核對航行紀錄、.vee 診斷與畫面設定，建立雷達與 ECDIS 畫面清單。回傳可重用的索引項目，由 `app.js` 決定何時存進瀏覽器。 |
| | `areas.js`、`layout.js` | 版面的分區樹：分割、互換、移除、比例與版面檔（可在 Node 測試）；依樹放置各面板，管分隔線、頁籤、放大與偏好。面板只改位置，不搬動節點。 |
| | `second.js` | 第二個視窗：把逐字稿以外的面板節點搬過去，同步樣式、語言與夜間配色，轉送按鍵與地圖拖曳；關閉時搬回原位。 |
| | `night.js` | 夜間配色：把頁面自己的樣式逐色換成暗色，不另外維護第二套樣式。唯一放在 `<head>` 的模組，畫面出現前就執行。雷達、ECDIS 畫面與匯出檔不變。 |
| | `editor.js` | 逐字稿編輯面板。`trackContent` 判斷內容變更，`writeRecovery` 寫入瀏覽器暫存或安排重試。只有內容改變或載入案件時才通知其他面板。單純存檔仍更新狀態與檔案識別。 |
| | `lines.js` | 句子的編輯：分割、合併、依標點或聲音拆句、抽出、補覆誦、疊話、修剪，覆誦與原句的關係，以及復原時改了什麼。只改句子；按鈕、選取、訊息與存檔在 `editor.js`。純函式，可在 Node 測試。 |
| | `waves.js` | 逐字稿上方的句子條、各聲道的波形與有聲段：畫圖、同一頁的時間範圍、點選與拖曳起訖。句子與播放怎麼變由 `editor.js` 決定。可在 Node 載入。 |
| | `srt.js` | 讀 SRT 檔，依音檔說明、手動起點或轉錄用 WAV 的樣本區間對回錄音時間。匯入前先預覽，再由 `editor.js` 一次加進逐字稿。連聽跨段字幕時以相同規則核對案件的匯出紀錄與句子起訖。可在 Node 載入。 |
| | `heard.js` | 判斷哪些句子待確認、一段聲音裡有哪幾句話，以及幾句文字怎麼分這段時間。純函式，可在 Node 測試。 |
| | `typed.js` | 聽打的時間：記住每個聲道播過哪些、打了哪幾句，決定每句的起訖；倒回、換聲道、同時說話、改聲道與復原也在這裡。不碰畫面，可在 Node 測試。 |
| | `stretch.js` | 略過靜音與逐段播放：找下一段聲音，並在段落結束時停下或跳過。可在 Node 測試。 |
| | `piece.js` | 播放一句、波形上點的一段或剛聽到的聲音。跨段字幕可依 `srt.js` 給的原音區間連聽，播完停下或按「重複」從頭再播。連聽段次只留在記憶體。可在 Node 測試。 |
| | `view_util.js` | 畫面共用小工具：時間與長度的文字、依時間找最近一筆、長表分頁、下載檔案。儀器數值的共同規則也在這裡：哪些報告是同一台儀器（`grouped`）、某一刻是否還有值（`standing`）、多久算舊（`FRESH`、`HOLD`）。可在 Node 測試。 |
| | `view_vessels.js` | `ownTrack` 按時段涵蓋選本船 AIS 或 GPS，提供地圖插值與已收到的船位。船況和逐字稿只用當時已收到的船位。AIS 來源規則（VDR 與 GateHouse 不合併）、候選對方船、兩船尺寸、逐秒船體最近距離。對方船某一刻的位置與船體距離只在這裡算，曲線與「AIS 目標」共用。來源規則可在 Node 測試。 |
| | `view_map.js` | 地圖：底圖、歷史航跡、經緯線、比例尺、海圖圖層、船形、船影與跟隨。 |
| | `measure.js` | 量距：地圖上兩點的距離與真方位；放大的雷達／ECDIS 畫面以一段已知距離定比例後量距。計算可在 Node 測試。 |
| | `map_picture.js` | 地圖存成圖片時的重畫：海圖與航跡、經緯度文字、航標與岸台、船形、名稱與比例尺，最後把底圖鋪在下面。範圍、圖例與檔名由 `view_map.js` 決定。可在 Node 測試。 |
| | `view_plot.js` | 速度、艏向與船體距離的時間曲線；下方接操船曲線，共用時間軸、游標與讀值。 |
| | `view_trend.js` | 操船曲線：舵角與舵令、俥鐘、推進指令與轉速、螺距、側推器、轉向率、水深，以及同一時間軸的逐字稿。可在 Node 測試。 |
| | `view_moves.js` | 「操船」分頁的「找」：俥鐘各檔位、推進指令的倒俥與停俥、大舵角、軸反轉，以及操作與聲音密集的時段。和曲線讀同一份資料，不匯出。可在 Node 測試。 |
| | `view_radar.js` | 雷達與 ECDIS 畫面、放大檢視、選看哪幾個畫面。`createCache` 保留近期圖片，切換位置或隱藏畫面時取消不需要的 HLD-B 讀取。 |
| | `view_targets.js` | 「AIS 目標」：播放位置當下各船的距離、方位、CPA、TCPA 與船舶資料，或整段裡各船離本船最近的一刻；點一列設為對方船。計算可在 Node 測試。 |
| | `view_gauges.js` | 操船面板的圖示：船形（相對風、橫移）、舵角條、俥鐘階梯。由 `view_conning.js` 使用。 |
| | `inputs.js` | 類比輸入與感測器接點（FURUNO 電壓、HLD-B 的 `$VRXDR`）：依錄音自帶的設定命名、換算；句子裡自帶名稱的開關照原名列出；沒有標準句子時補上操船資料的舵角、舵令、轉速。可在 Node 測試。 |
| | `view_digital.js`、`view_conning.js`、`view_raw.js` | 輸入訊號（接點與類比輸入）、操船資料、原始句子三張表。操船資料的列與數值（`rowsOf`）不需要頁面，可在 Node 測試。 |
| | `view_alarms.js` | 「事件」頁籤的「依警報」：每種警報一列與其 CSV；由 `view_events.js` 建立，統計在 `conning.js` 的 `alarmTable`。 |
| | `view_events.js` | 警報與事件、JCY-1900 事件紀錄與資料檢查、事件序列與其 CSV。 |
| | `view_ship.js` | 播放列下方的當下船況；聽寫 CSV 每句附的船況欄。數值（`stateOf`）不需要頁面，可在 Node 測試。 |
| | `view_sound.js` | 播放列的「聲音」：音量、靜音、加強音，以及和目前聲道一起聽的其他聲道（可分左右耳）。只影響播放，不影響匯出。 |
| | `view_streams.js` | 資料流清單、時鐘核對、VDR 版本、本聲道資料狀況。 |
| | `view_clock.js` | 錄音的時鐘：校正秒數與依據、錄音裡的位置與時間互相換算（`at`、`place`）、校正面板與「跳轉」欄。校正只移動聲音，句子、警報與畫面的時間不動。可在 Node 載入。 |
| | `view_notes.js` | 事件筆記：讀出每行的時間、標在曲線與事件序列上的記號、讀不出或不在時段內的行，以及「記下此刻」的一行輸入。可在 Node 載入。 |
| | `view_seek.js` | 進度條與下方的總覽：刻度、已打的句子、缺段、事故時間，以及事件與輸入變化的記號。可在 Node 載入。 |
| | `view_coverage.js` | 「資料檢核」的圖：各聲道、儀器數值、AIS 與畫面在哪些時段有資料；比平常間隔長得多才算缺口。可在 Node 載入。 |
| | `export_range.js` | 「匯出」裡選的起訖與聲道，音檔、逐字稿和影片共用。 |
| | `export_text.js` | 逐字稿的文字檔：核聽表 CSV（每句一列，附當時的船況）與字幕 SRT。句子由 `editor.js` 提供。可在 Node 載入。 |
| | `view_values.js` | 數值 CSV：每隔幾秒取一次當時已收到的船位、航速、舵角、俥鐘與轉速等，不內插。可在 Node 載入。 |
| | `handin.js` | 交出成果：可列印核聽表、複製到 Word／Excel、核聽成果（ZIP）、交接檢查、表格 CSV、字幕與一句的錄音，以及說明做好了哪個檔。表與字幕的內容由 `report.js` 與 `export_text.js` 寫，聲音由 `export_wav.js` 做；由 `editor.js` 建立。可在 Node 載入。 |
| | `export_wav.js` | 匯出聲道 WAV、轉錄時間對照與來源清單。轉錄用 WAV 另由 `stretch.js` 選出要保留的樣本，只打包 WAV 與區間對照。 |
| | `export_video.js`、`mp4.js` | 把一段時間畫成影片：畫面、AIS 船位圖、船況、勾選聲道的逐字稿與聲音，用瀏覽器的 WebCodecs 編碼；`mp4.js` 收下編碼好的資料（每秒一個 Blob，不留在頁面的記憶體）並排出 MP4 檔案結構，可在 Node 測試。 |

### 畫面模組怎麼接

`startMain` 先組一個 `view` 物件：頁面工具（`$`、`tr`、`esc`、`html` …）、載入時段（`W0`、`W1`、`T0`、`DUR`）、資料（`S`、`CHS`），以及會變動的值。
會變動的值一律是函式，用到時才讀：`tz()`（時區）、`ofs()`／`ofsBasis()`（錄音時間校正）、`editor()`、`tNow()`。型別寫在 `types/globals.d.ts` 的 `VDRViewContext`。

開始頁的 `S` 是 `VDRFolderState`。`knownAs` 對同一次選取共用檔案清單識別 `identity` 和內容識別 `contents`，每次另查瀏覽器應接續的識別 `keptAs`。三者齊備後，`startMain` 和畫面模組用 `VDRLoadedFolder` 讀取同一個物件。

每個畫面模組有一個 `create(deps)`：`deps` 是 `view` 加上它另外需要的東西（例如 `au` 播放器、其他畫面給的函式），回傳別人會用的函式，通常有 `tick(t)`（播放位置改變時更新）與語言切換後的重繪。
模組不讀 `app.js` 的區域變數；要什麼都由 `create` 的參數明白傳入。後建立的模組要用先建立的模組時直接傳函式；反方向（例如對方船改變後要重畫地圖）則傳一個呼叫時才取用的箭頭函式。
建立順序與拆分前相同，所以事件監聽的註冊順序沒變。`startMain` 在最後的 `await au.ready` 之前都是同步執行，所有模組都建好後才會有回呼。

## 資料流：資料夾 → 索引 → 解碼 → 畫面

1. **選資料夾**（`start.js` 第 1 段）：`selectEntries` 交給 `VDR.indexEntries`，由 `vdr.js` 與各格式模組辨識格式、建立錄音、Log 與畫面的索引，並算每個檔的 SHA-256。同時讀幾個檔只有一種寫法：`vdr.js` 的 `mapLimit`（全部讀完一起交出）與 `orderedReads`（照順序一個一個交出，最多 16 MiB），由它交給各格式；有檔案讀不到時，都報清單上最前面的那一個。同一資料夾沒變時，`local.js` 從 IndexedDB 取回上次的索引，內容的 SHA-256 和寫入時相同才用；錄音識別碼（`recordingIdentity`）由檔案清單與內容雜湊算出。
2. **選時段**（`start.js` 第 2 段）與 **AIS CSV**（`app.js` 第 3 段，`gatehouse.js`）。只開 AIS 檔時，時段取自檔案；按下「開始載入」由 `ships.js` 接手，不走以下各步。
3. **載入**（`app.js` 第 4 段）：錄音一可以載入，`readAhead` 就在背景讀表單上的時段（`readPeriod`，不碰頁面、不儲存），時段改了就停下重讀。按下按鈕時由 `start.begin()` 交出起訖、事故時間與案件名稱；`begun` 認出先讀的正是這個時段就接手，否則現在才讀。`sources.js` 依選好的錄音讀時段前後的 NMEA 與畫面清單。`app.js` 將紀錄交給 `navSeries`、`decodeAis`、`conningSeries` 和 `sourceIndex`，再以 `VDRStream.createStoreAsync` 建立音訊索引。需要聲音時，`jobs.js` 的 `decodeChannel` 把紀錄交給解碼器。
4. **主畫面**（`startMain`）：建立各畫面模組。播放時 `tick()` 依序呼叫地圖、曲線、雷達、數位輸入、操船、事件、原始句子、船況的更新；音訊解碼有進度時 `S.refresh` 更新資料狀況與逐字稿波形。逐字稿編輯由 `editor.js` 負責，匯出由 `handin.js`、`export_wav.js` 與 `package.js` 負責。

### 轉錄時間與逐句核聽

- 一般 WAV 的時間對照（第 1 版）從 `source_start_utc` 連續計時。轉錄用 WAV（第 2 版）的第 0 秒是第一個保留的樣本。`time_map.intervals` 從 `source_start_utc` 起算，以樣本數記錄各段 `[起點, 終點)`。各段長度總和為 `output_samples`，除以 `sample_rate` 得到 WAV 秒數。
- `srt.js` 把字幕在音檔中的原始秒數保留在 `srt_range`，再換算成相對案件 `t0_utc` 的錄音秒數 `start`、`end`。跨段的句子標記 `timing_review.reason = "srt_join"`。核對匯出紀錄與句子起訖後，才交給 `piece.js` 連聽各段原音。匯出後儲存案件，`extra.transcription_exports` 最多保留最近 100 筆時間對照。
- 句子的 `srt_speaker` 是轉錄工具寫的講者，記下後不再改；`srt_speaker_group` 是這一句跟著的編號，單獨指定講者後就拿掉。`spk` 和它相同，代表還沒有人指定講者。讀寫這兩欄的規則都在 `speakers.js`。
- `case_file.js` 可把重複的 `srt_source` 存入第 5 版案件的 `srt_sources`。句子用從 0 開始的 `srt_source_ref` 指向該表，單筆來源仍可直接寫在句子裡。讀取時會還原成 `srt_source`。
- `heard.js` 的 `draft` 判斷文字是否待確認。`st === 0` 且有 `srt_source`、`srt_source_ref` 或 `origNo` 其中一項就算，無序號的字幕也可能符合。`open` 另外納入起訖待確認（`timing_review`）與覆誦來源待確認（`repetition_review`）。
- `editor.js` 的 `goReview` 依 `open` 找出目前時段、正在聽的聲道中待確認的句子。「下一句待確認」只定位。「逐句核聽」每句播完即停，改字、選講者或調整起訖後，仍須確認文字才會接著播。一般編輯也可能把 `st` 改成 1，單靠這個值無法證明已聽過原音。
- `keepPlace` 把時段、聲道、播放位置與核聽中的句子記在瀏覽器的 `localStorage`。同一時段重開時，`goBack` 會核對句子識別碼和起點，回到仍待確認的那句，保持暫停。

## 建置

- `python scripts/vdr_review/build.py` 產出 `output/vdr-review.html` 與同事版 ZIP；`--site <目錄>` 產出 GitHub Pages 目錄。
- 各語的一頁速查與完整手冊共用一份 `GUIDE*.md`，`manual.py` 加上對應的 `FORMATS*.md` 附錄。繁中、英文、日文與簡中分別產生 `manual.html`、`manual.en.html`、`manual.ja.html`、`manual.zh-CN.html`，網址末尾加 `#quick` 可直接開啟一頁速查。
- `build.py` 以 `MANUAL` 常數內嵌離線手冊，右上角「手冊」用 Blob URL 開啟，無須執行腳本或載入外部資源。`--site` 另寫出網站版、改好連結的 Markdown 版與 `llms.txt`。
- `MAIN_MODULES` 是主頁面模組的順序：被用到的模組在前，`app.js` 最後。畫面模組放在 `layout.js` 之後、`app.js` 之前。
- Worker 也要用的模組各有自己的 `<script data-module="檔名">`；只有 Worker 用的（例 `g726.js`、`h264.js`）型別是 `text/plain`，頁面本身不執行。`WORKER_SRC`（`WORKER_BOOT`、各解碼器 `WORKER_CODECS`、`worker.js`）、`HLV_WORKER_SRC`（`h264.js`、`hlv_worker.js`）、`INTEGRITY_WORKER_SRC` 只是大綱，`{{檔名}}` 代表那個模組的內容；`workers.js` 的 `source()` 從頁面取出內容填入，再用 Blob URL 啟動。在 Node 裡讀建好的頁面用 `bench/page.cjs`。`furuno.js` 與 `hldb.js` 的 `JOBS` 是可以交給 Worker 的逐檔工作；Worker 不能用時由主執行緒做同一件事，結果與錯誤相同（`tests/test_vdr_block_jobs.py`）。
- `BUILD_INFO` 寫在最前面：版本（`VERSION`）、commit、所有原始檔的摘要（`source_digest`）與 commit 時間。同一個 commit 重建會得到位元組相同的檔案；建置後會讀回核對。

## 測試

- `python scripts/vdr_review/run_tests.py --root .` 執行 `tests/test_vdr_*.py`（pytest），需要 Node.js 與 FFmpeg，缺少就失敗，不會跳過。全部用合成資料。`--jobs 4` 讓每個測試檔各用一個程序、同時跑四個（CI 用這個），`--only test_vdr_ci.py` 只跑一檔。
  - 能在 Node 載入的模組直接用 `require` 測試，例如 `jobs.js` 的工作分派、`sources.js` 的畫面檔核對及 `view_vessels.js` 的本船航跡。部分既有畫面測試及 `bench/*.cjs` 仍靠標記擷取片段。移動這些程式時，優先改測模組介面並保留原本的斷言。
  - `test_vdr_benchmark.py` 在 Node 的簡化 DOM 裡跑建好的整頁（沒有 `matchMedia`、`requestAnimationFrame` 等），所以瀏覽器 API 要先確認存在再用。
- `verify_*.py`、`smoke_browser.py`：用 Playwright 開 Chrome／Edge 的瀏覽器檢查（各格式用 `*_fixture.py` 產生的合成資料夾），由 `browser_checks.py` 分組執行。每個 PR 由 `.github/workflows/vdr-browser.yml` 同時跑各組，和 `vdr-ci.yml` 的測試並行；發版前再跑一次 `verify_integrity.py` 與 `verify_sample.py`（載入 `sample_export.py` 產生、隨發版附上的合成範例）。
- `node scripts/vdr_review/check_types.js`：用 TypeScript 編譯器檢查開頭寫了 `// @ts-check` 的模組，不輸出檔案。畫面、聽打、播放、匯出與讀句子的模組都有，`vdr.js` 與 `jrc.js` 也有；還沒有的是其他廠牌的格式與各解碼器、`stream.js`、`media.js`、`dsp.js`、`local.js`、`update.js`、介面文字與各個 Worker。`app.js` 與 `editor.js` 也檢查，只略過 DOM 型別分不出的部分（哪一種元素）：不存在的名稱、模組沒有的函式、錯的引數與宣告後沒用到的名稱都找得到。TypeScript 由環境變數 `VDR_TYPESCRIPT`（套件資料夾）或 `require.resolve('typescript')` 取得；CI 以 `npm install --no-save --no-package-lock typescript@6.0.3` 安裝。各模組的全域名稱由這支程式宣告，只有別的模組或 Worker 才用的除外；其他全域名稱在 `types/globals.d.ts`。
- `check_public.py`：公開內容檢查（白名單與敏感字樣），見 [CONTRIBUTING](../../CONTRIBUTING.md#公開內容檢查)。
- `readme_screenshot.py`：用合成範例產生 README 的畫面 `docs/vdr-review.png`。
- `manual_pictures.py` 在每次發布時用合成範例產生四語截圖，放到網站的 `manual/`。每種語言各有 `manual.py` 的 `PICTURES` 列出的九張圖。圖檔語言代碼依序為 `zh`、`en`、`ja`、`zh-CN`。圖上編號與各語手冊的清單順序一致。截圖僅供網站使用，不寫入版本庫或工具。

## 新增一種 VDR 格式

1. 在 `src/` 新增格式模組（UMD，能在 Node 測試）：辨識路徑、建立索引、讀錄音紀錄、NMEA 與畫面、讀設定檔。依實例實作，格式不符就停止，不猜測。
2. 在 `vdr.js` 的辨識（`recognizedPath`、`listedPath`、`classify`）接上新格式，並在與其他格式同時出現時停止。
3. 音訊：新的編碼在 `stream.js` 讀紀錄，解碼器放進 `WORKER_CODECS`（`build.py`）與 `worker.js`。沿用既有編碼就只要紀錄與時間對齊（`alignment.js`）。
4. 在 `start.js` 顯示資料夾摘要，`local.js` 管索引快取（`indexFiles`；保留的欄位有變就把 `FORMAT` 加一），`sources.js` 讀航行紀錄（`navigationFiles`）和畫面（`readScreenFile`），`app.js` 的 `screenLabel` 提供畫面名稱。
5. 在 `view_radar.js` 的 `createCache` 裡加入解碼分派，在 `view_streams.js` 提供設定說明。
6. `export_wav.js` 的來源清單（`manifest`）加上 `source_format`、時間對齊規則與依據；這段文字是證據說明，要寫明是推定還是原廠文件。
7. 新模組加進 `MAIN_MODULES`（需要時也加進 Worker 清單），介面文字的鍵在四種語言都加上。
8. 測試與文件：`<格式>_fixture.py` 產生合成資料、`tests/test_vdr_<格式>.py`、`verify_<格式>.py`（加進 `browser_checks.py`）；更新四語 `FORMATS*.md` 與 `GUIDE*.md`、`ACCEPTANCE.md` 和兩份 README 的支援表。不要放任何真實錄音或案件資料。

---

# Architecture (English)

For people maintaining or extending the tool: what each module owns, how data goes from a folder to the screen, how
the build and tests work, and where a new VDR format plugs in. See [GUIDE.en.md](GUIDE.en.md) for operation,
[FORMATS.en.md](FORMATS.en.md) for format notes and [ACCEPTANCE.md](ACCEPTANCE.md) for acceptance status.

## Overview

- The tool is one HTML file that runs entirely in the browser: reading the local folder, decoding, display and export
  never upload anything. It connects only for basemap tiles when the user chooses an NLSC basemap (none by default)
  and when the user checks for updates.
- Sources are in `src/`, one module per file. `build.py` puts the modules, in a fixed order and each of them once, into
  script elements of `src/app.html`, with Leaflet and the license texts, without minifying.
- Styles are in `src/styles/`, one file for each part of the page; its first line names the modules it belongs to.
  `app.html` lists the files and the build joins them into one `<style>`. The order decides which rule wins, so
  `sizes.css`, which fits the page to the window, comes after the parts.
- Modules do not `import` each other. Two patterns:
  - Modules that are tested in Node are UMD: exported through `module.exports` when present, otherwise set as a global
    (`VDR`, `DSP`, `VDRViewUtil`).
  - Browser-only modules are `const Name = (() => { … })();`, for example `VDRLayout` and `VDRMapView`.
- Format readers and decoders never touch the DOM; views never read files, only the data parsed at load.

## Modules

| Area | Files | Owns |
| --- | --- | --- |
| UI language | `i18n*.js` | Interface text in four locales; never translates evidence, transcripts or case content. Keep the four locales in step. An error that people read is made with `error()` of `i18n.js`, so that it can be given again after a change of language. |
| Format reading | `vdr.js` | From a folder to records: which format it is and the index of its files (`indexEntries`, `classify`), the log read as sentences (`parseLog`), and what each input sends (`streamSummary`). The rest of the tool uses the one name `VDR`: what the four files below offer to others is handed out by it as well. |
| | `nmea.js` | What all NMEA sentences share: checksum, fields, the time inside a sentence and the check of the clock against it; working out once what is sent again and again (`remembered`); and which device gives the own ship's position, heading and speed (`navSeries`, `navAt`). |
| | `ais.js` | Decoding of AIS messages (`decodeAis`): vessels, base stations, aids to navigation, safety messages and the own ship. |
| | `conning.js` | Conning values and alarms: rudder, telegraph, engine speed and the others, an event for every change of a telegraph or an alarm (`conningSeries`), the events of a period, and when each alarm was raised and cleared (`alarmTable`). |
| | `jrc.js` | The files of JRC: minute files in G.726 and records in AAC, both kinds of log, screens, the recorder's own events, data checks and settings. |
| | `furuno.js`, `hldb.js`, `dm100.js`, `vee.js`, `itu.js` | Each vendor's or export's file layout, audio records, screens and settings. A mismatch stops or is counted, never guessed. |
| | `vee_directory.js` | The directory of sections of each period in a Danelec LongTerm export, the index kept at its end and the check of the CRCs; and the channels, steering sentences and contact names in the recording's own settings. Used by `vee.js` only. |
| | `alignment.js`, `gatehouse.js`, `charts.js` | Shared run-alignment rule; external AIS CSV, where names, call signs and sizes from rows of their own join the tracks, stations are kept apart and repeated reports are dropped; user-chosen chart Shapefile ZIPs. |
| Decoders | `g726.js`, `mp2.js`, `mp3.js`, `speex.js`, `g7221.js`, `h264.js` | Audio and HLD-B screen decoding, with WebAssembly cores built from `wasm/`. |
| Audio and workers | `stream.js`, `workers.js`, `worker.js`, `hlv_worker.js`, `integrity_worker.js`, `dsp.js`, `media.js` | Recording index and on-demand decoding with caching, and coverage statistics (the channels in one FURUNO block or `.vee` section share its reading and check; every export reads again); worker pools; WAV headers, envelopes, the Fourier transform, hull geometry, clips and the enhanced sound of exports. |
| | `jobs.js` | Dispatches work from the main thread. Audio and display decoders and the pool that unpacks FURUNO blocks while listening live with the page. Each scan closes its own verification pool after reading blocks or screens. `mix` wraps the transferred buffer in an `Int16Array` so the player can count samples for the duration and WAV header. |
| | `player.js` | The player: joins the short pieces read by `stream.js` into one continuous timeline, handles jumps, channel changes and reading ahead, and tells the other parts why the position changed. Testable in Node. |
| | `listen.js` | What is played: channels mixed together, and enhanced sound, which lowers steady noise and evens out the loudness. The enhancement runs in the audio worker; exports are not affected. Loads in Node. |
| Case and hand-off | `case_file.js` | What a case file holds: whether a file read in is valid, how older versions are taken over, which line a readback belongs to, and the text that is written. Data only, testable in Node. |
| | `speakers.js` | The speakers a transcription tool told apart: reads its TXT, matches it with the subtitles, names all lines of a number, and says who stays when two lines become one. Data only, testable in Node. |
| | `merge.js` | Two case files joined into one: which lines are the same, what either side changed or took out, and whose settings and notes count. Data only, testable in Node. |
| | `package.js` | The results package: SHA-256, CRC-32 and `SHA256SUMS.txt`, and writing WAV files and the ZIP. The hashes of the recording's files and of its file list, and the pauses that keep the page alive during long work, are here too. Testable in Node. |
| | `project.js` | Saves the case file to disk, and hands out the functions of the three files above as `VDRProject`, the one name the other modules of the page use. |
| | `review_state.js`, `report.js`, `local.js`, `update.js` | Time and note rules, and which transcripts the browser still holds; the review sheet; folders and indexes kept in IndexedDB, and the ids of a recording made from its files; update check. |
| Main screen | `start.js` | The first page, from opening the tool to "Load recording": a folder chosen or dropped, the recordings found in it, what they hold, the time of the accident or a period of one's own, the time zone, the name of the case, the folders opened before, and the lines still kept in this browser. `begin()` hands over the period chosen or says why it cannot be loaded; the page is locked while loading, and `failed()` opens it again with the reason. Loads in Node. |
| | `app.js` | Loading (AIS and chart files, and turning the files chosen into a session), and `startMain`: creates the views, owns playback, and wires the parts together. |
| | `ships.js` | The main screen when there is no recording but only AIS files, in place of `startMain`: a clock of its own, the own ship and the other one, the table of ships and the map. It uses `view_map.js`, `view_targets.js`, `view_clock.js`, `view_seek.js` and `layout.js`; its layout is kept apart. `shipAt` (where a ship is between two reports), `pieces` and `silent` are tested in Node. |
| | `sources.js` | Verifies and reads logs in source order, .vee diagnostics and display settings. Builds radar and ECDIS inventories and returns reusable entries for `app.js` to save in the browser. |
| | `areas.js`, `layout.js` | The tree of areas in a layout: split, swap, remove, proportions and the layout file (loads in Node); places the panels by that tree and handles dividers, tabs, enlarging and preferences. Panels change position only; their nodes are never moved. |
| | `second.js` | The second window: moves the nodes of any panel but the transcript there, keeps styles, language and night colors the same, passes on keys and map drags, and puts the panels back when it closes. |
| | `night.js` | Night colors: the page's own styles are rewritten color by color, so there is no second set to keep. The only module in the `<head>`; it runs before the first paint. Radar and ECDIS pictures and exports stay as they are. |
| | `editor.js` | The transcript editor. `trackContent` identifies edits and `writeRecovery` updates the browser copy or schedules a retry. Other panels get a notification on a content change or a case load. A save alone still updates the status and file identity. |
| | `lines.js` | What an edit does to the lines: splitting, joining, by punctuation or by sound, words taken out, readbacks, two people at once, silence cut off, the link from a readback to its line, and what a step back changed. The buttons, the selection, the messages and saving are in `editor.js`. Pure functions, testable in Node. |
| | `waves.js` | The strip of lines above the transcript, the waveform of every channel and the parts with sound: drawing, the page of time they share, clicks, and dragging a start or end. What happens to the lines and the player is up to `editor.js`. Loads in Node. |
| | `srt.js` | Reads an SRT, aligns it to the recording using a manual start or an export record (including a transcription WAV sample map), and previews the lines before `editor.js` adds them together. The same checks verify the export record and line endpoints for playback across cuts. Loads in Node. |
| | `heard.js` | Which lines need confirmation, which phrases a piece of sound holds, and how several lines share it. Pure functions, testable in Node. |
| | `typed.js` | The times of typed lines: remembers what was played of each channel and which lines were typed for it, and gives each line its start and end; also after going back, on another channel, for speech at once, lines moved to another channel, and undo. No page, testable in Node. |
| | `stretch.js` | Skipping silence and playing stretch by stretch: finds the next sound and stops or jumps at the end of a stretch. Testable in Node. |
| | `piece.js` | Plays one line, a part picked above the waveforms or what was just heard. A line across cuts can play the original intervals supplied by `srt.js` in order. It stops at the end or repeats the sequence. The sequence position stays out of the case. Testable in Node. |
| | `view_util.js`, `view_vessels.js` | Shared helpers (times and lengths as text, time lookup, paging, download; for instrument values, which reports are of one instrument (`grouped`), whether there is a value at a moment (`standing`), and from when it is old (`FRESH`, `HOLD`)); AIS source rules, target list, hull model, and where the other vessel was at a moment, which the curves and "AIS targets" share. `ownTrack` selects own AIS or GPS by coverage in the review window. The map can interpolate positions. The ship strip and transcript use only reports already received. Both modules load in Node. |
| | `view_map.js`, `view_plot.js`, `view_radar.js` | Map, time plot, radar and ECDIS screens. `createCache` keeps recent images and cancels obsolete HLD-B reads when seeking or hiding a screen. |
| | `view_targets.js` | "AIS targets": range, bearing, CPA, TCPA and data of each ship at the playhead, or for the whole period when each was closest. A row makes that ship the other vessel. The calculations load in Node. |
| | `measure.js` | The ruler: distance and true bearing between two points on the map; on an enlarged radar or ECDIS screen a known distance sets the scale first. The calculations load in Node. |
| | `map_picture.js` | Draws the map again for a saved picture: charts and tracks, the words of the grid, aids and base stations, ships, names and scale, and last the basemap underneath. What is in the picture, its legend and its name are up to `view_map.js`. Testable in Node. |
| | `view_trend.js` | Conning curves under the time plot: rudder and order, telegraph, propulsion order with engine and shaft speed, pitch, thrusters, rate of turn, depth, and the transcript on the same axis. Loads in Node. |
| | `view_moves.js` | "Find" in the conning panel: telegraph steps, astern and stop among propulsion orders, large rudder angles, reversed shafts, and periods with many orders and much sound. Reads the same lanes as the curves; nothing is exported. Loads in Node. |
| | `inputs.js` | Analog inputs and sensor contacts (FURUNO voltages, `$VRXDR` of HLD-B), named and scaled by the recording's own settings, and switches named in the sentence itself; stands in for rudder, order and speed where the recording has no sentence. Loads in Node. |
| | `view_digital.js`, `view_conning.js`, `view_raw.js` | Inputs (contacts and analog), conning values, raw sentences. The rows of the conning values (`rowsOf`) need no page and load in Node, as does the state in `view_ship.js` (`stateOf`). |
| | `view_gauges.js` | Pictures in the Conning panel, used by `view_conning.js`: ship with relative wind and sideways speed, rudder bars, telegraph ladders. |
| | `view_alarms.js` | "By alarm" in the Events tab: one row for each alarm, and its CSV. Created by `view_events.js`; the counting is `alarmTable` in `conning.js`. |
| | `view_events.js`, `view_ship.js`, `view_streams.js` | Alarms, JRC logs and checks, the event sequence and its CSV; the ship-state strip and transcript CSV columns; the stream list and data status. |
| | `view_sound.js` | "Sound" on the play bar: volume, mute, enhanced sound, and other channels heard with the current one, each in one ear or both. Playback only; exports are not affected. |
| | `view_clock.js` | The clock of the recording: its correction and the stated basis, places in the recording as times and back (`at`, `place`), the correction panel and the field to go to a time. The correction moves the sound only, never the times of sentences, alarms or pictures. Loads in Node. |
| | `view_notes.js` | Event notes: the time of each line, their marks on the curves and in the list of events, the lines that cannot be read or lie outside the period, and the one-line field of "Mark". Loads in Node. |
| | `view_seek.js` | The seek bar and the overview under it: ticks, typed lines, missing sound, the time of the accident, and the marks of events and of changes of the inputs. Loads in Node. |
| | `view_coverage.js` | The chart in "Data check": when each sound channel, kind of value, AIS and screen was recorded. A silence is a gap only when it is long for that source. Loads in Node. |
| | `export_range.js` | The times and channels chosen in "Export", shared by the audio, the transcript and the video. |
| | `export_text.js` | The transcript as text files: the review CSV, a row for each line with the ship's values at that moment, and the subtitles (SRT) of a channel. The lines come from `editor.js`. Loads in Node. |
| | `view_values.js` | The values as CSV: position, speed, rudder, telegraph, engine speed and others every few seconds, each the last report by then, never interpolated. Loads in Node. |
| | `handin.js` | What is handed in: the printable transcript, the table for Word and Excel, the results package (ZIP), the handover check, the review CSV, the subtitles and the sound of one line, and the messages that name the file made. `report.js` and `export_text.js` write what stands in the files, `export_wav.js` makes the sound; created by `editor.js`. Loads in Node. |
| | `export_wav.js` | Exports a channel WAV with its time alignment and source manifest. For a transcription WAV, `stretch.js` selects the samples to keep. The ZIP contains only each WAV and its sample map. |
| | `export_video.js`, `mp4.js` | Draws a stretch of time as a video: screens, an AIS plot, the ship's state, the transcript and sound of the channels ticked, encoded by the browser's WebCodecs. `mp4.js` takes in what is encoded (one Blob a second, outside the memory of the page) and lays out the MP4 file; it is testable in Node. |

### How the views are wired

`startMain` first builds a `view` object: page helpers (`$`, `tr`, `esc`, `html` …), the loaded window (`W0`, `W1`,
`T0`, `DUR`), the data (`S`, `CHS`), and the values that change while reviewing. Those are always functions, read when
used: `tz()`, `ofs()`/`ofsBasis()` (clock correction), `editor()`, `tNow()`. The shape is `VDRViewContext` in
`types/globals.d.ts`.

The start page uses `VDRFolderState` for `S`. Within one selection, `knownAs` shares the file list id (`identity`) and content id (`contents`).
It checks storage separately for the key used to resume work (`keptAs`). Once all three are known, `startMain` and the views use the same object as a `VDRLoadedFolder`.

Each view has one `create(deps)`. `deps` is `view` plus whatever else that view needs (the player `au`, functions of
other views), and it returns what others call, usually `tick(t)` for a new playback position and a language refresh.
A view never reads `app.js` locals; everything comes through `create`. A view created later gets functions of earlier
views directly; the other direction (for example redrawing the map after the target changes) is a lazy arrow function.
Views are created in the same order as before the split, so event listeners are registered in the same order, and
`startMain` runs synchronously until its final `await au.ready`, so no callback runs before every view exists.

## Data flow: folder → index → decoding → views

1. **Folder** (`start.js`, step 1): `selectEntries` hands the files to `VDR.indexEntries`; `vdr.js` and the format modules
   recognize the format, index audio, logs and screens, and hash every file. Several files are read at once in one way only: `mapLimit` (all results at the end) and `orderedReads` (one after another in order, at most 16 MiB), which `vdr.js` hands to each format; of files that cannot be read both name the first in the list. `local.js` returns the kept index for an
   unchanged folder, provided that its SHA-256 is still the one it was written with. The recording identity is computed from the inventory and content hashes.
2. **Window** (`start.js`, step 2) and, folded away as optional, **AIS CSV** (`app.js`, step 3, `gatehouse.js`). `S.addAis` takes a CSV after loading, from the map note shown when the window has no AIS targets. AIS files opened by themselves give the period; when "Load recording" is pressed `ships.js` takes over, without the steps below.
3. **Load** (`app.js`, step 4). As soon as a recording can be loaded, `readAhead` reads the period in the form in the background
   (`readPeriod`, which neither touches the page nor stores anything) and starts anew when it is changed. When the button is pressed,
   `start.begin()` hands over the start, end, time of the accident and case name; what was read ahead is taken over if `begun`
   finds it to be this very period, otherwise it is read now.
   `sources.js` reads the NMEA records and screen inventory around the review window. `app.js` passes the records
   to `navSeries`, `decodeAis`, `conningSeries` and `sourceIndex`, then builds the audio index with
   `VDRStream.createStoreAsync`. When a recording is needed, `decodeChannel` in `jobs.js` dispatches it
   to a decoder.
4. **Main screen** (`startMain`): creates the views. On playback `tick()` updates the map, plot, screens, digital
   inputs, conning, events, raw sentences and ship state in turn; `S.refresh` reports decoding progress to the data
   status and the editor's waveforms. `editor.js` handles transcripts; `handin.js`, `export_wav.js` and `package.js`
   handle exports.

### Transcription times and review by ear

- A regular WAV uses a continuous time alignment (version 1) starting at `source_start_utc`. A transcription WAV
  (version 2) starts at the first retained sample. Each `[start, end)` pair in `time_map.intervals` counts samples
  from `source_start_utc`. The lengths add up to `output_samples`. Divide by `sample_rate` for the WAV duration in seconds.
- `srt.js` preserves the subtitle times in seconds on the transcribed audio in `srt_range`. It maps them to `start`
  and `end` in seconds from the case's `t0_utc` on the recording. A line across a cut gets
  `timing_review.reason = "srt_join"`. It checks the export record and line endpoints before giving `piece.js`
  the original intervals to play in sequence. Saving the case after export keeps up to the last 100 time
  alignments in `extra.transcription_exports`.
- `srt_speaker` on a line is the speaker the transcription tool wrote and never changes. `srt_speaker_group` is the
  number the line follows, removed once the line is given a speaker by itself. If `spk` equals it, nobody has assigned
  a speaker yet. The rules for both are in `speakers.js`.
- `case_file.js` can store repeated `srt_source` entries in the version 5 case table `srt_sources`. A line refers to
  the table by a zero-based `srt_source_ref`. Single sources can still appear inline. Loading restores `srt_source`.
- In `heard.js`, `draft` means the words need confirmation. It requires `st === 0` and at least one of `srt_source`,
  `srt_source_ref` or `origNo`. This includes unnumbered subtitles. The `open` check also includes pending times
  (`timing_review`) and readback sources (`repetition_review`).
- In `editor.js`, `goReview` uses `open` for the current window and the channels being heard. "Next to confirm"
  moves silently. "Review by ear" stops after each line. Editing words, speakers or times still leaves the words
  pending until confirmation starts the next line. Ordinary edits can also set `st` to 1, so that value alone
  cannot establish that someone heard the recording.
- `keepPlace` saves the period, channel, playback position and line under review in the browser's `localStorage`.
  When the same period reopens, `goBack` checks the line ID and start time and returns to the line if it is
  still pending. Playback stays paused.

## Build

- `build.py` writes `output/vdr-review.html` and the colleague ZIP; `--site <dir>` writes the GitHub Pages directory.
- Each language shares one `GUIDE*.md` between its quick guide and its full manual. `manual.py` appends the matching
  `FORMATS*.md`. Traditional Chinese, English, Japanese and Simplified Chinese use `manual.html`, `manual.en.html`,
  `manual.ja.html` and `manual.zh-CN.html` respectively. Append `#quick` to open the one-page guide directly.
- `build.py` embeds the offline manual as `MANUAL`. "Manual" at the top right opens it from a Blob URL without
  scripts or outside resources. `--site` also writes the web edition, Markdown versions with working links and `llms.txt`.
- `MAIN_MODULES` is the order of the page modules: dependencies first, `app.js` last, views after `layout.js`.
- A module that a worker runs too has an element of its own, `<script data-module="name.js">`; one that only a worker
  runs (such as `g726.js`, `h264.js`) is of the type `text/plain`, which the page does not run. `WORKER_SRC`
  (`WORKER_BOOT`, the decoders in `WORKER_CODECS`, `worker.js`), `HLV_WORKER_SRC` and `INTEGRITY_WORKER_SRC` are only
  outlines, in which `{{name.js}}` stands for the text of a module: `source()` in `workers.js` fills it in from the page,
  and the worker is started from a Blob URL. `bench/page.cjs` reads a built page in Node. `JOBS` in `furuno.js` and
  `hldb.js` is the per-file work that a worker may do; without workers the page does the same itself, with the same
  results and errors (`tests/test_vdr_block_jobs.py`).
- `BUILD_INFO` comes first: version (`VERSION`), commit, a digest of all sources and the commit time. Rebuilding a
  commit gives byte-identical files, and every build reads its output back to check it.

## Tests

- `run_tests.py --root .` runs `tests/test_vdr_*.py` with pytest; Node.js and FFmpeg are required (missing tools fail,
  never skip). All data is synthetic. `--jobs 4` runs each file in a process of its own, four at a time (as CI does);
  `--only test_vdr_ci.py` runs one file. Use `require` for Node-loadable modules such as `jobs.js` (dispatch),
  `sources.js` (screen verification) and `view_vessels.js` (own track). Some view tests and benchmarks still extract
  snippets by markers. When moving those parts, prefer testing the module interface and keep the same assertions.
  `test_vdr_benchmark.py` runs the built page in a minimal Node DOM, so check that a browser API exists before using it.
- `verify_*.py` and `smoke_browser.py` are Playwright checks in Chrome/Edge on synthetic folders from the
  `*_fixture.py` scripts. `browser_checks.py` runs them in groups, side by side for every pull request
  (`.github/workflows/vdr-browser.yml`), beside the tests of `vdr-ci.yml`; releases run `verify_integrity.py` and `verify_sample.py` once more, which loads the synthetic
  sample that `sample_export.py` writes and every release attaches. `readme_screenshot.py` makes the README picture
  (`docs/vdr-review.png`) from the same sample. Each release runs `manual_pictures.py` in all four languages.
  It writes the nine views in `manual.py`'s `PICTURES` under `manual/`, with suffixes `.zh.png`, `.en.png`, `.ja.png` and
  `.zh-CN.png`. The pictures stay on the site. Each numbered list follows the labels in the corresponding picture.
- `node scripts/vdr_review/check_types.js` type-checks the modules that start with `// @ts-check` with the TypeScript compiler API, writing nothing.
  The modules of the views, typing, playing, exporting and reading sentences all do, and so do `vdr.js` and `jrc.js`; not yet the formats of the other vendors and the decoders, `stream.js`, `media.js`, `dsp.js`, `local.js`, `update.js`, the interface texts and the workers. `app.js` and `editor.js` are
  checked as well, except for what the DOM types cannot tell (which kind of element): names that do not exist, functions a module does not have, wrong arguments and names that are never used are found. TypeScript comes from `VDR_TYPESCRIPT` (a
  package folder) or `require.resolve('typescript')`; CI installs `typescript@6.0.3` with npm `--no-save`. It declares the global of each module
  itself, except those used only by another module or a worker; other globals are in `types/globals.d.ts`.
- `check_public.py` is the public-content check described in [CONTRIBUTING](../../CONTRIBUTING.md#public-content-check).

## Adding a VDR format

1. A format module in `src/` (UMD, testable in Node): recognize paths, index files, read audio records, NMEA, screens
   and settings, following observed exports and stopping on anything that does not match.
2. Recognition in `vdr.js` (`recognizedPath`, `listedPath`, `classify`), stopping when it appears together with another format.
3. Audio: records in `stream.js`; a new codec also goes into `WORKER_CODECS` in `build.py` and `worker.js`. Existing
   codecs only need records and their alignment (`alignment.js`).
4. Add the folder summary to `start.js`, the index cache to `local.js` (`indexFiles`; raise `FORMAT` when the kept fields change), log and screen reading to `sources.js` (`navigationFiles` and `readScreenFile`), and the display name to `screenLabel` in `app.js`.
5. Add screen decoding to `createCache` in `view_radar.js` and describe the settings in `view_streams.js`.
6. The receipt in `export_wav.js` (`manifest`): `source_format`, the alignment rule and its basis. This text is
   evidence; say whether it is inferred or from vendor documentation.
7. Register the module in `MAIN_MODULES` (and a worker list if needed) and add UI keys in all four locales.
8. Tests and docs: a `<format>_fixture.py` for synthetic data, `tests/test_vdr_<format>.py`, optionally
   `verify_<format>.py`. Update `FORMATS*.md` and `GUIDE*.md` in all four languages, `ACCEPTANCE.md` and both README tables. Never add real recordings or case data.
