# 002 測試環境發佈

- 從／給：Claude → Codex
- 狀態：待開始，需 Mamba 驗收並同意發佈，且完成帳號設定
- 對應版本：0.5.0，以 PR 1 併入 `main` 後的 commit 為準

## 事前需要（由 Mamba 提供，直接在各服務設定，不要貼在對話或檔案裡）

- Cloudflare 帳號
- 管理頁密碼
- （同意付費辨識後才需要）Anthropic API 金鑰，並設定每月花費上限

## 要做什麼

1. `npm ci && npm test`
2. `npx wrangler d1 create story-draw`，把 `database_id` 填入 `wrangler.jsonc`（這一行由 Codex 修改，開 `codex/*` 分支）
3. `npx wrangler d1 execute story-draw --remote --file db/schema.sql`
4. `npx wrangler secret put ANTHROPIC_API_KEY`（Mamba 同意使用付費辨識後才設定；未設定時，工作人員仍可手動輸入帳號）
5. `npx wrangler secret put ADMIN_KEY`（由 Mamba 自訂，至少 16 個字；不要用容易猜的字）
6. `npx wrangler deploy --var GIT_COMMIT:$(git rev-parse HEAD)`
7. 在 `/admin.html` 建立兩天的測試活動、兩種禮品（一種限量 2 份）、兩個櫃台

## 完成條件

- `/api/version` 的版本與 commit 正確
- iPhone Safari 與 Android Chrome 都能開鏡頭
- 測試帳號首次可登記、再次被拒；換另一個櫃台代碼也被拒
- 一支手機兌換禮品後，另一支手機看得到已兌換，管理頁的統計也一致
- （啟用辨識後）拍 10 張真實限動畫面（取得本人同意），回報讀對幾張、錯在哪裡、等待秒數與實際費用。照片與帳號不可放進 Git

## 結果
