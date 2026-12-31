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
