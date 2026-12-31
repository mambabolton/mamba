import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { createApp } from '../src/app.mjs';
import { dateRange } from '../src/admin.mjs';

const ADMIN_KEY = 'test-admin-key-123456';
let proxy; let DB; let seen; let calls = 0; let clock;
const app = createApp({ recognize: async () => { calls++; if (seen instanceof Error) throw seen; return seen; }, now: () => new Date(clock) });
const story = (account, extra = {}) => ({ screen: 'ig_story', account, ownStory: false, confident: true, mentions: ['demo.artist'], hashtags: [], posted: '3 小時', ...extra });
const DAY1 = '2027-01-10T04:00:00.000Z'; // 台灣時間 1/10 中午
const DAY2 = '2027-01-11T04:00:00.000Z';

before(async () => {
  proxy = await getPlatformProxy({ configPath: new URL('../wrangler.jsonc', import.meta.url).pathname, persist: false });
  DB = proxy.env.DB;
  // 觸發器內有分號，逐句執行時要保留完整區塊。
  const sql = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  for (const s of sql.match(/\s*CREATE TRIGGER[\s\S]*?END;|[^;]+;/g)) if (s.trim()) await DB.prepare(s.trim()).run();
});
after(() => proxy.dispose());

async function call(path, body, code, method = body === undefined ? 'GET' : 'POST') {
  const image = body instanceof Uint8Array;
  const res = await app.fetch(new Request(`https://x.test${path}`, {
    method, headers: { authorization: `Bearer ${code}`, 'content-type': image ? 'image/jpeg' : 'application/json' },
    body: body === undefined || image ? body : JSON.stringify(body),
  }), { DB, ADMIN_KEY });
  return { status: res.status, ...(await res.json()) };
}
const admin = (path, body, method) => call(`/api/admin/${path}`, body, ADMIN_KEY, method);

let n = 0;
const rid = () => `request-${++n}`;
/** 用管理 API 建立兩天的活動，回傳操作用的捷徑。 */
async function campaign(rules = {}, gifts = [['海報'], ['貼紙']]) {
  clock = DAY1;
  const base = { name: '測試活動', official_ig: '@Demo.Artist', hashtag: '', share_rule: 'any', limit_per: 'campaign', max_gifts: 1, purge_days: 30, ...rules };
  const { id } = await admin('campaigns', base);
  await admin(`campaigns/${id}/days`, { from: '2027-01-10', to: '2027-01-11' });
  const view = async () => (await admin('campaigns')).campaigns.find((c) => c.id === id);
  const { days } = await view();
  for (const [name, day] of gifts) await admin(`campaigns/${id}/gifts`, { name, day_id: day === undefined ? null : days[day].id });
  const A = (await admin(`campaigns/${id}/staff`, { label: 'A 櫃台' })).code;
  const B = (await admin(`campaigns/${id}/staff`, { label: 'B 櫃台' })).code;
  const giftId = Object.fromEntries((await view()).gifts.map((g) => [g.name, g.id]));
  return {
    id, base, days, view, A, B, giftId,
    photo: (s, code = A) => { seen = s; return call('/api/recognize', new Uint8Array([1]), code); },
    register: (account, extra = {}, code = A) => call('/api/entries', { platform: 'ig', account, method: 'photo', share_checked: true, request_id: rid(), ...extra }, code),
    redeem: (entry, name, code = A, request_id = rid()) => call(`/api/entries/${entry.id}/redeem`, { gift_id: giftId[name], request_id }, code),
  };
}

test('登記並點選禮品後，另一個櫃台立刻看到已經領過', async () => {
  const c = await campaign();
  const first = await c.photo(story('Some.Fan'));
  assert.equal(first.state, 'available');
  assert.equal(first.share.met, true);
  const { entry, status } = await c.register('Some.Fan');
  assert.equal(status, 201);
  assert.equal((await c.photo(story('some.fan'), c.B)).state, 'registered');
  const done = await c.redeem(entry, '海報');
  assert.equal(done.entry.status, 'completed');
  assert.equal(done.entry.redeemed[0].name, '海報');
  assert.equal((await c.photo(story('some.fan'), c.B)).state, 'already_drawn');
  assert.equal((await c.register('some.fan', {}, c.B)).status, 409);
  assert.equal((await c.redeem(entry, '貼紙', c.B)).error, 'entry_closed');
  const me = await call('/api/me', undefined, c.B);
  assert.deepEqual(me.stats, { today: 1, redeemed: 1 });
  assert.equal((await c.view()).blocked[0].n, 2);
});

test('整場一次：第二天仍被擋；每天一次：第二天可再領', async () => {
  for (const [limit_per, expected] of [['campaign', 'already_drawn'], ['day', 'available']]) {
    const c = await campaign({ limit_per });
    await c.redeem((await c.register('two.days')).entry, '貼紙');
    assert.equal((await c.photo(story('two.days'))).state, 'already_drawn');
    clock = DAY2;
    assert.equal((await c.photo(story('two.days'))).state, expected);
    assert.equal((await c.register('two.days')).status, limit_per === 'day' ? 201 : 409);
  }
});

test('可換多種禮品時，每種只能換一次，換滿就結束，可以分兩天換', async () => {
  const c = await campaign({ max_gifts: 2 }, [['海報'], ['貼紙'], ['扇子', 1]]);
  const { entry } = await c.register('multi.fan');
  assert.equal((await c.redeem(entry, '海報')).entry.status, 'registered');
  assert.equal((await c.redeem(entry, '海報', c.B)).error, 'already_redeemed');
  assert.equal((await c.redeem(entry, '扇子')).error, 'unknown_gift');
  clock = DAY2;
  assert.equal((await c.photo(story('multi.fan'))).state, 'registered');
  assert.equal((await c.redeem(entry, '扇子')).entry.status, 'completed');
});

test('多人同時操作：登記只成功一次，不會超換', async () => {
  const c = await campaign();
  const reg = await Promise.all(Array.from({ length: 6 }, (_, i) => c.register('race.fan', {}, i % 2 ? c.A : c.B)));
  assert.deepEqual(reg.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
  const entry = reg.find((r) => r.status === 201).entry;
  const both = await Promise.all([c.redeem(entry, '海報', c.A), c.redeem(entry, '貼紙', c.B)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
});

test('網路重送同一次操作不會重複登記或重複計數', async () => {
  const c = await campaign({ max_gifts: 2 });
  const a = await c.register('retry.fan', { request_id: 'same-request' });
  const b = await c.register('retry.fan', { request_id: 'same-request' });
  assert.equal(b.status, 200);
  assert.equal(a.entry.id, b.entry.id);
  assert.equal((await c.register('else.fan', { request_id: 'same-request' })).error, 'request_id_reused');
  await c.redeem(a.entry, '貼紙', c.A, 'same-redeem');
  assert.equal((await c.redeem(a.entry, '貼紙', c.A, 'same-redeem')).status, 200);
  assert.equal((await c.view()).redeemed[0].n, 1);
});

test('每位工作人員都可復原與作廢，不同活動互相隔離', async () => {
  const c = await campaign();
  const other = await campaign();
  const { entry } = await c.register('oops.fan');
  const { entry: used } = await c.redeem(entry, '海報');
  const undo = `/api/redemptions/${used.redeemed[0].id}/undo`;
  const cancel = `/api/entries/${entry.id}/void`;
  assert.equal((await call(undo, {}, other.B)).status, 404);
  assert.equal((await call(cancel, { reason: '掃錯' }, c.A)).error, 'undo_first');
  assert.equal((await call(undo, {}, c.B)).entry.status, 'registered');
  assert.deepEqual((await c.view()).redeemed, []);
  assert.equal((await call(cancel, { reason: '掃錯' }, c.A)).status, 200);
  assert.equal((await c.register('oops.fan')).status, 201);
  assert.equal((await other.register('oops.fan')).status, 201);
  assert.equal((await other.redeem(entry, '海報')).status, 404);
});

test('認錯字的相似帳號要求人工比對', async () => {
  const c = await campaign();
  await c.register('lily_10');
  const r = await c.photo(story('1i1y_l0'));
  assert.equal(r.state, 'similar');
  assert.equal(r.similar[0].display_handle, '@lily_10');
  assert.equal((await c.register('1i1y_l0')).error, 'similar_account');
  assert.equal((await c.register('1i1y_l0', { similar_checked: true })).status, 201);
});

test('沒有帳號、藝人帳號、FB 與辨識失敗都不會放行', async () => {
  const c = await campaign();
  assert.equal((await c.photo(story(null, { ownStory: true }))).state, 'own_story');
  assert.equal((await c.photo(story(null))).state, 'unreadable');
  assert.equal((await c.photo(story('王小明'))).state, 'unreadable');
  assert.equal((await c.photo(story('demo.artist'))).state, 'official_account');
  assert.equal((await c.photo(story('x', { screen: 'facebook' }))).state, 'facebook_manual');
  assert.equal((await c.photo(new Error('down'))).status, 502);
  assert.equal((await c.register('no.share', { share_checked: false })).status, 400);
});

test('FB 人工核對', async () => {
  const c = await campaign();
  const url = 'https://www.facebook.com/profile.php?id=1000123';
  const fb = { platform: 'fb', method: 'manual' };
  assert.equal((await call('/api/check', { platform: 'fb', account: url }, c.A)).state, 'available');
  assert.equal((await c.register(url, fb)).status, 201);
  assert.equal((await c.register('1000123', fb)).status, 409);
  assert.equal((await call('/api/check', { platform: 'ig', account: url }, c.A)).reason, 'platform_mismatch');
});

test('整日開放：台灣時間午夜換日，非活動日不能操作也不花辨識費用', async () => {
  const c = await campaign();
  clock = '2027-01-09T16:00:00.000Z'; // 1/10 00:00
  const { entry } = await c.register('early.fan');
  assert.equal(entry.day, '2027-01-10');
  clock = '2027-01-11T15:59:59.000Z'; // 1/11 23:59
  assert.equal((await c.photo(story('night.fan'))).state, 'available');
  clock = '2027-01-11T16:00:00.000Z'; // 1/12 00:00
  calls = 0;
  assert.equal((await c.photo(story('night.fan'))).state, 'campaign_not_open');
  assert.equal(calls, 0);
  assert.equal((await c.register('night.fan')).error, 'campaign_not_open');
  assert.equal((await c.redeem(entry, '貼紙')).error, 'campaign_not_open');
});

test('分享規則：帳號與標籤可擇一或都要，只設一種時就看那一種', async () => {
  const both = { mentions: ['demo.artist'], hashtags: ['新專輯live'] };
  const met = async (rules, found) => (await (await campaign(rules)).photo(story('share.fan', { mentions: [], hashtags: [], ...found }))).share.met;
  const tag = { hashtag: '#新專輯Live' };
  assert.equal(await met({ ...tag, share_rule: 'any' }, { hashtags: both.hashtags }), true);
  assert.equal(await met({ ...tag, share_rule: 'any' }, {}), false);
  assert.equal(await met({ ...tag, share_rule: 'all' }, { hashtags: both.hashtags }), false);
  assert.equal(await met({ ...tag, share_rule: 'all' }, both), true);
  assert.equal(await met({ ...tag, official_ig: '', share_rule: 'all' }, { hashtags: both.hashtags }), true);
  assert.equal(await met({ official_ig: '', share_rule: 'all' }, {}), true);
});

test('統計以兌換當天計算，復原的不算', async () => {
  const c = await campaign({ max_gifts: 2 });
  const { entry } = await c.register('stat.fan');
  await c.redeem(entry, '海報');
  const other = await c.redeem((await c.register('stat.two')).entry, '海報');
  await call(`/api/redemptions/${other.entry.redeemed[0].id}/undo`, {}, c.A);
  clock = DAY2;
  await c.redeem(entry, '貼紙');
  const v = await c.view();
  const n = (gift, day) => v.redeemed.find((r) => r.gift_id === c.giftId[gift] && r.day_id === c.days[day].id)?.n ?? 0;
  assert.deepEqual([n('海報', 0), n('海報', 1), n('貼紙', 0), n('貼紙', 1)], [1, 0, 0, 1]);
  assert.deepEqual(v.entries.map((e) => e.n), [2]);
  // 手機上的計數由資料庫觸發器維護，要和逐筆統計一致。
  const stats = async () => (await call('/api/me', undefined, c.A)).stats;
  assert.deepEqual(await stats(), { today: 0, redeemed: 1 });
  clock = DAY1;
  assert.deepEqual(await stats(), { today: 2, redeemed: 1 });
  await call(`/api/entries/${other.entry.id}/void`, { reason: '測試' }, c.A);
  assert.deepEqual(await stats(), { today: 1, redeemed: 1 });
});

test('限量禮品：同時搶最後一份只有一人成功，復原或加量後可再換', async () => {
  const c = await campaign({ max_gifts: 2 });
  const poster = `gifts/${c.giftId['海報']}`;
  const left = async () => (await call('/api/me', undefined, c.B)).gifts.find((g) => g.name === '海報').remaining;
  assert.equal(await left(), null, '預設不限量');
  assert.equal((await admin(poster, { name: '海報', quota: 0 }, 'PUT')).error, 'bad_number');
  await admin(poster, { name: '海報', quota: 1 }, 'PUT');
  assert.equal(await left(), 1);
  const fans = [];
  for (const f of ['q.one', 'q.two', 'q.three']) fans.push((await c.register(f)).entry);
  const results = await Promise.all(fans.map((e, i) => c.redeem(e, '海報', i % 2 ? c.B : c.A)));
  assert.deepEqual(results.map((r) => r.error ?? 'ok').sort(), ['ok', 'sold_out', 'sold_out']);
  assert.equal(await left(), 0);
  const loser = fans[results.findIndex((r) => r.error)];
  assert.equal((await c.redeem(loser, '貼紙')).status, 200, '仍可換不限量的禮品');
  await call(`/api/redemptions/${results.find((r) => !r.error).entry.redeemed[0].id}/undo`, {}, c.A);
  assert.equal(await left(), 1);
  await admin(poster, { name: '海報', quota: 8 }, 'PUT');
  assert.equal(await left(), 8);
  assert.equal((await c.redeem(loser, '海報')).status, 200);
  await admin(poster, { name: '海報', quota: null }, 'PUT');
  assert.equal(await left(), null);
});

test('管理：密碼、日期與規則的保護', async () => {
  const c = await campaign();
  assert.equal((await call('/api/admin/campaigns', undefined, c.A)).status, 401);
  assert.equal((await app.fetch(new Request('https://x.test/api/admin/campaigns', { headers: { authorization: 'Bearer undefined' } }), { DB })).status, 401);
  assert.deepEqual(dateRange('2027-02-27', '2027-03-01'), ['2027-02-27', '2027-02-28', '2027-03-01']);
  for (const bad of [['2027-02-30'], ['2027-01-02', '2027-01-01'], ['x']]) assert.throws(() => dateRange(...bad), /bad_date/);
  await admin(`campaigns/${c.id}/days`, { from: '2027-01-11', to: '2027-01-12' });
  assert.deepEqual((await c.view()).days.map((d) => d.date), ['2027-01-10', '2027-01-11', '2027-01-12']);
  await c.redeem((await c.register('stock.fan')).entry, '貼紙');
  assert.equal((await admin(`gifts/${c.giftId['貼紙']}`, undefined, 'DELETE')).error, 'gift_in_use');
  assert.equal((await admin(`gifts/${c.giftId['海報']}`, undefined, 'DELETE')).status, 200);
  assert.equal((await admin(`campaigns/${c.id}`, { ...c.base, limit_per: 'day' }, 'PUT')).error, 'rules_locked');
  assert.equal((await admin(`campaigns/${c.id}`, { ...c.base, hashtag: '有 空格' }, 'PUT')).error, 'bad_hashtag');
  assert.equal((await admin(`campaigns/${c.id}`, { ...c.base, name: '新名稱', hashtag: '#新標籤' }, 'PUT')).status, 200);
  assert.equal((await admin(`days/${c.days[0].id}`, undefined, 'DELETE')).error, 'day_in_use');
  assert.equal((await admin(`days/${c.days[1].id}`, undefined, 'DELETE')).status, 200);
  const { staff } = await c.view();
  assert.ok(staff.every((s) => !('code_hash' in s)));
  await admin(`staff/${staff.find((s) => s.label === 'A 櫃台').id}/disable`, {});
  assert.equal((await call('/api/me', undefined, c.A)).status, 401);
});

test('最後一天結束滿指定天數後，清除所有帳號名稱', async () => {
  const c = await campaign({ purge_days: 1 });
  await c.register('purge.me');
  const names = async () => JSON.stringify((await DB.prepare('SELECT * FROM entries WHERE campaign_id = ?').bind(c.id).all()).results);
  clock = '2027-01-12T15:59:00.000Z';
  await app.scheduled({}, { DB });
  assert.match(await names(), /purge\.me/);
  clock = '2027-01-12T16:00:00.000Z';
  await app.scheduled({}, { DB });
  assert.doesNotMatch(await names(), /purge\.me/);
  assert.equal((await call('/api/me', undefined, c.A)).status, 401);
});
