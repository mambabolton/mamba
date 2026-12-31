# 系統架構

## 整體

```mermaid
flowchart LR
  F[粉絲手機<br/>限動＋個人 QR Code] -->|鏡頭掃描| S[工作人員手機網頁]
  S -->|帳號代碼| A[API<br/>檢查與登記]
  A --> D[(資料庫<br/>一帳號一筆)]
  M[管理後台<br/>活動、獎項、統計] --> A
```

- **工作人員端**：手機瀏覽器打開網頁即可，不必上架 App Store。使用鏡頭必須是 HTTPS 網址。
- **API**：唯一能寫入資料庫的地方。手機畫面的「可以抽」只是提示，以登記成功為準。
- **資料庫**：所有櫃台共用一份，才擋得住換櫃台重抽。

## 技術選擇（建議）

| 項目 | 選擇 | 原因 |
| --- | --- | --- |
| 前端 | TypeScript 網頁（PWA） | iPhone 與 Android 共用一套 |
| QR 解碼 | 隨網頁附帶解碼程式庫 | 不依賴瀏覽器內建的 BarcodeDetector，因為各家支援不一 |
| 文字辨識 | 備援用，只辨識個人檔案頁 | 結果一定要人工核對 |
| 後端與資料庫 | Cloudflare Workers + D1（SQLite） | 網頁、API、資料庫一起部署；本機可用同樣的 SQLite 結構測試 |
| 登入 | 每場活動一組工作人員代碼，後台另設管理者 | 現場可快速換手，活動結束即失效 |

**網路**：離線時不能確認其他櫃台是否登記過，所以斷線時畫面會停止登記，不會放行。現場要準備備用網路。

## 帳號代碼（account_key）

重複與否只比對「活動＋平台＋帳號代碼」。規則寫在 [`src/account-key.mjs`](../src/account-key.mjs)。

| 掃到的內容 | 代碼 |
| --- | --- |
| `https://www.instagram.com/Some.Fan?igsh=…` | `some.fan` |
| `https://www.facebook.com/profile.php?id=1000123` | `id:1000123` |
| `https://www.facebook.com/Some.Fan` | `u:somefan` |
| `https://www.facebook.com/share/…` | 拒絕，看不出是哪個帳號 |

FB 的弱點：同一帳號可能有「數字」和「自訂名稱」兩種網址，兩種代碼無法自動對上；顯示名稱也可能重複，不能拿來辨識。所以 FB 的可靠度低於 IG。

## 資料表

完整定義在 [`db/schema.sql`](../db/schema.sql)。

| 資料表 | 用途 | 重點 |
| --- | --- | --- |
| `campaigns` | 每場活動 | 起訖時間、開放平台、個資刪除日 |
| `prizes` | 獎項與庫存 | 剩餘數量不可小於 0 |
| `staff` | 工作人員 | 櫃台名稱、角色、是否停用 |
| `entries` | 每次抽獎資格 | **同活動、同平台、同帳號只能有一筆有效資料** |
| `audit_log` | 操作紀錄 | 重複嘗試、作廢、修改，用於處理爭議 |

一筆 `entries` 的狀態：`registered`（已登記）→ `completed`（已抽完）。誤登時改為 `voided`（作廢），必須填原因與操作者；作廢後該帳號才可重新登記。

## API 草案

| 方法與路徑 | 作用 |
| --- | --- |
| `POST /api/check` | 查詢帳號狀態，不登記 |
| `POST /api/entries` | 登記；重複時回傳 409 與先前紀錄 |
| `POST /api/entries/:id/complete` | 記錄獎項並完成 |
| `POST /api/entries/:id/void` | 管理者作廢 |
| `GET /api/campaigns/:id/stats` | 人數、擋下次數、獎項庫存 |
| `GET /api/version` | 回傳版本與 commit，供 Codex 核對正式環境 |

`POST /api/entries` 帶有 `request_id`。網路不穩而重送時，同一個 `request_id` 視為同一次操作，不會誤判粉絲重複。

## 個人資料

- 只存帳號名稱、時間、櫃台與獎項。預設不存限動截圖、大頭照或現場影像。
- 現場要在登記前告知蒐集者、目的、資料類別、使用期間與方式、當事人權利等事項（[個資法第 8 條](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=i0050021)）。正式文字應由主辦單位或法務確認。
- 活動結束後依刪除日清除帳號名稱，只留統計數字。
- 名單與匯出檔不放進 Git。這個 GitHub repo 目前是公開的。

## 評估過但第一版不採用：Meta 官方串接

IG 有「限動提及」通知：粉絲在限動標註主辦方的專業帳號時，主辦方會收到通知，可用來自動確認有分享。[官方文件](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/story-mention.md)的限制如下：

- 粉絲帳號必須公開；不公開的帳號，只有在它追蹤該專業帳號時才會通知。
- 不可儲存限動的影像內容。
- 取得帳號名稱需要粉絲同意，而[文件列出的同意方式](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/user-profile.md)是粉絲傳訊息或點選選單，沒有提到限動標註。

它可作為第二階段的加強，不適合當成現場唯一的判斷依據。

## 尚未證實，開發第一步要用實機確認

1. 目前版本的 IG 個人 QR Code 實際內含的網址格式（iPhone、Android 各一）。
2. 粉絲看自己的限動時，畫面是否顯示帳號名稱。
3. FB App 是否對每個人都提供個人 QR Code，以及掃出來的網址格式。
4. 在現場燈光與螢幕反光下的掃描成功率。
