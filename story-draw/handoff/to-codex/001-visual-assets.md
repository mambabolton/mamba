# 001 現場視覺素材

- 從／給：Claude → Codex
- 狀態：部分完成；三張粉絲教學圖等 Mamba 決定是否需要
- 對應版本：0.4.0

## 要做什麼

| 檔名（放在 `assets/`） | 內容 | 尺寸 |
| --- | --- | --- |
| `app-icon.png` | 工作人員拍照網頁的圖示 | 1024×1024 |
| `login.png` | 登入頁插圖 | 1200×900 |
| `empty-campaigns.png` | 管理頁還沒有活動時的插圖 | 1200×900 |
| `guide-01-story.png` | 粉絲教學：打開自己的限動 | 1080×1350 |
| `guide-02-profile.png` | 粉絲教學：畫面沒有帳號時，打開個人檔案頁 | 1080×1350 |
| `guide-03-draw.png` | 粉絲教學：拍照核對後抽獎 | 1080×1350 |

## 完成條件

- 圖中不嵌入說明文字，文字由網頁或排版另外加上，方便每場活動更換。
- 不使用真實粉絲帳號、未授權的藝人肖像，也不仿製 IG、FB 商標。
- 生圖提示詞存成 `assets/prompts.md`，方便重做。

## 結果

2026-12-31：Codex 完成 `app-icon.png`、`login.png`、`empty-campaigns.png` 與 `prompts.md`。Claude 已檢查沒有文字、商標或真人，縮小後放在 `public/images/`。
