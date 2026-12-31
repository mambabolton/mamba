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
