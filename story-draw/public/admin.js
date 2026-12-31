const root = document.getElementById('admin');
let key = sessionStorage.getItem('admin') ?? '';
let campaigns = [];
let openId = sessionStorage.getItem('campaign');
let freshCode = null; // 剛產生的櫃台代碼，只顯示這一次

const MESSAGES = {
  bad_code: '管理密碼不正確。', network: '連線中斷，請再試一次。', name_required: '請填寫名稱，最多 60 個字。', bad_number: '數量不正確。',
  bad_time: '請填寫日期與開始、結束時間。', days_overlap: '這段時間和另一天重疊。', rules_locked: '已經有人登記，不能再改兌換方式和禮品種類數。',
  day_in_use: '這一天已有登記或專屬禮品，不能刪除。', below_redeemed: '總數不能少於已換出的數量。', not_found: '找不到這筆資料，請重新整理。',
};
async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch(`/api/admin/${path}`, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  } catch { return { error: MESSAGES.network }; }
  const data = await res.json().catch(() => ({ error: 'unknown' }));
  return data.error ? { error: MESSAGES[data.error] ?? '發生問題，請再試一次。', bad: res.status === 401 } : data;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith('on') ? node.addEventListener(k.slice(2), v) : k === 'class' ? (node.className = v) : (node[k] = v);
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}
const field = (label, input) => el('label', {}, label, input);
const input = (name, value = '', props = {}) => el('input', { name, value, autocomplete: 'off', ...props });
const select = (name, value, options) => { const s = el('select', { name }, options.map(([v, t]) => el('option', { value: v, textContent: t }))); s.value = value; return s; };
const button = (textContent, onclick) => el('button', { type: 'button', class: 'quiet small', textContent, onclick });

/** 表單：送出後重新讀取，失敗時就地顯示原因並保留輸入內容。id 用來在重新整理後還原其他表單尚未儲存的內容。 */
function form(id, cls, submitText, save, ...children) {
  const message = el('p', { class: 'error', role: 'alert' });
  const submit = el('button', { class: 'quiet small', textContent: submitText });
  return el('form', { id, oninput: (e) => { e.currentTarget.dataset.dirty = '1'; }, onsubmit: async (e) => {
    e.preventDefault();
    const target = e.target;
    submit.disabled = true;
    const res = await save(Object.fromEntries(new FormData(target)));
    submit.disabled = false;
    if (res.error) message.textContent = res.error; else { delete target.dataset.dirty; load(); }
  } }, el('div', { class: cls }, ...children, submit), message);
}
async function act(promise, message) { const res = await promise; res.error ? (message.textContent = res.error) : load(); }

const tw = (iso, options) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', ...options }).format(new Date(iso));
const dateOf = (iso) => tw(iso, { dateStyle: 'short' });
const timeOf = (iso) => tw(iso, { timeStyle: 'short' });

const rules = (d) => ({ name: d.name, official_ig: d.official_ig, limit_per: d.limit_per, max_gifts: Number(d.max_gifts), allow_fb: d.allow_fb === '1', purge_days: Number(d.purge_days) });
const ruleFields = (c = {}) => [
  field('活動名稱', input('name', c.name, { required: true, maxLength: 60 })),
  field('必須標註的 IG 帳號', input('official_ig', c.official_ig ?? '', { autocapitalize: 'none' })),
  el('fieldset', { class: 'choice' }, el('legend', { textContent: '多天活動的兌換方式' }),
    [['campaign', '多日單次兌換', '整個活動期間，每個帳號只能領一次'], ['day', '分日多次兌換', '每個帳號每天都可以再領一次']].map(([value, title, note]) =>
      el('label', {}, el('input', { type: 'radio', name: 'limit_per', value, checked: (c.limit_per ?? 'campaign') === value }), el('b', { textContent: title }), el('span', { textContent: note })))),
  field('每次可換幾種禮品', input('max_gifts', c.max_gifts ?? 1, { type: 'number', min: 1, max: 50, required: true })),
  field('FB 帳號', select('allow_fb', String(c.allow_fb ?? 1), [['1', '可以參加'], ['0', '不開放']])),
  field('結束幾天後刪除帳號', input('purge_days', c.purge_days ?? 30, { type: 'number', min: 0, max: 365, required: true })),
];

function campaignView(c) {
  const message = el('p', { class: 'error', role: 'alert' });
  const dayFields = (d) => [
    field('名稱', input('label', d?.label ?? `第 ${c.days.length + 1} 天`, { required: true })),
    field('日期', input('date', d ? dateOf(d.starts_at) : '', { type: 'date', required: true })),
    field('開始', input('start', d ? timeOf(d.starts_at) : '10:00', { type: 'time', required: true })),
    field('結束', input('end', d ? timeOf(d.ends_at) : '22:00', { type: 'time', required: true })),
  ];
  const dayName = (id) => c.days.find((d) => d.id === id)?.label ?? '每天';
  return [
    el('div', { class: 'top' }, button('回活動列表', () => { openId = null; freshCode = null; render(); }), button('更新數字', load)),
    el('section', { class: 'card' }, el('h2', { textContent: c.name }),
      el('p', { class: 'note', textContent: `已登記 ${c.days.reduce((n, d) => n + d.entries, 0)} 人，擋下重複 ${c.blocked} 次${c.purged_at ? '。帳號資料已刪除。' : ''}` }),
      form(`rules-${c.id}`, 'row', '儲存規則', (d) => api(`campaigns/${c.id}`, 'PUT', rules(d)), ruleFields(c))),
    message,
    el('section', { class: 'card' }, el('h3', { textContent: '活動日期（台灣時間）' }),
      c.days.map((d) => el('div', { class: 'day' }, form(`day-${d.id}`, 'row item', '儲存', (v) => api(`days/${d.id}`, 'PUT', v), dayFields(d)),
        el('div', { class: 'top' }, el('span', { class: 'note', textContent: `登記 ${d.entries} 人` }), button('刪除這一天', () => act(api(`days/${d.id}`, 'DELETE'), message))))),
      form(`new-day-${c.id}`, 'row item', '新增一天', (d) => api(`campaigns/${c.id}/days`, 'POST', d), dayFields())),
    el('section', { class: 'card' }, el('h3', { textContent: '禮品' }),
      c.gifts.map((g) => form(`gift-${g.id}`, 'row item', '儲存', (d) => api(`gifts/${g.id}`, 'PUT', { name: d.name, total: Number(d.total), active: d.active === '1' }),
        field('名稱', input('name', g.name, { required: true })), field('總數', input('total', g.total, { type: 'number', min: 0, required: true })),
        field('狀態', select('active', String(g.active), [['1', '可兌換'], ['0', '停止兌換']])),
        el('span', { class: 'note', textContent: `${dayName(g.day_id)}｜已換 ${g.total - g.remaining}，剩 ${g.remaining}` }))),
      form(`new-gift-${c.id}`, 'row item', '新增禮品', (d) => api(`campaigns/${c.id}/gifts`, 'POST', { ...d, total: Number(d.total) }),
        field('名稱', input('name', '', { required: true })), field('總數', input('total', '', { type: 'number', min: 0, required: true })),
        field('哪一天可換', select('day_id', '', [['', '每天'], ...c.days.map((d) => [d.id, d.label])])))),
    el('section', { class: 'card' }, el('h3', { textContent: '工作人員' }),
      freshCode && el('p', { class: 'newcode', role: 'status' }, `${freshCode.label} 的登入代碼，只會顯示這一次：`, el('b', { textContent: freshCode.code })),
      c.staff.map((s) => el('div', { class: 'row item' }, el('span', {}, s.label), el('span', { class: 'note', textContent: `${s.role === 'admin' ? '主管，可更正' : '工作人員'}${s.active ? '' : '｜已停用'}` }),
        s.active ? button('停用', () => act(api(`staff/${s.id}/disable`, 'POST', {}), message)) : el('span'))),
      form(`new-staff-${c.id}`, 'row item', '新增並產生代碼', async (d) => { const res = await api(`campaigns/${c.id}/staff`, 'POST', d); if (res.code) freshCode = { label: d.label, code: res.code }; return res; },
        field('名稱', input('label', '', { required: true, placeholder: '例如 A 櫃台' })), field('權限', select('role', 'staff', [['staff', '工作人員'], ['admin', '主管，可更正']])))),
  ];
}

function render() {
  sessionStorage.setItem('campaign', openId ?? '');
  const c = campaigns.find((x) => x.id === openId);
  root.replaceChildren(...(c ? campaignView(c) : [
    el('h1', { textContent: '活動管理' }),
    ...campaigns.map((x) => el('section', { class: 'card' }, el('div', { class: 'top' }, el('div', {}, el('h2', { textContent: x.name }),
      el('span', { class: 'note', textContent: `${x.days.length} 天，${x.gifts.length} 種禮品，已登記 ${x.days.reduce((n, d) => n + d.entries, 0)} 人` })), button('管理', () => { openId = x.id; render(); })))),
    el('section', { class: 'card' }, el('h3', { textContent: '建立新活動' }),
      form('new-campaign', 'row', '建立', async (d) => { const res = await api('campaigns', 'POST', rules(d)); if (res.id) openId = res.id; return res; }, ruleFields())),
  ]));
}
function login(message = '') {
  root.replaceChildren(el('h1', { textContent: '活動管理' }), el('form', { onsubmit: (e) => { e.preventDefault(); key = e.target.elements.key.value.trim(); load(); } },
    el('label', { htmlFor: 'key', textContent: '管理密碼' }), el('input', { id: 'key', name: 'key', type: 'password', required: true, autocomplete: 'current-password' }), el('p', { class: 'error', role: 'alert', textContent: message }), el('button', { class: 'primary', textContent: '登入' })));
}
async function load() {
  const data = await api('campaigns');
  if (data.error) return login(data.error);
  sessionStorage.setItem('admin', key);
  campaigns = data.campaigns;
  const y = scrollY;
  const unsaved = [...root.querySelectorAll('form[data-dirty]')].map((f) => [f.id, [...new FormData(f)]]);
  render();
  for (const [id, values] of unsaved) {
    const f = document.getElementById(id);
    if (!f) continue;
    for (const [name, value] of values) f.elements[name].value = value;
    f.dataset.dirty = '1';
  }
  scrollTo(0, y);
}
key ? load() : login();
