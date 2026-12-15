# VDR 核聽工具

在瀏覽器內執行的單一 HTML 工具：離線讀取船舶航行資料紀錄器（VDR）的錄音、航跡與 AIS，邊聽邊校對逐字稿。

- 讀取 JRC VDR 原始資料夾（已實作 G.726 與 AAC-LC 格式）與 FURUNO VR-7000／7000S 以 Live Player 抽取的資料夾（Furuno Format：Ogg Vorbis 錄音與 NMEA，並比對抽取時的 MD5 檢查檔），以及較舊 FURUNO 機型的分檔匯出（每 15 秒各項內容各一檔，錄音為 16 位元 PCM）、HLD-B 匯出（每小時一個資料夾、每 5 分鐘一組 Ogg Vorbis 錄音、NMEA 與 H.264 畫面，並比對 VDR 自己的 MD5 清單），以及檔名為「年月日,時分秒,種類,序號」的分檔匯出（與 Danelec DM100 匯出相同的命名；錄音可為 MPEG-2 Layer II 或 Speex，畫面截圖也會依時間顯示）、Danelec 下載檔（單一 .vee 檔：每 15 秒一個時段，MPEG Layer III 錄音、NMEA 與 PNG 畫面），以及每分鐘一個資料夾、錄音為 G.722.1（.itu）的匯出，多聲道同步播放，以聲音活動波形定位、跳聽。
- 隨播放顯示雷達／ECDIS 畫面（寬螢幕時與地圖並排），以及播放位置當下的船況：船位、艏向、對地航向與航速、舵角、操舵模式、車鐘、轉速、風、水深（換能器下、龍骨下、水面下依句子分列，不互相換算）、作動中警報。數值都是播放位置當下或之前最後收到的一筆；超過 10 分鐘沒再收到的警報另外標出。
- 「事件序列」依時間列出聽寫句子、車鐘與操舵模式變化、各設備警報、門、文字訊息、數位輸入（如防火門、跳板）、JCY-1900 的 VDR 事件紀錄（麥克風自檢、VDR 警報、畫面中斷、開關機）與資料檢查儲存、事件筆記，點時間即跳到該處，可依類別篩選並匯出 CSV。
- 讀取 VDR 航跡紀錄與 GateHouse AIS CSV／ZIP，在地圖上與錄音同步顯示。
- 逐句輸入逐字稿，標記講者與已核狀態，可分割、合併、復原。
- 匯出 WAV 片段與時間對照 JSON 給任何支援 SRT 的轉錄工具，再匯回 SRT。全部聲道核聽表（CSV）每句附上句子開始時的船況。
- 案件進度存成 JSON 主檔，可合併他人進度而不覆蓋現有內容。
- 介面四語系：繁體中文、English、日本語、简体中文。切換語言不會改寫字幕或案件內容。

## 使用

只需要 Chrome 或 Edge，不需安裝程式或 Python。

- **線上版**：開啟 <https://newqqo.github.io/vdr-review/>。頁面載入後，所有處理都在你的瀏覽器內完成。
- **離線版**：到 [Releases](https://github.com/newqqo/vdr-review/releases/latest) 下載 `vdr-review.html`（單一檔案），或 `vdr-review-colleague.zip`（含使用說明，先完整解壓縮），用 Chrome 或 Edge 開啟。

基本流程：

1. 選擇單一 VDR 原始資料夾（含 `Audio`／`Log` 或 `Internal_Storage`；FURUNO 則選 Live Player 抽取出、含 `block.*` 與 `Track.txt` 的資料夾，或分檔匯出含 `audio0.*`、`serial.*` 與 `Track.txt` 的資料夾；HLD-B 選含各小時資料夾（年月日時，10 位數字）的那一層；「年月日,時分秒,種類,序號」分檔匯出選整份匯出（含各日期資料夾與設定檔資料夾）；Danelec 下載檔選放 .vee 檔的資料夾（一個資料夾只放一個 .vee）；每分鐘資料夾的匯出選含各分鐘資料夾（年-月-日-時-分）與 `sys.ini` 的那一層；一次選一份匯出）。瀏覽器顯示的「上傳」只是授權讀取，檔案不會離開電腦。
2. 按「開始載入」，播放錄音並在右側輸入。Enter 完成一句，Shift+Enter 換行。選錯資料夾或時段時，按上方「換資料夾／時段」重選。
3. 按「儲存案件」存成 JSON 主檔，之後持續更新同一檔案。瀏覽器暫存只供故障復原，不是正式存檔。
4. 換電腦或瀏覽器續做時，載入同一份 VDR 資料夾後按「開啟進度」選主檔。畫面還沒有句子時，按「開啟案件」完整載入，包括事件筆記與校時；已有內容時主要按鈕是「合併」，只加入句子。

### 1.8.0 核聽與交接

1. 選好聲道，按「下一句待核」。播放會暫停，游標移到本時段下一句未完成、聽不清、時間待校或覆誦來源待核的內容。到末尾會從頭找，跳轉不會改變已核狀態。換聲道後可繼續查漏。
2. 對照播放列的日期與時區、錄音原始 UTC 和校正後 UTC。校時前先記錄依據。事件 CSV 保留原有六欄，另列事件 UTC、錄音 UTC、來源類別、來源、校正秒數及依據。只有逐字稿和 `@` 筆記跟著錄音校時。儀器事件與外部觀測保留自己的時刻，錄音校時欄留空。
3. 按「交接檢查」查看各聲道待核句、缺段、尚未解碼及讀取失敗的數量，先處理無法定位的筆記行號。需要紙本時按「下載可列印核聽表」，離線開啟 HTML，按 Ctrl+P 選 A4 橫向。需要交付音訊與案件時，確認聲道再按「匯出調查成果」。

| 輸出 | 包含的範圍 |
| --- | --- |
| 畫面的事件 CSV | 所有符合目前類別篩選的事件，包含其他分頁。 |
| 成果包的完整事件序列 CSV | 不套用畫面篩選。含案件逐字稿、已載入的儀器事件與時段內可定位的筆記。時段外的句子也可能出現，無法定位的筆記原文留在主檔。 |
| 可列印核聽表 | 已載入各聲道中與時段相交的句子，依時間排列。跨界句保留完整文字和起訖。單獨下載反映檢查時的狀態，成果包內的表另列實際 WAV 的 SHA-256 與補零樣本數。 |
| 成果包的 WAV、SRT | 僅限所選聲道。對照時間 JSON 和來源清單一起核查，補零不能當作現場靜音。 |

**畫面篩選無法遮蔽交付資料。** 成果包另有案件主檔、全部聲道核聽表 CSV 和說明，交付前請確認錄音、逐字稿、筆記、座標與來源資訊的接收權限。原始 VDR 請另行唯讀保管。

解壓後用 `SHA256SUMS.txt` 逐一核對其餘九檔。每行是 SHA-256、兩個空格及檔名，清單本身不列入。可在解壓目錄執行 `sha256sum -c SHA256SUMS.txt`，Windows 也可用 PowerShell 的 `Get-FileHash -Algorithm SHA256 -LiteralPath '檔名'` 比對。另存可信的清單副本。雜湊一致只表示檔案內容相符，無法證明製作者身分或校時正確。

#### 設計參考

- 時刻與來源分列，參考 [IMO MSC.333(90) 第 5.1.2、5.5.1 節](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.333%2890%29.pdf) 的事件關聯與 UTC 原則，以及[運安會水路調查報告第 1.8 節](https://www.ttsb.gov.tw/1243/22344/45889/post) 交代時間基準的方式。
- 聲道切換與核聽標記參考 [FURUNO Live Player V5 手冊第 3 章及第 6.4 節](https://www.furunousa.com/-/media/sites/furuno/document_library/documents/manuals/public_manuals/vr7000_vr7000s_live_player_v5_operators_manual.pdf) 和 [NTSB 的 VDR 逐字稿圖例](https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=.PDF&FileName=Voyage+Data+Recorder+Audio+Transcript+-+Specialist%27s+Factual+Report-Master.PDF&ID=40480680#page=5)，保留聽不清與疊話等不確定性。
- 交付前後比對檔案，參考[英國數位影像與多媒體處理程序](https://www.gov.uk/government/publications/digital-investigations-digital-imaging-and-multimedia-procedure/digital-imaging-and-multimedia-procedure-v30)。以上資料用於設計核聽流程，本工具未經型式認可或鑑定程序認證。

### 時間與畫面核對

- 「跳至」依校正後的時間判斷日期。核聽時段跨日請輸入完整日期和時間。時段外的數位輸入、原始電文及逐字稿事件會顯示完整時間，無法跳聽。雷達收合或單選時，工具只解碼可見的畫面，重新展開時會跟上目前播放位置。
- 車鐘指令、回應可能在不同時間收到。把游標移到播放列的車鐘欄位，或在核聽表 CSV 查看兩筆來源、UTC 時間與資料距當時的秒數。同一部設備久未更新時，別把另一部設備的回報當作它的最新狀態。
- 雷達和 ECDIS 預設用「畫面時間」選圖。缺少畫面時戳時會用收到時間。與 JRC 播放程式對照時，請選「VDR 收到時間」。兩個時間的差值不能直接當作錄音校時量。無符合的圖、讀檔失敗或載入中時，小圖及放大圖均清空。
- 船況及核聽表 CSV 只採該時刻已收到的資料。定位往前查 10 秒，艏向及航速等往前查 6 秒。超出時限或尚未收到時顯示「—」。儀器欄位附來源、收到時間及距句首秒數。地圖可能使用內插位置，僅供估算。本船位置用 VDR 錄的本船 AIS；核聽時段前後 10 分鐘內少於 10 筆時改用 GPS。地圖船體與船距的本船艏向取前後 3 秒內最近的一筆；對方船航跡保留時段前後 60 秒內最近的一筆，讓時段頭尾也能內插。
- 「記下此刻」產生帶 `@` 的完整日期、時間、毫秒與 UTC 時差，保留錄音位置，顯示時跟著校時移動。手填外部觀測時刻可用 `YYYY-MM-DDThh:mm:ss.sss+08:00`，不加 `@`。僅填時分秒時，工具會在區間內找唯一日期。有多種可能時，請依提示補日期，原文字會保留。
- 校時會重新篩選事件，再合併同類訊息。數位輸入變化及事件序列每頁 500 筆。事件 CSV 含全部符合篩選條件的列。AIS 目標依來源與時窗重排，跨國際換日線時取最短經差。
- FURUNO 數位輸入名稱與狀態依當時設定顯示。同秒內多次變化時，請查看順序提示並對照原始記錄。

### 交接與匯出

- 在儲存完成前切換主檔，工具會中止仍在暫寫的舊檔。若瀏覽器已開始提交寫入，請重新開啟原檔確認。連續開啟數份主檔時，以最後選取的檔案為準。
- 匯出音訊或調查成果時可按「取消匯出」。目前區塊完成後會停止，取消或封裝失敗都不會新增匯出紀錄。送出下載後仍須到瀏覽器確認檔案已存妥。
- 工具依序處理 WAV 檔頭和音訊區塊，同時計算 SHA-256 與 ZIP 所需的 CRC-32。匯出專用的解碼快取上限為 4 MiB，瀏覽器仍需空間保存輸出檔與其他資料。
- 每次只選一案的錄音根目錄。JRC 會排除根目錄外的設定、事件及檢查檔。請核對資料夾摘要與來源清單。
- 案件主檔的讀寫上限均為 64 MiB，按實際 UTF-8 位元組計算。舊檔覆誦缺少原句時會保留內容並標為待核，請確認後另存。多句共用同一字幕來源時，主檔改存 v5 並使用 `srt_sources` 共用來源表；1.8.1 之前的版本會拒絕開啟 v5，避免誤配來源。1.8.0 存的 v4 主檔若含共用來源表，請勿用更舊的版本合併。同事交接時建議使用相同或更新的工具版本。
- 拆句保留字幕來源，併句保留多筆來源。復原一併還原時間待校和複核狀態。打字停止約 250 毫秒後才批次暫存，輸入法選字期間暫緩。交接前請按「儲存案件」，保留前一版並重開新檔確認。
- 匯出時重新驗證用到的來源，包含 FURUNO 借用前一區塊的音訊。來源讀取或解碼失敗、雜湊不符、整段都沒有錄音時會停止 WAV 匯出。若區間內只有部分資料，請核對來源清單的 `gaps_s`、`covered_samples` 與 `zero_filled_samples`，區分首尾邊界、內部缺段和真實靜音。
- ZIP 達 64 MiB 時，畫面會保留同一份檔案的本機下載連結。若瀏覽器取消自動下載，按「重新下載剛才的 ZIP」。連結保留五分鐘，關閉連結、離開頁面或開始下一次音檔匯出時即清除。
- 來源清單的 `screen_selection` 記錄選圖依據、影像來源、兩種時戳及相差毫秒數。它只描述已讀取的索引，沒有附畫面。若整段匯出超出目前載入的航行資料範圍，請一併檢查 `navigation_read_scope_utc`。

### 下次接著做

Chrome 和 Edge 會記住選過的資料夾。關掉網頁後再開，開始畫面會列出「繼續：資料夾名稱」，按一下，在瀏覽器詢問時選「允許」，就會用上次的時段與時區重新開啟，不用再選資料夾，也不會出現上傳確認。最多記住 5 個資料夾，不需要的按「忘記」。

工具將檔案清單、時間、格式與 SHA-256 記在瀏覽器。錄音和 Log 的路徑、大小、修改時間或工具版本改變時，會重新建立索引。FURUNO 另核對抽取清單內容。JRC 雷達／ECDIS 畫面的時間、來源與 SHA-256 也記在索引旁，逐檔比對路徑、大小與修改時間，相同才沿用；播放到時仍會重讀並核對雜湊，資料流清單會列出沿用張數。讀檔時一次同時讀 8 個檔，以實際 6 小時 JCY-1900 匯出測得載入快約 3 倍。可按「重新完整讀取」略過舊索引。索引僅供加速，不能保證檔案未被竄改。一般資料夾選取方式也可沿用索引。

選用資料在開始畫面第 3 步選擇：GateHouse AIS 的 CSV／ZIP，以及海圖圖層（航道、等深線、助導航設施、沉船等 SHP 版 ZIP，座標須為 WGS84 經緯度）。載入後也可在「航行資料／設定」加入海圖。海圖只在本機讀取，僅供參考，不是航行用海圖；圖資日期可能和事故日期不同。

## 資料與網路

- 錄音、逐字稿、AIS 與案件 JSON 只在本機瀏覽器處理，不會上傳。
- 地圖底圖預設向國土測繪中心 WMTS 下載圖磚。圖磚網址對應地理位置，對方可得知你瀏覽的地區與連線 IP。敏感案件請在開始載入前把「地圖底圖」選成「不載入底圖」，工具會記住選擇；載入後也可在地圖圖層切換。
- 瀏覽器會暫存每份錄音的逐字稿與設定，供故障復原；也會記住開過的資料夾和錄音索引（檔名、錄音時間與 SHA-256，不含錄音內容）。共用電腦用完後，按頁尾「關於本工具」裡的「清除此瀏覽器的所有案件暫存」，記住的資料夾和索引會一併清除；只清本案可用「匯出／其他 → ⋯ 其他」。清除不影響已存的案件主檔。
- 開啟工具時不會檢查更新。只有按下「檢查更新」或「下載離線版」才會連到 `newqqo.github.io`，不會送出任何案件資料。
- 原始 VDR 檔唯讀，工具不會修改。

## 更新

離線版按右上角「檢查更新」，有新版時會顯示版號、日期與更新內容連結。按「下載新版」後，工具會先驗證 SHA-256，不符就拒絕；通過後再按「儲存檔案」，存檔視窗預設的檔名就是目前開著的這個檔（例如同事包裡的「開啟VDR核聽工具.html」）；存到它所在的資料夾並選擇取代，下次開同一個檔就是新版。另存成別的名稱的話，舊檔還是舊版。工具不會自動覆蓋檔案，取代與否由你在存檔視窗確認。如果有尚未儲存的核聽內容，下載前會先提醒。

線上版的同一個按鈕是「下載離線版」，走相同的下載與驗證流程。

## 使用限制

- 濾波、放大只是聽辨輔助，不能證明原本聽不清楚的字句、講者身分或時鐘同步。
- 已實作的格式不代表 JCY-1800／1850／1900／1950 各機型都已實機驗證。驗收清單見 [ACCEPTANCE.md](scripts/vdr_review/ACCEPTANCE.md)。
- JRC AAC 錄音的時間和原廠轉檔程式相同：AAC 解碼器會先輸出一個音框的編碼延遲，所以每檔時間戳對應解碼後的第二個音框（麥克風 64 毫秒、VHF 128 毫秒）。地圖以 WGS84 繪製；資料流清單會核對 DTM 回報的大地基準，不是 WGS84 時會提醒。
- JCY-1900 事件紀錄（event.evt）的檔案格式與編號沒有公開；事件序列裡的意義先用同一份錄音比對時間，再依意義對照原廠使用說明書的警報與資訊清單（檔內編號不是操作面板上的代碼），每列都附原代碼，對不上的只列代碼。開關機是推定（停止紀錄後下一筆一定是開機那串，中間不論隔多久都沒有紀錄）。
- JCY-1900 的資料檢查紀錄（test 資料夾的 OP 檔）是人員在 VDR 操作面板做資料檢查時的判定，格式沒有公開；資料流清單列出各次的判定與記錄媒體時數，部分欄位是推定。資料流清單也列出設定檔的各單元軟體日期、JRC 設備回報的程式版本（序號不顯示）與 FURUNO 的版本檔。
- FURUNO 支援已知的 64 位元組檢查檔及隨附檢查工具產生的 48 位元組結構。後者須能在清單中核對 Track、TrackInfo 和 viewerConfig。僅有清單時只能核對清單列出的內容。沒有檢查檔時會提示無法核對抽取狀態。結構、必要項目或雜湊不符會停止載入。
- FURUNO 分檔匯出的格式依實際匯出推定，不是原廠文件：`configure` 的 Codec「1」、16bit 讀成 16 位元小端單聲道 PCM；Input Type「M1/M2」是兩支麥克風混成一軌（顯示為 M1）。這種匯出的 `VdrCheckList.dat` 與 `VdrCheckFile.dat` 是以 Windows 文字模式讀檔算的 MD5（讀到 0x1A 位元組就停、CRLF 讀成 LF），所以二進位檔只核對到第一個 0x1A 之前：雷達 PNG 幾乎沒有涵蓋，實例中約兩到三成的錄音檔只涵蓋一部分；資料夾摘要會列出涵蓋比例，每個檔另以 SHA-256 核對。清單列了但資料夾沒有的檔只列數量；最後一個區塊常有檔案但 Track.txt 沒列，時間不明，不讀。雷達檔只有 VDR 收到時間，沒有畫面時間。serial 每行的序列標籤不是設定編號：標籤 65–72 換算成主機板 channel 1–8，標籤 1–8 換算成介面板 channel 9–16（5 份實例中換算後有資料的標籤都落在啟用的 channel，兩份設定裡沒啟用的 channel 也剛好沒有對應標籤的資料；不換算時全都對不上）；VR-7000 抽取資料的標籤就是設定編號，不換算。
- HLD-B 的格式依 3 份實際匯出與原廠回放軟體手冊推定，不是原廠格式文件：每檔是完整的單聲道 Ogg Vorbis（實例 22.05 kHz、約 5 分鐘），4 個檔是 4 個混音器輸出（Audio 1–4），各輸入混到哪一軌檔內沒有記載。檔名與 NMEA 每行的時間是 VDR 系統時鐘（實例與 ZDA 的 UTC 相差 0.5 秒內），只到秒；同一聲道的檔依樣本數首尾相接，再平移到各檔開頭和檔名那一秒的中間最接近（最多差 1 秒），VDR 校正時鐘處會斷開，可能出現數秒的缺段或重疊。和 `digest.txt` 的 MD5 不同或沒有列在其中的檔不使用、在資料夾摘要列出；0 byte 的錄音檔也不使用。畫面檔（.hlv）是 H.264 影像（profile 144，即已從標準移除的舊版 High 4:4:4，實例 1280×1024、每 5 分鐘一檔、每檔 15–20 張），瀏覽器與 FFmpeg 都無法解碼，所以由本工具內建的解碼器在背景解碼後顯示；每張畫面的時間取自檔內（第一張在檔頭，其餘在前一張之後），到 0.1 秒。同一檔的畫面要從檔內第一張依序解，跳到檔的後段時要稍等（實例每張約 30 毫秒）。畫面檔也要和 `digest.txt` 的 MD5 相同才使用。設定檔只讀錄音輸入與串口名稱，不讀其他區段（含船舶識別資料）。
- 「年月日,時分秒,種類,序號」分檔匯出的格式依實際匯出推定，不是原廠格式文件。錄音檔（`A1`、`A2` … 資料夾，副檔名 .spx）在一份實例是 MPEG-2 Layer II（16 kHz 單聲道、32 kbit/s），由工具內建的解碼器解（實例與 FFmpeg 的解碼相差約百萬分之二），在瀏覽器主執行緒進行，一個 5 分鐘檔約 0.5 秒；另一份同樣命名的實例（Danelec DM100）錄音是沒有 Ogg 外殼的 Speex 寬頻音框：每框一個對齊位元組的封包（窄頻子模式 5＋寬頻子模式 2＝412 位元，再補 libspeex 的結尾填充到 52 bytes），20 毫秒；由移植自 libspeex 1.2.1 浮點解碼器的內建解碼器解（BSD 授權，全文在說明頁；碼本表取自 Xiph 發布的原始碼），同樣在主執行緒，一個 5 分鐘檔約 1 秒。電腦上沒有 libspeex 本身可比，所以用 FFmpeg 的 Speex 解碼器間接核對：把 FFmpeg 已知偏離 libspeex 的 10 處做法換進移植版的副本後，合成資料與 FFmpeg 相差不超過 1（測試 `tests/test_vdr_speex.py`）。內建解碼器照 libspeex，與 FFmpeg 的差別在實例中只來自寬頻低頻段的輸出高通濾波器（libspeex 用寬頻係數，FFmpeg 用窄頻係數，多濾掉極低頻）：實檔只換這一項後與 FFmpeg 的相關係數為 1.000、樣本數相同；不換時 FFmpeg 的輸出較小聲（低頻噪音較少）。只收整檔同一模式、剛好整數框的檔，其他一律停止，以免把別種資料當成 Speex 解出雜音。該實例某聲道的檔全是 0 byte，不使用並在資料夾摘要列出。每 5 分鐘一組檔，同一聲道是一條連續的串流切成檔（實例相鄰檔接縫處和檔內一樣平順），所以每檔解碼時先接上前一檔最後一個音框（Speex 接上整個前一檔：較早的音框只重播不會衰減的狀態，最後 50 框完整解碼；合成資料接檔後與連續解碼相同，實檔接縫處的跳動與檔內相當）；檔名只到秒（VDR 系統時間），同一聲道的檔依樣本數首尾相接，再平移到各檔開頭和檔名那一秒的中間最接近（實例 2 小時內最多差 0.1 秒）。NMEA 每行用上方時間行的 VDR 系統時間（「Time :」到毫秒、約每 0.1 秒一次，實例中比 RMC 的 UTC 慢約 1 秒；DM100 實例是「TIME: … UTC」，只到秒），CH 或 COM 號碼就是設定檔串口的 com；含控制字元的行（實例中某輸入的自有句子）略過。實例中 VDR 自己送出的 XDR 等句子檢查碼全部不符，資料流清單照實列出。畫面檔（R1、R2 … .zip）是 gzip 壓縮的 BMP 截圖（實例 1680×1050），檔尾另有 8 bytes，其中最後 4 bytes 是擷取時間不足一秒的毫秒；畫面時間用檔名的秒加這個毫秒（VDR 系統時間，實例兩張相隔 14.6 秒上下幾毫秒），在「雷達／ECDIS 畫面」區依播放位置顯示，播放到才解壓並核對 SHA-256 與 gzip 的 CRC；檔內沒有記載各來源是雷達、ECDIS 或其他設備。設定檔（CF .xml）用錄音開始時有效、不是 0 byte 的那一份，只讀串口（Standard 或 DAU 區段）的名稱與設備、錄音輸入的類型、位置、啟用與 channel 數字，不讀其他屬性（含 AIS 區段的船舶識別資料、公司、人員與序號）；各輸入錄在哪一個聲道，檔內沒有明確記載（DM100 實例的 channel 數字照列，和 A1、A2 … 的對應沒有記載）。
- Danelec 下載檔（.vee）的格式依 2 份實際下載檔推定，不是原廠格式文件：整個下載是一個大檔，由 15 秒時段組成；時段頭記有 VDR 系統時間（到微秒），各時段有錄音、NMEA 與畫面區段。錄音每聲道每時段 9 個 MPEG-2 Layer III 音框（16 kHz 單聲道、24 kbit/s），由移植自 minimp3（CC0）的內建解碼器解，合成資料與 FFmpeg 的浮點解碼相差不超過 1；每時段解碼前先接上前一時段最後 5 個音框，和整條連續解碼相同（前一時段損壞或不相接時不接，開頭約 8 個音框可能不同）。同一聲道依樣本數連續排列，整段平移到和各時段時間偏差的中間（實例最多差 0.25 秒）。NMEA 每筆記有時段內的 0.1 秒，跨時段的句子會接起來；實例中 VDR 時間比 ZDA 的 UTC 慢約 0.4 秒，中途有一次 VDR 自己校時的跳動也會列出。畫面是 PNG（實例 1360×1024 兩個來源、1024×768 三個來源），時間是時段時間加畫面記錄的 0.1 秒，檔內沒有記載各來源是雷達、ECDIS 或其他設備。區段結構不符時只讀到損壞處之前並在資料夾摘要列出；畫面與錄音資料中偶有和區段標記相同的位元組，只採用檔頭欄位都正確、能完整讀完的那一個。整檔不另算 SHA-256（太大），改為記下各時段各區段的 SHA-256，播放、匯出時逐段核對。
- 每分鐘一個資料夾的匯出（廠牌不明；資料夾名稱「年-月-日-時-分」）的格式依一份實際匯出推定：各聲道一個 `N.itu` 檔，是 RIFF WAVE 外殼（格式代碼 0x7221）包著 G.722.1（16 kHz、32 kbit/s）音框，每框前有 6 bytes 的區塊頭，一檔 60 秒。G.722.1 解碼器依 ITU-T 建議書的文字自行撰寫，每檔各自從頭解、輸出保留 14 位元，未通過位元檢查的音框照讀到的內容解：實例中 24 個同分鐘的原廠 .wav 全部逐樣本相同。區塊頭不對的區塊當作遺失音框；整檔都不是 G.722.1 的檔（實例是整檔遞增的數字）不使用並在資料夾摘要列出。資料夾名稱是該分鐘開始的 VDR 系統時間；同一聲道依樣本數首尾相接，遇到短 1 秒的檔另起一段。`mNN.txt` 是串口 NN 的 NMEA，每行開頭有 VDR 系統時間（到秒；實例比 RMC 的 UTC 慢 5 秒，資料流清單會提醒）。設定檔 `sys.ini` 只讀串口（[comN]）與麥克風（[micN]）區段，不讀其他區段（含船舶識別資料與密碼）；麥克風對應聲道依設定檔的 ch 列出，不代表當時實際錄到的內容。同分鐘的 .wav 不使用。
- JCY-1800／1850 的 `Event` 資料夾格式沒有公開，只辨識、不解讀，資料流清單註明一行。
- 資料流清單在各來源的時間範圍下列出「VDR 時間 − 句內 UTC」：RMC、ZDA 用句內日期，GGA、GNS、GLL 只有時分秒，取最接近的那一天；只計有效定位且檢查碼正確的句子，給中位數與中間 90% 範圍。句內是定位時刻，送到 VDR 還有設備輸出與傳輸的延遲，所以這只是核對 VDR 時鐘的參考，錄音時間校正面板也列出參考值，但不自動套用。差超過 2 秒會提醒；同一來源的另一種句子差不到 2 秒時，改成提醒兩種句子互相矛盾（實例：同一 GPS 來源的 GGA 與 ZDA 恰差 30 秒）。前後各 30 句的中位數相差超過 0.9 秒時列為跳動並列出時間（實例：一份 JRC 匯出中 ZDA 先單獨跳 −2 秒，約一小時後 GGA 與 ZDA 一起跳 +2.2 秒）；跳動前後不能用同一個校正值。VDR 時間只到秒時（如 Danelec 實例），差值以 1 秒為單位，時鐘慢慢漂移時會在相鄰兩值間來回翻，所以要超過 1.9 秒才列為跳動（實例：該匯出的 VDR 時間比 RMC 快 8 秒，約 7 小時後漂到 9 秒，看起來沒有跟 GPS 對時）。句內日期比 VDR 時間早了 1024 週（或其整數倍，差不到一天）時判定為 GPS 週數翻轉（舊型接收機的週數計數器歸零），顯示與判斷都用扣除後的差，並另外提醒（實例：一份 FURUNO 匯出中一個序列埠的 ZDA 早了恰好 1024 週，扣除後與同來源 GGA 只差 0.2 秒）。
- JRC AAC 選段與整段沿用同一組連續音框位置，來源清單以 `placement_adjustment_samples` 記錄相對原時戳的樣本調整量。錄音時間校正只影響顯示與對照，不改變樣本。
- 缺段不是靜音的證據。來源雜湊與處理紀錄可追溯衍生檔，但不取代原始載體的保全。
- 本工具不是經認證的鑑定結果。正式引用前，請以原廠播放器與獨立時鐘核對。

## 開發

需要 Python 3.13、Node.js 與 FFmpeg（測試以 FFmpeg 作為 G.726 參考解碼）。缺少 Node.js 或 FFmpeg 時測試直接失敗，不會跳過後顯示通過。

```sh
python -m venv .venv
# 啟用 .venv：Windows 為 .venv\Scripts\activate，macOS／Linux 為 source .venv/bin/activate
python -m pip install -r scripts/vdr_review/requirements-test.txt
python scripts/vdr_review/build.py
python scripts/vdr_review/run_tests.py --root .
python scripts/vdr_review/check_public.py
```

- 原始碼在 `scripts/vdr_review/src/`。`build.py` 把各模組與授權全文內嵌成單一 HTML，不壓縮、不混淆，產出 `output/VDR核聽工具.html` 與 `output/VDR核聽工具_同事版.zip`。
- 版本號的單一來源是 `scripts/vdr_review/VERSION`。`build.py --site <目錄>` 產出 GitHub Pages 目錄：`index.html`、`vdr-review.html`（兩者位元組相同）、同事版 ZIP 與 `version.json`。
- 推送 main 只跑 CI。推送與 `VERSION` 相同的 `vX.Y.Z` 標籤才發版：`vdr-release.yml` 通過檢查與測試後，部署 Pages 並建立 Release。
- 測試使用合成資料。一般測試不需安裝瀏覽器。CI 與標籤發版另外用 Chrome 執行 `verify_integrity.py`，驗證覆誦刪除、跨工作階段重開、事件分頁、來源讀取失敗拒絕下載和離線期間無網路請求。瀏覽器測試項目見 [驗收清單](scripts/vdr_review/ACCEPTANCE.md)。
- 每次建置都會讀回 HTML 與 ZIP，核對內嵌建置資訊、`VERSION` 和檔案內容。分送前請重新建置，核對 HTML 的 SHA-256 並留存交付紀錄。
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

建置後的 HTML 內含完整原始碼與上述授權全文，見工具頁尾「關於本工具／授權」。

## English

A single-file, in-browser workbench for reviewing Voyage Data Recorder (VDR) audio alongside the vessel track, AIS and transcripts. It runs entirely in Chrome or Edge; recordings, transcripts and case files are never uploaded. It connects only for basemap tiles from Taiwan's National Land Surveying and Mapping Center, which the "No basemap" layer switches off, and when you press "Check for updates" or "Download offline version". Downloads are SHA-256 verified and saved only where you choose. Chrome and Edge remember the folders you open, and an unchanged folder reuses the index kept in the browser instead of reading every recording again; playback and export still re-hash each file they use. The interface is available in Traditional Chinese, English, Japanese and Simplified Chinese.

Open <https://newqqo.github.io/vdr-review/> or download the single HTML file from [Releases](https://github.com/newqqo/vdr-review/releases/latest). Build and test with Python 3.13, Node.js and FFmpeg as shown above.

Filtering and amplification are listening aids, and the tool is not a certified forensic result. Original code is MIT-licensed, including the G.726 decoder, which was written independently from the text of CCITT Recommendation G.726 without code from any existing implementation; the Speex decoder port is BSD, the MPEG Layer III decoder a port of minimp3 (CC0) and Leaflet BSD-2-Clause. The G.722.1 decoder (for exports with `.itu` audio) was written independently from the text of ITU-T Recommendation G.722.1 and its table values, without the reference code; G.722.1 may be covered by Polycom patents. The H.264 decoder for HLD-B screens was written independently from the text of the 2003 H.264 standard and its 2004 FRExt amendment, without code from the reference software or any other decoder, and matches the JM 9.2 reference decoder byte for byte; H.264 may be covered by patents.
