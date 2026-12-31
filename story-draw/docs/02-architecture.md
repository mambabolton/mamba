# 系統架構

## 整體

```mermaid
flowchart LR
  F[粉絲手機<br/>限動畫面] -->|拍照| S[工作人員手機網頁]
  S --> A[Apps Script<br/>檢查與登記]
  A --> D[(Google 試算表<br/>所有人共用)]
  A --> P[雲端硬碟<br/>照片與文字辨識]
  M[管理頁] --> A
```

- **程式、紀錄、照片**都在活動負責人的 Google 帳號裡，不需要其他服務。
- **工作人員端**是手機網頁。Apps Script 的網頁[不能直接開鏡頭](https://developers.google.com/apps-script/guides/support/troubleshooting)，所以按「拍照」會打開手機內建相機。
- 手機畫面的「可以領」只是提示，以登記成功為準。
- 同一時間最多 30 個動作同時執行（[Google 限制](https://developers.google.com/apps-script/guides/services/quotas)），兩三支手機遠低於這個數字。

## 怎麼擋重複與超換

所有登記、兌換、復原都要先取得同一把鎖（`LockService`），一次只處理一筆，並重新讀取試算表再判斷。因此兩支手機同時登記同一帳號，或同時搶最後一份禮品，只有一筆會成功。直接在試算表手動改資料則不受這個保護。

## 帳號代碼（account_key）

重複與否只比對「活動＋期間＋平台＋帳號代碼」。期間是整場活動或某一天，由管理頁的兌換方式決定。規則寫在 [`src/2-account.gs`](../src/2-account.gs)。

| 掃到的內容 | 代碼 |
| --- | --- |
| `https://www.instagram.com/Some.Fan?igsh=…` | `some.fan` |
| `https://www.facebook.com/profile.php?id=1000123` | `id:1000123` |
| `https://www.facebook.com/Some.Fan` | `u:somefan` |
| `https://www.facebook.com/share/…` | 拒絕，看不出是哪個帳號 |

FB 的弱點：同一帳號可能有「數字」和「自訂名稱」兩種網址，兩種代碼無法自動對上；顯示名稱也可能重複，不能拿來辨識。所以 FB 的可靠度低於 IG。

## 試算表分頁

欄位定義在 [`src/1-sheets.gs`](../src/1-sheets.gs)。

| 分頁 | 內容 |
| --- | --- |
| 統計 | 每日與整個活動的兌換數、登記人次、擋下重複。每天午夜後自動更新 |
| 活動、日期、禮品、工作人員 | 管理頁的設定。工作人員代碼只存雜湊值 |
| 登記 | 每個帳號一列，含照片連結與狀態 |
| 兌換 | 每次點選禮品一列；復原後保留原紀錄並寫上復原時間 |
| 紀錄 | 擋下重複、復原、作廢等操作，不含帳號名稱 |

`相似代碼` 把易認錯的字元合併（`l`、`1`、`i`；`0`、`o`；句點與底線），相同時要求人工比對。

## 讀照片上的帳號

使用雲端硬碟內建的文字辨識：照片暫時轉成一份 Google 文件，讀出文字後立刻刪除。程式取最上方第一個像帳號的字串，先填進欄位，由工作人員核對。讀不到時直接輸入。這個做法不需要付費的 AI 服務。

## 安全與個人資料

- 網頁對外公開，但每個動作都要代碼或管理密碼。伺服器只有 `src/6-main.gs` 的函式可被網頁呼叫，其他名稱結尾都有底線，Google 會擋下。
- 試算表和照片資料夾預設只有負責人看得到。
- 照片含粉絲帳號與畫面內容。現場要在登記前告知蒐集者、目的、資料類別、使用期間與方式、當事人權利等事項（[個資法第 8 條](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=i0050021)）。正式文字應由主辦單位或法務確認。
- 活動結束後依設定天數（預設 30 天），自動清除帳號名稱並把照片資料夾移到垃圾桶。垃圾桶的檔案由 Google 在 30 天後永久刪除；試算表的「版本記錄」仍可能看得到舊內容，要完全清除需刪除試算表。
- GitHub repo 是公開的，名單、照片與密碼都不可放進去。

## 評估過但第一版不採用：Meta 官方串接

IG 有「限動提及」通知：粉絲在限動標註主辦方的專業帳號時，主辦方會收到通知，可用來自動確認有分享。[官方文件](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/story-mention.md)的限制如下：

- 粉絲帳號必須公開；不公開的帳號，只有在它追蹤該專業帳號時才會通知。
- 不可儲存限動的影像內容。
- 取得帳號名稱需要粉絲同意，而[文件列出的同意方式](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/user-profile.md)是粉絲傳訊息或點選選單，沒有提到限動標註。

它可作為第二階段的加強，不適合當成現場唯一的判斷依據。

## 尚未證實，需要在真的 Google 帳號測試

1. 每次查詢與登記的等待時間。
2. 文字辨識讀限動帳號的正確率與速度。
3. iPhone 與 Android 從這個網頁打開相機的情況。
4. 粉絲看自己的限動時，畫面是否顯示帳號名稱。
