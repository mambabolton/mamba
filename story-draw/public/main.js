const $ = (id) => document.getElementById(id);
const sheet = $('sheet');
let code = sessionStorage.getItem('code') ?? '';
let info = null;
let stream = null;
let busy = false;
let shareSeen = false; // 粉絲已出示限動，第二張只補拍帳號時沿用

const MESSAGES = {
  bad_code: '代碼不正確或已停用。',
  network: '連線中斷，請勿放行。恢復連線後再試一次。',
  recognize_failed: '辨識服務暫時沒有回應，請再拍一次。',
  out_of_stock: '這個禮品已經發完，請選擇其他禮品。',
  already_redeemed: '這個禮品剛才已經換過了。',
  entry_closed: '這個帳號的兌換已經結束。',
  unknown_gift: '這個禮品今天不能兌換。',
  undo_first: '請先復原已兌換的禮品，再作廢登記。',
  campaign_not_open: '現在不在活動時間內。',
  platform_mismatch: '網址和選擇的平台不一致。',
  opaque_share_link: '這種分享連結看不出帳號，請輸入個人檔案網址上的帳號。',
  not_an_account: '看起來不是帳號，請確認後再輸入。',
  platform_closed: '這場活動沒有開放這個平台。',
  official_account: '這是藝人或主辦帳號，不是粉絲的帳號。',
};
const say = (key) => MESSAGES[key] ?? '發生問題，請再試一次。';

async function api(path, { body, type = 'application/json' } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${code}`, ...(body === undefined ? {} : { 'content-type': type }) },
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    return { error: 'network' };
  }
  const data = await res.json().catch(() => ({ error: 'unknown' }));
  if (res.status === 401) logout(say('bad_code'));
  return data;
}

/** 建立元素；文字一律用 textContent，照片上的內容不會被當成 HTML。 */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else node[k] = v;
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}
const verdict = (tone, title, text) => el('div', { class: `verdict ${tone}`, role: 'status' }, el('h2', { textContent: title }), text && el('p', { textContent: text }));
const button = (textContent, onclick, cls = 'primary') => el('button', { type: 'button', class: cls, textContent, onclick });
function show(...nodes) {
  sheet.replaceChildren(el('div', { class: 'body' }, ...nodes));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const next = () => { shareSeen = false; back(); };
function back() { sheet.close(); hint(); refresh(); }
function hint() { $('hint').textContent = shareSeen ? '限動已看過，現在拍粉絲的個人檔案頁' : '把粉絲的整個手機畫面放進框內'; }
sheet.addEventListener('cancel', (e) => e.preventDefault()); // 避免誤觸返回而漏掉登記

const time = (iso) => new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

async function refresh() {
  const data = await api('/api/me');
  if (data.error) return data;
  info = data;
  $('campaign').textContent = data.campaign;
  $('counter').textContent = `${data.day ?? '今天沒有開放'}｜${data.counter}`;
  $('stats').textContent = `今日登記 ${data.stats.today}\n擋下重複 ${data.stats.blocked}`;
  return data;
}

// 其他工作人員兌換後，人數與庫存每 15 秒更新一次。
setInterval(() => { if (code && !document.hidden && !$('scan').hidden && !sheet.open) refresh(); }, 15_000);

async function startCamera() {
  if (stream?.active) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1440 } } });
    $('video').srcObject = stream;
    await $('video').play();
  } catch {
    $('hint').textContent = '無法開啟鏡頭。請允許使用相機，或按「選照片」拍照。';
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('scan').hidden) startCamera(); });

function logout(message = '') {
  sessionStorage.removeItem('code');
  code = '';
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  if (sheet.open) sheet.close();
  $('scan').hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = message;
}

async function enter() {
  const data = await refresh();
  if (data.error) { if (data.error !== 'bad_code') $('login-error').textContent = say(data.error); return; }
  sessionStorage.setItem('code', code);
  $('login').hidden = true;
  $('scan').hidden = false;
  hint();
  startCamera();
}
$('login-form').addEventListener('submit', (e) => { e.preventDefault(); code = $('code').value.trim().toUpperCase(); $('login-error').textContent = ''; enter(); });

/** 把來源裁切後縮到長邊 1568，手機畫面上的小字仍清楚，上傳也快。 */
function toCanvas(source, sx, sy, sw, sh) {
  const scale = Math.min(1, 1568 / Math.max(sw, sh));
  const canvas = el('canvas', { width: Math.round(sw * scale), height: Math.round(sh * scale) });
  canvas.getContext('2d').drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function captureFrame() {
  const video = $('video');
  if (!video.videoWidth) return null;
  const v = video.getBoundingClientRect();
  const f = $('frame').getBoundingClientRect();
  const scale = Math.max(v.width / video.videoWidth, v.height / video.videoHeight);
  const pad = 14; // 稍微拍大一點，手機放歪也不會切到帳號
  const left = (video.videoWidth - v.width / scale) / 2 + (f.left - v.left - pad) / scale;
  const top = (video.videoHeight - v.height / scale) / 2 + (f.top - v.top - pad) / scale;
  const sx = Math.max(0, left);
  const sy = Math.max(0, top);
  return toCanvas(video, sx, sy, Math.min(video.videoWidth - sx, (f.width + pad * 2) / scale), Math.min(video.videoHeight - sy, (f.height + pad * 2) / scale));
}
$('shoot').addEventListener('click', () => { const c = captureFrame(); c ? read(c) : startCamera(); });
$('file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    read(toCanvas(bitmap, 0, 0, bitmap.width, bitmap.height));
  } catch { show(verdict('plain', '無法讀取這張照片'), button('返回', back)); }
});

async function read(canvas) {
  if (busy) return;
  busy = true;
  show(verdict('plain', '辨識中', '請保持粉絲的手機畫面開著'));
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
  const result = await api('/api/recognize', { body: blob, type: 'image/jpeg' });
  busy = false;
  if (!code) return;
  const crop = el('canvas', { class: 'crop', width: canvas.width, height: Math.round(canvas.height * 0.22) });
  crop.getContext('2d').drawImage(canvas, 0, 0);
  crop.setAttribute('role', 'img');
  crop.setAttribute('aria-label', '剛拍的畫面上方');
  present(result, { crop, method: 'photo' });
}

function present(r, ctx) {
  const { crop } = ctx;
  if (r.error) return show(verdict('plain', '還不能確認', say(r.error)), button('返回', back));
  const isShare = r.share && ['ig_story', 'ig_post'].includes(r.share.screen);
  if (r.state === 'own_story') {
    return show(verdict('wait', '這個畫面沒有帳號', '粉絲看自己的限動時，上方只會顯示「你的限時動態」。'), crop,
      el('p', { class: 'note', textContent: '先確認限動內容正確，再請粉絲打開自己的個人檔案，拍一張有帳號的畫面。' }),
      button('限動正確，接著拍個人檔案', () => { shareSeen = true; back(); }), button('限動不符合', next, 'quiet'));
  }
  if (r.state === 'facebook_manual') return manualForm('fb');
  if (r.state === 'unreadable' || !r.state) {
    return show(verdict('plain', '讀不到帳號', say(r.reason) === say() ? '請避開反光，讓畫面上方清楚後再拍一次。' : say(r.reason)), crop, button('再拍一次', back), button('手動輸入', () => manualForm('ig'), 'quiet'));
  }
  if (r.state === 'campaign_not_open') return show(verdict('plain', '現在不能登記', say(r.state)), button('返回', next));
  if (['official_account', 'platform_closed'].includes(r.state)) return show(verdict('plain', '不是粉絲的帳號', say(r.state)), crop, button('再拍一次', back));
  if (r.state === 'already_drawn') {
    return show(verdict('stop', '已經領過', `${r.entry.day}，${time(r.entry.registered_at)}，${r.entry.counter}`), el('p', { class: 'handle', textContent: r.handle }), crop,
      ...redeemedList(r.entry), button('下一位', next), button('帳號認錯了，手動更正', () => manualForm(r.platform, r.handle), 'quiet'), ...adminTools(r.entry));
  }
  if (r.state === 'registered') {
    const some = r.entry.redeemed.length > 0;
    return show(verdict('wait', some ? '還有禮品可換' : '已登記，還沒領', `${r.entry.day}，${time(r.entry.registered_at)}，${r.entry.counter}。${some ? '' : '確認他還沒領過，再繼續。'}`), el('p', { class: 'handle', textContent: r.handle }), crop,
      button('查看禮品', () => coupon(r.entry)), button('返回', next, 'quiet'));
  }

  const similar = r.state === 'similar';
  const share = el('input', { type: 'checkbox', checked: shareSeen });
  const same = el('input', { type: 'checkbox' });
  const requestId = crypto.randomUUID();
  const message = el('p', { class: 'error', role: 'alert' });
  const submit = button('確認登記，選擇禮品', async () => {
    submit.disabled = true;
    const res = await api('/api/entries', { body: { platform: r.platform, account: r.account_input ?? r.account, method: ctx.method, request_id: requestId, share_checked: share.checked, similar_checked: same.checked } });
    if (res.entry && !res.error) return coupon(res.entry);
    if (res.state) return present({ ...res, error: undefined }, ctx);
    message.textContent = say(res.error);
    submit.disabled = false; // 用同一個 request_id 重送，不會重複登記
  });
  const update = () => { submit.disabled = !share.checked || (similar && !same.checked); };
  share.addEventListener('change', update);
  same.addEventListener('change', update);
  update();
  show(
    similar ? verdict('wait', '有很像的帳號領過', '逐字比對，可能是同一個人。') : verdict('go', '可以領', '先核對帳號，再登記。'),
    el('p', { class: 'handle', textContent: r.handle }), crop,
    r.confident === false && el('p', { class: 'warn', textContent: '有字元不夠清楚，請逐字比對 l、1、0、o、句點和底線。' }),
    ...(r.similar ?? []).map((s) => el('p', { class: 'note' }, '領過的是 ', el('b', { textContent: s.display_handle }), `（${time(s.registered_at)}，${s.counter}）`)),
    isShare && r.share.mentionsOfficial === false && el('p', { class: 'warn', textContent: `沒有看到標註 @${info.official}，請再確認內容。` }),
    similar && el('label', { class: 'check' }, same, '我比對過，是不同的帳號'),
    el('label', { class: 'check' }, share, isShare && r.share.posted ? `限動或貼文正確（發布時間：${r.share.posted}）` : '已確認限動或貼文正確'),
    message, submit,
    button('帳號不對，手動更正', () => manualForm(r.platform, r.handle), 'quiet'), button('重拍', back, 'quiet'),
  );
}

function manualForm(platform, value = '') {
  const select = el('select', { id: 'm-platform' }, el('option', { value: 'ig', textContent: 'Instagram' }), info.allowFb && el('option', { value: 'fb', textContent: 'Facebook' }));
  select.value = platform;
  const input = el('input', { id: 'm-account', value: value.replace(/^@/, ''), autocapitalize: 'none', autocomplete: 'off', spellcheck: false, required: true });
  const note = el('p', { class: 'note' });
  const describe = () => { note.textContent = select.value === 'fb' ? '請粉絲打開自己的 FB 個人檔案，輸入網址上的帳號或數字，不要輸入顯示名稱。' : '照粉絲畫面上的帳號逐字輸入。'; };
  select.addEventListener('change', describe);
  describe();
  const message = el('p', { class: 'error', role: 'alert' });
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    const res = await api('/api/check', { body: { platform: select.value, account: input.value } });
    if (res.error || ['unreadable', 'platform_closed', 'official_account'].includes(res.state)) { message.textContent = say(res.error ?? res.reason ?? res.state); return; }
    present({ ...res, account_input: input.value }, { method: 'manual', crop: null });
  } }, el('label', { htmlFor: 'm-platform', textContent: '平台' }), select, el('label', { htmlFor: 'm-account', textContent: '帳號或個人檔案網址' }), input, note, message, el('button', { class: 'primary', textContent: '查詢' }));
  show(el('h2', { textContent: '手動核對' }), form, button('返回', back, 'quiet'));
}
$('manual').addEventListener('click', () => manualForm(info.allowFb ? 'fb' : 'ig'));

const redeemedList = (entry) => entry.redeemed.map((g) => el('p', { class: 'used' }, el('b', { textContent: g.name }), `已兌換，${time(g.redeemed_at)}，${g.counter}`));

/** 兌換券：點禮品、再按一次確認，就標記為已兌換。 */
async function coupon(entry, notice = '') {
  await refresh(); // 先取得最新庫存
  const used = new Set(entry.redeemed.map((g) => g.gift_id));
  const left = info.maxGifts - entry.redeemed.length;
  if (entry.status === 'completed') {
    return show(verdict('go', '兌換完成', entry.redeemed.length ? '' : '沒有兌換禮品'), el('p', { class: 'handle', textContent: entry.display_handle }), ...redeemedList(entry), button('下一位', next), ...adminTools(entry));
  }
  const message = el('p', { class: 'error', role: 'alert', textContent: notice });
  const tiles = info.gifts.filter((g) => !used.has(g.id)).map((g) => {
    const requestId = crypto.randomUUID();
    const tile = el('button', { type: 'button', class: 'gift', disabled: g.remaining < 1 }, el('b', { textContent: g.name }), el('span', { textContent: g.remaining < 1 ? '已發完' : `剩 ${g.remaining}` }));
    tile.addEventListener('click', async () => {
      if (!tile.classList.contains('armed')) {
        for (const t of tiles) if (t.classList.contains('armed')) disarm(t);
        tile.classList.add('armed');
        tile.lastChild.textContent = '再按一次，標記為已兌換';
        return;
      }
      for (const t of tiles) t.disabled = true;
      const res = await api(`/api/entries/${entry.id}/redeem`, { body: { gift_id: g.id, request_id: requestId } });
      if (res.entry) return coupon(res.entry, res.error ? say(res.error) : '');
      message.textContent = say(res.error); // 同一個 request_id 可安全重送
      tiles.forEach((t, i) => { t.disabled = info.gifts.filter((x) => !used.has(x.id))[i].remaining < 1; });
    });
    tile.dataset.left = g.remaining;
    return tile;
  });
  const disarm = (t) => { t.classList.remove('armed'); t.lastChild.textContent = `剩 ${t.dataset.left}`; };
  const finish = button(entry.redeemed.length ? '不再兌換，結束' : '未中獎／不兌換', async () => {
    finish.disabled = true;
    const res = await api(`/api/entries/${entry.id}/complete`, { body: {} });
    if (res.entry) return coupon(res.entry);
    message.textContent = say(res.error);
    finish.disabled = false;
  }, 'quiet');
  show(verdict('go', '點選要兌換的禮品', info.maxGifts > 1 ? `還可以換 ${left} 種` : ''), el('p', { class: 'handle', textContent: entry.display_handle }), message,
    ...redeemedList(entry), tiles.length ? el('div', { class: 'gifts' }, ...tiles) : el('p', { class: 'note', textContent: '今天沒有其他可以兌換的禮品。' }),
    entry.redeemed.length > 0 && button('先到這裡，之後再換', next), finish, ...adminTools(entry));
}

/** 現場主管才有的更正功能。 */
function adminTools(entry) {
  if (info.role !== 'admin') return [];
  const message = el('p', { class: 'error', role: 'alert' });
  const undo = entry.redeemed.map((g) => button(`復原「${g.name}」`, async () => {
    const res = await api(`/api/redemptions/${g.id}/undo`, { body: {} });
    res.entry ? coupon(res.entry) : (message.textContent = say(res.error));
  }, 'quiet'));
  const reason = el('input', { id: 'void-reason', maxLength: 200, required: true });
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    const res = await api(`/api/entries/${entry.id}/void`, { body: { reason: reason.value } });
    res.ok ? show(verdict('plain', '已作廢', '這個帳號可以重新登記。'), button('返回', next)) : (message.textContent = say(res.error));
  } }, el('label', { htmlFor: 'void-reason', textContent: '作廢原因（不要寫帳號）' }), reason, el('button', { class: 'quiet', textContent: '作廢這筆登記' }));
  return [el('details', {}, el('summary', { textContent: '主管更正' }), el('div', { class: 'tools' }, message, ...undo, !undo.length && form))];
}

if (code) enter();
