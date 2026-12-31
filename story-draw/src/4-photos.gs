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
