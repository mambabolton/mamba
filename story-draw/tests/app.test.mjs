import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../scripts/build.mjs';
import { google } from './google.mjs';

const DAY1 = new Date('2027-01-10T04:00:00Z');
const DAY2 = new Date('2027-01-10T16:00:00Z'); // 台灣 1 月 11 日 00:00
let clock = DAY1;
let text = '';
const g = google({ now: () => clock, ocrText: () => text });
const JPEG = '/9j/4AAQ';
let n = 0;
const rid = () => `request-${++n}`;
const admin = (method, path, body) => g.api({ route: 'admin', code: g.adminKey, method, path, body });

/** 建立兩天的活動，回傳操作用的捷徑。 */
function campaign(rules = {}, gifts = [['海報'], ['貼紙']]) {
  clock = DAY1;
  const base = { name: '測試活動', official_ig: '@Demo.Artist', hashtag: '', share_rule: 'any', limit_per: 'campaign', max_gifts: 1, purge_days: 30, ...rules };
  const { id } = admin('POST', 'campaigns', base);
  admin('POST', `campaigns/${id}/days`, { from: '2027-01-10', to: '2027-01-11' });
  const view = () => admin('GET', 'campaigns').campaigns.find((c) => c.id === id);
  const { days } = view();
  for (const [name, day] of gifts) admin('POST', `campaigns/${id}/gifts`, { name, day_id: day === undefined ? null : days[day].id });
  const A = admin('POST', `campaigns/${id}/staff`, { label: 'A 櫃台' }).code;
  const B = admin('POST', `campaigns/${id}/staff`, { label: 'B 櫃台' }).code;
  const giftId = Object.fromEntries(view().gifts.map((x) => [x.name, x.id]));
  const call = (route, body, code = A) => g.api({ route, code, ...body });
  return {
    id, base, days, view, A, B, giftId, call,
    check: (account, code) => call('check', { platform: 'ig', account }, code),
    register: (account, extra = {}, code = A) => call('register', { platform: 'ig', account, method: 'photo', share_checked: true, request_id: rid(), ...extra }, code),
    redeem: (entry, name, code = A, request_id = rid()) => call('redeem', { id: entry.id, gift_id: giftId[name], request_id }, code),
  };
}

test('網頁只叫得到固定的幾個函式，而且都不會洩漏密碼', () => {
  assert.deepEqual(g.publicFunctions, ['api', 'daily', 'doGet', 'onOpen', 'setup', 'showPassword']);
  assert.throws(() => g.env.setup(), /網頁裡沒有/);
  assert.throws(() => g.env.showPassword(), /網頁裡沒有/);
  assert.equal(g.env.daily(), undefined);
  assert.match(g.alerts[0], new RegExp(g.adminKey));
  assert.equal(g.api({ route: 'admin', code: 'wrong-password-000', method: 'GET', path: 'campaigns' }).error, 'bad_code');
  assert.equal(g.api({ route: 'me', code: '' }).error, 'bad_code');
  assert.equal(g.api(null).error, 'not_found');
});

test('登記並點選禮品後，另一支手機立刻看到已經領過', () => {
  const c = campaign();
  assert.equal(c.check('Some.Fan').state, 'available');
  const { entry } = c.register('Some.Fan');
  assert.equal(c.check('https://instagram.com/some.fan', c.B).state, 'registered');
  const done = c.redeem(entry, '海報');
  assert.equal(done.entry.status, 'completed');
  assert.equal(done.entry.redeemed[0].name, '海報');
  assert.equal(c.check('some.fan', c.B).state, 'already_drawn');
  assert.equal(c.register('some.fan', {}, c.B).error, 'duplicate');
  assert.equal(c.redeem(entry, '貼紙', c.B).error, 'entry_closed');
  assert.deepEqual(c.call('me', {}, c.B).me.stats, { today: 1, redeemed: 1 });
  assert.equal(c.view().blocked[0].n, 2);
});

test('整場一次：第二天仍被擋；每天一次：第二天可再領', () => {
  for (const [limit_per, expected] of [['campaign', 'already_drawn'], ['day', 'available']]) {
    const c = campaign({ limit_per });
    c.redeem(c.register('two.days').entry, '貼紙');
    assert.equal(c.check('two.days').state, 'already_drawn');
    clock = DAY2;
    assert.equal(c.check('two.days').state, expected);
    assert.equal(c.register('two.days').error, limit_per === 'day' ? undefined : 'duplicate');
  }
});

test('可換多種禮品時，每種只能換一次，換滿就結束，可以分兩天換', () => {
  const c = campaign({ max_gifts: 2 }, [['海報'], ['貼紙'], ['扇子', 1]]);
  const { entry } = c.register('multi.fan');
  assert.equal(c.redeem(entry, '海報').entry.status, 'registered');
  assert.equal(c.redeem(entry, '海報', c.B).error, 'already_redeemed');
  assert.equal(c.redeem(entry, '扇子').error, 'unknown_gift');
  clock = DAY2;
  assert.equal(c.check('multi.fan').state, 'registered');
  assert.equal(c.redeem(entry, '扇子').entry.status, 'completed');
});

test('網路重送同一次操作不會重複登記或重複計數', () => {
  const c = campaign({ max_gifts: 2 });
  const a = c.register('retry.fan', { request_id: 'same-request' });
  assert.equal(c.register('retry.fan', { request_id: 'same-request' }).entry.id, a.entry.id);
  assert.equal(c.register('else.fan', { request_id: 'same-request' }).error, 'request_id_reused');
  c.redeem(a.entry, '貼紙', c.A, 'same-redeem');
  assert.equal(c.redeem(a.entry, '貼紙', c.A, 'same-redeem').error, undefined);
  assert.equal(c.view().redeemed[0].n, 1);
});

test('限量禮品換完就擋下，復原或加量後可再換', () => {
  const c = campaign({ max_gifts: 2 });
  const poster = (quota) => admin('PUT', `gifts/${c.giftId['海報']}`, { name: '海報', quota });
  const left = () => c.call('me', {}).me.gifts.find((x) => x.name === '海報').remaining;
  assert.equal(left(), null, '預設不限量');
  assert.equal(poster(0).error, 'bad_number');
  poster(1);
  const [first, second] = ['q.one', 'q.two'].map((f) => c.register(f).entry);
  const won = c.redeem(first, '海報');
  assert.equal(won.me.gifts.find((x) => x.name === '海報').remaining, 0, '回應附上最新剩餘份數');
  assert.equal(c.redeem(second, '海報', c.B).error, 'sold_out');
  assert.equal(c.redeem(second, '貼紙').error, undefined, '仍可換不限量的禮品');
  c.call('undo', { id: won.entry.redeemed[0].id }, c.B);
  assert.equal(left(), 1);
  poster(8);
  assert.equal(c.redeem(second, '海報').error, undefined);
  assert.equal(left(), 7);
});

test('每位工作人員都可復原與作廢，不同活動互相隔離', () => {
  const c = campaign();
  const other = campaign();
  const { entry } = c.register('oops.fan');
  const { entry: used } = c.redeem(entry, '海報');
  const undo = { id: used.redeemed[0].id };
  const cancel = { id: entry.id, reason: '=掃錯' };
  assert.equal(c.call('undo', undo, other.B).error, 'not_found');
  assert.equal(c.call('void', cancel).error, 'undo_first');
  assert.equal(c.call('undo', undo, c.B).entry.status, 'registered');
  assert.deepEqual(c.view().redeemed, []);
  assert.equal(c.call('void', cancel).ok, true);
  assert.ok(g.table('登記').some((r) => r.includes('=掃錯')), '文字不會變成公式');
  assert.equal(c.register('oops.fan').error, undefined);
  assert.equal(other.register('oops.fan').error, undefined);
  assert.equal(other.redeem(entry, '海報').error, 'not_found');
});

test('相似帳號要人工比對；主辦帳號、未勾選與不開放的平台都不能登記', () => {
  const c = campaign({ allow_fb: false });
  c.register('fan_l0ve');
  assert.equal(c.check('fan_1ove').state, 'similar');
  assert.equal(c.register('fan_1ove').error, 'similar_account');
  assert.equal(c.register('fan_1ove', { similar_checked: true }).error, undefined);
  assert.equal(c.check('demo.artist').state, 'official_account');
  assert.equal(c.register('lazy.fan', { share_checked: false }).error, 'share_not_checked');
  assert.equal(c.call('check', { platform: 'fb', account: '1000123' }).state, 'platform_closed');
  assert.equal(c.call('check', { platform: 'ig', account: 'https://facebook.com/some.fan' }).reason, 'platform_mismatch');
  clock = new Date('2027-01-11T16:00:00Z');
  assert.equal(c.check('late.fan').state, 'campaign_not_open');
  assert.equal(c.call('me', {}).me.day, null);
});

test('照片存進活動資料夾，試算表留下連結', () => {
  const c = campaign({ name: '照片活動' });
  const { entry } = c.register('photo.fan');
  assert.equal(c.call('photo', { id: entry.id, photo: 'not-a-jpeg' }).error, 'bad_photo');
  for (let i = 0; i < 3; i++) assert.equal(c.call('photo', { id: entry.id, photo: JPEG }).ok, true);
  assert.equal(c.call('photo', { id: entry.id, photo: JPEG }).error, 'too_many_photos');
  const folders = [...g.folders.values()].filter((f) => f.name === '照片活動');
  assert.equal(folders.length, 1);
  assert.equal(folders[0].files[0].name, '2027-01-10 120000 IG photo.fan.jpg');
  assert.equal(g.table('登記').find((r) => r.includes('@photo.fan')).find((v) => v.startsWith('https://drive')).split('\n').length, 3);
});

test('讀照片文字：取最上方的發布者，不取藝人帳號，並檢查標註與標籤', () => {
  const read = (rules, t) => { text = t; const r = campaign(rules).call('ocr', { photo: JPEG }); return [r.account, r.ownStory, r.met]; };
  const both = { hashtag: '#新專輯Live', share_rule: 'all' };
  assert.deepEqual(read(both, '9:41 5G\nsome.fan_01 3 小時\ndemo.artist\n@demo.artist\n#新專輯 LIVE'), ['some.fan_01', false, true]);
  assert.deepEqual(read(both, 'some.fan_01 3h\n@demo.artist'), ['some.fan_01', false, false]);
  assert.deepEqual(read({ ...both, share_rule: 'any' }, 'some.fan_01\n@demo.artist'), ['some.fan_01', false, true]);
  assert.deepEqual(read({ hashtag: '新專輯live', official_ig: '' }, 'some.fan_01\n＃新專輯live'), ['some.fan_01', false, true]);
  assert.deepEqual(read({}, '你的限時動態 3小時\ndemo.artist'), [null, true, true]);
  assert.deepEqual(read({}, '12:30\n@demo.artist'), [null, false, true]);
  assert.equal(g.temp.size, 0, '辨識暫存檔都已刪除');
  const drive = g.env.Drive;
  g.env.Drive = { Files: { create() { throw new Error('x'); } } };
  assert.deepEqual(campaign().call('ocr', { photo: JPEG }), { read: false });
  g.env.Drive = drive;
});

test('統計以兌換當天計算，復原的不算，並寫進統計分頁', () => {
  const c = campaign({ name: '統計活動', max_gifts: 2 });
  const { entry } = c.register('stat.fan');
  c.redeem(entry, '海報');
  const other = c.redeem(c.register('stat.two').entry, '海報');
  c.call('undo', { id: other.entry.redeemed[0].id });
  clock = DAY2;
  c.redeem(entry, '貼紙');
  admin('POST', 'stats');
  const rows = g.table('統計');
  const from = rows.findIndex((r) => r[0] === '統計活動');
  assert.deepEqual(rows.slice(from + 1, from + 7).map((r) => r.slice(0, 4)), [
    ['', '整個活動', '2027-01-10', '2027-01-11'], ['海報', '1', '1', '0'], ['貼紙', '1', '0', '1'],
    ['兌換總數', '2', '1', '1'], ['登記人次', '2', '2', '0'], ['擋下重複', '0', '0', '0'],
  ]);
});

test('管理：日期、規則與刪除的保護', () => {
  const c = campaign();
  const days = (from, to) => admin('POST', `campaigns/${c.id}/days`, { from, to });
  for (const bad of [['2027-02-30'], ['2027-01-02', '2027-01-01'], ['x']]) assert.equal(days(...bad).error, 'bad_date');
  days('2027-01-11', '2027-01-12');
  assert.deepEqual(c.view().days.map((d) => d.date), ['2027-01-10', '2027-01-11', '2027-01-12']);
  c.redeem(c.register('stock.fan').entry, '貼紙');
  assert.equal(admin('DELETE', `gifts/${c.giftId['貼紙']}`).error, 'gift_in_use');
  assert.equal(admin('DELETE', `gifts/${c.giftId['海報']}`).ok, true);
  assert.deepEqual(c.view().gifts.map((x) => x.name), ['貼紙']);
  assert.equal(admin('PUT', `campaigns/${c.id}`, { ...c.base, limit_per: 'day' }).error, 'rules_locked');
  assert.equal(admin('PUT', `campaigns/${c.id}`, { ...c.base, hashtag: '有 空格' }).error, 'bad_hashtag');
  assert.equal(admin('PUT', `campaigns/${c.id}`, { ...c.base, name: '新名稱', hashtag: '#新標籤' }).ok, true);
  assert.equal(admin('DELETE', `days/${c.days[0].id}`).error, 'day_in_use');
  assert.equal(admin('DELETE', `days/${c.days[1].id}`).ok, true);
  admin('POST', `staff/${c.view().staff.find((s) => s.label === 'A 櫃台').id}/disable`);
  assert.equal(c.call('me', {}).error, 'bad_code');
  assert.equal(c.call('me', {}, c.B).error, undefined);
  assert.ok(!JSON.stringify(c.view()).includes('code_hash'));
});

test('到期後清除帳號與照片，只留統計；鎖都有放開', () => {
  const c = campaign({ name: '到期活動', purge_days: 1 });
  const { entry } = c.redeem(c.register('gone.fan').entry, '海報');
  c.call('photo', { id: entry.id, photo: JPEG });
  clock = new Date('2027-01-12T10:00:00Z');
  g.env.daily();
  assert.equal(c.view().purged_at, null);
  clock = new Date('2027-01-12T17:00:00Z');
  g.env.daily();
  assert.ok(c.view().purged_at);
  assert.ok(!g.table('登記').concat(g.table('兌換'), g.table('紀錄')).flat().some((v) => v.includes('gone.fan')));
  assert.equal([...g.folders.values()].find((f) => f.name === '到期活動').trashed, true);
  assert.equal(c.view().redeemed[0].n, 1);
  assert.equal(c.call('me', {}).error, 'bad_code');
  assert.equal(g.locked, false);
});

test('帳號網址：同一個帳號得到相同代碼，認不出來就拒絕', () => {
  const key = (r) => (r.ok ? `${r.platform}/${r.accountKey}` : r.reason);
  const url = (u) => key(g.env.fromUrl_(u));
  for (const u of ['https://www.instagram.com/Some.Fan?igsh=abc&utm_source=qr', 'instagram.com/some.fan/', 'https://instagram.com/stories/some.fan/123']) assert.equal(url(u), 'ig/some.fan');
  for (const u of ['https://m.facebook.com/Some.Fan', 'https://facebook.com/somefan']) assert.equal(url(u), 'fb/u:somefan');
  for (const u of ['https://www.facebook.com/profile.php?id=1000123', 'https://www.facebook.com/people/Some-Fan/1000123/']) assert.equal(url(u), 'fb/id:1000123');
  assert.equal(url('https://www.facebook.com/share/1AbCdEf/'), 'opaque_share_link');
  for (const u of ['https://www.instagram.com/p/XYZ/', 'https://www.instagram.com/', 'https://www.instagram.com/stories/highlights/123/', 'https://www.facebook.com/profile.php', 'https://www.facebook.com/some.fan/posts/1']) assert.equal(url(u), 'not_an_account', u);
  for (const u of ['https://instagram.com.evil.example/some.fan', 'https://instagram.com@evil.example/some.fan', 'https://example.com/some.fan']) assert.equal(url(u), 'unsupported_site');
  assert.equal(url('https://instagram.com/%E0%A4%A'), 'not_a_url');
  assert.equal(key(g.env.fromHandle_('ig', '王小明')), 'not_an_account');
});

test('伺服器程式不使用 Apps Script 編輯器不接受的新語法', () => {
  const code = build()['Code.gs'];
  assert.doesNotMatch(code, /\b\d+_\d/, '數字中的底線');
  assert.doesNotMatch(code, /\?\?|\?\.[a-zA-Z_[(]|catch \{|\.replaceAll\(|\.at\(|static |#\w+ = /);
});
