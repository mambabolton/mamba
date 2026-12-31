import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { createApp, hashCode } from '../src/app.mjs';

let proxy; let DB; let seen; let clock = '2027-01-10T04:00:00.000Z';
const app = createApp({ recognize: async () => { if (seen instanceof Error) throw seen; return seen; }, now: () => new Date(clock) });
const story = (account, extra = {}) => ({ screen: 'ig_story', account, ownStory: false, confident: true, mentions: ['demo.artist'], posted: '3 小時', ...extra });

before(async () => {
  proxy = await getPlatformProxy({ configPath: new URL('../wrangler.jsonc', import.meta.url).pathname, persist: false });
  DB = proxy.env.DB;
  // 觸發器內有分號，逐句執行時要保留完整區塊。
  const sql = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  for (const s of sql.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)) if (s.trim()) await DB.prepare(s.trim()).run();
  for (const id of ['c1', 'c2']) {
    await DB.prepare("INSERT INTO campaigns (id, name, starts_at, ends_at, official_ig, purge_after) VALUES (?, ?, '2027-01-10T00:00:00.000Z', '2027-01-11T00:00:00.000Z', 'demo.artist', '2027-02-10T00:00:00.000Z')").bind(id, id).run();
    for (const [role, code] of [['staff', `STAFFCODE-${id}`], ['admin', `ADMINCODE-${id}`]])
      await DB.prepare('INSERT INTO staff (id, campaign_id, label, role, code_hash) VALUES (?, ?, ?, ?, ?)').bind(code, id, role, role, await hashCode(code)).run();
  }
  await DB.prepare("INSERT INTO prizes VALUES ('p1', 'c1', '海報', 1, 1)").run();
});
after(() => proxy.dispose());

async function call(path, body, { code = 'STAFFCODE-c1', headers = {} } = {}) {
  const image = body instanceof Uint8Array;
  const res = await app.fetch(new Request(`https://x.test${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${code}`, 'content-type': image ? 'image/jpeg' : 'application/json', ...headers },
    body: body === undefined || image ? body : JSON.stringify(body),
  }), { DB, GIT_COMMIT: 'abc' });
  return { status: res.status, ...(await res.json()) };
}
const photo = (s) => { seen = s; return call('/api/recognize', new Uint8Array([1])); };
let n = 0;
const register = (account, extra = {}, options) => call('/api/entries', { platform: 'ig', account, method: 'photo', share_checked: true, request_id: `request-${++n}`, ...extra }, options);

test('拍限動、登記、抽獎，之後同帳號一律被擋', async () => {
  const first = await photo(story('Some.Fan'));
  assert.equal(first.state, 'available');
  assert.equal(first.share.mentionsOfficial, true);
  const reg = await register('Some.Fan');
  assert.equal(reg.status, 201);
  assert.equal((await photo(story('some.fan'))).state, 'registered');
  assert.equal((await call(`/api/entries/${reg.entry.id}/complete`, { prize_id: 'p1' })).entry.prize, '海報');
  const again = await photo(story('some.fan'));
  assert.equal(again.state, 'already_drawn');
  assert.equal((await register('some.fan')).status, 409);
  assert.equal((await call(`/api/entries/${reg.entry.id}/complete`, {})).status, 409);
  const me = await call('/api/me');
  assert.deepEqual(me.stats, { completed: 1, waiting: 0, blocked: 2 });
  assert.equal(me.prizes[0].remaining, 0);
});

test('兩個櫃台同時登記，只有一個成功', async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => register('race.fan')));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
});

test('網路重送同一次操作不會被當成重複', async () => {
  const a = await register('retry.fan', { request_id: 'same-request' });
  const b = await register('retry.fan', { request_id: 'same-request' });
  assert.equal(b.status, 200);
  assert.equal(a.entry.id, b.entry.id);
  assert.equal((await register('else.fan', { request_id: 'same-request' })).error, 'request_id_reused');
});

test('認錯字的相似帳號要求人工比對', async () => {
  await register('lily_10');
  const r = await photo(story('1i1y_l0'));
  assert.equal(r.state, 'similar');
  assert.equal(r.similar[0].display_handle, '@lily_10');
  assert.equal((await register('1i1y_l0')).error, 'similar_account');
  assert.equal((await register('1i1y_l0', { similar_checked: true })).status, 201);
});

test('沒有帳號、藝人帳號、FB 與辨識失敗都不會放行', async () => {
  assert.equal((await photo(story(null, { ownStory: true }))).state, 'own_story');
  assert.equal((await photo(story(null))).state, 'unreadable');
  assert.equal((await photo(story('王小明'))).state, 'unreadable');
  assert.equal((await photo(story('demo.artist'))).state, 'official_account');
  assert.equal((await photo(story('x', { screen: 'facebook' }))).state, 'facebook_manual');
  assert.equal((await photo(new Error('down'))).status, 502);
  assert.equal((await register('no.share', { share_checked: false })).status, 400);
});

test('FB 人工核對', async () => {
  const url = 'https://www.facebook.com/profile.php?id=1000123';
  assert.equal((await call('/api/check', { platform: 'fb', account: url })).state, 'available');
  assert.equal((await register(url, { platform: 'fb', method: 'manual' })).status, 201);
  assert.equal((await register('1000123', { platform: 'fb', method: 'manual' })).status, 409);
  assert.equal((await call('/api/check', { platform: 'ig', account: url })).reason, 'platform_mismatch');
});

test('權限與活動互相隔離', async () => {
  assert.equal((await call('/api/me', undefined, { code: 'WRONG-CODE' })).status, 401);
  const reg = await register('void.fan');
  assert.equal((await call(`/api/entries/${reg.entry.id}/void`, { reason: '掃錯' })).status, 403);
  assert.equal((await call(`/api/entries/${reg.entry.id}/void`, { reason: '掃錯' }, { code: 'ADMINCODE-c2' })).status, 404);
  assert.equal((await call(`/api/entries/${reg.entry.id}/complete`, {}, { code: 'STAFFCODE-c2' })).status, 404);
  assert.equal((await call(`/api/entries/${reg.entry.id}/void`, { reason: '掃錯' }, { code: 'ADMINCODE-c1' })).status, 200);
  assert.equal((await register('void.fan')).status, 201);
  assert.equal((await register('void.fan', {}, { code: 'STAFFCODE-c2' })).status, 201);
});

test('獎品發完不能再選，活動時間外不能登記', async () => {
  const reg = await register('late.fan');
  assert.equal((await call(`/api/entries/${reg.entry.id}/complete`, { prize_id: 'p1' })).error, 'prize_out_of_stock');
  clock = '2027-01-11T00:00:00.000Z';
  assert.equal((await register('after.fan')).error, 'campaign_not_open');
});

test('到刪除日後清除所有帳號名稱', async () => {
  clock = '2027-02-10T00:00:00.000Z';
  await app.scheduled({}, { DB });
  const dump = JSON.stringify([(await DB.prepare('SELECT * FROM entries').all()).results, (await DB.prepare('SELECT * FROM audit_log').all()).results]);
  assert.doesNotMatch(dump, /fan|lily|1000123/);
  assert.equal((await call('/api/me')).status, 401);
});
