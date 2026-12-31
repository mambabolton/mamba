// 管理頁的 API：建立活動、日期、禮品與工作人員代碼。以 ADMIN_KEY 登入。
import { bearer, error, hashCode, json, taipeiDate } from './http.mjs';

class Invalid extends Error {}
const invalid = (code) => { throw new Invalid(code); };
const text = (v, max = 60) => { const s = String(v ?? '').trim(); return s && s.length <= max ? s : invalid('name_required'); };
const whole = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : invalid('bad_number'));

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  let code = '';
  while (code.length < 12) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 248 && code.length < 12) code += LETTERS[b % LETTERS.length];
  return code;
}

/** 從開始到結束的每一個日期，含頭尾。 */
export function dateRange(from, to = from) {
  const valid = (d) => /^\d{4}-\d\d-\d\d$/.test(d ?? '') && new Date(`${d}T00:00:00Z`).toISOString?.().slice(0, 10) === d;
  try { if (!valid(from) || !valid(to) || to < from) invalid('bad_date'); } catch { invalid('bad_date'); }
  const dates = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  return dates.length <= 60 ? dates : invalid('too_many_days');
}

export async function admin(request, env, pathname, now) {
  const given = bearer(request);
  // 比對雜湊值，並要求夠長的金鑰；沒有設定金鑰時一律拒絕。
  if (!given || (env.ADMIN_KEY ?? '').length < 16 || (await hashCode(given)) !== (await hashCode(env.ADMIN_KEY))) return error('bad_code', 401);
  const db = env.DB;
  const body = request.method === 'GET' ? null : await request.json().catch(() => null);
  const [, , , kind, id, sub] = pathname.split('/');
  const route = `${request.method} ${kind}${id ? '/:id' : ''}${sub ? `/${sub}` : ''}`;
  const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
  const first = (sql, ...args) => db.prepare(sql).bind(...args).first();
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  const exists = async (table) => (await first(`SELECT 1 AS x FROM ${table} WHERE id = ?`, id)) ?? invalid('not_found');

  const handle = () => {
    const v = String(body?.official_ig ?? '').trim().replace(/^@/, '').toLowerCase();
    return !v ? null : /^[a-z0-9._]{1,30}$/.test(v) ? v : invalid('bad_handle');
  };
  const hashtag = () => {
    const v = String(body?.hashtag ?? '').normalize('NFKC').trim().replace(/^#/, '');
    return !v ? null : /^[^\s#@]{1,100}$/.test(v) ? v : invalid('bad_hashtag');
  };
  const quota = () => (body?.quota == null ? null : whole(body.quota, 1, 1_000_000));
  const oneOf = (v, options) => (options.includes(v) ? v : invalid('bad_choice'));
  const campaignFields = () => [
    text(body?.name), handle(), hashtag(), oneOf(body?.share_rule, ['any', 'all']), oneOf(body?.limit_per, ['campaign', 'day']),
    whole(body?.max_gifts, 1, 50), body?.allow_fb === false ? 0 : 1, whole(body?.purge_days, 0, 365),
  ];

  try {
    switch (route) {
      case 'GET campaigns': {
        const [campaigns, days, gifts, staff, redeemed, entries, blocked] = await Promise.all([
          all('SELECT id, name, official_ig, hashtag, share_rule, limit_per, max_gifts, allow_fb, purge_days, purged_at FROM campaigns ORDER BY created_at DESC'),
          all('SELECT id, campaign_id, date FROM campaign_days ORDER BY date'),
          all('SELECT id, campaign_id, day_id, name, quota, active FROM gifts ORDER BY name'),
          all('SELECT id, campaign_id, label, active FROM staff ORDER BY label'),
          all('SELECT campaign_id, gift_id, day_id, count(*) AS n FROM redemptions WHERE undone_at IS NULL GROUP BY campaign_id, gift_id, day_id'),
          all("SELECT campaign_id, day_id, count(*) AS n FROM entries WHERE status <> 'voided' GROUP BY campaign_id, day_id"),
          all("SELECT campaign_id, date(created_at, '+8 hours') AS date, count(*) AS n FROM audit_log WHERE action = 'duplicate_blocked' GROUP BY campaign_id, 2"),
        ]);
        const of = (rows, c) => rows.filter((r) => r.campaign_id === c.id);
        return json({ today: taipeiDate(now()), campaigns: campaigns.map((c) => ({
          ...c, days: of(days, c), gifts: of(gifts, c), staff: of(staff, c), redeemed: of(redeemed, c), entries: of(entries, c), blocked: of(blocked, c),
        })) });
      }
      case 'POST campaigns': {
        const newId = crypto.randomUUID();
        await run('INSERT INTO campaigns (id, name, official_ig, hashtag, share_rule, limit_per, max_gifts, allow_fb, purge_days, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', newId, ...campaignFields(), now().toISOString());
        return json({ id: newId }, 201);
      }
      case 'PUT campaigns/:id': {
        const fields = campaignFields();
        const old = (await first('SELECT limit_per, max_gifts FROM campaigns WHERE id = ?', id)) ?? invalid('not_found');
        const changed = old.limit_per !== fields[4] || old.max_gifts !== fields[5];
        if (changed && await first('SELECT 1 AS x FROM entries WHERE campaign_id = ? LIMIT 1', id)) invalid('rules_locked');
        await run('UPDATE campaigns SET name = ?, official_ig = ?, hashtag = ?, share_rule = ?, limit_per = ?, max_gifts = ?, allow_fb = ?, purge_days = ? WHERE id = ?', ...fields, id);
        return json({ ok: true });
      }
      case 'POST campaigns/:id/days': {
        await exists('campaigns');
        const dates = dateRange(body?.from, body?.to || undefined);
        await db.batch(dates.map((d) => db.prepare('INSERT OR IGNORE INTO campaign_days (id, campaign_id, date) VALUES (?, ?, ?)').bind(crypto.randomUUID(), id, d)));
        return json({ ok: true }, 201);
      }
      case 'DELETE days/:id': {
        await exists('campaign_days');
        if (await first('SELECT 1 AS x FROM entries WHERE day_id = ?1 UNION ALL SELECT 1 FROM redemptions WHERE day_id = ?1 UNION ALL SELECT 1 FROM gifts WHERE day_id = ?1 LIMIT 1', id)) invalid('day_in_use');
        await run('DELETE FROM campaign_days WHERE id = ?', id);
        return json({ ok: true });
      }
      case 'POST campaigns/:id/gifts': {
        await exists('campaigns');
        const day = body?.day_id || null;
        if (day && !(await first('SELECT 1 AS x FROM campaign_days WHERE id = ? AND campaign_id = ?', day, id))) invalid('not_found');
        await run('INSERT INTO gifts (id, campaign_id, day_id, name, quota) VALUES (?, ?, ?, ?, ?)', crypto.randomUUID(), id, day, text(body?.name), quota());
        return json({ ok: true }, 201);
      }
      case 'PUT gifts/:id': {
        await exists('gifts');
        await run('UPDATE gifts SET name = ?, quota = ?, active = ? WHERE id = ?', text(body?.name), quota(), body?.active === false ? 0 : 1, id);
        return json({ ok: true });
      }
      case 'DELETE gifts/:id': {
        await exists('gifts');
        if (await first('SELECT 1 AS x FROM redemptions WHERE gift_id = ? LIMIT 1', id)) invalid('gift_in_use');
        await run('DELETE FROM gifts WHERE id = ?', id);
        return json({ ok: true });
      }
      case 'POST campaigns/:id/staff': {
        await exists('campaigns');
        const code = newCode();
        await run('INSERT INTO staff (id, campaign_id, label, code_hash) VALUES (?, ?, ?, ?)', crypto.randomUUID(), id, text(body?.label), await hashCode(code));
        return json({ code }, 201); // 只在建立時顯示一次
      }
      case 'POST staff/:id/disable':
        await exists('staff');
        await run('UPDATE staff SET active = 0 WHERE id = ?', id);
        return json({ ok: true });
      default:
        return error('not_found', 404);
    }
  } catch (e) {
    if (e instanceof Invalid) return error(e.message, e.message === 'not_found' ? 404 : 400);
    throw e;
  }
}
