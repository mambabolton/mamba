// 把試算表的每個分頁當成一張資料表。欄位標題用中文，方便直接打開看。
// 名稱結尾是底線的函式，網頁無法直接呼叫；沒有底線的函式任何人都叫得到，只能有 7-main.gs 裡那幾個。
// 這份總表放所有活動的資料，程式也綁在這裡；給人看的是每場活動資料夾裡的試算表（見 5-activity.gs）。

const TABLES_ = {
  campaigns: ['活動', { name: '活動名稱', official_ig: 'IG 帳號', hashtag: '標籤', share_rule: '分享條件', limit_per: '兌換方式', max_gifts: '每次可換幾種', allow_fb: '開放 FB', purge_days: '結束後幾天刪除帳號', purged_at: '帳號刪除時間', created_at: '建立時間', folder_id: '活動資料夾編號', id: '編號', photos_id: '照片資料夾編號', book_id: '活動試算表編號' }],
  days: ['日期', { campaign: '活動名稱', date: '日期', campaign_id: '活動編號', id: '編號' }],
  gifts: ['禮品', { campaign: '活動名稱', name: '禮品', quota: '限量', active: '開放兌換', day_id: '限定日期編號', campaign_id: '活動編號', id: '編號' }],
  entries: ['登記', { at: '登記時間', campaign: '活動名稱', date: '日期', platform: '平台', handle: '帳號', status: '狀態', photo: '照片', method: '登記方式', closed_at: '結束時間', void_reason: '作廢原因', account_key: '帳號代碼', lookalike: '相似代碼', period: '計次期間', campaign_id: '活動編號', request_id: '操作編號', id: '編號' }],
  redemptions: ['兌換', { at: '兌換時間', campaign: '活動名稱', date: '日期', gift: '禮品', handle: '帳號', undone_at: '復原時間', gift_id: '禮品編號', entry_id: '登記編號', campaign_id: '活動編號', request_id: '操作編號', id: '編號' }],
  log: ['紀錄', { at: '時間', date: '日期', campaign: '活動名稱', action: '動作', detail: '說明', entry_id: '登記編號', campaign_id: '活動編號' }],
};
const NUMBERS_ = ['max_gifts', 'allow_fb', 'purge_days', 'quota', 'active'];

let cache_ = {};
const book_ = () => cache_.book || (cache_.book = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID')));
const columns_ = (table) => Object.keys(TABLES_[table][1]);
const sheet_ = (table) => cache_[`sheet:${table}`] || (cache_[`sheet:${table}`] = book_().getSheetByName(TABLES_[table][0]));

/** 讀整張表。同一次執行只讀一次；取得鎖之後會重新讀。 */
function rows_(table) {
  if (cache_[table]) return cache_[table];
  const cols = columns_(table);
  const last = sheet_(table).getLastRow();
  const values = last < 2 ? [] : sheet_(table).getRange(2, 1, last - 1, cols.length).getDisplayValues();
  cache_[table] = values.map((v, i) => {
    const row = { _row: i + 2 };
    cols.forEach((c, k) => { row[c] = v[k] === '' ? null : NUMBERS_.includes(c) ? Number(v[k]) : v[k]; });
    return row;
  }).filter((row) => row.campaign_id || row.id);
  return cache_[table];
}
const find_ = (table, test) => rows_(table).find(test) || null;

// 前面加單引號，試算表才會當成文字，不會當成公式執行。
const cell_ = (v) => (v === null || v === undefined ? '' : /^[=+]/.test(String(v)) ? `'${v}` : String(v));
const cells_ = (table, row) => columns_(table).map((c) => cell_(row[c]));

/** 寫入都用純文字格式，避免日期、純數字帳號被試算表自動改寫。 */
function put_(sheet, firstRow, values) {
  const missing = firstRow + values.length - 1 - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing + 200);
  const range = sheet.getRange(firstRow, 1, values.length, values[0].length);
  range.setNumberFormat('@');
  range.setValues(values);
}
function append_(table, items) {
  const list = [].concat(items);
  if (!list.length) return;
  const existing = rows_(table);
  const at = sheet_(table).getLastRow() + 1;
  put_(sheet_(table), at, list.map((row) => cells_(table, row)));
  list.forEach((row, i) => existing.push(Object.assign({}, Object.fromEntries(columns_(table).map((c) => [c, null])), row, { _row: at + i })));
}
function patch_(table, row, changes) {
  Object.assign(row, changes);
  put_(sheet_(table), row._row, [cells_(table, row)]);
}
/** 一次更新很多列時使用，比逐列寫入快很多。 */
function patchAll_(table, test, change) {
  const list = rows_(table);
  if (!list.some(test)) return;
  list.forEach((row) => { if (test(row)) Object.assign(row, change(row)); });
  const first = list[0]._row;
  const last = list[list.length - 1]._row;
  if (last - first + 1 === list.length) put_(sheet_(table), first, list.map((row) => cells_(table, row)));
  else list.filter(test).forEach((row) => put_(sheet_(table), row._row, [cells_(table, row)])); // 中間有空白列時逐列寫
}
function remove_(table, row) {
  sheet_(table).deleteRow(row._row);
  delete cache_[table];
}

/** 一次刪除很多列：把留下的往上排，後面補空白。 */
function removeAll_(table, test) {
  const list = rows_(table);
  const keep = list.filter((row) => !test(row));
  if (keep.length === list.length) return;
  const rows = keep.map((row) => cells_(table, row));
  const height = sheet_(table).getLastRow() - 1;
  while (rows.length < height) rows.push(columns_(table).map(() => ''));
  put_(sheet_(table), 2, rows);
  delete cache_[table];
}

/** 所有寫入都要排隊，一次只處理一筆，才不會兩支手機同時登記同一個帳號或搶到同一份禮品。 */
function locked_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { error: 'busy' };
  try {
    cache_ = {};
    const result = work();
    SpreadsheetApp.flush(); // 放開鎖之前，確定資料已經寫進試算表
    return result;
  } finally {
    lock.releaseLock();
  }
}

const now_ = () => Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
const today_ = () => now_().slice(0, 10);
const bytes_ = (text) => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8).map((b) => b & 255);
const hash_ = (code) => bytes_(String(code).trim().toUpperCase()).map((b) => b.toString(16).padStart(2, '0')).join('');
const LETTERS_ = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode_(length) {
  let code = '';
  while (code.length < length) for (const b of bytes_(Utilities.getUuid() + Utilities.getUuid())) if (b < 248 && code.length < length) code += LETTERS_[b % LETTERS_.length];
  return code;
}
