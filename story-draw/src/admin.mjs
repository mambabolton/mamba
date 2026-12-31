// 管理頁的 API：建立活動、日期、禮品與工作人員代碼。以 ADMIN_KEY 登入。
import { bearer, error, hashCode, json } from './http.mjs';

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

/** 日期與時刻以台灣時間輸入。結束早於開始代表跨到隔天。 */
export function dayRange({ date, start, end }) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date ?? '') || !/^\d\d:\d\d$/.test(start ?? '') || !/^\d\d:\d\d$/.test(end ?? '')) invalid('bad_time');
  const from = new Date(`${date}T${start}:00+08:00`);
  const to = new Date(`${date}T${end}:00+08:00`);
  if (Number.isNaN(+from) || Number.isNaN(+to)) invalid('bad_time');
  if (to <= from) to.setTime(+to + 86_400_000);
  return [from.toISOString(), to.toISOString()];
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

  const campaignFields = () => [
    text(body?.name),
    String(body?.official_ig ?? '').trim().replace(/^@/, '').toLowerCase() || null,
    ['campaign', 'day'].includes(body?.limit_per) ? body.limit_per : invalid('bad_limit'),
    whole(body?.max_gifts, 1, 50), body?.allow_fb === false ? 0 : 1, whole(body?.purge_days, 0, 365),
  ];
  const noOverlap = async (campaignId, [from, to], self = '') =>
    (await first('SELECT 1 AS x FROM campaign_days WHERE campaign_id = ? AND id <> ? AND starts_at < ? AND ends_at > ?', campaignId, self, to, from)) && invalid('days_overlap');

  try {
    switch (route) {
      case 'GET campaigns': {
        const [campaigns, days, gifts, staff, counts] = await Promise.all([
          all('SELECT id, name, official_ig, limit_per, max_gifts, allow_fb, purge_days, purged_at FROM campaigns ORDER BY created_at DESC'),
          all(`SELECT d.id, d.campaign_id, d.label, d.starts_at, d.ends_at,
            (SELECT count(*) FROM entries e WHERE e.day_id = d.id AND e.status <> 'voided') AS entries FROM campaign_days d ORDER BY d.starts_at`),
          all('SELECT id, campaign_id, day_id, name, total, remaining, active FROM gifts ORDER BY name'),
          all('SELECT id, campaign_id, label, role, active FROM staff ORDER BY label'),
          all("SELECT campaign_id, count(*) AS n FROM audit_log WHERE action = 'duplicate_blocked' GROUP BY campaign_id"),
        ]);
        const of = (rows, c) => rows.filter((r) => r.campaign_id === c.id);
        return json({ campaigns: campaigns.map((c) => ({ ...c, days: of(days, c), gifts: of(gifts, c), staff: of(staff, c), blocked: of(counts, c)[0]?.n ?? 0 })) });
      }
      case 'POST campaigns': {
        const newId = crypto.randomUUID();
        await run('INSERT INTO campaigns (id, name, official_ig, limit_per, max_gifts, allow_fb, purge_days, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', newId, ...campaignFields(), now().toISOString());
        return json({ id: newId }, 201);
      }
      case 'PUT campaigns/:id': {
        const fields = campaignFields();
        const old = (await first('SELECT limit_per, max_gifts FROM campaigns WHERE id = ?', id)) ?? invalid('not_found');
        const changed = old.limit_per !== fields[2] || old.max_gifts !== fields[3];
        if (changed && await first('SELECT 1 AS x FROM entries WHERE campaign_id = ? LIMIT 1', id)) invalid('rules_locked');
        await run('UPDATE campaigns SET name = ?, official_ig = ?, limit_per = ?, max_gifts = ?, allow_fb = ?, purge_days = ? WHERE id = ?', ...fields, id);
        return json({ ok: true });
      }
      case 'POST campaigns/:id/days': {
        await exists('campaigns');
        const range = dayRange(body ?? {});
        await noOverlap(id, range);
        await run('INSERT INTO campaign_days (id, campaign_id, label, starts_at, ends_at) VALUES (?, ?, ?, ?, ?)', crypto.randomUUID(), id, text(body?.label), ...range);
        return json({ ok: true }, 201);
      }
      case 'PUT days/:id': {
        const day = (await first('SELECT campaign_id FROM campaign_days WHERE id = ?', id)) ?? invalid('not_found');
        const range = dayRange(body ?? {});
        await noOverlap(day.campaign_id, range, id);
        await run('UPDATE campaign_days SET label = ?, starts_at = ?, ends_at = ? WHERE id = ?', text(body?.label), ...range, id);
        return json({ ok: true });
      }
      case 'DELETE days/:id': {
        await exists('campaign_days');
        if (await first('SELECT 1 AS x FROM entries WHERE day_id = ?1 UNION ALL SELECT 1 FROM gifts WHERE day_id = ?1 LIMIT 1', id)) invalid('day_in_use');
        await run('DELETE FROM campaign_days WHERE id = ?', id);
        return json({ ok: true });
      }
      case 'POST campaigns/:id/gifts': {
        await exists('campaigns');
        const total = whole(body?.total, 0, 1_000_000);
        const day = body?.day_id || null;
        if (day && !(await first('SELECT 1 AS x FROM campaign_days WHERE id = ? AND campaign_id = ?', day, id))) invalid('not_found');
        await run('INSERT INTO gifts (id, campaign_id, day_id, name, total, remaining) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), id, day, text(body?.name), total, total);
        return json({ ok: true }, 201);
      }
      case 'PUT gifts/:id': {
        await exists('gifts');
        const total = whole(body?.total, 0, 1_000_000);
        // 在同一句內以已換數量重算剩餘，現場同時有人兌換也不會算錯。
        const result = await run('UPDATE gifts SET name = ?1, remaining = ?2 - (total - remaining), total = ?2, active = ?3 WHERE id = ?4 AND total - remaining <= ?2', text(body?.name), total, body?.active === false ? 0 : 1, id);
        return result.meta.changes ? json({ ok: true }) : error('below_redeemed', 409);
      }
      case 'POST campaigns/:id/staff': {
        await exists('campaigns');
        const code = newCode();
        await run('INSERT INTO staff (id, campaign_id, label, role, code_hash) VALUES (?, ?, ?, ?, ?)', crypto.randomUUID(), id, text(body?.label), body?.role === 'admin' ? 'admin' : 'staff', await hashCode(code));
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
