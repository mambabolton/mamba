// 即時掃描：鏡頭對準粉絲的限動，連續讀到相同帳號就自動查詢。只在能開鏡頭的網站使用。
const camera = $('camera');
const video = $('video');
let reader = null; // 辨識程式，第一次使用時載入
let session = 0; // 每次開關鏡頭加一，舊的迴圈看到數字不同就停止
const tell = (text) => { $('camera-text').textContent = text; };

function campaignRules() {
  const need = (mark) => info.share.need.find((n) => n.startsWith(mark))?.slice(1) ?? null;
  return { official_ig: need('@'), hashtag: need('#'), share_rule: info.share.rule };
}

function stopCamera() {
  session += 1;
  for (const track of video.srcObject?.getTracks() ?? []) track.stop();
  video.srcObject = null;
  camera.hidden = true;
}

const CAMERA_ERRORS = {
  NotAllowedError: '沒有鏡頭權限。請在瀏覽器設定允許這個網站使用相機，再重新整理。',
  NotFoundError: '這台裝置找不到鏡頭。',
  NotReadableError: '鏡頭正被其他 App 使用，請先關閉。',
};
async function openCamera() {
  const mine = ++session;
  camera.hidden = false;
  $('camera-tags').replaceChildren();
  tell('正在打開鏡頭');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (mine !== session) { for (const t of stream.getTracks()) t.stop(); return; }
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    if (mine !== session) return;
    stopCamera();
    return show(verdict('plain', '鏡頭打不開', CAMERA_ERRORS[e.name] ?? '請用 Safari 或 Chrome 打開這一頁，或改用拍照。'), button('返回', back));
  }
  try {
    reader ??= loadReader((p) => { if (!camera.hidden) tell(`第一次使用，正在下載辨識程式 ${Math.round(p * 100)}%`); });
    await reader;
  } catch {
    reader = null;
    if (mine !== session) return;
    stopCamera();
    return show(verdict('plain', '辨識程式沒有下載完成', '請確認網路後再試一次，或改用拍照。'), button('返回', back));
  }
  if (mine === session) scan(await reader, mine);
}

/** 把鏡頭現在的畫面留成一張圖，長邊最多 1920。 */
function grab() {
  const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = el('canvas', { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) });
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const AGREE = 2; // 連續讀到相同帳號幾次才採用
const EXTRA = 3; // 帳號確定後，若還沒看到標註、標籤，或時間黏進帳號，最多再等幾次
async function scan(read, mine) {
  const rules = campaignRules();
  let last = null; // 目前的帳號：讀到幾次、看過哪些標註
  let misses = 0;
  tell(hintText());
  while (mine === session) {
    if (document.hidden || !video.videoWidth) { await new Promise((ok) => setTimeout(ok, 300)); continue; }
    const frame = grab();
    let lines;
    try { lines = await read.read(frame); } catch (e) { console.error(e); if (++misses > 3) { stopCamera(); reader = null; return show(verdict('plain', '即時辨識停止了', '請再試一次，或改用拍照。'), button('返回', back)); } continue; }
    if (mine !== session) return;
    const seen = readScreen_(lines.map((l) => l.text).join('\n'), rules);
    if (seen.ownStory) { last = null; tell('這是粉絲自己的畫面，沒有帳號。請打開粉絲的個人檔案再掃描。'); continue; }
    if (!seen.account) { last = null; $('camera-tags').replaceChildren(); tell(hintText()); await new Promise((ok) => setTimeout(ok, 60)); continue; }
    // 沒有發布時間的畫面可能是海報或貼文，要多確認一次
    if (last?.account === seen.account) last.count += 1; else last = { ...seen, count: 1, frame };
    last.timed ||= seen.timed;
    last.checks = last.checks.map((c, i) => ({ ...c, found: c.found || seen.checks[i].found }));
    last.met = !last.checks.length || (rules.share_rule === 'all' ? last.checks.every((c) => c.found) : last.checks.some((c) => c.found));
    if (seen.met || !last.met) last.frame = frame; // 留下看得到標註的那一張
    const enough = last.timed || shareSeen ? AGREE : AGREE + 1;
    tell(`讀到 ${last.account}，請拿穩`);
    $('camera-tags').replaceChildren(...(shareSeen ? [] : last.checks.map((c) => el('span', { class: `chip${c.found ? ' yes' : ''}` }, icon(c.found ? 'check_circle' : 'help'), c.label))));
    if (last.count < enough || (((!last.met && !shareSeen) || last.glued) && last.count < enough + EXTRA)) continue;
    return found(last);
  }
}
const hintText = () => (shareSeen ? '對準粉絲的個人檔案，讓最上方的帳號入鏡' : '讓粉絲手機的整個限動畫面入鏡');

async function found(seen) {
  navigator.vibrate?.(60);
  const url = toCanvas(seen.frame).toDataURL('image/jpeg', 0.85);
  stopCamera();
  photos.push(url.slice(url.indexOf(',') + 1));
  const crop = photoView(url);
  show(el('h2', { textContent: '正在查詢' }), el('p', { class: 'handle', textContent: `@${seen.account}` }), crop);
  const res = await api('check', { platform: 'ig', account: seen.account });
  present({ ...res, account_input: seen.account, handle: res.handle ?? `@${seen.account}` }, { crop, seen: { ...seen, read: true } });
}

$('live').hidden = false;
$('live').addEventListener('click', openCamera);
$('shoot').classList.replace('primary', 'tonal');
$('shoot').classList.remove('big');
$('camera-close').addEventListener('click', stopCamera);
document.addEventListener('visibilitychange', () => { if (document.hidden && !camera.hidden) stopCamera(); }); // 切到別的 App 時手機會停掉鏡頭
