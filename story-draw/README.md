# 限動抽獎防重複系統

粉絲用 IG 或 FB 分享藝人的限動或貼文，到現場出示後抽獎。工作人員用手機鏡頭拍下限動畫面，系統立刻回答這個帳號在本活動是否已經抽過。

**核心規則：每個帳號只能領一次。** 多天的活動可以選「多日單次兌換」（整個活動一次）或「分日多次兌換」（每天一次）。

目前版本 1.3.0，紀錄存在 Google 試算表，照片存在雲端硬碟。掃描頁放在 GitHub Pages，用手機鏡頭即時辨識；1.3.0 等 Mamba 更新 Google 端，真實手機還沒測過。

只有一個網址（`https://mambabolton.github.io/mamba/#k=部署編號`，部署編號只給工作人員，不寫進 repo），不用登入：

| 畫面 | 作用 |
| --- | --- |
| 現場畫面 | 拍照、登記、點選禮品。同一天有多場活動時先選活動 |
| 「控制後台」按鈕 | 輸入管理密碼後，建立活動、日期、禮品，查看統計 |

| 想看什麼 | 檔案 |
| --- | --- |
| 現場規則與流程 | [docs/01-game-rules.md](docs/01-game-rules.md) |
| 系統架構與資料欄位 | [docs/02-architecture.md](docs/02-architecture.md) |
| 拍攝必備畫面與角度 | [docs/04-photo-guide.md](docs/04-photo-guide.md) |
| 第一次設定的步驟 | [docs/05-setup.md](docs/05-setup.md) |
| 待 Mamba 決定的事 | [docs/03-decisions.md](docs/03-decisions.md) |
| 三方分工與共用資料夾規則 | [AGENTS.md](AGENTS.md) |
| 現在輪到誰、做到哪 | [handoff/STATUS.md](handoff/STATUS.md) |

## 開發

`src/` 是伺服器程式，`public/` 是網頁。改完後執行 build，產生要貼進 Apps Script 的 `dist/`。Google 端沒有外部套件；即時掃描頁使用 PaddleOCR 模型（Apache 2.0）與 ONNX Runtime Web（MIT），推送後由 `.github/workflows/story-draw-site.yml` 發佈。

```sh
npm run build
npm test
npm install && npm run site   # 準備即時掃描頁（含辨識模型）到 dist/site/
npm run e2e:live   # 用假鏡頭測試即時掃描
npm run e2e   # 用模擬的 Google 環境走完整流程，需要 Playwright
```

介面採用 Google Material 3 風格：字型 Google Sans（OFL 1.1，授權文字在 `public/fonts/`）、圖示 Material Symbols（Apache 2.0，`public/icons.svg`）。插圖由 Codex 產生，原檔與提示詞在 `assets/`。沒有使用 Google 商標。
