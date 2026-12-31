# 002 上傳到 Google Apps Script

- 從／給：Claude → Codex
- 狀態：待開始，需 Mamba 同意，並由 Mamba 本人登入 Google 與按下授權
- 對應版本：1.1.0

## 要做什麼

Mamba 也可以自己照 `docs/05-setup.md` 貼上，不需要這張單。由 Codex 上傳時：

1. Mamba 在 https://script.google.com/home/usersettings 開啟 Apps Script API。
2. `npx @google/clasp login`，由 Mamba 在瀏覽器登入。登入檔不可放進 Git。
3. 在 repo 外的新資料夾執行 `npx @google/clasp create --type sheets --title 限動兌換`，把 `dist/` 的三個檔案複製進去，再執行 `npx @google/clasp push`。
4. Mamba 在新的試算表執行「第一次設定」，並依 `docs/05-setup.md` 第 3 步部署。
5. 依第 4 步測試。`.clasp.json`、網址與管理密碼都不可放進 Git。

## 完成條件

- iPhone 與 Android 都能從網頁打開相機
- 測試帳號首次可登記，換另一支手機再登記會被擋下
- 限量 2 份的禮品換完後不能再點，活動試算表的「統計」數字一致
- 照片連結打得開
- 回報每次查詢的等待秒數，以及文字辨識 10 張畫面讀對幾張（取得本人同意，照片與帳號不可放進 Git）

## 結果
