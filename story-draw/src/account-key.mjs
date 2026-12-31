// 把掃到的網址或輸入的帳號轉成唯一代碼。認不出來時回傳 ok: false，不猜測。

const IG_RESERVED = new Set(['p', 'reel', 'reels', 'tv', 'explore', 'accounts', 'direct', 's', 'share', 'stories', 'about', 'legal']);
const FB_RESERVED = new Set(['share', 'sharer', 'sharer.php', 'story.php', 'permalink.php', 'photo', 'photo.php', 'watch', 'reel', 'groups', 'events', 'pages', 'stories', 'login', 'login.php', 'home.php', 'help', 'marketplace', 'gaming', 'hashtag', 'profile.php', 'people', 'qr']);
const IG_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const FB_HOSTS = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com', 'www.fb.com']);

const fail = (reason) => ({ ok: false, reason });

function igAccount(name) {
  const key = name.toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(key) || IG_RESERVED.has(key)) return fail('not_an_account');
  return { ok: true, platform: 'ig', accountKey: key, displayHandle: `@${key}` };
}

function fbAccount(name) {
  if (/^\d{5,20}$/.test(name)) return { ok: true, platform: 'fb', accountKey: `id:${name}`, displayHandle: name };
  // FB 自訂名稱不分大小寫，也忽略句點。
  const key = name.toLowerCase().replaceAll('.', '');
  if (FB_RESERVED.has(name.toLowerCase()) || !/^[a-z0-9]{5,50}$/.test(key)) return fail('not_an_account');
  return { ok: true, platform: 'fb', accountKey: `u:${key}`, displayHandle: name };
}

/** 解析 QR Code 內容或貼上的個人檔案網址。 */
export function fromUrl(text) {
  let url;
  let parts;
  try {
    const raw = String(text).trim();
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return fail('not_a_url');
  }
  const host = url.hostname.toLowerCase();

  if (IG_HOSTS.has(host)) {
    if (parts[0] === 'stories' && parts[1] && parts[1] !== 'highlights') return igAccount(parts[1]);
    return parts.length === 1 ? igAccount(parts[0]) : fail('not_an_account');
  }
  if (FB_HOSTS.has(host)) {
    if (parts[0] === 'profile.php') {
      const id = url.searchParams.get('id') ?? '';
      return /^\d+$/.test(id) ? fbAccount(id) : fail('not_an_account');
    }
    if (parts[0] === 'people' && /^\d+$/.test(parts[2] ?? '')) return fbAccount(parts[2]);
    if (parts[0] === 'share') return fail('opaque_share_link');
    return parts.length === 1 ? fbAccount(parts[0]) : fail('not_an_account');
  }
  return fail('unsupported_site');
}

/** 處理手動輸入或文字辨識的帳號；呼叫端必須先讓工作人員核對。 */
export function fromHandle(platform, text) {
  const name = String(text).trim().replace(/^@/, '');
  if (platform === 'ig') return igAccount(name);
  if (platform === 'fb') return fbAccount(name);
  return fail('unsupported_site');
}

/** 把照片上容易認錯的字元合併，例如 l／1／I、0／o、有無句點。相同代表「可能是同一個帳號」。 */
export function lookalikeKey(accountKey) {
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
