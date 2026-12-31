// 由 npm run build 產生，請改 src/ 裡的檔案。版本 1.3.0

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
  const key = name.toLowerCase().replace(/\./g, '');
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
    if (parts[0] === 'people' && /^\d+$/.test(parts[2] || '')) return fbAccount_(parts[2]);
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
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/[1i|]/g, 'l')
    .replace(/0/g, 'o')
    .replace(/5/g, 's')
    .replace(/8/g, 'b')
    .replace(/2/g, 'z') || accountKey;
}

// 現場手機使用的功能。

const OPEN_ = '已登記';
const DONE_ = '已結束';
const VOID_ = '已作廢';
const BLOCKED_ = '擋下重複';
const STATE_ = { [OPEN_]: 'registered', [DONE_]: 'completed', [VOID_]: 'voided' };
const REQUEST_ID_ = /^[\w-]{8,64}$/;
const MAX_PHOTOS_ = 3;

/** 找出手機選的活動與今天的日期。現場頁不用登入，拿到網址的人都能使用。 */
function whoFor_(campaignId) {
  const campaign = find_('campaigns', (c) => c.id === campaignId && !c.purged_at);
  return campaign && { campaign, day: find_('days', (d) => d.campaign_id === campaign.id && d.date === today_()) };
}
/** 今天開放的活動。只有一場時，手機會直接進入。 */
const openToday_ = () => rows_('campaigns').filter((c) => !c.purged_at && find_('days', (d) => d.campaign_id === c.id && d.date === today_())).map((c) => ({ id: c.id, name: c.name }));
const period_ = (who) => (who.campaign.limit_per === 'day' ? who.day.date : '*');
function log_(who, action, entryId, detail) {
  append_('log', { at: now_(), date: today_(), campaign: who.campaign.name, action, detail, entry_id: entryId, campaign_id: who.campaign.id });
  touch_(who.campaign.id);
}

const activeRedemptions_ = (test) => rows_('redemptions').filter((r) => !r.undone_at && test(r));
const entryView_ = (e) => ({
  id: e.id, platform: e.platform === 'FB' ? 'fb' : 'ig', display_handle: e.handle, status: STATE_[e.status], registered_at: e.at, day: e.date,
  redeemed: activeRedemptions_((r) => r.entry_id === e.id).map((r) => ({ id: r.id, gift_id: r.gift_id, name: r.gift, redeemed_at: r.at })),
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
    at: now_(), campaign: who.campaign.name, date: who.day.date, platform: account.platform.toUpperCase(), handle: account.displayHandle, status: OPEN_,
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

  append_('redemptions', { at: now_(), campaign: who.campaign.name, date: who.day.date, gift: gift.name, handle: entry.handle, gift_id: gift.id, entry_id: entry.id, campaign_id: who.campaign.id, request_id: req.request_id, id: Utilities.getUuid() });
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
  patch_('redemptions', redemption, { undone_at: now_() });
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
  const { campaign, day } = who;
  const today = (r) => r.campaign_id === campaign.id && day && r.date === day.date;
  return {
    campaign: campaign.name, day: day && day.date, allowFb: !!campaign.allow_fb, maxGifts: campaign.max_gifts,
    share: { rule: campaign.share_rule, need: [campaign.official_ig && `@${campaign.official_ig}`, campaign.hashtag && `#${campaign.hashtag}`].filter(Boolean) },
    gifts: rows_('gifts').filter((g) => g.campaign_id === campaign.id && g.active === 1 && day && (!g.day_id || g.day_id === day.id))
      .map((g) => ({ id: g.id, name: g.name, remaining: g.quota === null ? null : Math.max(0, g.quota - activeRedemptions_((r) => r.gift_id === g.id).length) })),
    stats: { today: rows_('entries').filter((e) => today(e) && e.status !== VOID_).length, redeemed: activeRedemptions_(today).length },
  };
}

const STAFF_READ_ = { me: () => ({}), check: check_, ocr: ocr_, photo: photo_ };
const STAFF_WRITE_ = { register: register_, redeem: redeem_, complete: complete_, undo: undo_, void: voidEntry_ };

function staffApi_(req) {
  if (req.route === 'start') return { campaigns: openToday_() };
  const work = STAFF_READ_[req.route] || STAFF_WRITE_[req.route];
  if (!work) return { error: 'not_found' };
  const run = () => {
    const who = whoFor_(req.campaign_id);
    if (!who) return { error: 'bad_campaign' };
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

/** 登記成功後才上傳，不讓粉絲等。失敗時登記仍然有效。 */
function photo_(who, req) {
  const entry = entryById_(who, req.id);
  if (!entry) return { error: 'not_found' };
  const blob = photoBlob_(req, `${entry.at.replace(/:/g, '')} ${entry.platform} ${entry.handle.replace(/^@/, '')}.jpg`);
  if (!blob) return { error: 'bad_photo' };
  const count = (e) => (e.photo ? e.photo.split('\n').length : 0);
  if (count(entry) >= MAX_PHOTOS_) return { error: 'too_many_photos' };
  const place = who.campaign.photos_id ? who.campaign : locked_(() => place_(whoFor_(req.campaign_id).campaign));
  if (place.error) return place;
  const url = DriveApp.getFolderById(place.photos_id).createFile(blob).getUrl();
  return locked_(() => {
    const fresh = entryById_(who, req.id);
    if (!fresh) return { error: 'not_found' };
    patch_('entries', fresh, { photo: [fresh.photo, url].filter(Boolean).join('\n') });
    touch_(who.campaign.id);
    return { ok: true };
  });
}

/** 讀出照片上的文字。沒有開啟 Drive 服務或辨識失敗時，改由工作人員輸入。不可加 ocrLanguage：Google 會拒絕，而且不加也讀得到中文。 */
function ocr_(who, req) {
  const blob = photoBlob_(req, 'ocr.jpg');
  if (!blob || typeof Drive === 'undefined') return { read: false };
  let id = null;
  try {
    id = Drive.Files.create({ name: '辨識暫存（會自動刪除）', mimeType: 'application/vnd.google-apps.document' }, blob).id;
    return Object.assign({ read: true }, readScreen_(DocumentApp.openById(id).getBody().getText(), who.campaign));
  } catch (e) {
    console.error('ocr_failed', String(e && e.message)); // Google 的錯誤說明，不含照片或帳號
    return { read: false };
  } finally {
    if (id) try { Drive.Files.remove(id); } catch (e) { console.error('ocr_cleanup_failed'); }
  }
}

// 從讀到的文字判斷帳號、標註與標籤。伺服器與即時掃描（site）共用這個檔案，所以不可使用 Google 的功能。

// 手機端的辨識會把「小時、分鐘、限時動態」讀成簡體，先統一。
const plain_ = (text) => String(text).normalize('NFKC').toLowerCase().replace(/小时/g, '小時').replace(/分钟/g, '分鐘').replace(/限时动态/g, '限時動態');
// IG 帳號沒有大寫，所以小寫字之間的大寫 I 其實是小寫 l。
const fixL_ = (text) => String(text).normalize('NFKC').replace(/[A-Za-z0-9._]{3,30}/g, (t) => (/[a-z]/.test(t) ? t.replace(/I/g, 'l') : t));
const AGE_ = /^(\d{1,2}(小時|分鐘|分|秒|天|週|[smhdw])|(小時|分鐘|分|秒|天|週))/;
const NOT_ACCOUNT_ = /^(\d+[smhdw]?|[45]g|lte|wi-?fi|am|pm|ig|fb|instagram|facebook|reels?|posts?|stories|story|your|followers?|following|message|sponsored|live)$/;

/** 標籤要完整相同：#googlepixel10 不算 #googlepixel。文字辨識可能在中文標籤中間加空白，所以忽略空白；英數字之間的空白視為標籤結束。 */
function hasTag_(text, tag) {
  const pattern = tag.split('').map((c) => c.replace(/[^\p{L}\p{N}_]/u, '\\$&')).join('[ \\t]*');
  return new RegExp(`#[ \\t]*${pattern}(?![\\p{L}\\p{N}_])`, 'u').test(text);
}

/**
 * 從辨識出的文字猜發布者帳號：取最上面幾行裡，第一個像帳號、又不是標註的字串。
 * 只用來預先填入欄位，一定要由工作人員和照片核對。
 */
function readScreen_(text, campaign) {
  const lines = plain_(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const heads = plain_(fixL_(text)).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8);
  const all = lines.join('\n');
  const ownStory = lines.slice(0, 6).some((l) => /你的限時動態|您的限時動態|your story/.test(l));
  // 帳號旁邊有發布時間的那一行最可靠；都沒有時，取最上面像帳號的。
  let best = null;
  if (!ownStory) for (const line of heads) {
    const words = line.replace(/([a-z0-9._])(小時|分鐘)/g, '$1 $2').split(/[\s·•|,:]+/);
    const at = words.findIndex((t) => /^[a-z0-9._]{3,30}$/.test(t) && /[a-z]/.test(t) && !NOT_ACCOUNT_.test(t) && t !== campaign.official_ig);
    if (at < 0) continue;
    const after = words.slice(at + 1).join('');
    const found = {
      account: words[at],
      timed: AGE_.test(after),
      // 應該是「1 小時」；只剩「小時」表示數字被黏進帳號，例如 name_99 讀成 name_991。
      glued: /\d$/.test(words[at]) && /^(小時|分鐘|分|秒|天)/.test(after),
    };
    if (!best || found.timed) best = found;
    if (found.timed) break;
  }
  const { account, timed, glued } = best || { account: null, timed: false, glued: false };
  const checks = [];
  if (campaign.official_ig) checks.push({ label: `@${campaign.official_ig}`, found: all.split(/[^a-z0-9._]+/).includes(campaign.official_ig) });
  if (campaign.hashtag) checks.push({ label: `#${campaign.hashtag}`, found: hasTag_(all, plain_(campaign.hashtag)) });
  const met = !checks.length || (campaign.share_rule === 'all' ? checks.every((c) => c.found) : checks.some((c) => c.found));
  return { account, timed, glued, ownStory, checks, met };
}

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
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) dates.push(new Date(t).toISOString().slice(0, 10));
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
    folderUrl: c.folder_id && `https://drive.google.com/drive/folders/${c.folder_id}`,
    bookUrl: c.book_id && `https://docs.google.com/spreadsheets/d/${c.book_id}/edit`,
    redeemed: tally_(of('redemptions').filter((r) => !r.undone_at), ['gift_id', 'date']),
    entries: tally_(of('entries').filter((e) => e.status !== VOID_), ['date']),
    blocked: tally_(of('log').filter((l) => l.action === BLOCKED_), ['date']),
  });
}

const goodKey_ = (key) => /^[!-~]{8,64}$/.test(key) && /[a-z]/i.test(key) && /\d/.test(key);
function adminApi_(req) {
  const key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '';
  if (key.length < 8 || hash_(req.code || '') !== hash_(key)) return { error: 'bad_code' };
  try {
    return req.method === 'GET' || req.path === 'stats' ? adminRoute_(req) : locked_(() => adminRoute_(req));
  } catch (e) {
    if (e.invalid) return { error: e.invalid };
    throw e;
  }
}

function adminRoute_(req) {
  const body = req.body || {};
  const [kind, id, sub] = String(req.path || '').split('/');
  const get = (table) => {
    const row = find_(table, (r) => r.id === id) || invalid_('not_found');
    touch_(row.campaign_id || row.id);
    return row;
  };
  const uses = (table, test) => rows_(table).some(test);
  const ok = { ok: true };
  switch (`${req.method} ${kind}${id ? '/:id' : ''}${sub ? `/${sub}` : ''}`) {
    case 'GET campaigns':
      return { today: today_(), campaigns: rows_('campaigns').slice().reverse().map(campaignView_) };
    case 'POST stats':
      syncCampaign_(body.id); // 會自己排隊，不佔住現場手機的時間
      return ok;
    case 'POST campaigns': {
      const row = Object.assign(campaignFields_(body), { id: Utilities.getUuid(), created_at: now_() });
      append_('campaigns', row);
      touch_(row.id);
      try { place_(find_('campaigns', (c) => c.id === row.id)); } catch (e) { console.error('place_failed', e && e.stack); } // 稍後的自動更新會再試
      return { id: row.id };
    }
    case 'PUT campaigns/:id': {
      const fields = campaignFields_(body);
      const old = get('campaigns');
      if ((old.limit_per !== fields.limit_per || old.max_gifts !== fields.max_gifts) && uses('entries', (e) => e.campaign_id === id)) invalid_('rules_locked');
      const renamed = old.name !== fields.name;
      patch_('campaigns', old, fields);
      if (renamed) try { rename_(old); } catch (e) { console.error('rename_failed'); }
      return ok;
    }
    case 'DELETE campaigns/:id': {
      const c = get('campaigns');
      if (uses('entries', (e) => e.campaign_id === id) && String(body.confirm || '').trim() !== c.name) invalid_('confirm_name');
      if (c.folder_id) try { DriveApp.getFolderById(c.folder_id).setTrashed(true); } catch (e) { console.error('folder_missing'); } // 資料夾可能已被手動刪除
      ['days', 'gifts', 'entries', 'redemptions', 'log'].forEach((table) => removeAll_(table, (r) => r.campaign_id === id));
      removeAll_('campaigns', (r) => r.id === id);
      PropertiesService.getScriptProperties().deleteProperty(CHANGED_ + id);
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
    default:
      return { error: 'not_found' };
  }
}

// 對外入口。這個檔案裡的函式沒有底線，任何打開網頁的人都能呼叫，所以不可回傳密碼或名單。

const VERSION_ = '1.3.0';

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
