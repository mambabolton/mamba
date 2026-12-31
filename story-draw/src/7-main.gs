// 對外入口。這個檔案裡的函式沒有底線，任何打開網頁的人都能呼叫，所以不可回傳密碼或名單。

const VERSION_ = '__VERSION__';

/** 網頁。現場畫面與控制後台是同一頁，用按鈕切換。 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index').setTitle('限動禮品兌換').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** 網頁唯一呼叫的功能，控制後台的功能每次都要帶管理密碼。 */
function api(req) {
  let result;
  try {
    cache_ = {};
    const r = req || {};
    result = r.route === 'version' ? { version: VERSION_ } : r.route === 'admin' ? adminApi_(r) : staffApi_(r);
  } catch (e) {
    console.error('api_failed', e && e.stack);
    result = { error: 'unknown' };
  }
  return JSON.stringify(result);
}

/** 放在其他網站的掃描頁用這個入口，功能和 api 完全相同。 */
function doPost(e) {
  let req = null;
  try { req = JSON.parse(e.postData.contents); } catch (err) { /* 不是 JSON 就當作沒有這個功能 */ }
  return ContentService.createTextOutput(api(req)).setMimeType(ContentService.MimeType.JSON);
}

/** 打開試算表時，在上方加入選單。 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('限動兌換').addItem('第一次設定', 'setup').addItem('顯示管理密碼', 'showPassword').addItem('修改管理密碼', 'changePassword').addToUi();
}

/** 建立分頁、活動資料夾、管理密碼與自動排程。重複執行不會清掉資料，也不會換密碼。 */
function setup() {
  const ui = SpreadsheetApp.getUi(); // 從網頁呼叫時會在這裡失敗，不會往下執行
  const book = SpreadsheetApp.getActiveSpreadsheet();
  book.setSpreadsheetTimeZone('Asia/Taipei');
  Object.values(TABLES_).forEach(([name, columns]) => {
    const sheet = book.getSheetByName(name) || book.insertSheet(name);
    const titles = Object.values(columns);
    rearrange_(sheet, titles);
    if (titles.length > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), titles.length - sheet.getMaxColumns());
    sheet.getRange(1, 1, 1, titles.length).setValues([titles]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  // 1.0 版的分頁：統計改放在各活動的試算表，工作人員代碼已取消
  const unused = [book.getSheetByName('統計'), book.getSheetByName('工作人員')].filter((s) => s && (s.getName() === '統計' || s.getLastRow() < 2));
  unused.forEach((s) => book.deleteSheet(s));
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SHEET_ID', book.getId());
  const root = rootFolder_(props.getProperty('FOLDER_ID'));
  if (!root) return ui.alert('找到兩個以上同名的資料夾', `雲端硬碟裡有好幾個「${ROOT_NAME_}」。請只留一個用這個名稱，再執行一次「第一次設定」。`, ui.ButtonSet.OK);
  props.setProperty('FOLDER_ID', root.getId());
  if (!props.getProperty('ADMIN_KEY')) props.setProperty('ADMIN_KEY', newCode_(16));
  const has = (name) => ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === name);
  if (!has('daily')) ScriptApp.newTrigger('daily').timeBased().everyDays(1).atHour(0).inTimezone('Asia/Taipei').create();
  if (!has('sync')) ScriptApp.newTrigger('sync').timeBased().everyMinutes(5).create();
  cache_ = {};
  rows_('campaigns').filter((c) => !c.purged_at).forEach((c) => touch_(c.id));
  const shared = root.getSharingAccess() === DriveApp.Access.PRIVATE ? '' : '\n\n注意：這個資料夾目前拿到連結就能打開，裡面會有粉絲的帳號和照片。現場手機不需要共用也能使用，建議把「一般存取權」改成「限制」。';
  ui.alert('設定完成', `活動資料夾：${root.getName()}\n管理密碼：${props.getProperty('ADMIN_KEY')}\n\n密碼之後可在「限動兌換」選單再次查看。${shared}`, ui.ButtonSet.OK);
}

/** 更新程式後欄位可能增減，依標題把原有資料搬到正確的欄位。 */
function rearrange_(sheet, titles) {
  const last = sheet.getLastRow();
  if (last < 2) return sheet.clearContents();
  const [old, ...data] = sheet.getRange(1, 1, last, sheet.getMaxColumns()).getDisplayValues();
  if (titles.every((t, i) => old[i] === t) && old.slice(titles.length).every((t) => !t)) return;
  const from = titles.map((t) => old.indexOf(t));
  sheet.clearContents();
  if (titles.length > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), titles.length - sheet.getMaxColumns());
  put_(sheet, 2, data.map((row) => from.map((i) => cell_(i < 0 ? '' : row[i]))));
}

function showPassword() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('管理密碼', PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '請先執行「第一次設定」。', ui.ButtonSet.OK);
}

/** 自己設定管理密碼。英文大小寫視為相同，手機輸入時比較不會出錯。 */
function changePassword() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.prompt('修改管理密碼', '輸入新密碼：8 到 64 個字，要同時有英文和數字，不要有空格。', ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  const key = answer.getResponseText().trim();
  if (!goodKey_(key)) return ui.alert('密碼沒有修改', '新密碼要 8 到 64 個字，同時有英文和數字，不要有空格。請再試一次。', ui.ButtonSet.OK);
  PropertiesService.getScriptProperties().setProperty('ADMIN_KEY', key);
  ui.alert('密碼已修改', '舊密碼已失效，之前登入過控制後台的手機要重新輸入。', ui.ButtonSet.OK);
}

/** 每天午夜後自動執行：更新活動試算表，並清除到期活動的帳號與照片。重複執行結果相同。 */
function daily() {
  locked_(() => {
    rows_('campaigns').filter((c) => !c.purged_at).forEach((c) => {
      const last = rows_('days').filter((d) => d.campaign_id === c.id).map((d) => d.date).sort().pop();
      if (!last || Date.parse(last) + (1 + c.purge_days) * 86400000 > Date.parse(today_())) return;
      const mine = (r) => r.campaign_id === c.id;
      patchAll_('entries', mine, (e) => ({ handle: null, account_key: `purged:${e.id}`, lookalike: `purged:${e.id}`, photo: null, void_reason: null }));
      patchAll_('redemptions', mine, () => ({ handle: null }));
      // 整份試算表換新，舊的版本記錄裡才不會留著帳號
      if (c.photos_id) DriveApp.getFolderById(c.photos_id).setTrashed(true);
      if (c.book_id) DriveApp.getFileById(c.book_id).setTrashed(true);
      patch_('campaigns', c, { purged_at: now_(), photos_id: null, book_id: null });
      touch_(c.id);
    });
    rows_('campaigns').filter((c) => !c.purged_at).forEach((c) => touch_(c.id));
  });
  sync();
}

/** 每 5 分鐘自動執行：有變動的活動，把最新資料寫進它自己的試算表。 */
function sync() {
  Object.keys(PropertiesService.getScriptProperties().getProperties()).filter((k) => k.startsWith(CHANGED_)).forEach((k) => {
    try { syncCampaign_(k.slice(CHANGED_.length)); } catch (e) { console.error('sync_failed', e && e.stack); }
  });
}
