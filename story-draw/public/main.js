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
  prize_out_of_stock: '這個獎項已經發完，請選擇其他獎項。',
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
  $('counter').textContent = data.counter;
  $('stats').textContent = `已抽 ${data.stats.completed}\n擋下重複 ${data.stats.blocked}`;
  return data;
}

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
  if (['official_account', 'platform_closed'].includes(r.state)) return show(verdict('plain', '不是粉絲的帳號', say(r.state)), crop, button('再拍一次', back));
  if (r.state === 'already_drawn') {
    return show(verdict('stop', '已經抽過', `${time(r.entry.registered_at)}，${r.entry.counter}${r.entry.prize ? `，${r.entry.prize}` : ''}`), el('p', { class: 'handle', textContent: r.handle }), crop,
      button('下一位', next), button('帳號認錯了，手動更正', () => manualForm(r.platform, r.handle), 'quiet'));
  }
  if (r.state === 'registered') {
    return show(verdict('wait', '已登記，還沒抽', `${time(r.entry.registered_at)}，${r.entry.counter}。確認他還沒抽過，再繼續。`), el('p', { class: 'handle', textContent: r.handle }), crop,
      button('繼續抽獎', () => prizeForm(r.entry)), button('返回', next, 'quiet'));
  }

  const similar = r.state === 'similar';
  const share = el('input', { type: 'checkbox', checked: shareSeen });
  const same = el('input', { type: 'checkbox' });
  const requestId = crypto.randomUUID();
  const message = el('p', { class: 'error', role: 'alert' });
  const submit = button('確認登記，讓粉絲抽獎', async () => {
    submit.disabled = true;
    const res = await api('/api/entries', { body: { platform: r.platform, account: r.account_input ?? r.account, method: ctx.method, request_id: requestId, share_checked: share.checked, similar_checked: same.checked } });
    if (res.entry && !res.error) return prizeForm(res.entry);
    if (res.state) return present({ ...res, error: undefined }, ctx);
    message.textContent = say(res.error);
    submit.disabled = false; // 用同一個 request_id 重送，不會重複登記
  });
  const update = () => { submit.disabled = !share.checked || (similar && !same.checked); };
  share.addEventListener('change', update);
  same.addEventListener('change', update);
  update();
  show(
    similar ? verdict('wait', '有很像的帳號抽過', '逐字比對，可能是同一個人。') : verdict('go', '可以抽', '先核對帳號，再登記。'),
    el('p', { class: 'handle', textContent: r.handle }), crop,
    r.confident === false && el('p', { class: 'warn', textContent: '有字元不夠清楚，請逐字比對 l、1、0、o、句點和底線。' }),
    ...(r.similar ?? []).map((s) => el('p', { class: 'note' }, '抽過的是 ', el('b', { textContent: s.display_handle }), `（${time(s.registered_at)}，${s.counter}）`)),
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

function prizeForm(entry) {
  const message = el('p', { class: 'error', role: 'alert' });
  const finish = async (prizeId, target) => {
    target.disabled = true;
    const res = await api(`/api/entries/${entry.id}/complete`, { body: { prize_id: prizeId } });
    if (res.entry?.status === 'completed') return show(verdict('go', '完成', res.entry.prize ?? '未中獎'), el('p', { class: 'handle', textContent: entry.display_handle }), button('下一位', next));
    message.textContent = say(res.error);
    target.disabled = false;
  };
  show(verdict('go', '已登記，請抽獎', '抽完後選擇結果。'), el('p', { class: 'handle', textContent: entry.display_handle }), message,
    ...info.prizes.map((p) => { const b = button(`${p.name}（剩 ${p.remaining}）`, () => finish(p.id, b)); b.disabled = p.remaining < 1; return b; }),
    (() => { const b = button('未中獎', () => finish(null, b), 'quiet'); return b; })());
}

if (code) enter();
