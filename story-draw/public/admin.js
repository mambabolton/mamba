const root = document.getElementById('admin');
let key = memory.get('admin');
let campaigns = [];
let today = '';
let openId = memory.get('campaign');
let tab = memory.get('tab') || 'stats';
let creating = false;

const MESSAGES = {
  bad_code: '管理密碼不正確。', busy: '同時有人在操作，請再按一次。', network: '連線中斷，請再試一次。', name_required: '請填寫名稱，最多 60 個字。', bad_number: '數量不正確。',
  bad_date: '日期不正確，結束日期不能早於開始日期。', too_many_days: '一次最多新增 60 天。', bad_handle: 'IG 帳號只能有英文、數字、句點和底線。',
  bad_hashtag: '標籤中間不能有空格、# 或 @。', rules_locked: '已經有人登記，不能再改兌換方式和禮品種類數。',
  day_in_use: '這一天已有登記、兌換或專屬禮品，不能刪除。', gift_in_use: '這個禮品已有人兌換，不能刪除，可以改為停止兌換。', confirm_name: '名稱不一樣，沒有刪除。', not_found: '找不到這筆資料，請重新整理。',
};
async function api(path, method = 'GET', body) {
  const data = await server({ route: 'admin', code: key, path, method, body });
  return data.error ? { error: MESSAGES[data.error] ?? '發生問題，請再試一次。' } : data;
}

const button = (cls, text, onclick, name) => el('button', { type: 'button', class: cls, onclick }, name && icon(name), text);
const link = (cls, text, href) => el('a', { class: `button ${cls}`, href, target: '_blank', rel: 'noopener', textContent: text });
const iconButton = (name, label, onclick) => { const b = el('button', { type: 'button', class: 'square', title: label, onclick }, icon(name)); b.setAttribute('aria-label', label); return b; };
const field = (label, name, value = '', props = {}) => el('label', { class: 'field' }, label, el('input', { name, value, autocomplete: 'off', ...props }));
const select = (label, name, value, options) => { const s = el('select', { name }, options.map(([v, t]) => el('option', { value: v, textContent: t }))); s.value = value; return el('label', { class: 'field' }, label, s); };
/** 勾選後才出現並必填的欄位；沒勾選時不會送出，等於不設定。 */
function optional(text, input) {
  const control = input.querySelector('input');
  const box = el('input', { type: 'checkbox', checked: control.value !== '' });
  const sync = () => { input.hidden = control.disabled = !box.checked; control.required = box.checked; };
  box.addEventListener('change', () => { sync(); if (box.checked) control.focus(); });
  sync();
  return el('div', { class: 'toggle' }, el('label', { class: 'check' }, box, el('span', { textContent: text })), input);
}
const choice = (legend, name, value, options) => el('fieldset', { class: 'choice' }, el('legend', { textContent: legend }),
  options.map(([v, title, note]) => el('label', {}, el('input', { type: 'radio', name, value: v, checked: v === value }), el('b', { textContent: title }), el('span', { textContent: note }))));

/** 表單：成功後重新讀取，失敗時就地顯示原因並保留內容。id 用來還原其他表單尚未儲存的內容。 */
function form(id, submitText, save, ...children) {
  const message = el('p', { class: 'error', role: 'alert' });
  const submit = el('button', { class: 'tonal', textContent: submitText });
  return el('form', { id, oninput: (e) => { e.currentTarget.dataset.dirty = '1'; }, onsubmit: async (e) => {
    e.preventDefault();
    const target = e.target;
    submit.disabled = true;
    const res = await save(Object.fromEntries(new FormData(target)));
    if (res.error) message.textContent = res.error; else { delete target.dataset.dirty; await load(); } // 重新讀取完才能再按，避免重複新增
    submit.disabled = false;
  } }, ...children, el('div', { class: 'actions' }, submit, message));
}
async function act(promise) {
  const res = await promise;
  if (!res.error) return load();
  const p = root.querySelector('#problem');
  p.textContent = res.error;
  p.scrollIntoView({ block: 'nearest' });
}

const rules = (d) => ({ ...d, max_gifts: Number(d.max_gifts), allow_fb: d.allow_fb === '1', purge_days: Number(d.purge_days) });
/** 帳號與標籤分開勾選；兩個都勾時才需要選「擇一」或「都要」。 */
function shareFields(c) {
  const ig = optional('要標註 IG 帳號', field('IG 帳號', 'official_ig', c.official_ig ?? '', { autocapitalize: 'none', placeholder: '@帳號' }));
  const tag = optional('要加上標籤', field('標籤', 'hashtag', c.hashtag ? `#${c.hashtag}` : '', { placeholder: '#標籤' }));
  const rule = choice('兩個都勾選時', 'share_rule', c.share_rule ?? 'any', [['any', '擇一就可以', '有標註帳號，或有加標籤'], ['all', '兩種都要', '標註帳號，也要加標籤']]);
  const boxes = [ig, tag].map((x) => x.querySelector('[type=checkbox]'));
  const sync = () => { rule.hidden = !boxes.every((b) => b.checked); };
  boxes.forEach((b) => b.addEventListener('change', sync));
  sync();
  return [el('div', { class: 'grid' }, ig, tag), rule];
}
const quotaField = (g = {}) => optional('限量兌換', field('限量幾份', 'quota', g.quota ?? '', { type: 'number', min: 1, max: 1_000_000 }));
const giftData = (d) => ({ ...d, quota: d.quota ? Number(d.quota) : null });
const ruleFields = (c = {}) => [
  field('活動名稱', 'name', c.name, { required: true, maxLength: 60 }),
  el('h3', { textContent: '粉絲要怎麼分享' }),
  ...shareFields(c),
  el('h3', { textContent: '兌換規則' }),
  choice('多天活動的兌換方式', 'limit_per', c.limit_per ?? 'campaign', [['campaign', '多日單次兌換', '整個活動期間，每個帳號只能領一次'], ['day', '分日多次兌換', '每個帳號每天都可以再領一次']]),
  el('div', { class: 'grid' }, field('每次可換幾種禮品', 'max_gifts', c.max_gifts ?? 1, { type: 'number', min: 1, max: 50, required: true }),
    select('FB 帳號', 'allow_fb', String(c.allow_fb ?? 1), [['1', '可以參加'], ['0', '不開放']]),
    field('活動結束幾天後刪除帳號', 'purge_days', c.purge_days ?? 30, { type: 'number', min: 0, max: 365, required: true })),
];

/** 統計表：每一列是禮品，每一欄是日期，最後一欄是整個活動。 */
function report(c) {
  const count = (rows, match) => rows.filter(match).reduce((n, r) => n + r.n, 0);
  const row = (name, rows, onDay, extra = () => true) => [name, ...c.days.map((d) => count(rows, (r) => onDay(r, d) && extra(r))), count(rows, extra)];
  const byDate = (r, d) => r.date === d.date;
  return {
    gifts: c.gifts.map((g) => row(g.name, c.redeemed, byDate, (r) => r.gift_id === g.id)),
    total: row('兌換總數', c.redeemed, byDate),
    people: row('登記人次', c.entries, byDate),
    blocked: row('擋下重複', c.blocked, byDate),
  };
}
const stockText = (c, g) => {
  const used = c.redeemed.filter((r) => r.gift_id === g.id).reduce((n, r) => n + r.n, 0);
  return `已換 ${used.toLocaleString()} 份，${used < g.quota ? `還剩 ${(g.quota - used).toLocaleString()} 份` : '已換完'}`;
};
function statsView(c) {
  const r = report(c);
  const status = (d) => (d.date < today ? '已結束' : d.date === today ? '今天，進行中' : '未開始');
  // 畫面上把「整個活動」放在第一欄，天數多時手機不用橫向捲動也看得到總量。
  const tr = ([name, ...counts], cls = '') => el('tr', { class: cls }, el('th', { textContent: name }), [counts.at(-1), ...counts.slice(0, -1)].map((n) => el('td', { textContent: n.toLocaleString() })));
  const ended = c.days.length && c.days.at(-1).date < today;
  return [
    el('div', { class: 'totals' }, [r.total, r.people, r.blocked].map((x) => el('div', {}, x[0], el('b', { textContent: x.at(-1).toLocaleString() })))),
    el('div', { class: 'card' }, el('div', { class: 'actions' }, el('h2', { class: 'grow', textContent: ended ? '最終統計' : '每日統計' }), button('text', '更新', async (e) => { const b = e.currentTarget; b.disabled = true; await act(api('stats', 'POST', { id: c.id })); b.disabled = false; }, 'refresh'), c.bookUrl && link('outlined', '試算表', c.bookUrl), c.folderUrl && link('outlined', '資料夾', c.folderUrl)),
      c.days.length ? el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: '禮品' }), el('th', { textContent: '整個活動' }), c.days.map((d) => el('th', {}, dayText(d.date), el('small', { textContent: status(d) }))))),
        el('tbody', {}, r.gifts.map((x) => tr(x)), tr(r.total, 'sum'), tr(r.people), tr(r.blocked)))) : el('p', { class: 'note', textContent: '先新增活動日期，這裡就會出現統計。' })),
  ];
}
/** 刪除活動：先說明會刪掉什麼；已有人登記時，要輸入活動名稱才能刪。 */
function removal(c) {
  const people = c.entries.reduce((n, r) => n + r.n, 0);
  const card = el('div', { class: 'card' });
  const ask = () => card.replaceChildren(el('h2', { textContent: `刪除「${c.name}」？` }),
    el('p', { textContent: `日期、禮品${people ? `、${people.toLocaleString()} 筆登記和所有兌換紀錄` : ''}都會刪除，不能復原${people ? '，領過的帳號也不再會被擋下' : ''}。雲端硬碟的活動資料夾會移到垃圾桶，30 天內可以從那裡還原。` }),
    form(`delete-${c.id}`, '確定刪除', async (d) => { const res = await api(`campaigns/${c.id}`, 'DELETE', d); if (!res.error) openId = null; return res; }, people > 0 && field(`輸入活動名稱「${c.name}」`, 'confirm', '', { required: true })),
    el('div', {}, button('text', '取消', idle)));
  function idle() { card.replaceChildren(el('div', { class: 'actions' }, el('h2', { class: 'grow', textContent: '刪除活動' }), button('danger', '刪除這場活動', ask, 'delete'))); }
  idle();
  return card;
}
const TABS = {
  stats: ['統計', statsView],
  days: ['日期', (c) => [el('div', { class: 'card' }, el('h2', { textContent: '活動日期' }), el('p', { class: 'note', textContent: '每天都是整日開放，以台灣時間午夜換日。' }),
    el('div', { class: 'list' }, c.days.map((d) => el('div', { class: 'item day' }, el('span', {}, dayText(d.date), ' ', d.date === today && el('span', { class: 'chip now', textContent: '今天' })), iconButton('delete', `刪除 ${dayText(d.date)}`, () => act(api(`days/${d.id}`, 'DELETE')))))),
    form(`new-day-${c.id}`, '新增日期', (d) => api(`campaigns/${c.id}/days`, 'POST', d), el('div', { class: 'grid' }, field('開始日期', 'from', '', { type: 'date', required: true }), field('結束日期（只有一天可不填）', 'to', '', { type: 'date' }))))]],
  gifts: ['禮品', (c) => [el('div', { class: 'card' }, el('h2', { textContent: '禮品' }),
    el('div', { class: 'list' }, c.gifts.map((g) => el('div', { class: 'item gift-row' }, form(`gift-${g.id}`, '儲存', (d) => api(`gifts/${g.id}`, 'PUT', { ...giftData(d), active: !!g.active }), field(g.day_id ? `只有 ${dayText(c.days.find((d) => d.id === g.day_id).date)}` : '每天都能換', 'name', g.name, { required: true, maxLength: 60 }), quotaField(g), g.quota && el('p', { class: 'note', textContent: stockText(c, g) })),
      button('text', g.active ? '停止兌換' : '恢復兌換', () => act(api(`gifts/${g.id}`, 'PUT', { name: g.name, quota: g.quota, active: !g.active }))), iconButton('delete', `刪除 ${g.name}`, () => act(api(`gifts/${g.id}`, 'DELETE')))))),
    form(`new-gift-${c.id}`, '新增禮品', (d) => api(`campaigns/${c.id}/gifts`, 'POST', giftData(d)), el('div', { class: 'grid' }, field('禮品名稱', 'name', '', { required: true, maxLength: 60 }), select('哪一天可以換', 'day_id', '', [['', '每天'], ...c.days.map((d) => [d.id, dayText(d.date)])])), quotaField()))]],
  rules: ['設定', (c) => [el('div', { class: 'card' }, form(`rules-${c.id}`, '儲存設定', (d) => api(`campaigns/${c.id}`, 'PUT', rules(d)), ruleFields(c))), removal(c)]],
};

function campaignView(c) {
  const panels = Object.entries(TABS).map(([id, [, view]]) => { const p = el('section', { id: `panel-${id}`, class: 'panel', hidden: id !== tab }, view(c)); p.setAttribute('role', 'tabpanel'); p.style.cssText = 'display:grid;gap:20px'; return p; });
  const tabs = el('div', { class: 'tabs' });
  tabs.setAttribute('role', 'tablist');
  const pick = (id) => {
    tab = id;
    memory.set('tab', id);
    root.querySelector('#problem').textContent = '';
    panels.forEach((p) => { p.hidden = p.id !== `panel-${id}`; });
    [...tabs.children].forEach((b) => b.setAttribute('aria-selected', b.dataset.id === id));
  };
  for (const [id, [name]] of Object.entries(TABS)) {
    const b = el('button', { type: 'button', textContent: name, onclick: () => pick(id) });
    b.dataset.id = id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', id === tab);
    b.setAttribute('aria-controls', `panel-${id}`);
    tabs.append(b);
  }
  return [el('header', { class: 'bar' }, iconButton('arrow_back', '回活動列表', () => { openId = null; render(); }), el('h1', { textContent: c.name })), tabs, el('p', { id: 'problem', class: 'error', role: 'alert' }), ...panels];
}
function listView() {
  const span = (c) => (c.days.length ? `${dayText(c.days[0].date)}${c.days.length > 1 ? ` 到 ${dayText(c.days.at(-1).date)}` : ''}` : '還沒有日期');
  const state = (c) => (!c.days.length ? '設定中' : c.days.some((d) => d.date === today) ? '進行中' : c.days.at(-1).date < today ? '已結束' : '未開始');
  const start = () => { creating = true; render(); };
  if (creating) return [el('header', { class: 'bar' }, iconButton('arrow_back', '回活動列表', () => { creating = false; render(); }), el('h1', { textContent: '建立活動' })),
    el('div', { class: 'card' }, form('new-campaign', '建立', async (d) => { const res = await api('campaigns', 'POST', rules(d)); if (res.id) { openId = res.id; creating = false; tab = 'days'; } return res; }, ruleFields()))];
  return [el('header', { class: 'bar' }, leave(), el('h1', { textContent: '控制後台' }), campaigns.length > 0 && button('primary', '建立活動', start, 'add')),
    campaigns.length ? el('div', { class: 'campaigns' }, campaigns.map((c) => el('button', { type: 'button', class: 'campaign', onclick: () => { openId = c.id; render(); } }, el('b', { textContent: c.name }), el('span', { class: 'note', textContent: span(c) }),
      el('span', { class: 'note', textContent: `已兌換 ${c.redeemed.reduce((n, r) => n + r.n, 0).toLocaleString()} 份` }), el('span', { class: `chip${state(c) === '進行中' ? ' now' : ''}`, textContent: state(c) }))))
      : el('div', { class: 'card empty' }, el('img', { src: '{{empty}}', alt: '' }), el('h2', { textContent: '還沒有活動' }), el('p', { class: 'note', textContent: '先建立活動，再加入日期和禮品。' }), button('primary', '建立活動', start, 'add')),
    el('div', {}, button('text', '這支手機不再記住密碼', () => { key = ''; memory.set('admin', ''); login(); }))];
}
const leave = () => iconButton('arrow_back', '回現場畫面', () => onLeaveAdmin());
function render() {
  memory.set('campaign', openId ?? '');
  const c = campaigns.find((x) => x.id === openId);
  root.className = '';
  root.replaceChildren(...(c ? campaignView(c) : listView()));
}
function login(message = '') {
  root.className = 'login';
  root.replaceChildren(el('h1', { textContent: '控制後台' }), el('form', { onsubmit: (e) => { e.preventDefault(); key = e.target.elements.key.value.trim(); load(); } },
    el('label', { class: 'field' }, '管理密碼', el('input', { id: 'key', name: 'key', type: 'password', required: true, autocomplete: 'current-password' })), el('p', { class: 'error', role: 'alert', textContent: message }), el('button', { class: 'primary', textContent: '登入' }), el('p', { class: 'note', textContent: '登入一次後，這支手機會記得。' })),
    button('text', '回現場畫面', () => onLeaveAdmin(), 'arrow_back'));
}
async function load() {
  const data = await api('campaigns');
  if (data.error) return login(data.error);
  memory.set('admin', key);
  ({ campaigns, today } = data);
  const y = scrollY;
  const unsaved = [...root.querySelectorAll('form[data-dirty]')].map((f) => [f.id, [...f.elements].map((x) => [x.value, x.checked])]);
  render();
  for (const [id, values] of unsaved) {
    const f = document.getElementById(id);
    if (!f) continue;
    values.forEach(([value, checked], i) => {
      const x = f.elements[i];
      if (x.type === 'checkbox' || x.type === 'radio') { x.checked = checked; x.dispatchEvent(new Event('change')); } else if (x.matches('input, select')) x.value = value;
    });
    f.dataset.dirty = '1';
  }
  scrollTo(0, y);
}
openAdmin = () => { if (key) { root.className = 'login'; root.replaceChildren(el('p', { textContent: '正在打開控制後台' })); load(); } else login(); };
