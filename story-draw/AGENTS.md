# 三方協作規則（Claude 與 Codex 都必須遵守）

開工前依序讀：`handoff/STATUS.md`、本檔、`docs/03-decisions.md`。

## 分工

| 角色 | 負責 | 主要寫入位置 |
| --- | --- | --- |
| Mamba | 需求、產品決策、驗收 | `docs/03-decisions.md` 的狀態 |
| Claude | 需求討論、功能開發、修改、測試、交接單 | `src/` `public/` `scripts/` `dist/` `tests/` `docs/` `handoff/to-codex/` |
| Codex | 生圖、公開網站發佈、版本核對、正式環境驗證 | `assets/` `deploy/` `handoff/to-claude/` |

- 不修改對方的主要寫入位置。Codex 發現程式問題時，在 `handoff/to-claude/` 開單，不直接改 `src/`。
- `handoff/STATUS.md` 由目前持有工作的一方更新。
- 產品決策有疑問時問 Mamba，不自行決定。

## 共用資料夾

1. 同一時間只有一方寫入。開工前確認 `STATUS.md` 的「目前持有者」是自己。
2. 開工前先 `git pull`，並確認 `git status` 沒有別人未提交的修改；有的話先停下來問，不要覆蓋或還原。
3. Claude 用 `claude/*` 分支，Codex 用 `codex/*` 分支，經 Mamba 驗收後才併入 `main`。
4. 收工時提交、推送，並把「目前持有者」交給下一方。

## 發佈與版本核對

1. Claude 完成功能、`npm test` 全部通過後，更新 `VERSION` 與 `package.json`、執行 `npm run build`，並在 `handoff/to-codex/` 開發佈單，寫明 commit。
2. Mamba 驗收並同意發佈。沒有這一步，Codex 不得發佈正式環境。
3. Codex 只發佈發佈單指定的 commit，然後核對 Apps Script 裡 `VERSION_` 的版本。
4. Codex 用測試活動驗證：首次拍照可登記、同帳號再拍被拒、iPhone 與 Android 都能打開相機。結果寫入 `handoff/to-claude/`。

## 絕對不可放進 Git

參加者名單、匯出檔、現場照片、含真實帳號的截圖、密碼、API 金鑰。測試一律使用虛構帳號。
