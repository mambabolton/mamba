// 把掃到的網址或輸入的帳號轉成唯一代碼。認不出來時回傳 ok: false，不猜測。

const IG_RESERVED_ = new Set(['p', 'reel', 'reels', 'tv', 'explore', 'accounts', 'direct', 's', 'share', 'stories', 'about', 'legal']);
const FB_RESERVED_ = new Set(['share', 'sharer', 'sharer.php', 'story.php', 'permalink.php', 'photo', 'photo.php', 'watch', 'reel', 'groups', 'events', 'pages', 'stories', 'login', 'login.php', 'home.php', 'help', 'marketplace', 'gaming', 'hashtag', 'profile.php', 'people', 'qr']);
const IG_HOSTS_ = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const FB_HOSTS_ = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com', 'www.fb.com']);

const fail_ = (reason) => ({ ok: false, reason });

function igAccount_(name) {
  const key = name.toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(key) || IG_RESERVED_.has(key)) return fail_('not_an_account');
  return { ok: true, platform: 'ig', accountKey: key, displayHandle: `@${key}` };
}

function fbAccount_(name) {
  if (/^\d{5,20}$/.test(name)) return { ok: true, platform: 'fb', accountKey: `id:${name}`, displayHandle: name };
  // FB 自訂名稱不分大小寫，也忽略句點。
  const key = name.toLowerCase().replaceAll('.', '');
  if (FB_RESERVED_.has(name.toLowerCase()) || !/^[a-z0-9]{5,50}$/.test(key)) return fail_('not_an_account');
  return { ok: true, platform: 'fb', accountKey: `u:${key}`, displayHandle: name };
}

/** 解析貼上的個人檔案網址。Apps Script 沒有 URL 物件，所以自行拆解。 */
function fromUrl_(text) {
  const match = /^(?:https?:\/\/)?([^/?#]+)(?:\/([^?#]*))?(?:\?([^#]*))?/i.exec(String(text).trim());
  if (!match) return fail_('not_a_url');
  let parts;
  try {
    parts = (match[2] || '').split('/').filter(Boolean).map(decodeURIComponent);
  } catch (e) {
    return fail_('not_a_url');
  }
  const host = match[1].toLowerCase();

  if (IG_HOSTS_.has(host)) {
    if (parts[0] === 'stories' && parts[1] && parts[1] !== 'highlights') return igAccount_(parts[1]);
    return parts.length === 1 ? igAccount_(parts[0]) : fail_('not_an_account');
  }
  if (FB_HOSTS_.has(host)) {
    if (parts[0] === 'profile.php') {
      const id = (/(?:^|&)id=(\d+)(?:&|$)/.exec(match[3] || '') || [])[1] || '';
      return /^\d+$/.test(id) ? fbAccount_(id) : fail_('not_an_account');
    }
    if (parts[0] === 'people' && /^\d+$/.test(parts[2] ?? '')) return fbAccount_(parts[2]);
    if (parts[0] === 'share') return fail_('opaque_share_link');
    return parts.length === 1 ? fbAccount_(parts[0]) : fail_('not_an_account');
  }
  return fail_('unsupported_site');
}

/** 處理手動輸入或文字辨識的帳號；呼叫端必須先讓工作人員核對。 */
function fromHandle_(platform, text) {
  const name = String(text).trim().replace(/^@/, '');
  if (platform === 'ig') return igAccount_(name);
  if (platform === 'fb') return fbAccount_(name);
  return fail_('unsupported_site');
}

/** 把照片上容易認錯的字元合併，例如 l／1／I、0／o、有無句點。相同代表「可能是同一個帳號」。 */
function lookalikeKey_(accountKey) {
  return accountKey
    .toLowerCase()
    .replace(/[._]/g, '')
    .replaceAll('rn', 'm')
    .replaceAll('vv', 'w')
    .replace(/[1i|]/g, 'l')
    .replaceAll('0', 'o')
    .replaceAll('5', 's')
    .replaceAll('8', 'b')
    .replaceAll('2', 'z') || accountKey;
}
