# 限動抽獎防重複系統

粉絲用 IG 或 FB 分享藝人的限動或貼文，到現場出示後抽獎。工作人員用手機鏡頭拍下限動畫面，系統立刻回答這個帳號在本活動是否已經抽過。

**核心規則：同一場活動，一個帳號限抽一次。**

目前版本 0.2.0：拍照、辨識、防重複登記與獎項紀錄都已完成。真實辨識率尚未測試，正式環境尚未發佈。

| 想看什麼 | 檔案 |
| --- | --- |
| 現場規則與流程 | [docs/01-game-rules.md](docs/01-game-rules.md) |
| 系統架構與資料欄位 | [docs/02-architecture.md](docs/02-architecture.md) |
| 拍攝必備畫面與角度 | [docs/04-photo-guide.md](docs/04-photo-guide.md) |
| 待 Mamba 決定的事 | [docs/03-decisions.md](docs/03-decisions.md) |
| 三方分工與共用資料夾規則 | [AGENTS.md](AGENTS.md) |
| 現在輪到誰、做到哪 | [handoff/STATUS.md](handoff/STATUS.md) |

## 開發

```sh
npm ci
npm test
npm run e2e   # 假鏡頭走完整流程，需要 ffmpeg 與 Playwright
```

本機執行：在 `.dev.vars` 寫入 `ANTHROPIC_API_KEY=…`（此檔不會進 Git），再執行：

```sh
npx wrangler d1 execute story-draw --local --file db/schema.sql
node scripts/new-campaign.mjs scripts/campaign.example.json private/test.sql   # 顯示櫃台代碼
npx wrangler d1 execute story-draw --local --file private/test.sql
npm run dev
```

每場活動複製一份 `scripts/campaign.example.json` 到 `campaigns/`，修改名稱、時間、獎項與櫃台後，用同一支程式建立。
