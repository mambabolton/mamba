# 限動抽獎防重複系統

粉絲用 IG 或 FB 分享藝人的限動或貼文，到現場出示後抽獎。工作人員用手機鏡頭掃描粉絲的帳號，系統立刻回答這個帳號在本活動是否已經抽過。

**核心規則：同一場活動，一個帳號限抽一次。**

目前版本 0.1.0：只有架構、資料庫結構與帳號辨識規則，還沒有可操作的畫面。

| 想看什麼 | 檔案 |
| --- | --- |
| 現場規則與流程 | [docs/01-game-rules.md](docs/01-game-rules.md) |
| 系統架構與資料欄位 | [docs/02-architecture.md](docs/02-architecture.md) |
| 待 Mamba 決定的事 | [docs/03-decisions.md](docs/03-decisions.md) |
| 三方分工與共用資料夾規則 | [AGENTS.md](AGENTS.md) |
| 現在輪到誰、做到哪 | [handoff/STATUS.md](handoff/STATUS.md) |

執行測試（需要 Node 22.13 以上，不必安裝套件）：`npm test`
