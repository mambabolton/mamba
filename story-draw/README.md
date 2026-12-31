# 限動抽獎防重複系統

粉絲用 IG 或 FB 分享藝人的限動或貼文，到現場出示後抽獎。工作人員用手機鏡頭拍下限動畫面，系統立刻回答這個帳號在本活動是否已經抽過。

**核心規則：每個帳號只能領一次。** 多天的活動可以選「多日單次兌換」（整個活動一次）或「分日多次兌換」（每天一次）。

目前版本 0.5.0，尚未接上辨識服務，也尚未發佈正式環境。

| 網址 | 誰用 | 作用 |
| --- | --- | --- |
| `/` | 現場工作人員 | 拍照、登記、點選禮品 |
| `/admin.html` | Mamba | 建立活動、日期、禮品與工作人員代碼，查看每日與整個活動的兌換統計 |

| 想看什麼 | 檔案 |
| --- | --- |
| 現場規則與流程 | [docs/01-game-rules.md](docs/01-game-rules.md) |
| 系統架構與資料欄位 | [docs/02-architecture.md](docs/02-architecture.md) |
| 拍攝必備畫面與角度 | [docs/04-photo-guide.md](docs/04-photo-guide.md) |
| 待 Mamba 決定的事 | [docs/03-decisions.md](docs/03-decisions.md) |
| 三方分工與共用資料夾規則 | [AGENTS.md](AGENTS.md) |
| 現在輪到誰、做到哪 | [handoff/STATUS.md](handoff/STATUS.md) |

## 開發

介面採用 Google Material 3 風格：字型 Google Sans（OFL 1.1，授權文字在 `public/fonts/`）、圖示 Material Symbols（Apache 2.0，`public/icons.svg`）。網頁圖示與插圖由 Codex 產生，原檔與提示詞在 `assets/`。沒有使用 Google 商標。

```sh
npm ci
npm test
npm run e2e   # 假鏡頭走完整流程，需要 ffmpeg 與 Playwright
```

本機執行：在 `.dev.vars` 寫入 `ADMIN_KEY=…`（至少 16 個字）與 `ANTHROPIC_API_KEY=…`，此檔不會進 Git，再執行：

```sh
npx wrangler d1 execute story-draw --local --file db/schema.sql
npm run dev
```
