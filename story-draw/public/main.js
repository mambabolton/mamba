const $ = (id) => document.getElementById(id);
const sheet = $('sheet');
let campaign = memory.get('today'); // 這支手機選的活動
let info = null;
let photos = []; // 這位粉絲的照片，登記成功後存進雲端硬碟
let onRefresh = null; // 選禮品的畫面開著時，用來更新剩餘份數
const LOW = 5; // 剩 5 份以下提醒，剩 2 份以下加強提醒
const VERY_LOW = 2;
let shareSeen = false; // 粉絲已出示限動，第二張只補拍帳號時沿用

const MESSAGES = {
  bad_campaign: '這場活動已經結束。',
  network: '連線中斷，請勿放行。恢復連線後再試一次。',
  busy: '同時有人在操作，請再按一次。',
  already_redeemed: '這個禮品剛才已經換過了。',
  entry_closed: '這個帳號的兌換已經結束。',
  unknown_gift: '這個禮品今天不能兌換。',
  sold_out: '這個禮品剛剛換完了，請選擇其他禮品。',
  undo_first: '請先復原已兌換的禮品，再作廢登記。',
  campaign_not_open: '今天不是活動日。',
  platform_mismatch: '網址和選擇的平台不一致。',
  opaque_share_link: '這種分享連結看不出帳號，請輸入個人檔案網址上的帳號。',
  not_an_account: '看起來不是帳號，請確認後再輸入。',
  platform_closed: '這場活動沒有開放這個平台。',
  official_account: '這是藝人或主辦帳號，不是粉絲的帳號。',
};
const say = (key) => MESSAGES[key] ?? '發生問題，請再試一次。';

async function api(route, body = {}) {
  const data = await server({ ...body, route, campaign_id: campaign });
  if (data.error === 'bad_campaign') { if (sheet.open) sheet.close(); start(); }
  if (data.me) apply(data.me);
  return data;
}

const MARK = { go: 'check_circle', stop: 'block', wait: 'error', plain: 'help' };
const verdict = (tone, title, text) => el('div', { class: `verdict ${tone}`, role: 'status' }, icon(MARK[tone]), el('div', {}, el('h2', { textContent: title }), text && el('p', { textContent: text })));
const STYLE = { quiet: 'text', tonal: 'tonal' };
const button = (textContent, onclick, cls) => el('button', { type: 'button', class: STYLE[cls] ?? 'primary', textContent, onclick });
function show(...nodes) {
  onRefresh = null;
  sheet.replaceChildren(el('div', { class: 'body' }, ...nodes));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const next = () => { shareSeen = false; photos = []; back(); };
function back() { onRefresh = null; sheet.close(); hint(); }
function hint() { const act = $('live').hidden ? '拍' : '掃描'; $('hint').textContent = shareSeen ? `限動已看過，現在${act}粉絲的個人檔案頁` : `${act}${act === '拍' ? '下' : ''}粉絲手機的整個限動畫面`; }
sheet.addEventListener('cancel', (e) => e.preventDefault()); // 避免誤觸返回而漏掉登記

const clock = (at) => at.slice(11, 16); // 伺服器傳來的已經是台灣時間
const time = (at) => `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))} ${clock(at)}`;

function apply(data) {
  info = data;
  $('campaign').textContent = data.campaign;
  $('day').textContent = data.day ? dayText(data.day) : '今天不是活動日';
  $('stats').textContent = `今日登記 ${data.stats.today}\n今日兌換 ${data.stats.redeemed}`;
  const low = data.gifts.filter((g) => g.remaining !== null && g.remaining <= LOW);
  $('low').hidden = !low.length;
  $('low').textContent = low.map((g) => `${g.name}${g.remaining ? `剩 ${g.remaining} 份` : '已換完'}`).join('，');
  onRefresh?.();
}

// 其他工作人員兌換後，人數與剩餘份數每 20 秒更新一次，選禮品的畫面開著時也會更新。
setInterval(async () => {
  if (document.hidden || $('scan').hidden) return;
  await api('me');
  if (!info.day && !sheet.open && !$('scan').hidden) start(); // 過了午夜，活動已結束
}, 20_000);

function view(id) { for (const x of ['start', 'scan', 'admin']) $(x).hidden = x !== id; }

/** 讀取今天的活動：只有一場就直接進入，有好幾場時讓人選，選過會記得。 */
async function start() {
  view('start');
  $('start-text').textContent = '正在讀取今天的活動';
  $('choices').replaceChildren();
  const data = await server({ route: 'start' });
  if ($('start').hidden) return; // 讀取時已經打開控制後台
  const list = data.campaigns ?? [];
  $('switch').hidden = list.length < 2;
  const chosen = list.length === 1 ? list[0] : list.find((c) => c.id === campaign);
  if (chosen) return enter(chosen.id);
  $('start-text').textContent = data.error === 'no_key' ? '請用負責人給的完整網址打開這一頁。' : data.error ? '連線中斷，請再試一次。' : list.length ? '選擇現在的活動' : '今天沒有活動。請到控制後台建立活動，並加入今天的日期。';
  $('choices').replaceChildren(...(list.length ? list.map((c) => button(c.name, () => enter(c.id), 'tonal')) : [button('重新讀取', start)]));
}
async function enter(id) {
  campaign = id;
  $('start-text').textContent = '正在打開活動';
  $('choices').replaceChildren();
  const data = await api('me');
  if ($('start').hidden || data.error === 'bad_campaign') return;
  if (data.error) { $('start-text').textContent = '連線中斷，請再試一次。'; $('choices').replaceChildren(button('重新讀取', start)); return; }
  memory.set('today', id);
  hint();
  view('scan');
}
$('switch').addEventListener('click', () => { campaign = ''; start(); });
for (const b of document.querySelectorAll('.open-admin')) b.addEventListener('click', () => { view('admin'); openAdmin(); });
onLeaveAdmin = start;

/** 縮到長邊 1568，手機畫面上的小字仍清楚，上傳也快。 */
function toCanvas(bitmap) {
  const scale = Math.min(1, 1568 / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}
$('file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const url = toCanvas(await createImageBitmap(file, { imageOrientation: 'from-image' })).toDataURL('image/jpeg', 0.85);
    photos.push(url.slice(url.indexOf(',') + 1));
    identify('ig', '', photoView(url));
  } catch { show(verdict('plain', '無法讀取這張照片'), button('返回', back)); }
});
const retake = () => { photos.pop(); back(); };
/** 照片，點一下放大核對。 */
function photoView(url) {
  const img = el('img', { src: url, alt: '剛拍的畫面' });
  return el('button', { type: 'button', class: 'photo', title: '點一下放大或縮小', onclick: (e) => e.currentTarget.classList.toggle('big') }, img);
}

/** 登記後在背景上傳照片，不讓粉絲等。 */
let uploading = 0;
async function upload(entryId, list) {
  const status = $('upload');
  const from = campaign; // 上傳途中換了活動也不受影響
  let failed = 0;
  uploading += list.length;
  if (list.length) { status.hidden = false; status.textContent = '照片上傳中，請先不要關閉網頁'; }
  for (const photo of list) {
    let res = { error: 'busy' };
    // 連線中斷時照片可能已經存好，所以只在伺服器忙線時重送，避免重複。
    for (let i = 0; i < 3 && res.error === 'busy'; i++) res = await server({ route: 'photo', campaign_id: from, id: entryId, photo });
    if (res.error) failed += 1;
  }
  uploading -= list.length;
  if (failed) { status.hidden = false; status.textContent = `有 ${failed} 張照片沒有存到雲端硬碟，登記仍然有效。`; } else if (!uploading) status.hidden = true;
}

function present(r, ctx) {
  const { crop } = ctx;
  const edit = () => identify(r.platform, r.handle, crop, ctx.seen);
  if (r.error) return show(verdict('plain', '還不能確認', say(r.error)), button('返回', back));
  if (r.state === 'campaign_not_open') return show(verdict('plain', '現在不能登記', say(r.state)), button('返回', next));
  if (['official_account', 'platform_closed'].includes(r.state)) return show(verdict('plain', '不是粉絲的帳號', say(r.state)), crop, button('更正帳號', () => identify('ig', '', crop, ctx.seen)), button('返回', next, 'quiet'));
  if (r.state === 'already_drawn') {
    return show(verdict('stop', '已經領過', `${dayText(r.entry.day)}登記，${clock(r.entry.registered_at)}`), el('p', { class: 'handle', textContent: r.handle }), crop,
      ...redeemedList(r.entry), button('下一位', next), button('帳號打錯了，更正', edit, 'quiet'), corrections(r.entry));
  }
  if (r.state === 'registered') {
    const some = r.entry.redeemed.length > 0;
    return show(verdict('wait', some ? '還有禮品可換' : '已登記，還沒領', `${dayText(r.entry.day)}登記，${clock(r.entry.registered_at)}。${some ? '' : '確認他還沒領過，再繼續。'}`), el('p', { class: 'handle', textContent: r.handle }), crop,
      button('查看禮品', () => coupon(r.entry)), button('返回', next, 'quiet'));
  }

  const similar = r.state === 'similar';
  const seen = ctx.seen?.read && !ctx.seen.ownStory && !shareSeen ? ctx.seen : null; // 補拍個人檔案時，畫面上本來就沒有標註
  const need = info.share.need;
  const joiner = info.share.rule === 'all' ? '和' : '或';
  const share = el('input', { type: 'checkbox', checked: shareSeen });
  const same = el('input', { type: 'checkbox' });
  const requestId = crypto.randomUUID();
  const message = el('p', { class: 'error', role: 'alert' });
  const submit = button('確認登記，選擇禮品', async () => {
    submit.disabled = true;
    const res = await api('register', { platform: r.platform, account: r.account_input ?? r.account, method: photos.length ? 'photo' : 'manual', request_id: requestId, share_checked: share.checked, similar_checked: same.checked });
    if (res.entry && !res.error) { upload(res.entry.id, photos.splice(0)); return coupon(res.entry); }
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
    ...(r.similar ?? []).map((s) => el('p', { class: 'note' }, '領過的是 ', el('b', { textContent: s.display_handle }), `（${time(s.registered_at)}）`)),
    seen && seen.checks.length > 0 && el('div', { class: 'need' }, seen.checks.map((c) => el('span', { class: `chip${c.found ? ' yes' : ''}` }, icon(c.found ? 'check_circle' : 'help'), `${c.label} ${c.found ? '有' : '沒看到'}`))),
    seen && !seen.met && el('p', { class: 'warn', textContent: `這場活動要有 ${need.join(joiner)}。照片上沒讀到，請再看一次粉絲的畫面。` }),
    ctx.seen?.glued && ctx.seen.account === r.account && el('p', { class: 'warn', textContent: '帳號最後的數字可能是限動時間（例如「1 小時」的 1），請和照片核對。' }),
    similar && el('label', { class: 'check' }, same, el('span', { textContent: '我比對過，是不同的帳號' })),
    el('label', { class: 'check' }, share, el('span', { textContent: `已確認分享內容正確${need.length ? `，有 ${need.join(` ${joiner} `)}` : ''}` })),
    message, submit,
    button('帳號不對，更正', edit, 'quiet'), button('取消', next, 'quiet'),
  );
}

/** 輸入帳號。有照片時同時請 Google 讀字，讀到就先填好，由工作人員核對。 */
function identify(platform, value = '', crop = null, seen = null) {
  const select = el('select', { id: 'm-platform' }, el('option', { value: 'ig', textContent: 'Instagram' }), info.allowFb && el('option', { value: 'fb', textContent: 'Facebook' }));
  select.value = platform;
  const input = el('input', { id: 'm-account', value: value.replace(/^@/, ''), autocapitalize: 'none', autocomplete: 'off', spellcheck: false, required: true });
  const note = el('p', { class: 'note' });
  const describe = () => { note.textContent = select.value === 'fb' ? '請粉絲打開自己的 FB 個人檔案，輸入網址上的帳號或數字，不要輸入顯示名稱。' : '照粉絲畫面上的帳號逐字輸入。'; };
  select.addEventListener('change', describe);
  describe();
  const reading = el('p', { class: 'reading', role: 'status', hidden: true });
  const message = el('p', { class: 'error', role: 'alert' });
  const submit = el('button', { class: 'primary', textContent: '查詢' });
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    message.textContent = '';
    const res = await api('check', { platform: select.value, account: input.value });
    submit.disabled = false;
    if (!form.isConnected) return;
    if (res.error || ['unreadable', 'platform_closed', 'official_account'].includes(res.state)) { message.textContent = say(res.error ?? res.reason ?? res.state); return; }
    present({ ...res, account_input: input.value }, { crop, seen });
  } }, el('label', { class: 'field' }, '平台', select), el('label', { class: 'field' }, '帳號或個人檔案網址', input), note, message, submit);
  show(el('h2', { textContent: crop ? '核對帳號' : '輸入帳號' }), crop, reading, form,
    crop && !shareSeen && button('畫面沒有帳號，再拍個人檔案', () => { shareSeen = true; back(); }, 'quiet'),
    crop ? button('重拍', retake, 'quiet') : button('返回', next, 'quiet'));
  if (!crop || value || seen) return;
  reading.hidden = false;
  reading.textContent = '正在讀取照片上的帳號，也可以直接輸入';
  api('ocr', { photo: photos.at(-1) }).then((r) => {
    if (!form.isConnected) return;
    seen = r;
    reading.textContent = !r.read ? '文字辨識暫時不能用，請照著照片輸入帳號。' : r.ownStory ? '這個畫面只有「你的限時動態」，沒有帳號。請再拍粉絲的個人檔案。' : r.account && r.glued ? '已填入讀到的帳號，但最後的數字可能是限動時間（例如「1 小時」的 1）。請和照片逐字核對。' : r.account ? '已填入讀到的帳號，請和照片逐字核對，留意 l、1、0、o、句點和底線。點照片可以放大。' : '照片上讀不到帳號，請直接輸入。';
    if (r.account && !input.value && select.value === 'ig') input.value = r.account;
  });
}
$('manual').addEventListener('click', () => identify(info.allowFb ? 'fb' : 'ig'));

const redeemedList = (entry) => entry.redeemed.map((g) => el('p', { class: 'used' }, icon('check_circle'), el('span', {}, el('b', { textContent: g.name }), `已兌換，${time(g.redeemed_at)}`)));

/** 兌換券：點禮品、再按一次確認，就標記為已兌換。 */
function coupon(entry, notice = '') {
  const used = new Set(entry.redeemed.map((g) => g.gift_id));
  const handle = el('p', { class: 'handle', textContent: entry.display_handle });
  if (entry.status === 'completed') {
    return show(verdict('go', '兌換完成', entry.redeemed.length ? '' : '沒有兌換禮品'), handle, ...redeemedList(entry), button('下一位', next), corrections(entry));
  }
  const message = el('p', { class: 'error', role: 'alert', textContent: notice });
  const label = (tile, armed) => {
    const left = info.gifts.find((g) => g.id === tile.dataset.id)?.remaining ?? null;
    tile.disabled = left === 0;
    tile.classList.toggle('armed', armed && left !== 0);
    tile.classList.toggle('low', left !== null && left <= LOW && left > VERY_LOW);
    tile.classList.toggle('last', left !== null && left <= VERY_LOW && left > 0);
    const stock = left === null ? '' : left === 0 ? '已換完' : left <= LOW ? `只剩 ${left} 份` : `剩 ${left} 份`;
    tile.lastChild.textContent = [stock, left !== 0 && (armed ? '再按一次，標記為已兌換' : '點選兌換')].filter(Boolean).join('，');
  };
  let sending = false;
  const tiles = info.gifts.filter((g) => !used.has(g.id)).map((g) => {
    const requestId = crypto.randomUUID(); // 同一個 request_id 可安全重送
    const tile = el('button', { type: 'button', class: 'gift' }, icon('redeem'), el('b', { textContent: g.name }), el('span'));
    tile.dataset.id = g.id;
    label(tile, false);
    tile.addEventListener('click', async () => {
      if (!tile.classList.contains('armed')) { for (const t of tiles) label(t, t === tile); return; }
      sending = true;
      for (const t of tiles) t.disabled = true;
      const res = await api('redeem', { id: entry.id, gift_id: g.id, request_id: requestId });
      if (res.entry) return coupon(res.entry, res.error ? say(res.error) : '');
      message.textContent = say(res.error);
      sending = false;
      for (const t of tiles) label(t, false);
    });
    return tile;
  });
  const finish = button(entry.redeemed.length ? '不再兌換，結束' : '未中獎／不兌換', async () => {
    finish.disabled = true;
    const res = await api('complete', { id: entry.id });
    if (res.entry) return coupon(res.entry);
    message.textContent = say(res.error);
    finish.disabled = false;
  }, 'quiet');
  show(verdict('go', '點選禮品', info.maxGifts > 1 ? `還可以換 ${info.maxGifts - entry.redeemed.length} 種` : ''), handle, message,
    ...redeemedList(entry), tiles.length ? el('div', { class: 'gifts' }, tiles) : el('p', { class: 'note', textContent: '今天沒有其他可以兌換的禮品。' }),
    entry.redeemed.length > 0 && button('先到這裡，之後再換', next), finish, corrections(entry));
  onRefresh = () => { if (!sending) for (const t of tiles) label(t, t.classList.contains('armed')); };
}

/** 按錯時的更正功能。 */
function corrections(entry) {
  const message = el('p', { class: 'error', role: 'alert' });
  const undo = entry.redeemed.map((g) => button(`復原「${g.name}」`, async () => {
    const res = await api('undo', { id: g.id });
    res.entry ? coupon(res.entry) : (message.textContent = say(res.error));
  }, 'tonal'));
  const reason = el('input', { id: 'void-reason', maxLength: 200, required: true });
  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    const res = await api('void', { id: entry.id, reason: reason.value });
    res.ok ? show(verdict('plain', '已作廢', '這個帳號可以重新登記。'), button('返回', next)) : (message.textContent = say(res.error));
  } }, el('label', { class: 'field' }, '作廢原因（不要寫帳號）', reason), el('button', { class: 'tonal', textContent: '作廢這筆登記' }));
  return el('details', {}, el('summary', { textContent: '按錯了，要更正' }), el('div', { class: 'tools' }, message, ...undo, !undo.length && form));
}
