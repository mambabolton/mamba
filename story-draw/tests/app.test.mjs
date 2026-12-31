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
  const giftId = Object.fromEntries(view().gifts.map((x) => [x.name, x.id]));
  const call = (route, body) => g.api({ route, campaign_id: id, ...body });
  return {
    id, base, days, view, giftId, call,
    files: () => { const c = g.table('活動').map((r) => r.slice(-26)).find((r) => r.includes(id)); const book = [...g.books.values()].find((b) => c.includes(b.id)); return { book, folder: book?.parent, photos: [...g.folders.values()].find((f) => f.parent && f.parent === book?.parent) }; },
    check: (account) => call('check', { platform: 'ig', account }),
    register: (account, extra = {}) => call('register', { platform: 'ig', account, method: 'photo', share_checked: true, request_id: rid(), ...extra }),
    redeem: (entry, name, request_id = rid()) => call('redeem', { id: entry.id, gift_id: giftId[name], request_id }),
  };
}

test('網頁只叫得到固定的幾個函式，而且都不會洩漏密碼', () => {
  assert.deepEqual(g.publicFunctions, ['api', 'changePassword', 'daily', 'doGet', 'doPost', 'onOpen', 'setup', 'showPassword', 'sync']);
  assert.throws(() => g.env.setup(), /網頁裡沒有/);
  assert.throws(() => g.env.showPassword(), /網頁裡沒有/);
  assert.throws(() => g.env.changePassword(), /網頁裡沒有/);
  assert.equal(g.env.daily(), undefined);
  assert.equal(g.env.sync(), undefined);
  assert.match(g.alerts[0], new RegExp(g.adminKey));
  assert.equal(g.api({ route: 'admin', code: 'wrong-password-000', method: 'GET', path: 'campaigns' }).error, 'bad_code');
  assert.equal(g.api({ route: 'me' }).error, 'bad_campaign');
  assert.equal(g.api({ route: 'admin', method: 'GET', path: 'campaigns' }).error, 'bad_code');
  assert.equal(g.api(null).error, 'not_found');
});

test('現場頁不用登入，只列出今天開放的活動', () => {
  clock = DAY1;
  const before = g.api({ route: 'start' }).campaigns.length;
  const c = campaign({ name: '今天的活動' });
  assert.deepEqual(g.api({ route: 'start' }).campaigns.slice(before), [{ id: c.id, name: '今天的活動' }]);
  clock = new Date('2027-01-09T04:00:00Z');
  assert.deepEqual(g.api({ route: 'start' }), { campaigns: [] });
  clock = DAY1;
});

test('登記並點選禮品後，另一支手機立刻看到已經領過', () => {
  const c = campaign();
  assert.equal(c.check('Some.Fan').state, 'available');
  const { entry } = c.register('Some.Fan');
  assert.equal(c.check('https://instagram.com/some.fan').state, 'registered');
  const done = c.redeem(entry, '海報');
  assert.equal(done.entry.status, 'completed');
  assert.equal(done.entry.redeemed[0].name, '海報');
  assert.equal(c.check('some.fan').state, 'already_drawn');
  assert.equal(c.register('some.fan').error, 'duplicate');
  assert.equal(c.redeem(entry, '貼紙').error, 'entry_closed');
  assert.deepEqual(c.call('me', {}).me.stats, { today: 1, redeemed: 1 });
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
  assert.equal(c.redeem(entry, '海報').error, 'already_redeemed');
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
  c.redeem(a.entry, '貼紙', 'same-redeem');
  assert.equal(c.redeem(a.entry, '貼紙', 'same-redeem').error, undefined);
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
  assert.equal(c.redeem(second, '海報').error, 'sold_out');
  assert.equal(c.redeem(second, '貼紙').error, undefined, '仍可換不限量的禮品');
  c.call('undo', { id: won.entry.redeemed[0].id });
  assert.equal(left(), 1);
  poster(8);
  assert.equal(c.redeem(second, '海報').error, undefined);
  assert.equal(left(), 7);
});

test('每支手機都可復原與作廢，不同活動互相隔離', () => {
  const c = campaign();
  const other = campaign();
  const { entry } = c.register('oops.fan');
  const { entry: used } = c.redeem(entry, '海報');
  const undo = { id: used.redeemed[0].id };
  const cancel = { id: entry.id, reason: '=掃錯' };
  assert.equal(other.call('undo', undo).error, 'not_found');
  assert.equal(c.call('void', cancel).error, 'undo_first');
  assert.equal(c.call('undo', undo).entry.status, 'registered');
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
  const { photos, folder } = c.files();
  assert.deepEqual([photos.name, folder.name, folder.parent.name], ['照片', '照片活動', '02. 社群貼文判讀']);
  assert.equal(photos.files[0].name, '2027-01-10 120000 IG photo.fan.jpg');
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

test('統計以兌換當天計算，復原的不算，並寫進活動自己的試算表', () => {
  const c = campaign({ name: '統計活動', max_gifts: 2 });
  const { entry } = c.register('stat.fan');
  c.redeem(entry, '海報');
  const other = c.redeem(c.register('stat.two').entry, '海報');
  c.call('undo', { id: other.entry.redeemed[0].id });
  clock = DAY2;
  c.redeem(entry, '貼紙');
  g.env.sync();
  const { book } = c.files();
  assert.equal(book.name, '統計活動 兌換紀錄');
  assert.deepEqual([...book.sheets.keys()], ['統計', '登記', '兌換']);
  assert.deepEqual(book.table('統計').slice(0, 6).map((r) => r.slice(0, 4)), [
    ['禮品', '整個活動', '2027-01-10', '2027-01-11'], ['海報', '1', '1', '0'], ['貼紙', '1', '0', '1'],
    ['兌換總數', '2', '1', '1'], ['登記人次', '2', '2', '0'], ['擋下重複', '0', '0', '0'],
  ]);
  assert.deepEqual(book.table('登記').slice(1).map((r) => r[2]), ['@stat.fan', '@stat.two'], '只有這場活動的人');
  c.register('stat.three');
  assert.equal(book.table('登記').length, 3, '還沒更新');
  assert.equal(admin('POST', 'stats', { id: c.id }).ok, true);
  assert.equal(book.table('登記').length, 4);
  const open = g.env.SpreadsheetApp.openById;
  c.register('stat.four');
  g.env.SpreadsheetApp.openById = (id) => { if (id !== 'book') throw new Error('x'); return open(id); };
  g.env.sync();
  g.env.SpreadsheetApp.openById = open;
  g.env.sync();
  assert.equal(book.table('登記').length, 5, '失敗的更新下次會再做');
  admin('PUT', `campaigns/${c.id}`, { ...c.base, name: '新名字', max_gifts: 2 });
  assert.deepEqual([c.files().folder.name, book.name], ['新名字', '新名字 兌換紀錄']);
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
});

test('刪除活動：有人登記時要輸入名稱，只刪這一場', () => {
  const other = campaign({ name: '留下的活動' });
  other.redeem(other.register('stay.fan').entry, '海報');
  const c = campaign({ name: '要刪的活動' });
  c.redeem(c.register('drop.fan').entry, '海報');
  const { folder } = c.files();
  const last = campaign({ name: '後面的活動' });
  const drop = (id, body) => admin('DELETE', `campaigns/${id}`, body);
  assert.equal(drop(c.id, {}).error, 'confirm_name');
  assert.equal(drop(c.id, { confirm: '留下的活動' }).error, 'confirm_name');
  assert.equal(c.check('drop.fan').state, 'already_drawn');
  assert.equal(drop(c.id, { confirm: '要刪的活動' }).ok, true);
  assert.equal(folder.trashed, true);
  assert.equal(c.view(), undefined);
  assert.equal(c.call('me', {}).error, 'bad_campaign');
  for (const name of ['活動', '日期', '禮品', '登記', '兌換', '紀錄']) assert.ok(!g.table(name).flat().includes('要刪的活動'), name);
  assert.equal(other.check('stay.fan').state, 'already_drawn');
  assert.equal(last.register('drop.fan').error, undefined, '刪除後仍能正常新增');
  assert.equal(last.view().gifts.length, 2);
  assert.equal(drop(campaign().id).ok, true, '沒有人登記時不用輸入名稱');
  g.env.sync();
});

test('到期後清除帳號與照片，只留統計；鎖都有放開', () => {
  const c = campaign({ name: '到期活動', purge_days: 1 });
  const { entry } = c.redeem(c.register('gone.fan').entry, '海報');
  c.call('photo', { id: entry.id, photo: JPEG });
  g.env.sync();
  const old = c.files();
  assert.ok(old.book.table('登記').flat().includes('@gone.fan'));
  clock = new Date('2027-01-12T10:00:00Z');
  g.env.daily();
  assert.equal(c.view().purged_at, null);
  clock = new Date('2027-01-12T17:00:00Z');
  g.env.daily();
  assert.ok(c.view().purged_at);
  assert.ok(!g.table('登記').concat(g.table('兌換'), g.table('紀錄')).flat().some((v) => v.includes('gone.fan')));
  assert.deepEqual([old.photos.trashed, old.book.trashed, old.folder.trashed], [true, true, false]);
  const { book } = c.files();
  assert.equal(book.parent, old.folder, '統計留在原本的資料夾');
  assert.ok(!book.table('登記').concat(book.table('兌換')).flat().some((v) => v.includes('gone.fan')));
  assert.equal(book.table('統計')[1][1], '1');
  assert.equal(c.view().redeemed[0].n, 1);
  assert.equal(c.call('me', {}).error, 'bad_campaign');
  assert.equal(g.locked, false);
});

test('可以自己設定管理密碼，太簡單的不接受，舊密碼立刻失效', () => {
  const x = google({ now: () => DAY1 });
  const login = (code) => x.api({ route: 'admin', code, method: 'GET', path: 'campaigns' }).error;
  for (const bad of [null, '', 'abc123', '12345678', 'password', 'abcd 1234', '密碼密碼密碼12ab']) {
    x.changePassword(bad);
    assert.equal(login(x.adminKey), undefined, `沒有改成 ${bad}`);
  }
  x.changePassword(' Example2027 ');
  assert.equal(login(x.adminKey), 'bad_code');
  assert.equal(login('example2027'), undefined);
  x.setup();
  assert.equal(login('Example2027'), undefined, '重新設定不會換掉密碼');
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

test('從 1.0 版更新：資料搬到新欄位，沿用密碼，改用指定的資料夾', () => {
  const put = (book, name, rows) => book.insertSheet(name).getRange(1, 1, rows.length, rows[0].length).setNumberFormat('@').setValues(rows);
  let root;
  const x = google({
    now: () => DAY1,
    before({ book, makeFolder, props }) {
      root = makeFolder('02. 社群貼文判讀');
      root.access = 'ANYONE_WITH_LINK';
      const photos = makeFolder('舊活動');
      props.set('FOLDER_ID', makeFolder('限動兌換照片').id);
      props.set('ADMIN_KEY', 'KEEPTHISPASSWORD');
      put(book, '活動', [['活動名稱', 'IG 帳號', '標籤', '分享條件', '兌換方式', '每次可換幾種', '開放 FB', '結束後幾天刪除帳號', '帳號刪除時間', '建立時間', '照片資料夾編號', '編號'], ['舊活動', 'demo', '', 'any', 'campaign', '1', '1', '30', '', '2027-01-01 00:00:00', photos.id, 'c1']]);
      put(book, '日期', [['活動名稱', '日期', '活動編號', '編號'], ['舊活動', '2027-01-10', 'c1', 'd1']]);
      put(book, '登記', [['登記時間', '活動名稱', '日期', '平台', '帳號', '狀態', '工作人員', '照片', '登記方式', '結束時間', '作廢原因', '帳號代碼', '相似代碼', '計次期間', '活動編號', '操作編號', '編號'], ['2027-01-10 10:00:00', '舊活動', '2027-01-10', 'IG', '@old.fan', '已結束', 'A', '', '拍照', '2027-01-10 10:01:00', '', 'old.fan', 'oldfan', '*', 'c1', 'r1', 'e1']]);
      put(book, '工作人員', [['活動名稱'], ['舊活動']]);
      put(book, '統計', [['舊的']]);
    },
  });
  assert.equal(x.adminKey, 'KEEPTHISPASSWORD');
  assert.equal(x.props.get('FOLDER_ID'), root.id);
  assert.match(x.alerts[0], /拿到連結就能打開/);
  assert.deepEqual(x.api({ route: 'start' }).campaigns, [{ id: 'c1', name: '舊活動' }]);
  assert.equal(x.api({ route: 'check', campaign_id: 'c1', platform: 'ig', account: 'old.fan' }).state, 'already_drawn');
  x.env.sync();
  const [, own] = [...x.books.values()];
  assert.equal(own.parent.parent, root);
  assert.deepEqual([...x.folders.values()].filter((f) => f.parent === own.parent).map((f) => f.name), ['照片'], '沿用舊的照片資料夾');
  const before = JSON.stringify([x.table('登記'), x.table('活動')]);
  x.setup();
  assert.equal(JSON.stringify([x.table('登記'), x.table('活動')]), before, '重複設定不會改動資料');
  assert.equal(x.triggers.length, 2);
  assert.equal(x.table('統計').length, 0);
});

test('掃描頁從別的網站送資料進來，結果和原本相同', () => {
  const post = (contents) => JSON.parse(g.env.doPost({ postData: { contents } }).text);
  const c = campaign();
  assert.deepEqual(post(JSON.stringify({ route: 'start' })), JSON.parse(JSON.stringify(g.api({ route: 'start' }))));
  assert.equal(post(JSON.stringify({ route: 'check', campaign_id: c.id, platform: 'ig', account: 'post.fan' })).state, 'available');
  assert.equal(post(JSON.stringify({ route: 'admin', code: 'wrong-password-000', method: 'GET', path: 'campaigns' })).error, 'bad_code');
  assert.equal(post('不是 JSON').error, 'not_found');
});
