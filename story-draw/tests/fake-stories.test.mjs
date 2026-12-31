// Codex 產生的 10 張假限動圖，經 Google 雲端硬碟實際辨識後得到的文字（2027-01-01）。帳號都是虛構的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { google } from './google.mjs';

const STORIES = [
  // [圖號, 真正的帳號, 有 @googletaiwan, 有 #googlepixel, Google 讀到的文字]
  ['01', 'demo.lin_01', true, false, 'demo.lin_01 2J\nX\n@googletaiwan\n♡♡'],
  ['02', 'demo_chen.77', true, false, 'demo_chen.77 3J\nX\n@googletaiwan\n♡♡'],
  ['03', 'demo.wang2027', true, false, '@googletaiwan\ndemo.wang2027 4J\nХ'],
  ['04', 'demo_hsu.pixel', false, true, 'demo_hsu.pixel 5 J\nX\n#googlepixel'],
  ['05', 'demo.tsai__99', false, true, 'demo.tsai_991 小時\n今天來看表演 #googlepixel\nX'],
  ['06', 'demo_kuo.ol', false, true, 'demo_kuo.ol 2 J\nХ\n#GooglePixel'],
  ['07', 'demo.yang_tw', true, true, 'demo.yang_tw 3J\nX\n@googletaiwan #googlepixel\n♡♡'],
  ['08', 'demo_liu.88', false, false, 'demo_liu.88 4J\nX\n好好玩'],
  ['09', 'demo.lin_0l', false, false, 'demo.lin_Ol 5 JA\n#pixelphoto'],
  ['10', 'demo_ho.music', false, false, 'demo_ho.music 1\n@google\n♡♡'],
];
const { readScreen_, lookalikeKey_ } = google().env;
const passed = (rules) => STORIES.filter((s) => readScreen_(s[4], { official_ig: 'googletaiwan', hashtag: 'googlepixel', ...rules }).met).map((s) => s[0]);

test('10 張假限動：三種分享條件都只放行該放行的', () => {
  assert.deepEqual(passed({ official_ig: '' }), ['04', '05', '06', '07']);
  assert.deepEqual(passed({ share_rule: 'any' }), ['01', '02', '03', '04', '05', '06', '07']);
  assert.deepEqual(passed({ share_rule: 'all' }), ['07']);
});

test('10 張假限動：讀錯的帳號要有提醒，不能無聲通過', () => {
  const wrong = STORIES.map((s) => ({ no: s[0], real: s[1], got: readScreen_(s[4], { official_ig: 'googletaiwan', hashtag: 'googlepixel' }) })).filter((s) => s.got.account !== s.real);
  assert.deepEqual(wrong.map((s) => [s.no, s.got.account, s.got.glued]), [['05', 'demo.tsai_991', true], ['09', 'demo.lin_ol', false]]);
  assert.equal(lookalikeKey_('demo.lin_ol'), lookalikeKey_('demo.lin_0l'));
  assert.equal(lookalikeKey_('demo.lin_01'), lookalikeKey_('demo.lin_0l'));
});

test('標籤要完整相同', () => {
  const has = (tag, text) => readScreen_(`some.fan\n${text}`, { hashtag: tag }).met;
  assert.equal(has('googlepixel', '#googlepixel10'), false);
  assert.equal(has('googlepixel', '#googlepixel_tw'), false);
  assert.equal(has('googlepixel', '#googlepixel台灣'), false);
  assert.equal(has('googlepixel', '#googlepixel #other'), true);
  assert.equal(has('googlepixel', '#googlepixel 好好玩'), true);
  assert.equal(has('googlepixel', '#googlepixel❤'), true);
  assert.equal(has('新專輯live', '#新專輯 LIVE!'), true);
});

test('10 張假限動：同一帳號第二次領取全部擋下，長得像的帳號要人工比對', () => {
  const g = google({ now: () => new Date('2027-01-10T04:00:00Z') });
  const admin = (method, path, body) => g.api({ route: 'admin', code: g.adminKey, method, path, body });
  const { id } = admin('POST', 'campaigns', { name: '假帳號', official_ig: 'googletaiwan', hashtag: 'googlepixel', share_rule: 'any', limit_per: 'campaign', max_gifts: 1, purge_days: 30 });
  admin('POST', `campaigns/${id}/days`, { from: '2027-01-10', to: '2027-01-10' });
  admin('POST', `campaigns/${id}/gifts`, { name: '海報', day_id: null });
  const gift_id = admin('GET', 'campaigns').campaigns[0].gifts[0].id;
  let n = 0;
  const call = (route, body) => g.api({ route, campaign_id: id, request_id: `request-${++n}`, ...body });
  const register = (account, extra) => call('register', { platform: 'ig', account, method: 'photo', share_checked: true, ...extra });
  for (const [no, account] of STORIES) {
    let r = register(account);
    if (no === '09') {
      assert.equal(r.error, 'similar_account'); // 01 與 09 只差最後一個字
      r = register(account, { similar_checked: true });
    }
    assert.ok(r.entry, `${no} 第一次可以登記`);
    assert.equal(call('redeem', { id: r.entry.id, gift_id }).entry.status, 'completed');
  }
  for (const [no, account] of STORIES) assert.equal(register(account).error, 'duplicate', `${no} 第二次要擋下`);
  assert.equal(call('check', { platform: 'ig', account: 'demo.lin_ol' }).state, 'similar'); // 09 被讀錯時仍會提醒
});

test('手機端辨識的文字：簡體時間、大寫 I、時間黏在帳號後面', () => {
  const read = (t) => { const r = readScreen_(t, { official_ig: 'demo.artist' }); return [r.account, r.timed, r.glued]; };
  assert.deepEqual(read('活动海报\nposter.shop\nsome.fan_01 3 小时\n@demo.artist'), ['some.fan_01', true, false]); // 有發布時間的那一行優先
  assert.deepEqual(read('demo.lin_0I 5 小时'), ['demo.lin_0l', true, false]);
  assert.deepEqual(read('some.fan_013小时'), ['some.fan_013', true, true]);
  assert.deepEqual(read('some.fan_01 3小时'), ['some.fan_01', true, false]);
  assert.equal(readScreen_('你的限时动态 3小时', {}).ownStory, true);
});
