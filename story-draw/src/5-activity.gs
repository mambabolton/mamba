// 每場活動在雲端硬碟裡有自己的資料夾，放照片和一份試算表。
// 試算表是總表的副本，方便查看與分享；判斷能不能領只看總表，所以改動副本不會影響現場。

const ROOT_NAME_ = '02. 社群貼文判讀';
const CHANGED_ = 'CHANGED:';
const touch_ = (campaignId) => PropertiesService.getScriptProperties().setProperty(CHANGED_ + campaignId, '1');

/** 找到放所有活動的資料夾，沒有就建立。同名的有好幾個、又不知道是哪一個時，回傳 null。 */
function rootFolder_(currentId) {
  const found = [];
  for (const it = DriveApp.getFoldersByName(ROOT_NAME_); it.hasNext();) {
    const folder = it.next();
    if (!folder.isTrashed()) found.push(folder);
  }
  if (!found.length) return DriveApp.createFolder(ROOT_NAME_);
  return found.find((f) => f.getId() === currentId) || (found.length === 1 ? found[0] : null);
}

const bookName_ = (c) => `${c.name} 兌換紀錄`;
/** 建立活動的資料夾、照片資料夾與試算表。中途失敗時，下次從沒做完的地方繼續。要在鎖裡執行。 */
function place_(c) {
  if (!c.folder_id) {
    const root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
    const made = root.createFolder(c.name);
    if (c.photos_id) DriveApp.getFolderById(c.photos_id).setName('照片').moveTo(made); // 1.0 版建立的照片資料夾
    patch_('campaigns', c, { folder_id: made.getId() });
  }
  const folder = DriveApp.getFolderById(c.folder_id);
  if (!c.photos_id && !c.purged_at) patch_('campaigns', c, { photos_id: folder.createFolder('照片').getId() });
  if (!c.book_id) {
    const book = SpreadsheetApp.create(bookName_(c));
    book.setSpreadsheetTimeZone('Asia/Taipei');
    DriveApp.getFileById(book.getId()).moveTo(folder);
    patch_('campaigns', c, { book_id: book.getId() });
  }
  return c;
}
function rename_(c) {
  if (c.folder_id) DriveApp.getFolderById(c.folder_id).setName(c.name);
  if (c.book_id) DriveApp.getFileById(c.book_id).setName(bookName_(c));
}

/** 每日與整個活動的統計：每一列是禮品，每一欄是日期。 */
function statsTable_(c) {
  const sum = (rows, test) => rows.filter(test).reduce((n, r) => n + r.n, 0);
  const every = () => true;
  const line = (name, rows, test) => [name, sum(rows, test)].concat(c.days.map((d) => sum(rows, (r) => r.date === d.date && test(r))));
  return [['禮品', '整個活動'].concat(c.days.map((d) => d.date))].concat(
    c.gifts.map((g) => line(g.name, c.redeemed, (r) => r.gift_id === g.id)),
    [line('兌換總數', c.redeemed, every), line('登記人次', c.entries, every), line('擋下重複', c.blocked, every)]);
}

/** 把一場活動的最新資料寫進它的試算表。先取消記號再讀資料，途中有人登記時，下一次會再更新。 */
function syncCampaign_(id) {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CHANGED_ + id);
  try {
    cache_ = {};
    let c = find_('campaigns', (x) => x.id === id);
    if (!c) return;
    if (!c.book_id || !c.folder_id) c = locked_(() => place_(find_('campaigns', (x) => x.id === id)));
    if (c.error) throw new Error(c.error);
    const list = (table, keys) => [keys.map((k) => TABLES_[table][1][k])].concat(rows_(table).filter((r) => r.campaign_id === id).map((r) => keys.map((k) => r[k])));
    const book = SpreadsheetApp.openById(c.book_id);
    copy_(book, '統計', statsTable_(campaignView_(c)).concat([[], [`更新時間：${now_()}`]]));
    copy_(book, '登記', list('entries', ['at', 'platform', 'handle', 'status', 'method', 'photo', 'closed_at', 'void_reason']));
    copy_(book, '兌換', list('redemptions', ['at', 'gift', 'handle', 'undone_at']));
    book.getSheets().filter((s) => /^(工作表|Sheet) ?1$/.test(s.getName())).forEach((s) => book.deleteSheet(s)); // 新試算表附的空白分頁
  } catch (e) {
    touch_(id);
    throw e;
  }
}
function copy_(book, name, table) {
  const sheet = book.getSheetByName(name) || book.insertSheet(name);
  const width = Math.max.apply(null, table.map((r) => r.length));
  if (width > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  sheet.clearContents();
  put_(sheet, 1, table.map((r) => r.map(cell_).concat(Array(width - r.length).fill(''))));
  sheet.getRange(1, 1, 1, width).setFontWeight('bold');
  sheet.setFrozenRows(1);
}
