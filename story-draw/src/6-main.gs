// 對外入口。這個檔案裡的函式沒有底線，任何打開網頁的人都能呼叫，所以不可回傳密碼或名單。

const VERSION_ = '__VERSION__';

/** 網頁：網址加上 ?page=admin 是管理頁，其他都是現場頁。 */
function doGet(e) {
  const admin = !!e && !!e.parameter && e.parameter.page === 'admin';
  return HtmlService.createHtmlOutputFromFile(admin ? 'admin' : 'index')
    .setTitle(admin ? '活動管理' : '限動禮品兌換')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** 網頁唯一呼叫的功能，每次都要帶代碼或管理密碼。 */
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

/** 打開試算表時，在上方加入選單。 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('限動兌換').addItem('第一次設定', 'setup').addItem('顯示管理密碼', 'showPassword').addToUi();
}

/** 建立分頁、照片資料夾、管理密碼與每日排程。重複執行不會清掉資料，也不會換密碼。 */
function setup() {
  const ui = SpreadsheetApp.getUi(); // 從網頁呼叫時會在這裡失敗，不會往下執行
  const book = SpreadsheetApp.getActiveSpreadsheet();
  book.setSpreadsheetTimeZone('Asia/Taipei');
  Object.values(TABLES_).forEach(([name, columns]) => {
    const sheet = book.getSheetByName(name) || book.insertSheet(name);
    const titles = Object.values(columns);
    if (titles.length > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), titles.length - sheet.getMaxColumns());
    sheet.getRange(1, 1, 1, titles.length).setValues([titles]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  if (!book.getSheetByName(STATS_SHEET_)) book.insertSheet(STATS_SHEET_, 0);
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SHEET_ID', book.getId());
  if (!props.getProperty('FOLDER_ID')) props.setProperty('FOLDER_ID', DriveApp.createFolder('限動兌換照片').getId());
  if (!props.getProperty('ADMIN_KEY')) props.setProperty('ADMIN_KEY', newCode_(16));
  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'daily')) {
    ScriptApp.newTrigger('daily').timeBased().everyDays(1).atHour(0).inTimezone('Asia/Taipei').create();
  }
  ui.alert('設定完成', `管理密碼：${props.getProperty('ADMIN_KEY')}\n\n之後可在「限動兌換」選單再次查看。`, ui.ButtonSet.OK);
}

function showPassword() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('管理密碼', PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '請先執行「第一次設定」。', ui.ButtonSet.OK);
}

/** 每天午夜後自動執行：寫入統計，並清除到期活動的帳號與照片。重複執行結果相同。 */
function daily() {
  locked_(() => {
    rows_('campaigns').filter((c) => !c.purged_at).forEach((c) => {
      const last = rows_('days').filter((d) => d.campaign_id === c.id).map((d) => d.date).sort().pop();
      if (!last || Date.parse(last) + (1 + c.purge_days) * 86400000 > Date.parse(today_())) return;
      const mine = (r) => r.campaign_id === c.id;
      patchAll_('entries', mine, (e) => ({ handle: null, account_key: `purged:${e.id}`, lookalike: `purged:${e.id}`, photo: null, void_reason: null }));
      patchAll_('redemptions', mine, () => ({ handle: null }));
      if (c.folder_id) DriveApp.getFolderById(c.folder_id).setTrashed(true);
      patch_('campaigns', c, { purged_at: now_() });
    });
    writeStats_();
  });
}
