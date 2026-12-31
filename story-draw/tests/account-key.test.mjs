import test from 'node:test';
import assert from 'node:assert/strict';
import { fromUrl, fromHandle } from '../src/account-key.mjs';

const key = (r) => (r.ok ? `${r.platform}/${r.accountKey}` : r.reason);

test('同一個帳號的不同寫法得到相同代碼', () => {
  for (const u of ['https://www.instagram.com/Some.Fan?igsh=abc&utm_source=qr', 'instagram.com/some.fan/', 'https://instagram.com/stories/some.fan/123'])
    assert.equal(key(fromUrl(u)), 'ig/some.fan');
  assert.equal(key(fromHandle('ig', ' @Some.Fan ')), 'ig/some.fan');
  assert.equal(key(fromUrl('https://m.facebook.com/Some.Fan')), 'fb/u:somefan');
  assert.equal(key(fromUrl('https://facebook.com/somefan')), 'fb/u:somefan');
  assert.equal(key(fromUrl('https://www.facebook.com/profile.php?id=1000123')), 'fb/id:1000123');
  assert.equal(key(fromUrl('https://www.facebook.com/people/Some-Fan/1000123/')), 'fb/id:1000123');
});

test('IG 的句點與底線有意義，不可合併', () => {
  assert.notEqual(key(fromHandle('ig', 'some.fan')), key(fromHandle('ig', 'somefan')));
  assert.notEqual(key(fromHandle('ig', 'some_fan')), key(fromHandle('ig', 'somefan')));
});

test('認不出帳號時拒絕，不猜測', () => {
  assert.equal(key(fromUrl('https://www.facebook.com/share/1AbCdEf/')), 'opaque_share_link');
  for (const u of ['https://www.instagram.com/p/XYZ/', 'https://www.instagram.com/reel/XYZ/', 'https://www.instagram.com/', 'https://www.instagram.com/stories/highlights/123/', 'https://www.facebook.com/profile.php', 'https://www.facebook.com/some.fan/posts/1'])
    assert.equal(key(fromUrl(u)), 'not_an_account', u);
  for (const u of ['https://instagram.com.evil.example/some.fan', 'https://example.com/some.fan'])
    assert.equal(key(fromUrl(u)), 'unsupported_site');
  assert.equal(key(fromUrl('https://instagram.com/%E0%A4%A')), 'not_a_url');
  assert.equal(key(fromHandle('ig', '王小明')), 'not_an_account');
});
