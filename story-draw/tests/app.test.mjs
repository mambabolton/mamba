import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { createApp } from '../src/app.mjs';
import { dayRange } from '../src/admin.mjs';

const ADMIN_KEY = 'test-admin-key-123456';
let proxy; let DB; let seen; let calls = 0; let clock;
const app = createApp({ recognize: async () => { calls++; if (seen instanceof Error) throw seen; return seen; }, now: () => new Date(clock) });
const story = (account, extra = {}) => ({ screen: 'ig_story', account, ownStory: false, confident: true, mentions: ['demo.artist'], posted: '3 小時', ...extra });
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
async function campaign(rules = {}, gifts = [['海報', 1], ['貼紙', 50]]) {
  clock = DAY1;
  const base = { name: '測試活動', official_ig: '@Demo.Artist', limit_per: 'campaign', max_gifts: 1, purge_days: 30, ...rules };
  const { id } = await admin('campaigns', base);
  for (const [label, date] of [['第一天', '2027-01-10'], ['第二天', '2027-01-11']]) await admin(`campaigns/${id}/days`, { label, date, start: '10:00', end: '22:00' });
  const view = async () => (await admin('campaigns')).campaigns.find((c) => c.id === id);
  const { days } = await view();
  for (const [name, total, day] of gifts) await admin(`campaigns/${id}/gifts`, { name, total, day_id: day === undefined ? null : days[day].id });
  const A = (await admin(`campaigns/${id}/staff`, { label: 'A 櫃台' })).code;
  const B = (await admin(`campaigns/${id}/staff`, { label: 'B 櫃台' })).code;
  const boss = (await admin(`campaigns/${id}/staff`, { label: '主管', role: 'admin' })).code;
  const giftId = Object.fromEntries((await view()).gifts.map((g) => [g.name, g.id]));
  return {
    id, base, days, view, A, B, boss, giftId,
    photo: (s, code = A) => { seen = s; return call('/api/recognize', new Uint8Array([1]), code); },
    register: (account, extra = {}, code = A) => call('/api/entries', { platform: 'ig', account, method: 'photo', share_checked: true, request_id: rid(), ...extra }, code),
    redeem: (entry, name, code = A, request_id = rid()) => call(`/api/entries/${entry.id}/redeem`, { gift_id: giftId[name], request_id }, code),
  };
}

test('登記並點選禮品後，另一個櫃台立刻看到已經領過', async () => {
  const c = await campaign();
  const first = await c.photo(story('Some.Fan'));
  assert.equal(first.state, 'available');
  assert.equal(first.share.mentionsOfficial, true);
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
  assert.deepEqual(me.stats, { today: 1, blocked: 2 });
  assert.equal(me.gifts.find((g) => g.name === '海報').remaining, 0);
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
  const c = await campaign({ max_gifts: 2 }, [['海報', 5], ['貼紙', 5], ['扇子', 5, 1]]);
  const { entry } = await c.register('multi.fan');
  assert.equal((await c.redeem(entry, '海報')).entry.status, 'registered');
  assert.equal((await c.redeem(entry, '海報', c.B)).error, 'already_redeemed');
  assert.equal((await c.redeem(entry, '扇子')).error, 'unknown_gift');
  clock = DAY2;
  assert.equal((await c.photo(story('multi.fan'))).state, 'registered');
  assert.equal((await c.redeem(entry, '扇子')).entry.status, 'completed');
});

test('多人同時操作：登記只成功一次，不超換、不超發', async () => {
  const c = await campaign();
  const reg = await Promise.all(Array.from({ length: 6 }, (_, i) => c.register('race.fan', {}, i % 2 ? c.A : c.B)));
  assert.deepEqual(reg.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
  const entry = reg.find((r) => r.status === 201).entry;
  const both = await Promise.all([c.redeem(entry, '海報', c.A), c.redeem(entry, '貼紙', c.B)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);

  const d = await campaign();
  const fans = await Promise.all(['fan.a', 'fan.b', 'fan.c'].map((f) => d.register(f)));
  const last = await Promise.all(fans.map((f) => d.redeem(f.entry, '海報')));
  assert.deepEqual(last.map((r) => r.error ?? 'ok').sort(), ['ok', 'out_of_stock', 'out_of_stock']);
  assert.equal((await d.view()).gifts.find((g) => g.name === '海報').remaining, 0);
});

test('網路重送同一次操作不會重複登記或重複扣庫存', async () => {
  const c = await campaign({ max_gifts: 2 });
  const a = await c.register('retry.fan', { request_id: 'same-request' });
  const b = await c.register('retry.fan', { request_id: 'same-request' });
  assert.equal(b.status, 200);
  assert.equal(a.entry.id, b.entry.id);
  assert.equal((await c.register('else.fan', { request_id: 'same-request' })).error, 'request_id_reused');
  await c.redeem(a.entry, '貼紙', c.A, 'same-redeem');
  assert.equal((await c.redeem(a.entry, '貼紙', c.A, 'same-redeem')).status, 200);
  assert.equal((await c.view()).gifts.find((g) => g.name === '貼紙').remaining, 49);
});

test('主管可復原與作廢，工作人員不行，不同活動互相隔離', async () => {
  const c = await campaign();
  const other = await campaign();
  const { entry } = await c.register('oops.fan');
  const { entry: used } = await c.redeem(entry, '海報');
  const undo = `/api/redemptions/${used.redeemed[0].id}/undo`;
  const cancel = `/api/entries/${entry.id}/void`;
  assert.equal((await call(undo, {}, c.A)).status, 403);
  assert.equal((await call(undo, {}, other.boss)).status, 404);
  assert.equal((await call(cancel, { reason: '掃錯' }, c.boss)).error, 'undo_first');
  assert.equal((await call(undo, {}, c.boss)).entry.status, 'registered');
  assert.equal((await c.view()).gifts.find((g) => g.name === '海報').remaining, 1);
  assert.equal((await call(cancel, { reason: '掃錯' }, c.A)).status, 403);
  assert.equal((await call(cancel, { reason: '掃錯' }, c.boss)).status, 200);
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

test('不在活動時間內不能登記或兌換，也不會花辨識費用', async () => {
  const c = await campaign();
  const { entry } = await c.register('early.fan');
  clock = '2027-01-10T14:00:00.000Z'; // 台灣時間 22:00 整，第一天結束
  calls = 0;
  assert.equal((await c.photo(story('night.fan'))).state, 'campaign_not_open');
  assert.equal(calls, 0);
  assert.equal((await c.register('night.fan')).error, 'campaign_not_open');
  assert.equal((await c.redeem(entry, '貼紙')).error, 'campaign_not_open');
});

test('管理：密碼、日期、庫存與規則的保護', async () => {
  const c = await campaign();
  assert.equal((await call('/api/admin/campaigns', undefined, c.boss)).status, 401);
  assert.equal((await app.fetch(new Request('https://x.test/api/admin/campaigns', { headers: { authorization: 'Bearer undefined' } }), { DB })).status, 401);
  assert.deepEqual(dayRange({ date: '2027-01-10', start: '18:00', end: '01:00' }), ['2027-01-10T10:00:00.000Z', '2027-01-10T17:00:00.000Z']);
  assert.equal((await admin(`campaigns/${c.id}/days`, { label: '重疊', date: '2027-01-10', start: '21:00', end: '23:00' })).error, 'days_overlap');
  await c.redeem((await c.register('stock.fan')).entry, '貼紙');
  const gift = `gifts/${c.giftId['貼紙']}`;
  assert.equal((await admin(gift, { name: '貼紙', total: 0 }, 'PUT')).error, 'below_redeemed');
  assert.equal((await admin(gift, { name: '貼紙', total: 60 }, 'PUT')).status, 200);
  assert.equal((await c.view()).gifts.find((g) => g.name === '貼紙').remaining, 59);
  assert.equal((await admin(`campaigns/${c.id}`, { ...c.base, limit_per: 'day' }, 'PUT')).error, 'rules_locked');
  assert.equal((await admin(`campaigns/${c.id}`, { ...c.base, name: '新名稱' }, 'PUT')).status, 200);
  assert.equal((await admin(`days/${c.days[0].id}`, undefined, 'DELETE')).error, 'day_in_use');
  assert.equal((await admin(`days/${c.days[1].id}`, undefined, 'DELETE')).status, 200);
  const staff = (await c.view()).staff;
  assert.ok(staff.every((s) => !('code_hash' in s)));
  await admin(`staff/${staff.find((s) => s.label === 'A 櫃台').id}/disable`, {});
  assert.equal((await call('/api/me', undefined, c.A)).status, 401);
});

test('最後一天結束滿指定天數後，清除所有帳號名稱', async () => {
  const c = await campaign({ purge_days: 1 });
  await c.register('purge.me');
  const names = async () => JSON.stringify((await DB.prepare('SELECT * FROM entries WHERE campaign_id = ?').bind(c.id).all()).results);
  clock = '2027-01-12T13:59:00.000Z';
  await app.scheduled({}, { DB });
  assert.match(await names(), /purge\.me/);
  clock = '2027-01-12T14:00:00.000Z';
  await app.scheduled({}, { DB });
  assert.doesNotMatch(await names(), /purge\.me/);
  assert.equal((await call('/api/me', undefined, c.A)).status, 401);
});
