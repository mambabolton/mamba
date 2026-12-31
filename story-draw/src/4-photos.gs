// 照片存進雲端硬碟，並用 Google 雲端硬碟內建的文字辨識讀帳號。

const MAX_PHOTO_CHARS_ = 3000000;
function photoBlob_(req, name) {
  const data = String(req.photo || '');
  if (!data.startsWith('/9j/') || data.length > MAX_PHOTO_CHARS_) return null; // 只收 JPEG
  return Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', name);
}

/** 登記成功後才上傳，不讓粉絲等。失敗時登記仍然有效。 */
function photo_(who, req) {
  const entry = entryById_(who, req.id);
  if (!entry) return { error: 'not_found' };
  const blob = photoBlob_(req, `${entry.at.replace(/:/g, '')} ${entry.platform} ${entry.handle.replace(/^@/, '')}.jpg`);
  if (!blob) return { error: 'bad_photo' };
  const count = (e) => (e.photo ? e.photo.split('\n').length : 0);
  if (count(entry) >= MAX_PHOTOS_) return { error: 'too_many_photos' };
  const place = who.campaign.photos_id ? who.campaign : locked_(() => place_(whoFor_(req.campaign_id).campaign));
  if (place.error) return place;
  const url = DriveApp.getFolderById(place.photos_id).createFile(blob).getUrl();
  return locked_(() => {
    const fresh = entryById_(who, req.id);
    if (!fresh) return { error: 'not_found' };
    patch_('entries', fresh, { photo: [fresh.photo, url].filter(Boolean).join('\n') });
    touch_(who.campaign.id);
    return { ok: true };
  });
}

/** 讀出照片上的文字。沒有開啟 Drive 服務或辨識失敗時，改由工作人員輸入。不可加 ocrLanguage：Google 會拒絕，而且不加也讀得到中文。 */
function ocr_(who, req) {
  const blob = photoBlob_(req, 'ocr.jpg');
  if (!blob || typeof Drive === 'undefined') return { read: false };
  let id = null;
  try {
    id = Drive.Files.create({ name: '辨識暫存（會自動刪除）', mimeType: 'application/vnd.google-apps.document' }, blob).id;
    return Object.assign({ read: true }, readScreen_(DocumentApp.openById(id).getBody().getText(), who.campaign));
  } catch (e) {
    console.error('ocr_failed', String(e && e.message)); // Google 的錯誤說明，不含照片或帳號
    return { read: false };
  } finally {
    if (id) try { Drive.Files.remove(id); } catch (e) { console.error('ocr_cleanup_failed'); }
  }
}

const plain_ = (text) => String(text).normalize('NFKC').toLowerCase();
const NOT_ACCOUNT_ = /^(\d+[smhdw]?|[45]g|lte|wi-?fi|am|pm|ig|fb|instagram|facebook|reels?|posts?|stories|story|your|followers?|following|message|sponsored|live)$/;

/** 標籤要完整相同：#googlepixel10 不算 #googlepixel。文字辨識可能在中文標籤中間加空白，所以忽略空白；英數字之間的空白視為標籤結束。 */
function hasTag_(text, tag) {
  const pattern = tag.split('').map((c) => c.replace(/[^\p{L}\p{N}_]/u, '\\$&')).join('[ \\t]*');
  return new RegExp(`#[ \\t]*${pattern}(?![\\p{L}\\p{N}_])`, 'u').test(text);
}

/**
 * 從辨識出的文字猜發布者帳號：取最上面幾行裡，第一個像帳號、又不是標註的字串。
 * 只用來預先填入欄位，一定要由工作人員和照片核對。
 */
function readScreen_(text, campaign) {
  const lines = plain_(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const all = lines.join('\n');
  const ownStory = lines.slice(0, 6).some((l) => /你的限時動態|您的限時動態|your story/.test(l));
  let account = null;
  // 帳號後面應該是「1 小時」；只剩「小時」表示數字被黏進帳號，例如 name_99 讀成 name_991。
  let glued = false;
  if (!ownStory) for (const line of lines.slice(0, 8)) {
    const words = line.split(/[\s·•|,:]+/);
    account = words.find((t) => /^[a-z0-9._]{3,30}$/.test(t) && /[a-z]/.test(t) && !NOT_ACCOUNT_.test(t) && t !== campaign.official_ig) || null;
    if (account) {
      glued = /\d$/.test(account) && /^(小時|分鐘|分|秒|天)/.test(words[words.indexOf(account) + 1] || '');
      break;
    }
  }
  const checks = [];
  if (campaign.official_ig) checks.push({ label: `@${campaign.official_ig}`, found: all.split(/[^a-z0-9._]+/).includes(campaign.official_ig) });
  if (campaign.hashtag) checks.push({ label: `#${campaign.hashtag}`, found: hasTag_(all, plain_(campaign.hashtag)) });
  const met = !checks.length || (campaign.share_rule === 'all' ? checks.every((c) => c.found) : checks.some((c) => c.found));
  return { account, glued, ownStory, checks, met };
}
