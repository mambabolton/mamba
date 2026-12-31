# 002 測試環境發佈

- 從／給：Claude → Codex
- 狀態：待開始，需 Mamba 先同意使用付費辨識，並完成帳號設定
- 對應版本：0.2.0，以 PR 1 併入 `main` 後的 commit 為準

## 事前需要（由 Mamba 提供，直接在各服務設定，不要貼在對話或檔案裡）

- Cloudflare 帳號
- Anthropic API 金鑰，並設定每月花費上限

## 要做什麼

1. `npm ci && npm test`
2. `npx wrangler d1 create story-draw`，把 `database_id` 填入 `wrangler.jsonc`（這一行由 Codex 修改，開 `codex/*` 分支）
3. `npx wrangler d1 execute story-draw --remote --file db/schema.sql`
4. `npx wrangler secret put ANTHROPIC_API_KEY`
5. `node scripts/new-campaign.mjs scripts/campaign.example.json private/test.sql`，記下畫面上的櫃台代碼交給 Mamba，再用同樣方式匯入 `private/test.sql`
6. `npx wrangler deploy --var GIT_COMMIT:$(git rev-parse HEAD)`

## 完成條件

- `/api/version` 的版本與 commit 正確
- iPhone Safari 與 Android Chrome 都能開鏡頭
- 測試帳號首次可登記、再次被拒；換另一個櫃台代碼也被拒
- 拍 10 張真實限動畫面（取得本人同意），回報讀對幾張、錯在哪裡、等待秒數與實際費用。照片與帳號不可放進 Git

## 結果
