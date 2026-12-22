# 交接：切換版面與自訂版面（#160）

> 本檔由 Claude Code（AI）依維護者指示撰寫，只給接手的人看。**開 PR 前刪除本檔**，不要合併進 main。

## 目前狀態

- 分支 `feat/layouts`，從 main `b93462c`（v1.33.0）開出。
- 程式還沒改，這個分支只有本檔。看過的檔案與查到的限制寫在下面。
- 步驟：1 底層與內建版面 → 2 自訂、鎖定、匯出匯入 → 3 測試、手冊、四語系 → 4 PR。

## 換一台電腦接手

```sh
git clone https://github.com/newqqo/vdr-review.git
cd vdr-review
git switch feat/layouts
py -3.13 -m venv .venv
.venv/Scripts/python.exe -m pip install -r scripts/vdr_review/requirements-test.txt
```

- 需要 Python 3.13、Node.js、FFmpeg；瀏覽器檢查另需 Playwright 與 Chrome。
- 新 clone 沒有 commit 身分。先用 `git config user.name` 與 `git config user.email` 設成 GitHub 的 noreply 信箱，再 commit。
- 開 PR 要先 `gh auth login`。
- 先讀 `AGENTS.md`、`ARCHITECTURE.md`。

### 測試資料

只用合成資料，不需要真實的 VDR。

```sh
.venv/Scripts/python.exe scripts/vdr_review/sample_export.py --folder output/sample
.venv/Scripts/python.exe scripts/vdr_review/build.py
```

用 Chrome 開 `output/VDR核聽工具.html`，選 `output/sample` 裡的資料夾。範例有兩個雷達畫面、AIS、俥鐘、警報與語音。

## 維護者同意的規則

- 內建版面：聽打（現在的樣子，仍是預設）、操船、總覽、畫面。用排法命名，不用廠牌名稱、標誌或配色。
- 「我的版面」：每一區選要顯示哪個面板，可左右分、上下分、移除。只選整塊面板，不讓使用者接訊號。
- 區塊鋪滿畫面、不重疊，最多 8 區，沒有浮動視窗。
- 逐字稿可以移動、縮小，不能移除。
- 選到已在畫面上的內容，兩區互換。
- 大小存成比例；「鎖定大小」後分隔線不能拖；「還原」一鍵恢復。
- 版面可匯出成小檔案，給別人或另一台電腦匯入。
- 播放列在每種版面都在同一個位置。
- 多數使用者有兩個螢幕，但單螢幕的人不能少任何功能。

## 分批

1. **本 issue**：分割區塊底層、聽打、雷達畫面、我的版面、鎖定、匯出匯入。
2. **另開 issue**：操船與總覽。要先把 `view_gauges.js`、`view_conning.js` 的圖拆成俥鐘與轉速、船形與舵、風等可單獨擺放的面板；艏向尺與水深圖還沒有。
3. **另開 issue**：第二螢幕。先實測，見最後一節。

## 版面資料

分割樹。葉是面板代號，節點是方向、比例與子項：

```js
{ dir: 'row' | 'col', sizes: [48, 52], kids: [ 'map' | node, … ] }
const R = (sizes, ...kids) => ({ dir: 'row', sizes, kids }), C = (sizes, ...kids) => ({ dir: 'col', sizes, kids });
```

草圖用的排法（數字是比例）：

| 版面 | 樹 |
|---|---|
| 聽打 | `R([48,52], C([56,44], R([54,46],'map','radar'), 'wave'), 'text')` |
| 畫面 | `R([38,38,24], 'radar', 'ecdis', C([42,58],'map','text'))` |
| 操船 | `R([23,47,30], C([38,62],'wind','tele'), C([16,52,32],'head','ship','trend'), C([44,20,36],'radar','depth','text'))` |
| 總覽 | `C([50,50], R([25,25,25,25],'nums','ship','tele','wind'), R([25,25,25,25],'radar','map','trend','text'))` |
| 雙螢幕的主螢幕 | `R([44,56], C([58,42],'map',R([50,50],'wave','events')), 'text')` |
| 雙螢幕的第二螢幕 | `C([60,40], R([50,50],'radar','ecdis'), R([24,30,46],'tele','ship','trend'))` |

- 移除一區後，只剩一個子項的節點要收合成那個子項。
- 一區最小約佔同一列（欄）的 12%；拖曳時只改相鄰兩區。
- 現在雷達與 ECDIS 在同一個面板 `#radarDetails`（`#radarGrid` 內並排），第一批先整塊擺，不拆成兩個面板。

## 面板對應的元素

| 代號 | 元素 |
|---|---|
| map | `#mapRow` 裡的 `.mapcell` |
| radar | `#radarDetails` |
| text | `#edpanel` |
| 其餘 | `#toolDock` 裡的 `.tool`：`waveDetails`、`eventDetails`、`conningDetails`、`targetDetails`、`navigationDetails`、`digitalDetails`、`rawDetails`、`dataDetails`、`streamDetails` |

## 建議做法（還沒試）

- 新模組（例如 `src/layout_tree.js`）只放純函式：檢查、互換、分割、移除、換算成位置、讀寫版面檔。不碰 DOM，`tests/*_cases.cjs` 可以直接測。`layout.js` 負責套用。
- 聽打維持現在的 DOM 與 CSS，不經過分割樹。這樣預設畫面、`vdrreview:layout` 的舊設定與現有測試都不變。
- 其他版面用 CSS 定位擺放面板，**不要重建或搬動節點**：搬動會打斷輸入法、清掉捲動位置，也會讓地圖重新載入。
- 版面檔是 JSON，含格式版本、名稱與樹。匯入時檢查：面板代號認得、不重複、比例是正數、含 `text`、不超過 8 區；不合就不套用，並說明原因。
- 設定存在 `vdrreview:` 開頭的新鍵。不寫進案件或任何匯出檔。
- 錄音沒有的面板（元素帶 `hidden`）不佔位置，但版面設定裡保留，換一份錄音時還在。

## 容易踩到的地方

- 視窗寬 1000 px 以下或高 600 px 以下維持現在的上下排列，不套用分割樹。
- 面板是 `<details>`，多個畫面只在 `open` 時才畫（`view_conning.js`、`view_events.js`、`view_raw.js`、`view_targets.js`、`editor.js` 的波形）。擺進版面就要打開，離開版面要還原。
- 工具頁籤一次只開一個（加上固定的一個）。這個規則在 `layout.js`，自訂版面時不能套用。
- `view_radar.js` 看 `#navigationPane` 的 `hidden` 與 `#radarDetails` 的 `open` 決定要不要解碼；`#mapCollapse` 會在 `#mapRow` 加 `map-collapsed`。
- `editor.js` 會按 `#viewMode [data-view="both"]` 回到雙區。
- 按版面按鈕不能讓打字框失去焦點（`layout.js` 的 `writing()`），否則會切斷正在打的句子。
- 播放列與標題列的浮動清單用 `position:fixed`，否則會被裁掉。
- 面板內的樣式用 container query（`tracks`、`radar`、`editor`、`events`、`conning`）。容器換了位置，查詢的對象要還在。
- 夜間配色自動改寫樣式表，新樣式不用另寫；雷達 `<img>` 不可套濾鏡。
- 測試用的假 DOM 只有 `classList.contains` 與 `toggle`；`editor.js` 裡不要用 `classList.add`。

## 完成前要過的

- 新模組加進 `build.py` 的 `MAIN_MODULES`、`types/globals.d.ts`；新的 `tests/*.cjs` 加進 `check_public.py` 的 `ALLOWED`。
- 字串放 `src/i18n_ui.js`，四語系（英文用美式拼法）。介面只放按鈕與名稱，說明寫進 `GUIDE.md` 與 `GUIDE.en.md` 的「版面」一節，兩份一起改。
- CI 在 Chrome 只跑 `verify_integrity.py` 與 `verify_sample.py`，新的瀏覽器檢查要加進後者。
- 至少看三種視窗：1366×768、1920×1080、2560×1440，以及窄視窗。每台電腦解析度不同，所以大小只存比例。
- 案件主檔、匯出 ZIP、WAV、CSV、SRT 與改動前逐位元組相同。
- 推送前執行 `check_public.py`。
- PR 寫 `Closes #160`，中英對照。合併與發版照 `AGENTS.md`，發版前先問維護者。

## 第二螢幕要先試的事

1. 從 `file://` 開的頁面，`window.open('', 名稱, 'popup,…')` 能不能開出視窗，並拖到另一個螢幕。
2. 面板搬進第二個視窗後，各畫面用 `document.getElementById` 會找不到元素，要改成保留元素參照。
3. 播放時第二視窗的畫面是否跟得上；主視窗在背景時計時器會變慢。
4. 關掉第二視窗，面板要回到主視窗。
