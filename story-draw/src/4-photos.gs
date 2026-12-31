// 照片存進雲端硬碟，並用 Google 雲端硬碟內建的文字辨識讀帳號。

const MAX_PHOTO_CHARS_ = 3000000;
function photoBlob_(req, name) {
  const data = String(req.photo || '');
  if (!data.startsWith('/9j/') || data.length > MAX_PHOTO_CHARS_) return null; // 只收 JPEG
  return Utilities.newBlob(Utilities.base64Decode(data), 'image/jpeg', name);
}

function campaignFolder_(campaign) {
  if (campaign.folder_id) return DriveApp.getFolderById(campaign.folder_id);
  const root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  const folder = root.createFolder(campaign.name);
  patch_('campaigns', campaign, { folder_id: folder.getId() });
  return folder;
}

/** 登記成功後才上傳，不讓粉絲等。失敗時登記仍然有效。 */
function photo_(who, req) {
  const entry = entryById_(who, req.id);
  if (!entry) return { error: 'not_found' };
  const blob = photoBlob_(req, `${entry.at.replace(/:/g, '')} ${entry.platform} ${entry.handle.replace(/^@/, '')}.jpg`);
  if (!blob) return { error: 'bad_photo' };
  const count = (e) => (e.photo ? e.photo.split('\n').length : 0);
  if (count(entry) >= MAX_PHOTOS_) return { error: 'too_many_photos' };
  const folder = who.campaign.folder_id ? campaignFolder_(who.campaign) : locked_(() => campaignFolder_(staffFor_(req.code).campaign));
  if (folder.error) return folder;
  const url = folder.createFile(blob).getUrl();
  return locked_(() => {
    const fresh = entryById_(who, req.id);
    patch_('entries', fresh, { photo: [fresh.photo, url].filter(Boolean).join('\n') });
    return { ok: true };
  });
}

/** 讀出照片上的文字。沒有開啟 Drive 服務或辨識失敗時，改由工作人員輸入。 */
function ocr_(who, req) {
  const blob = photoBlob_(req, 'ocr.jpg');
  if (!blob || typeof Drive === 'undefined') return { read: false };
  let id = null;
  try {
    id = Drive.Files.create({ name: '辨識暫存（會自動刪除）', mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'zh' }).id;
    return Object.assign({ read: true }, readScreen_(DocumentApp.openById(id).getBody().getText(), who.campaign));
  } catch (e) {
    console.error('ocr_failed', String(e && e.name)); // 不記錄照片或帳號
    return { read: false };
  } finally {
    if (id) try { Drive.Files.remove(id); } catch (e) { console.error('ocr_cleanup_failed'); }
  }
}

const plain_ = (text) => String(text).normalize('NFKC').toLowerCase();
const NOT_ACCOUNT_ = /^(\d+[smhdw]?|[45]g|lte|wi-?fi|am|pm|ig|fb|instagram|facebook|reels?|posts?|stories|story|your|followers?|following|message|sponsored|live)$/;

/**
 * 從辨識出的文字猜發布者帳號：取最上面幾行裡，第一個像帳號、又不是標註的字串。
 * 只用來預先填入欄位，一定要由工作人員和照片核對。
 */
function readScreen_(text, campaign) {
  const lines = plain_(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const all = lines.join('\n');
  const ownStory = lines.slice(0, 6).some((l) => /你的限時動態|您的限時動態|your story/.test(l));
  let account = null;
  if (!ownStory) for (const line of lines.slice(0, 8)) {
    account = line.split(/[\s·•|,:]+/).find((t) => /^[a-z0-9._]{3,30}$/.test(t) && /[a-z]/.test(t) && !NOT_ACCOUNT_.test(t) && t !== campaign.official_ig) || null;
    if (account) break;
  }
  const checks = [];
  if (campaign.official_ig) checks.push({ label: `@${campaign.official_ig}`, found: all.split(/[^a-z0-9._]+/).includes(campaign.official_ig) });
  if (campaign.hashtag) checks.push({ label: `#${campaign.hashtag}`, found: all.replace(/[ \t]/g, '').includes(`#${plain_(campaign.hashtag)}`) });
  const met = !checks.length || (campaign.share_rule === 'all' ? checks.every((c) => c.found) : checks.some((c) => c.found));
  return { account, ownStory, checks, met };
}
