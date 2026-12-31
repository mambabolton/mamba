// 由 npm run build 產生，請改 src/ 裡的檔案。版本 1.0.0

// 把試算表的每個分頁當成一張資料表。欄位標題用中文，方便直接打開看。
// 名稱結尾是底線的函式，網頁無法直接呼叫；沒有底線的函式任何人都叫得到，只能有 main.gs 裡那幾個。

const TABLES_ = {
  campaigns: ['活動', { name: '活動名稱', official_ig: 'IG 帳號', hashtag: '標籤', share_rule: '分享條件', limit_per: '兌換方式', max_gifts: '每次可換幾種', allow_fb: '開放 FB', purge_days: '結束後幾天刪除帳號', purged_at: '帳號刪除時間', created_at: '建立時間', folder_id: '照片資料夾編號', id: '編號' }],
  days: ['日期', { campaign: '活動名稱', date: '日期', campaign_id: '活動編號', id: '編號' }],
  gifts: ['禮品', { campaign: '活動名稱', name: '禮品', quota: '限量', active: '開放兌換', day_id: '限定日期編號', campaign_id: '活動編號', id: '編號' }],
  staff: ['工作人員', { campaign: '活動名稱', label: '名稱', active: '可登入', code_hash: '代碼雜湊值', campaign_id: '活動編號', id: '編號' }],
  entries: ['登記', { at: '登記時間', campaign: '活動名稱', date: '日期', platform: '平台', handle: '帳號', status: '狀態', staff: '工作人員', photo: '照片', method: '登記方式', closed_at: '結束時間', void_reason: '作廢原因', account_key: '帳號代碼', lookalike: '相似代碼', period: '計次期間', campaign_id: '活動編號', request_id: '操作編號', id: '編號' }],
  redemptions: ['兌換', { at: '兌換時間', campaign: '活動名稱', date: '日期', gift: '禮品', handle: '帳號', staff: '工作人員', undone_at: '復原時間', undone_by: '復原者', gift_id: '禮品編號', entry_id: '登記編號', campaign_id: '活動編號', request_id: '操作編號', id: '編號' }],
  log: ['紀錄', { at: '時間', date: '日期', campaign: '活動名稱', staff: '工作人員', action: '動作', detail: '說明', entry_id: '登記編號', campaign_id: '活動編號' }],
};
const NUMBERS_ = ['max_gifts', 'allow_fb', 'purge_days', 'quota', 'active'];
const STATS_SHEET_ = '統計';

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

// 把掃到的網址或輸入的帳號轉成唯一代碼。認不出來時回傳 ok: false，不猜測。

const IG_RESERVED_ = new Set(['p', 'reel', 'reels', 'tv', 'explore', 'accounts', 'direct', 's', 'share', 'stories', 'about', 'legal']);
const FB_RESERVED_ = new Set(['share', 'sharer', 'sharer.php', 'story.php', 'permalink.php', 'photo', 'photo.php', 'watch', 'reel', 'groups', 'events', 'pages', 'stories', 'login', 'login.php', 'home.php', 'help', 'marketplace', 'gaming', 'hashtag', 'profile.php', 'people', 'qr']);
const IG_HOSTS_ = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const FB_HOSTS_ = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com', 'www.fb.com']);

const fail_ = (reason) => ({ ok: false, reason });

function igAccount_(name) {
  const key = name.toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(key) || IG_RESERVED_.has(key)) return fail_('not_an_account');
  return { ok: true, platform: 'ig', accountKey: key, displayHandle: `@${key}` };
}

function fbAccount_(name) {
  if (/^\d{5,20}$/.test(name)) return { ok: true, platform: 'fb', accountKey: `id:${name}`, displayHandle: name };
  // FB 自訂名稱不分大小寫，也忽略句點。
  const key = name.toLowerCase().replaceAll('.', '');
  if (FB_RESERVED_.has(name.toLowerCase()) || !/^[a-z0-9]{5,50}$/.test(key)) return fail_('not_an_account');
  return { ok: true, platform: 'fb', accountKey: `u:${key}`, displayHandle: name };
}

/** 解析貼上的個人檔案網址。Apps Script 沒有 URL 物件，所以自行拆解。 */
function fromUrl_(text) {
  const match = /^(?:https?:\/\/)?([^/?#]+)(?:\/([^?#]*))?(?:\?([^#]*))?/i.exec(String(text).trim());
  if (!match) return fail_('not_a_url');
  let parts;
  try {
    parts = (match[2] || '').split('/').filter(Boolean).map(decodeURIComponent);
  } catch (e) {
    return fail_('not_a_url');
  }
  const host = match[1].toLowerCase();

  if (IG_HOSTS_.has(host)) {
    if (parts[0] === 'stories' && parts[1] && parts[1] !== 'highlights') return igAccount_(parts[1]);
    return parts.length === 1 ? igAccount_(parts[0]) : fail_('not_an_account');
  }
  if (FB_HOSTS_.has(host)) {
    if (parts[0] === 'profile.php') {
      const id = (/(?:^|&)id=(\d+)(?:&|$)/.exec(match[3] || '') || [])[1] || '';
      return /^\d+$/.test(id) ? fbAccount_(id) : fail_('not_an_account');
    }
    if (parts[0] === 'people' && /^\d+$/.test(parts[2] ?? '')) return fbAccount_(parts[2]);
    if (parts[0] === 'share') return fail_('opaque_share_link');
    return parts.length === 1 ? fbAccount_(parts[0]) : fail_('not_an_account');
  }
  return fail_('unsupported_site');
}

/** 處理手動輸入或文字辨識的帳號；呼叫端必須先讓工作人員核對。 */
function fromHandle_(platform, text) {
  const name = String(text).trim().replace(/^@/, '');
  if (platform === 'ig') return igAccount_(name);
  if (platform === 'fb') return fbAccount_(name);
  return fail_('unsupported_site');
}

/** 把照片上容易認錯的字元合併，例如 l／1／I、0／o、有無句點。相同代表「可能是同一個帳號」。 */
function lookalikeKey_(accountKey) {
  return accountKey
    .toLowerCase()
    .replace(/[._]/g, '')
    .replaceAll('rn', 'm')
    .replaceAll('vv', 'w')
    .replace(/[1i|]/g, 'l')
    .replaceAll('0', 'o')
    .replaceAll('5', 's')
    .replaceAll('8', 'b')
    .replaceAll('2', 'z') || accountKey;
}

// 現場手機使用的功能。

const OPEN_ = '已登記';
const DONE_ = '已結束';
const VOID_ = '已作廢';
const BLOCKED_ = '擋下重複';
const STATE_ = { [OPEN_]: 'registered', [DONE_]: 'completed', [VOID_]: 'voided' };
const REQUEST_ID_ = /^[\w-]{8,64}$/;
const MAX_PHOTOS_ = 3;

/** 用代碼找出工作人員、活動與今天的日期。 */
function staffFor_(code) {
  if (String(code || '').trim().length < 8) return null;
  const hash = hash_(code);
  const staff = find_('staff', (s) => s.code_hash === hash && s.active === 1);
  const campaign = staff && find_('campaigns', (c) => c.id === staff.campaign_id && !c.purged_at);
  if (!campaign) return null;
  return { staff, campaign, day: find_('days', (d) => d.campaign_id === campaign.id && d.date === today_()) };
}
const period_ = (who) => (who.campaign.limit_per === 'day' ? who.day.date : '*');
const log_ = (who, action, entryId, detail) =>
  append_('log', { at: now_(), date: today_(), campaign: who.campaign.name, staff: who.staff.label, action, detail, entry_id: entryId, campaign_id: who.campaign.id });

const activeRedemptions_ = (test) => rows_('redemptions').filter((r) => !r.undone_at && test(r));
const entryView_ = (e) => ({
  id: e.id, platform: e.platform === 'FB' ? 'fb' : 'ig', display_handle: e.handle, status: STATE_[e.status], registered_at: e.at, day: e.date, counter: e.staff,
  redeemed: activeRedemptions_((r) => r.entry_id === e.id).map((r) => ({ id: r.id, gift_id: r.gift_id, name: r.gift, redeemed_at: r.at, counter: r.staff })),
});
const entryById_ = (who, id) => find_('entries', (e) => e.id === id && e.campaign_id === who.campaign.id);

function parseAccount_(req) {
  const text = String(req.account || '');
  if (!text.includes('/')) return fromHandle_(req.platform, text);
  const parsed = fromUrl_(text);
  return parsed.ok && parsed.platform !== req.platform ? fail_('platform_mismatch') : parsed;
}

/** 看這個帳號能不能領。回傳的 state 直接決定畫面顏色。 */
function lookup_(who, account) {
  if (!who.day) return { state: 'campaign_not_open' };
  if (!account.ok) return { state: 'unreadable', reason: account.reason };
  if (account.platform === 'fb' && !who.campaign.allow_fb) return { state: 'platform_closed' };
  if (account.platform === 'ig' && account.accountKey === who.campaign.official_ig) return { state: 'official_account' };
  const base = { platform: account.platform, account: account.accountKey, handle: account.displayHandle };
  const same = rows_('entries').filter((e) => e.campaign_id === who.campaign.id && e.period === period_(who) && e.platform === account.platform.toUpperCase() && e.status !== VOID_);
  const entry = same.find((e) => e.account_key === account.accountKey);
  if (entry) return Object.assign(base, { state: entry.status === DONE_ ? 'already_drawn' : 'registered', entry: entryView_(entry) });
  const similar = same.filter((e) => e.lookalike === lookalikeKey_(account.accountKey)).slice(0, 5).map(entryView_);
  return Object.assign(base, { state: similar.length ? 'similar' : 'available', similar });
}

function check_(who, req) {
  const found = lookup_(who, parseAccount_(req));
  if (found.state === 'already_drawn') locked_(() => log_(who, BLOCKED_, found.entry.id));
  return found;
}

function register_(who, req) {
  if (!who.day) return { error: 'campaign_not_open' };
  if (req.share_checked !== true) return { error: 'share_not_checked' };
  if (!REQUEST_ID_.test(req.request_id || '')) return { error: 'bad_request' };
  const account = parseAccount_(req);
  const replay = find_('entries', (e) => e.request_id === req.request_id);
  if (replay) return replay.campaign_id === who.campaign.id && replay.account_key === account.accountKey ? { entry: entryView_(replay) } : { error: 'request_id_reused' };

  const found = lookup_(who, account);
  if (found.state === 'similar' && req.similar_checked !== true) return Object.assign(found, { error: 'similar_account' });
  if (!['available', 'similar'].includes(found.state)) {
    if (found.entry) log_(who, BLOCKED_, found.entry.id);
    return Object.assign(found, { error: found.entry ? 'duplicate' : found.state });
  }
  const id = Utilities.getUuid();
  append_('entries', {
    at: now_(), campaign: who.campaign.name, date: who.day.date, platform: account.platform.toUpperCase(), handle: account.displayHandle, status: OPEN_, staff: who.staff.label,
    method: req.method === 'photo' ? '拍照' : '手動', account_key: account.accountKey, lookalike: lookalikeKey_(account.accountKey), period: period_(who), campaign_id: who.campaign.id, request_id: req.request_id, id,
  });
  log_(who, '登記', id);
  return { entry: entryView_(entryById_(who, id)) };
}

/** 點選禮品＝已兌換。整段在鎖裡執行，所以限量與次數不會超過。 */
function redeem_(who, req) {
  if (!who.day) return { error: 'campaign_not_open' };
  if (!REQUEST_ID_.test(req.request_id || '')) return { error: 'bad_request' };
  const entry = entryById_(who, req.id);
  if (!entry) return { error: 'not_found' };
  const replay = find_('redemptions', (r) => r.request_id === req.request_id);
  if (replay) return replay.entry_id === entry.id && replay.gift_id === req.gift_id ? { entry: entryView_(entry) } : { error: 'request_id_reused' };
  const gift = find_('gifts', (g) => g.id === req.gift_id && g.campaign_id === who.campaign.id && g.active === 1 && (!g.day_id || g.day_id === who.day.id));
  if (!gift) return { error: 'unknown_gift' };

  const mine = activeRedemptions_((r) => r.entry_id === entry.id);
  const refuse = (error) => ({ error, entry: entryView_(entry) });
  if (entry.status !== OPEN_) return refuse('entry_closed');
  if (mine.some((r) => r.gift_id === gift.id)) return refuse('already_redeemed');
  if (gift.quota !== null && activeRedemptions_((r) => r.gift_id === gift.id).length >= gift.quota) return refuse('sold_out');

  append_('redemptions', { at: now_(), campaign: who.campaign.name, date: who.day.date, gift: gift.name, handle: entry.handle, staff: who.staff.label, gift_id: gift.id, entry_id: entry.id, campaign_id: who.campaign.id, request_id: req.request_id, id: Utilities.getUuid() });
  if (mine.length + 1 >= who.campaign.max_gifts) patch_('entries', entry, { status: DONE_, closed_at: now_() });
  log_(who, '兌換', entry.id, gift.name);
  return { entry: entryView_(entry) };
}

function complete_(who, req) {
  const entry = entryById_(who, req.id);
  if (!entry) return { error: 'not_found' };
  if (entry.status !== OPEN_) return { error: 'entry_closed', entry: entryView_(entry) };
  patch_('entries', entry, { status: DONE_, closed_at: now_() });
  log_(who, '結束', entry.id);
  return { entry: entryView_(entry) };
}

function undo_(who, req) {
  const redemption = activeRedemptions_((r) => r.id === req.id && r.campaign_id === who.campaign.id)[0];
  if (!redemption) return { error: 'not_found' };
  const entry = entryById_(who, redemption.entry_id);
  patch_('redemptions', redemption, { undone_at: now_(), undone_by: who.staff.label });
  if (entry.status === DONE_) patch_('entries', entry, { status: OPEN_, closed_at: null });
  log_(who, '復原', entry.id, redemption.gift);
  return { entry: entryView_(entry) };
}

function voidEntry_(who, req) {
  const reason = String(req.reason || '').trim().slice(0, 200);
  if (!reason) return { error: 'reason_required' };
  const entry = entryById_(who, req.id);
  if (!entry || entry.status === VOID_) return { error: 'not_found' };
  if (activeRedemptions_((r) => r.entry_id === entry.id).length) return { error: 'undo_first' };
  patch_('entries', entry, { status: VOID_, closed_at: now_(), void_reason: reason });
  log_(who, '作廢', entry.id);
  return { ok: true };
}

function me_(who) {
  const { campaign, staff, day } = who;
  const today = (r) => r.campaign_id === campaign.id && day && r.date === day.date;
  return {
    campaign: campaign.name, day: day && day.date, counter: staff.label, allowFb: !!campaign.allow_fb, maxGifts: campaign.max_gifts,
    share: { rule: campaign.share_rule, need: [campaign.official_ig && `@${campaign.official_ig}`, campaign.hashtag && `#${campaign.hashtag}`].filter(Boolean) },
    gifts: rows_('gifts').filter((g) => g.campaign_id === campaign.id && g.active === 1 && day && (!g.day_id || g.day_id === day.id))
      .map((g) => ({ id: g.id, name: g.name, remaining: g.quota === null ? null : Math.max(0, g.quota - activeRedemptions_((r) => r.gift_id === g.id).length) })),
    stats: { today: rows_('entries').filter((e) => today(e) && e.status !== VOID_).length, redeemed: activeRedemptions_(today).length },
  };
}

const STAFF_READ_ = { me: () => ({}), check: check_, ocr: ocr_, photo: photo_ };
const STAFF_WRITE_ = { register: register_, redeem: redeem_, complete: complete_, undo: undo_, void: voidEntry_ };

function staffApi_(req) {
  const work = STAFF_READ_[req.route] || STAFF_WRITE_[req.route];
  if (!work) return { error: 'not_found' };
  const run = () => {
    const who = staffFor_(req.code);
    if (!who) return { error: 'bad_code' };
    const result = work(who, req);
    // 每次回應都附上最新的人數與剩餘份數，手機不必再多問一次。
    return req.route === 'ocr' || req.route === 'photo' ? result : Object.assign({ me: me_(who) }, result);
  };
  return STAFF_WRITE_[req.route] ? locked_(run) : run();
}

// 照片存進雲端硬碟，並用 Google 雲端硬碟內建的文字辨識讀帳號。

const MAX_PHOTO_CHARS_ = 3000000;
function photoBlob_(req, name) {
  const data = String(req.photo || '');
  if (!data.startsWith('/9j/') || data.length > MAX_PHOTO_CHARS_) return null; // 只收 JPEG
  return Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', name);
}

function campaignFolder_(campaign) {
  if (campaign.folder_id) return DriveApp.getFolderById(campaign.folder_id);
  const root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  const folder = root.createFolder(campaign.name);
  patch_('campaigns', campaign, { folder_id: folder.getId() });
  return folder;
}

/** 登記成功後才上傳，不讓粉絲等。失敗時登記仍然有效。 */
function photo_(who, req) {
  const entry = entryById_(who, req.id);
  if (!entry) return { error: 'not_found' };
  const blob = photoBlob_(req, `${entry.at.replace(/:/g, '')} ${entry.platform} ${entry.handle.replace(/^@/, '')}.jpg`);
  if (!blob) return { error: 'bad_photo' };
  const count = (e) => (e.photo ? e.photo.split('\n').length : 0);
  if (count(entry) >= MAX_PHOTOS_) return { error: 'too_many_photos' };
  const folder = who.campaign.folder_id ? campaignFolder_(who.campaign) : locked_(() => campaignFolder_(staffFor_(req.code).campaign));
  if (folder.error) return folder;
  const url = folder.createFile(blob).getUrl();
  return locked_(() => {
    const fresh = entryById_(who, req.id);
    patch_('entries', fresh, { photo: [fresh.photo, url].filter(Boolean).join('\n') });
    return { ok: true };
  });
}

/** 讀出照片上的文字。沒有開啟 Drive 服務或辨識失敗時，改由工作人員輸入。 */
function ocr_(who, req) {
  const blob = photoBlob_(req, 'ocr.jpg');
  if (!blob || typeof Drive === 'undefined') return { read: false };
  let id = null;
  try {
    id = Drive.Files.create({ name: '辨識暫存（會自動刪除）', mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'zh' }).id;
    return Object.assign({ read: true }, readScreen_(DocumentApp.openById(id).getBody().getText(), who.campaign));
  } catch (e) {
    console.error('ocr_failed', String(e && e.name)); // 不記錄照片或帳號
    return { read: false };
  } finally {
    if (id) try { Drive.Files.remove(id); } catch (e) { console.error('ocr_cleanup_failed'); }
  }
}

const plain_ = (text) => String(text).normalize('NFKC').toLowerCase();
const NOT_ACCOUNT_ = /^(\d+[smhdw]?|[45]g|lte|wi-?fi|am|pm|ig|fb|instagram|facebook|reels?|posts?|stories|story|your|followers?|following|message|sponsored|live)$/;

/**
 * 從辨識出的文字猜發布者帳號：取最上面幾行裡，第一個像帳號、又不是標註的字串。
 * 只用來預先填入欄位，一定要由工作人員和照片核對。
 */
function readScreen_(text, campaign) {
  const lines = plain_(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const all = lines.join('\n');
  const ownStory = lines.slice(0, 6).some((l) => /你的限時動態|您的限時動態|your story/.test(l));
  let account = null;
  if (!ownStory) for (const line of lines.slice(0, 8)) {
    account = line.split(/[\s·•|,:]+/).find((t) => /^[a-z0-9._]{3,30}$/.test(t) && /[a-z]/.test(t) && !NOT_ACCOUNT_.test(t) && t !== campaign.official_ig) || null;
    if (account) break;
  }
  const checks = [];
  if (campaign.official_ig) checks.push({ label: `@${campaign.official_ig}`, found: all.split(/[^a-z0-9._]+/).includes(campaign.official_ig) });
  if (campaign.hashtag) checks.push({ label: `#${campaign.hashtag}`, found: all.replace(/[ \t]/g, '').includes(`#${plain_(campaign.hashtag)}`) });
  const met = !checks.length || (campaign.share_rule === 'all' ? checks.every((c) => c.found) : checks.some((c) => c.found));
  return { account, ownStory, checks, met };
}

// 管理頁使用的功能，以管理密碼登入。

const invalid_ = (code) => { throw Object.assign(new Error(code), { invalid: code }); };
const text_ = (v) => { const s = String(v || '').trim(); return s && s.length <= 60 ? s : invalid_('name_required'); };
const whole_ = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : invalid_('bad_number'));
const oneOf_ = (v, options) => (options.includes(v) ? v : invalid_('bad_choice'));

/** 從開始到結束的每一個日期，含頭尾。 */
function dateRange_(from, to = from) {
  const valid = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '') && !isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0, 10) === d;
  if (!valid(from) || !valid(to) || to < from) invalid_('bad_date');
  const dates = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  return dates.length <= 60 ? dates : invalid_('too_many_days');
}

function handleField_(v) {
  const s = String(v || '').trim().replace(/^@/, '').toLowerCase();
  return !s ? null : /^[a-z0-9._]{1,30}$/.test(s) ? s : invalid_('bad_handle');
}
function hashtagField_(v) {
  const s = String(v || '').normalize('NFKC').trim().replace(/^#/, '');
  return !s ? null : /^[^\s#@]{1,100}$/.test(s) ? s : invalid_('bad_hashtag');
}
const quotaField_ = (v) => (v === null || v === undefined ? null : whole_(v, 1, 1000000));
const campaignFields_ = (b) => ({
  name: text_(b.name), official_ig: handleField_(b.official_ig), hashtag: hashtagField_(b.hashtag), share_rule: oneOf_(b.share_rule, ['any', 'all']), limit_per: oneOf_(b.limit_per, ['campaign', 'day']),
  max_gifts: whole_(b.max_gifts, 1, 50), allow_fb: b.allow_fb === false ? 0 : 1, purge_days: whole_(b.purge_days, 0, 365),
});

/** 依鍵值加總筆數。 */
function tally_(rows, keys) {
  const groups = {};
  rows.forEach((r) => {
    const id = keys.map((k) => r[k]).join('|');
    groups[id] = groups[id] || Object.assign(Object.fromEntries(keys.map((k) => [k, r[k]])), { n: 0 });
    groups[id].n += 1;
  });
  return Object.values(groups);
}
function campaignView_(c) {
  const of = (table) => rows_(table).filter((r) => r.campaign_id === c.id);
  const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k]]));
  return Object.assign(pick(c, ['id', 'name', 'official_ig', 'hashtag', 'share_rule', 'limit_per', 'max_gifts', 'allow_fb', 'purge_days', 'purged_at']), {
    days: of('days').map((d) => pick(d, ['id', 'date'])).sort((a, b) => (a.date < b.date ? -1 : 1)),
    gifts: of('gifts').map((g) => pick(g, ['id', 'day_id', 'name', 'quota', 'active'])),
    staff: of('staff').map((s) => pick(s, ['id', 'label', 'active'])),
    redeemed: tally_(of('redemptions').filter((r) => !r.undone_at), ['gift_id', 'date']),
    entries: tally_(of('entries').filter((e) => e.status !== VOID_), ['date']),
    blocked: tally_(of('log').filter((l) => l.action === BLOCKED_), ['date']),
  });
}

/** 把每日與整個活動的統計寫到「統計」分頁。每天午夜後自動執行，管理頁按「更新」時也會執行。 */
function writeStats_() {
  const table = [];
  rows_('campaigns').slice().reverse().map(campaignView_).forEach((c) => {
    const sum = (rows, test) => rows.filter(test).reduce((n, r) => n + r.n, 0);
    const line = (name, rows, test) => [name, sum(rows, test)].concat(c.days.map((d) => sum(rows, (r) => r.date === d.date && test(r))));
    const every = () => true;
    table.push([c.name], ['', '整個活動'].concat(c.days.map((d) => d.date)));
    c.gifts.forEach((g) => table.push(line(g.name, c.redeemed, (r) => r.gift_id === g.id)));
    table.push(line('兌換總數', c.redeemed, every), line('登記人次', c.entries, every), line('擋下重複', c.blocked, every), ['']);
  });
  const sheet = book_().getSheetByName(STATS_SHEET_);
  sheet.clearContents();
  table.push([`更新時間：${now_()}`]);
  const width = Math.max.apply(null, table.map((r) => r.length));
  if (width > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  put_(sheet, 1, table.map((r) => r.map(cell_).concat(Array(width - r.length).fill(''))));
}

function adminApi_(req) {
  const key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '';
  if (key.length < 16 || hash_(req.code || '') !== hash_(key)) return { error: 'bad_code' };
  try {
    return req.method === 'GET' ? adminRoute_(req) : locked_(() => adminRoute_(req));
  } catch (e) {
    if (e.invalid) return { error: e.invalid };
    throw e;
  }
}

function adminRoute_(req) {
  const body = req.body || {};
  const [kind, id, sub] = String(req.path || '').split('/');
  const get = (table) => find_(table, (r) => r.id === id) || invalid_('not_found');
  const uses = (table, test) => rows_(table).some(test);
  const ok = { ok: true };
  switch (`${req.method} ${kind}${id ? '/:id' : ''}${sub ? `/${sub}` : ''}`) {
    case 'GET campaigns':
      return { today: today_(), staffUrl: ScriptApp.getService().getUrl(), sheetUrl: book_().getUrl(), campaigns: rows_('campaigns').slice().reverse().map(campaignView_) };
    case 'POST stats':
      writeStats_();
      return ok;
    case 'POST campaigns': {
      const row = Object.assign(campaignFields_(body), { id: Utilities.getUuid(), created_at: now_() });
      append_('campaigns', row);
      return { id: row.id };
    }
    case 'PUT campaigns/:id': {
      const fields = campaignFields_(body);
      const old = get('campaigns');
      if ((old.limit_per !== fields.limit_per || old.max_gifts !== fields.max_gifts) && uses('entries', (e) => e.campaign_id === id)) invalid_('rules_locked');
      patch_('campaigns', old, fields);
      return ok;
    }
    case 'POST campaigns/:id/days': {
      const campaign = get('campaigns');
      const dates = dateRange_(body.from, body.to || undefined).filter((date) => !uses('days', (d) => d.campaign_id === id && d.date === date));
      append_('days', dates.map((date) => ({ campaign: campaign.name, date, campaign_id: id, id: Utilities.getUuid() })));
      return ok;
    }
    case 'DELETE days/:id': {
      const day = get('days');
      const sameDay = (r) => r.campaign_id === day.campaign_id && r.date === day.date;
      if (uses('entries', sameDay) || uses('redemptions', sameDay) || uses('gifts', (g) => g.day_id === id)) invalid_('day_in_use');
      remove_('days', day);
      return ok;
    }
    case 'POST campaigns/:id/gifts': {
      const campaign = get('campaigns');
      const dayId = body.day_id || null;
      if (dayId && !uses('days', (d) => d.id === dayId && d.campaign_id === id)) invalid_('not_found');
      append_('gifts', { campaign: campaign.name, name: text_(body.name), quota: quotaField_(body.quota), active: 1, day_id: dayId, campaign_id: id, id: Utilities.getUuid() });
      return ok;
    }
    case 'PUT gifts/:id':
      patch_('gifts', get('gifts'), { name: text_(body.name), quota: quotaField_(body.quota), active: body.active === false ? 0 : 1 });
      return ok;
    case 'DELETE gifts/:id': {
      const gift = get('gifts');
      if (uses('redemptions', (r) => r.gift_id === id)) invalid_('gift_in_use');
      remove_('gifts', gift);
      return ok;
    }
    case 'POST campaigns/:id/staff': {
      const campaign = get('campaigns');
      const code = newCode_(12);
      append_('staff', { campaign: campaign.name, label: text_(body.label), active: 1, code_hash: hash_(code), campaign_id: id, id: Utilities.getUuid() });
      return { code }; // 只在建立時顯示一次
    }
    case 'POST staff/:id/disable':
      patch_('staff', get('staff'), { active: 0 });
      return ok;
    default:
      return { error: 'not_found' };
  }
}

// 對外入口。這個檔案裡的函式沒有底線，任何打開網頁的人都能呼叫，所以不可回傳密碼或名單。

const VERSION_ = '1.0.0';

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
