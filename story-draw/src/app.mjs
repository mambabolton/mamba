import { fromHandle, fromUrl, lookalikeKey } from './account-key.mjs';
import { admin } from './admin.mjs';
import { bearer, error, hashCode, json, taipeiDate } from './http.mjs';
import { normalizeTag } from './recognize.mjs';
import { VERSION } from './version.mjs';

const MAX_IMAGE_BYTES = 3_000_000;
function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const ENTRY = `SELECT e.id, e.platform, e.account_key, e.display_handle, e.status, e.registered_at, e.completed_at,
  s.label AS counter, d.date AS day FROM entries e
  JOIN staff s ON s.id = e.staff_id JOIN campaign_days d ON d.id = e.day_id`;
const period = (staff) => (staff.limit_per === 'day' ? staff.day_id : '*');

/** 分享規則：設定了哪些項目、照片上看到哪些、合起來是否符合。 */
function shareCheck(staff, seen) {
  const checks = [];
  if (staff.official_ig) checks.push({ label: `@${staff.official_ig}`, found: seen.mentions.includes(staff.official_ig) });
  if (staff.hashtag) checks.push({ label: `#${staff.hashtag}`, found: seen.hashtags.includes(normalizeTag(staff.hashtag)) });
  const met = !checks.length || (staff.share_rule === 'all' ? checks.every((c) => c.found) : checks.some((c) => c.found));
  return { screen: seen.screen, posted: seen.posted, checks, met };
}

export function createApp({ recognize, now = () => new Date() }) {
  const audit = (db, staff, action, entryId, detail = null) =>
    db.prepare('INSERT INTO audit_log (campaign_id, staff_id, entry_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(staff.campaign_id, staff.id, entryId, action, detail, now().toISOString());

  /** 補上這張券已兌換的禮品。 */
  async function withGifts(db, entry) {
    if (!entry) return null;
    const redeemed = (await db.prepare(`SELECT r.id, r.gift_id, g.name, r.redeemed_at, s.label AS counter FROM redemptions r
      JOIN gifts g ON g.id = r.gift_id JOIN staff s ON s.id = r.staff_id
      WHERE r.entry_id = ? AND r.undone_at IS NULL ORDER BY r.redeemed_at`).bind(entry.id).all()).results;
    return { ...entry, redeemed };
  }
  const getEntry = async (db, staff, id) =>
    withGifts(db, await db.prepare(`${ENTRY} WHERE e.id = ? AND e.campaign_id = ?`).bind(id, staff.campaign_id).first());

  const findActive = async (db, staff, account) =>
    withGifts(db, await db.prepare(`${ENTRY} WHERE e.campaign_id = ? AND e.period_key = ? AND e.platform = ? AND e.account_key = ? AND e.status <> 'voided'`)
      .bind(staff.campaign_id, period(staff), account.platform, account.accountKey).first());

  const findSimilar = async (db, staff, account) =>
    (await db.prepare(`${ENTRY} WHERE e.campaign_id = ? AND e.period_key = ? AND e.platform = ? AND e.lookalike_key = ? AND e.account_key <> ? AND e.status <> 'voided' LIMIT 5`)
      .bind(staff.campaign_id, period(staff), account.platform, lookalikeKey(account.accountKey), account.accountKey).all()).results;

  /** 看這個帳號能不能抽。回傳的 state 直接決定畫面顏色。 */
  async function lookup(db, staff, account) {
    if (!staff.day_id) return { state: 'campaign_not_open' };
    if (!account.ok) return { state: 'unreadable', reason: account.reason };
    if (!staff[account.platform === 'ig' ? 'allow_ig' : 'allow_fb']) return { state: 'platform_closed' };
    if (account.platform === 'ig' && account.accountKey === staff.official_ig) return { state: 'official_account' };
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
    if (!staff.day_id) return json({ state: 'campaign_not_open' });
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
    const share = shareCheck(staff, seen);
    if (seen.screen === 'facebook') return json({ state: 'facebook_manual', share });
    if (seen.ownStory || !seen.account) return json({ state: seen.ownStory ? 'own_story' : 'unreadable', share });
    return json({ ...(await check(db, staff, fromHandle('ig', seen.account))), confident: seen.confident, share });
  }

  async function register(body, db, staff) {
    const at = now().toISOString();
    if (!staff.day_id) return error('campaign_not_open', 403);
    if (body?.share_checked !== true) return error('share_not_checked', 400);
    if (!['photo', 'manual'].includes(body?.method) || !/^[\w-]{8,64}$/.test(body?.request_id ?? '')) return error('bad_request', 400);
    const account = parseAccount(body);

    const replay = await db.prepare(`${ENTRY} WHERE e.request_id = ? AND e.campaign_id = ?`).bind(body.request_id, staff.campaign_id).first();
    if (replay) return replay.account_key === account.accountKey && replay.platform === account.platform ? json({ entry: await withGifts(db, replay) }) : error('request_id_reused', 409);

    const found = await lookup(db, staff, account);
    if (found.state === 'similar' && body.similar_checked !== true) return error('similar_account', 409, found);
    if (!['available', 'similar'].includes(found.state)) {
      if (found.entry) await audit(db, staff, 'duplicate_blocked', found.entry.id).run();
      return error(found.entry ? 'duplicate' : found.state, found.entry ? 409 : 400, found);
    }

    const id = crypto.randomUUID();
    try {
      await db.batch([
        db.prepare(`INSERT INTO entries (id, request_id, campaign_id, day_id, period_key, platform, account_key, lookalike_key, display_handle,
          capture_method, share_checked, staff_id, registered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
          .bind(id, body.request_id, staff.campaign_id, staff.day_id, period(staff), account.platform, account.accountKey, lookalikeKey(account.accountKey),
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
    return json({ entry: await getEntry(db, staff, id) }, 201);
  }

  /** 點選禮品＝已兌換。次數與券是否用完，由資料庫一次判斷。 */
  async function redeem(id, body, db, staff) {
    if (!staff.day_id) return error('campaign_not_open', 403);
    if (!/^[\w-]{8,64}$/.test(body?.request_id ?? '')) return error('bad_request', 400);
    const replay = await db.prepare('SELECT entry_id, gift_id FROM redemptions WHERE request_id = ? AND campaign_id = ?').bind(body.request_id, staff.campaign_id).first();
    if (replay) return replay.entry_id === id && replay.gift_id === body.gift_id ? json({ entry: await getEntry(db, staff, id) }) : error('request_id_reused', 409);

    const entry = await getEntry(db, staff, id);
    if (!entry) return error('not_found', 404);
    const gift = await db.prepare('SELECT id FROM gifts WHERE id = ? AND campaign_id = ? AND active = 1 AND (day_id IS NULL OR day_id = ?)')
      .bind(body.gift_id ?? '', staff.campaign_id, staff.day_id).first();
    if (!gift) return error('unknown_gift', 400);
    try {
      await db.batch([
        db.prepare('INSERT INTO redemptions (id, request_id, campaign_id, entry_id, day_id, gift_id, staff_id, redeemed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(crypto.randomUUID(), body.request_id, staff.campaign_id, id, staff.day_id, gift.id, staff.id, now().toISOString()),
        audit(db, staff, 'redeemed', id, gift.id),
      ]);
    } catch (e) {
      const message = String(e?.message);
      const reason = /entry_closed/.test(message) ? 'entry_closed' : /UNIQUE/.test(message) ? 'already_redeemed' : null;
      if (!reason) throw e;
      return error(reason, 409, { entry: await getEntry(db, staff, id) });
    }
    return json({ entry: await getEntry(db, staff, id) });
  }

  async function complete(id, db, staff) {
    const result = await db.prepare("UPDATE entries SET status = 'completed', completed_at = ? WHERE id = ? AND campaign_id = ? AND status = 'registered'")
      .bind(now().toISOString(), id, staff.campaign_id).run();
    const entry = await getEntry(db, staff, id);
    if (!entry) return error('not_found', 404);
    if (!result.meta.changes) return error('entry_closed', 409, { entry });
    await audit(db, staff, 'completed', id).run();
    return json({ entry });
  }

  async function undo(id, db, staff) {
    const row = await db.prepare('SELECT entry_id FROM redemptions WHERE id = ? AND campaign_id = ? AND undone_at IS NULL').bind(id, staff.campaign_id).first();
    if (!row) return error('not_found', 404);
    const result = await db.prepare('UPDATE redemptions SET undone_at = ?, undone_by = ? WHERE id = ? AND undone_at IS NULL').bind(now().toISOString(), staff.id, id).run();
    if (result.meta.changes) await audit(db, staff, 'undone', row.entry_id, id).run();
    return json({ entry: await getEntry(db, staff, row.entry_id) });
  }

  async function voidEntry(id, body, db, staff) {
    const reason = String(body?.reason ?? '').trim().slice(0, 200);
    if (!reason) return error('reason_required', 400);
    const result = await db.prepare(`UPDATE entries SET status = 'voided', voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ? AND campaign_id = ? AND status <> 'voided'
      AND NOT EXISTS (SELECT 1 FROM redemptions r WHERE r.entry_id = entries.id AND r.undone_at IS NULL)`)
      .bind(now().toISOString(), staff.id, reason, id, staff.campaign_id).run();
    if (!result.meta.changes) return (await getEntry(db, staff, id))?.redeemed.length ? error('undo_first', 409) : error('not_found', 404);
    await audit(db, staff, 'voided', id).run();
    return json({ ok: true });
  }

  async function me(db, staff) {
    const [gifts, counts, redeemed] = await db.batch([
      db.prepare('SELECT id, name FROM gifts WHERE campaign_id = ? AND active = 1 AND (day_id IS NULL OR day_id = ?) ORDER BY name').bind(staff.campaign_id, staff.day_id),
      db.prepare("SELECT count(*) AS n FROM entries WHERE campaign_id = ? AND day_id = ? AND status <> 'voided'").bind(staff.campaign_id, staff.day_id),
      db.prepare('SELECT count(*) AS n FROM redemptions WHERE campaign_id = ? AND day_id = ? AND undone_at IS NULL').bind(staff.campaign_id, staff.day_id),
    ]);
    return json({
      campaign: staff.campaign_name, day: staff.day, counter: staff.label, allowFb: !!staff.allow_fb, maxGifts: staff.max_gifts,
      share: { rule: staff.share_rule, need: [staff.official_ig && `@${staff.official_ig}`, staff.hashtag && `#${staff.hashtag}`].filter(Boolean) },
      gifts: gifts.results, stats: { today: counts.results[0].n, redeemed: redeemed.results[0].n },
    });
  }

  return {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      const route = `${request.method} ${pathname}`;
      if (route === 'GET /api/version') return json({ version: VERSION, commit: env.GIT_COMMIT ?? 'unknown' });
      if (!pathname.startsWith('/api/')) return error('not_found', 404);

      if (pathname.startsWith('/api/admin/')) return admin(request, env, pathname, now);

      const db = env.DB;
      const code = bearer(request);
      const staff = code && await db.prepare(`SELECT s.id, s.campaign_id, s.label, c.name AS campaign_name, c.allow_ig, c.allow_fb,
        c.official_ig, c.hashtag, c.share_rule, c.limit_per, c.max_gifts, d.id AS day_id, d.date AS day
        FROM staff s JOIN campaigns c ON c.id = s.campaign_id
        LEFT JOIN campaign_days d ON d.campaign_id = c.id AND d.date = ?
        WHERE s.code_hash = ? AND s.active = 1 AND c.purged_at IS NULL`).bind(taipeiDate(now()), await hashCode(code)).first();
      if (!staff) return error('bad_code', 401);

      if (route === 'GET /api/me') return me(db, staff);
      if (route === 'POST /api/recognize') return recognizeRoute(request, db, staff);

      const body = await request.json().catch(() => null);
      if (route === 'POST /api/check') return json(await check(db, staff, parseAccount(body)));
      if (route === 'POST /api/entries') return register(body, db, staff);
      const [, kind, id, action] = /^POST \/api\/(entries|redemptions)\/([\w-]+)\/(\w+)$/.exec(route) ?? [];
      if (kind === 'entries' && action === 'redeem') return redeem(id, body, db, staff);
      if (kind === 'entries' && action === 'complete') return complete(id, db, staff);
      if (kind === 'entries' && action === 'void') return voidEntry(id, body, db, staff);
      if (kind === 'redemptions' && action === 'undo') return undo(id, db, staff);
      return error('not_found', 404);
    },

    /** 每天執行：過了刪除日的活動，清除帳號名稱，只留筆數。 */
    async scheduled(_event, env) {
      const at = now().toISOString();
      const due = (await env.DB.prepare(`SELECT c.id FROM campaigns c JOIN campaign_days d ON d.campaign_id = c.id WHERE c.purged_at IS NULL
        GROUP BY c.id HAVING julianday(max(d.date)) + 1 + c.purge_days <= julianday(?)`).bind(taipeiDate(now())).all()).results;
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
