import { fromHandle, fromUrl, lookalikeKey } from './account-key.mjs';
import { VERSION } from './version.mjs';

const MAX_IMAGE_BYTES = 3_000_000;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const error = (code, status, extra = {}) => json({ error: code, ...extra }, status);

export async function hashCode(code) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code.trim().toUpperCase()));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const ENTRY = `SELECT e.id, e.platform, e.account_key, e.display_handle, e.status, e.registered_at, e.completed_at,
  s.label AS counter, p.name AS prize FROM entries e
  JOIN staff s ON s.id = e.staff_id LEFT JOIN prizes p ON p.id = e.prize_id`;

export function createApp({ recognize, now = () => new Date() }) {
  const audit = (db, staff, action, entryId, detail = null) =>
    db.prepare('INSERT INTO audit_log (campaign_id, staff_id, entry_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(staff.campaign_id, staff.id, entryId, action, detail, now().toISOString());

  const findActive = (db, staff, account) =>
    db.prepare(`${ENTRY} WHERE e.campaign_id = ? AND e.platform = ? AND e.account_key = ? AND e.status <> 'voided'`)
      .bind(staff.campaign_id, account.platform, account.accountKey).first();

  const findSimilar = async (db, staff, account) =>
    (await db.prepare(`${ENTRY} WHERE e.campaign_id = ? AND e.platform = ? AND e.lookalike_key = ? AND e.account_key <> ? AND e.status <> 'voided' LIMIT 5`)
      .bind(staff.campaign_id, account.platform, lookalikeKey(account.accountKey), account.accountKey).all()).results;

  /** 看這個帳號能不能抽。回傳的 state 直接決定畫面顏色。 */
  async function lookup(db, staff, account) {
    if (!account.ok) return { state: 'unreadable', reason: account.reason };
    if (!staff[account.platform === 'ig' ? 'allow_ig' : 'allow_fb']) return { state: 'platform_closed' };
    if (account.platform === 'ig' && account.accountKey === staff.official_ig?.toLowerCase()) return { state: 'official_account' };
    const base = { platform: account.platform, account: account.accountKey, handle: account.displayHandle };
    const entry = await findActive(db, staff, account);
    if (entry) return { ...base, state: entry.status === 'completed' ? 'already_drawn' : 'registered', entry };
    const similar = await findSimilar(db, staff, account);
    return { ...base, state: similar.length ? 'similar' : 'available', similar };
  }

  /** 查詢，並在已抽過時留下擋下紀錄。 */
  async function check(db, staff, account) {
    const found = await lookup(db, staff, account);
    if (found.state === 'already_drawn') await audit(db, staff, 'duplicate_blocked', found.entry.id).run();
    return found;
  }

  const parseAccount = (body) => {
    const text = String(body?.account ?? '');
    if (!text.includes('/')) return fromHandle(body?.platform, text);
    const parsed = fromUrl(text);
    return parsed.ok && parsed.platform !== body?.platform ? { ok: false, reason: 'platform_mismatch' } : parsed;
  };

  async function recognizeRoute(request, db, staff) {
    if (request.headers.get('content-type') !== 'image/jpeg') return error('jpeg_only', 415);
    if (Number(request.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return error('image_too_large', 413);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return error('image_too_large', 413);
    let seen;
    try {
      seen = await recognize(toBase64(bytes));
    } catch (e) {
      // 只記錄錯誤種類，不記錄照片或帳號。
      console.error('recognize_failed', e?.status ?? e?.name ?? 'unknown');
      return error('recognize_failed', 502);
    }
    const official = staff.official_ig?.toLowerCase();
    const share = { screen: seen.screen, posted: seen.posted, mentionsOfficial: official ? seen.mentions.includes(official) : null };
    if (seen.screen === 'facebook') return json({ state: 'facebook_manual', share });
    if (seen.ownStory || !seen.account) return json({ state: seen.ownStory ? 'own_story' : 'unreadable', share });
    return json({ ...(await check(db, staff, fromHandle('ig', seen.account))), confident: seen.confident, share });
  }

  async function register(body, db, staff) {
    const at = now().toISOString();
    if (at < staff.starts_at || at >= staff.ends_at) return error('campaign_not_open', 403);
    if (body?.share_checked !== true) return error('share_not_checked', 400);
    if (!['photo', 'manual'].includes(body?.method) || !/^[\w-]{8,64}$/.test(body?.request_id ?? '')) return error('bad_request', 400);
    const account = parseAccount(body);

    const replay = await db.prepare(`${ENTRY} WHERE e.request_id = ? AND e.campaign_id = ?`).bind(body.request_id, staff.campaign_id).first();
    if (replay) return replay.account_key === account.accountKey && replay.platform === account.platform ? json({ entry: replay }) : error('request_id_reused', 409);

    const found = await lookup(db, staff, account);
    if (found.state === 'similar' && body.similar_checked !== true) return error('similar_account', 409, found);
    if (!['available', 'similar'].includes(found.state)) {
      if (found.entry) await audit(db, staff, 'duplicate_blocked', found.entry.id).run();
      return error(found.entry ? 'duplicate' : found.state, found.entry ? 409 : 400, found);
    }

    const id = crypto.randomUUID();
    try {
      await db.batch([
        db.prepare(`INSERT INTO entries (id, request_id, campaign_id, platform, account_key, lookalike_key, display_handle,
          capture_method, share_checked, staff_id, registered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
          .bind(id, body.request_id, staff.campaign_id, account.platform, account.accountKey, lookalikeKey(account.accountKey),
            account.displayHandle, body.method, staff.id, at),
        audit(db, staff, 'registered', id),
      ]);
    } catch (e) {
      // 兩個櫃台同時登記時，資料庫只接受一筆，另一個會到這裡。
      const winner = await findActive(db, staff, account);
      if (!winner) throw e;
      await audit(db, staff, 'duplicate_blocked', winner.id).run();
      return error('duplicate', 409, { state: 'registered', handle: account.displayHandle, entry: winner });
    }
    return json({ entry: await db.prepare(`${ENTRY} WHERE e.id = ?`).bind(id).first() }, 201);
  }

  async function complete(id, body, db, staff) {
    const prizeId = body?.prize_id ?? null;
    if (prizeId) {
      const prize = await db.prepare('SELECT remaining FROM prizes WHERE id = ? AND campaign_id = ?').bind(prizeId, staff.campaign_id).first();
      if (!prize) return error('unknown_prize', 400);
      if (prize.remaining < 1) return error('prize_out_of_stock', 409);
    }
    let result;
    try {
      result = await db.prepare("UPDATE entries SET status = 'completed', completed_at = ?, prize_id = ? WHERE id = ? AND campaign_id = ? AND status = 'registered'")
        .bind(now().toISOString(), prizeId, id, staff.campaign_id).run();
    } catch (e) {
      if (/CHECK/.test(String(e?.message))) return error('prize_out_of_stock', 409);
      throw e;
    }
    const entry = await db.prepare(`${ENTRY} WHERE e.id = ? AND e.campaign_id = ?`).bind(id, staff.campaign_id).first();
    if (!entry) return error('not_found', 404);
    if (!result.meta.changes) return error('not_registered', 409, { entry });
    await audit(db, staff, 'completed', id).run();
    return json({ entry });
  }

  async function voidEntry(id, body, db, staff) {
    if (staff.role !== 'admin') return error('admin_only', 403);
    const reason = String(body?.reason ?? '').trim().slice(0, 200);
    if (!reason) return error('reason_required', 400);
    const result = await db.prepare("UPDATE entries SET status = 'voided', voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ? AND campaign_id = ? AND status <> 'voided'")
      .bind(now().toISOString(), staff.id, reason, id, staff.campaign_id).run();
    if (!result.meta.changes) return error('not_found', 404);
    await audit(db, staff, 'voided', id).run();
    return json({ ok: true });
  }

  async function me(db, staff) {
    const [prizes, counts, blocked] = await db.batch([
      db.prepare('SELECT id, name, remaining FROM prizes WHERE campaign_id = ? ORDER BY name').bind(staff.campaign_id),
      db.prepare("SELECT status, count(*) AS n FROM entries WHERE campaign_id = ? GROUP BY status").bind(staff.campaign_id),
      db.prepare("SELECT count(*) AS n FROM audit_log WHERE campaign_id = ? AND action = 'duplicate_blocked'").bind(staff.campaign_id),
    ]);
    const n = Object.fromEntries(counts.results.map((r) => [r.status, r.n]));
    return json({
      campaign: staff.campaign_name, counter: staff.label, role: staff.role, official: staff.official_ig, allowFb: !!staff.allow_fb,
      prizes: prizes.results,
      stats: { completed: n.completed ?? 0, waiting: n.registered ?? 0, blocked: blocked.results[0].n },
    });
  }

  return {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      const route = `${request.method} ${pathname}`;
      if (route === 'GET /api/version') return json({ version: VERSION, commit: env.GIT_COMMIT ?? 'unknown' });
      if (!pathname.startsWith('/api/')) return error('not_found', 404);

      const db = env.DB;
      const code = /^Bearer (.{8,64})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      const staff = code && await db.prepare(`SELECT s.id, s.campaign_id, s.label, s.role, c.name AS campaign_name, c.starts_at, c.ends_at,
        c.allow_ig, c.allow_fb, c.official_ig FROM staff s JOIN campaigns c ON c.id = s.campaign_id
        WHERE s.code_hash = ? AND s.active = 1 AND c.purged_at IS NULL`).bind(await hashCode(code)).first();
      if (!staff) return error('bad_code', 401);

      if (route === 'GET /api/me') return me(db, staff);
      if (route === 'POST /api/recognize') return recognizeRoute(request, db, staff);

      const body = await request.json().catch(() => null);
      if (route === 'POST /api/check') return json(await check(db, staff, parseAccount(body)));
      if (route === 'POST /api/entries') return register(body, db, staff);
      const action = /^POST \/api\/entries\/([\w-]+)\/(complete|void)$/.exec(route);
      if (action) return (action[2] === 'complete' ? complete : voidEntry)(action[1], body, db, staff);
      return error('not_found', 404);
    },

    /** 每天執行：過了刪除日的活動，清除帳號名稱，只留筆數。 */
    async scheduled(_event, env) {
      const at = now().toISOString();
      const due = (await env.DB.prepare('SELECT id FROM campaigns WHERE purge_after <= ? AND purged_at IS NULL').bind(at).all()).results;
      for (const { id } of due) {
        await env.DB.batch([
          env.DB.prepare("UPDATE entries SET account_key = 'purged:' || id, lookalike_key = 'purged:' || id, display_handle = NULL, void_reason = CASE WHEN void_reason IS NULL THEN NULL ELSE 'purged' END WHERE campaign_id = ?").bind(id),
          env.DB.prepare('UPDATE campaigns SET purged_at = ? WHERE id = ?').bind(at, id),
          env.DB.prepare("INSERT INTO audit_log (campaign_id, action, created_at) VALUES (?, 'purged', ?)").bind(id, at),
        ]);
      }
    },
  };
}
