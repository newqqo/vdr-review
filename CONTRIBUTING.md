# 參與方式

歡迎回報問題與提出建議。這是公開 repo，請先讀「資料規則」。

## 資料規則

- 不得附上真實錄音、VDR 檔、逐字稿、案件檔、AIS 匯出或真實畫面截圖，也不得寫船名、人名、MMSI 或案件日期。
- 需要重現問題時，請描述格式與現象，或用合成資料。本 repo 的測試資料都由程式產生（例如 `scripts/vdr_review/*_fixture.py`）。
- 與真實檔案的比對只在維護者本機進行，issue 與 PR 只寫統計結果。

## 流程

1. 先開 issue，用「問題回報」或「功能建議」表單寫出問題、目標與驗證方式。
2. 從 `main` 開分支修改。PR 說明寫 `Closes #編號`，並依 PR 範本列出跑過的檢查。
3. CI 在每個 PR 執行測試與公開內容檢查。通過後以 squash 合併。
4. 發版時調整 `scripts/vdr_review/VERSION`，合併後推送同版本的 `vX.Y.Z` 標籤；Release 說明會列出合併的 PR。

開發環境、測試與各項規則見 [README](README.zh-TW.md#開發) 與 [AGENTS.md](AGENTS.md)。

## AI 協作

本專案使用 AI 程式助理（例如 Codex 與 Claude Code）協助實作與驗證。AI 參與的 commit 加上 `Co-Authored-By`；AI 寫的驗證或審查留言會在開頭註明。合併前由維護者確認。

---

# Contributing

Bug reports and suggestions are welcome. This is a public repository, so please read the data rules first.

- **Data:** never attach real recordings, VDR files, transcripts, case files, AIS exports or screenshots of real cases, and never mention vessel names, people, MMSI numbers or case dates. Describe the format and the behaviour, or reproduce it with synthetic data. Comparisons with real files happen only on the maintainer's machine, and issues and pull requests report statistics only.
- **Workflow:** open an issue first. Then make the change on a branch from `main` and open a pull request that says `Closes #N` and lists the checks you ran. CI runs the tests and the public-content check on every pull request, and changes are squash-merged. A release bumps `scripts/vdr_review/VERSION`; after the merge, a matching `vX.Y.Z` tag publishes it, and the release notes list the merged pull requests.
- **AI assistance:** AI coding assistants such as Codex and Claude Code help implement and verify changes. Their commits carry `Co-Authored-By` trailers, and their verification or review comments say so at the top. The maintainer reviews every change before it is merged.
