# 系統架構

## 整體

```mermaid
flowchart LR
  F[粉絲手機<br/>限動畫面] -->|拍照| S[工作人員手機網頁]
  S -->|照片| A[API<br/>檢查與登記]
  A -->|照片| C[Claude 影像辨識]
  C -->|帳號| A
  A --> D[(資料庫<br/>所有人共用)]
  M[管理頁<br/>活動、日期、禮品、代碼] --> A
```

- **工作人員端**：手機瀏覽器打開網頁即可，不必上架 App Store。使用鏡頭必須是 HTTPS 網址。
- **API**：唯一能寫入資料庫的地方。手機畫面的「可以抽」只是提示，以登記成功為準。
- **資料庫**：所有櫃台共用一份，才擋得住換櫃台重抽。

## 技術選擇（建議）

| 項目 | 選擇 | 原因 |
| --- | --- | --- |
| 前端 | 手機網頁，無需編譯 | iPhone 與 Android 共用一套 |
| 影像辨識 | Claude（`claude-opus-5-6`） | 要分辨「發布者」和限動裡嵌入的藝人帳號。免費的 Tesseract 在 8 張模擬畫面中，4 張傾斜的都讀錯或讀不到，4 張正面的也有 2 張讀錯 |
| 後端與資料庫 | Cloudflare Workers + D1（SQLite） | 網頁、API、資料庫一起部署；本機可用同樣的 SQLite 結構測試 |
| 登入 | 每位工作人員或櫃台一組代碼；管理頁用另一組密碼（`ADMIN_KEY`） | 看得出是誰登記的，可單獨停用 |

**網路**：離線時不能確認其他櫃台是否登記過，所以斷線時畫面會停止登記，不會放行。現場要準備備用網路。

**費用估算**：每張照片約 US$0.01–0.02（依照片大小估算，尚未實測），1,000 張約 US$10–20。

## 帳號代碼（account_key）

重複與否只比對「活動＋期間＋平台＋帳號代碼」。期間是整場活動或某一天，由管理頁的兌換方式決定。規則寫在 [`src/account-key.mjs`](../src/account-key.mjs)。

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
| `campaigns` | 每場活動 | 必須的標註與標籤（擇一或都要）、兌換方式、每次可換幾種禮品、個資保留天數 |
| `campaign_days` | 活動的每一天 | 只有日期（台灣時間整日）；不是活動日就不能登記或兌換 |
| `gifts` | 禮品 | 可限定某一天，可設限量、可停止兌換；已換完由資料庫擋下 |
| `staff` | 工作人員代碼 | 權限都相同，可單獨停用 |
| `entries` | 一張兌換券 | **同活動、同期間、同平台、同帳號只能有一張有效** |
| `redemptions` | 每次點選兌換 | 同一張券，同一種禮品只能換一次；記錄兌換日，供每日統計；可復原 |
| `audit_log` | 操作紀錄 | 重複嘗試、復原、作廢，用於處理爭議 |

`lookalike_key` 把易認錯的字元合併（`l`、`1`、`i`；`0`、`o`；句點與底線），相同時要求人工比對。

一筆 `entries` 的狀態：`registered`（還能換）→ `completed`（換滿或結束）。誤登時改為 `voided`（作廢），必須填原因與操作者；作廢後該帳號才可重新登記。

## API

| 方法與路徑 | 作用 |
| --- | --- |
| `POST /api/recognize` | 辨識照片並查詢帳號狀態 |
| `POST /api/check` | 手動輸入時查詢帳號狀態 |
| `POST /api/entries` | 登記；重複時回傳 409 與先前紀錄 |
| `POST /api/entries/:id/redeem` | 點選禮品，標記已兌換 |
| `POST /api/entries/:id/complete` | 不再兌換，結束這張券 |
| `POST /api/redemptions/:id/undo` | 復原一次兌換 |
| `POST /api/entries/:id/void` | 作廢登記 |
| `GET /api/me` | 櫃台、活動、分享條件、今日登記與兌換數、今天的禮品 |
| `/api/admin/…` | 管理頁使用，見 `src/admin.mjs` |
| `GET /api/version` | 回傳版本與 commit，供 Codex 核對正式環境 |

`POST /api/entries` 帶有 `request_id`。網路不穩而重送時，同一個 `request_id` 視為同一次操作，不會誤判粉絲重複。

## 個人資料

- 只存帳號名稱、時間、櫃台與禮品。照片不寫入資料庫，也不寫入紀錄檔。
- 照片會傳給 Anthropic 辨識；此模型要求 Anthropic 保留資料 30 天。現場告知文字要包含這一點。
- 現場要在登記前告知蒐集者、目的、資料類別、使用期間與方式、當事人權利等事項（[個資法第 8 條](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=i0050021)）。正式文字應由主辦單位或法務確認。
- 每天檢查一次，過了刪除日的活動會自動清除帳號名稱，只留統計數字，櫃台代碼同時失效。
- 名單與匯出檔不放進 Git。這個 GitHub repo 目前是公開的。

## 評估過但第一版不採用：Meta 官方串接

IG 有「限動提及」通知：粉絲在限動標註主辦方的專業帳號時，主辦方會收到通知，可用來自動確認有分享。[官方文件](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/story-mention.md)的限制如下：

- 粉絲帳號必須公開；不公開的帳號，只有在它追蹤該專業帳號時才會通知。
- 不可儲存限動的影像內容。
- 取得帳號名稱需要粉絲同意，而[文件列出的同意方式](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/user-profile.md)是粉絲傳訊息或點選選單，沒有提到限動標註。

它可作為第二階段的加強，不適合當成現場唯一的判斷依據。

## 尚未證實，需要真實照片或正式環境

1. **真實辨識率**。目前的流程測試使用模擬畫面與預先指定的辨識結果，沒有呼叫付費辨識服務。
2. 粉絲看自己的限動時，iPhone 與 Android 是否顯示帳號名稱。
3. 現場燈光、螢幕反光與摩爾紋的影響。
4. 每張照片的實際費用與等待時間。
