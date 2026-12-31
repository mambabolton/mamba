/** 建立元素；文字一律用 textContent，外來內容不會被當成 HTML。 */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else node[k] = v;
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}
const NS = 'http://www.w3.org/2000/svg';
function icon(name) {
  const svg = document.createElementNS(NS, 'svg');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#${name}`);
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
/** 活動日期，例如「1月10日 週日」。 */
const dayText = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('zh-TW', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'short' });
/** 掃描頁放在別的網站時，Google 部署作業的編號寫在網址的 #k= 後面，不寫在程式裡。 */
const HOSTED = typeof google === 'undefined';
const deployment = () => {
  const k = new URLSearchParams(location.hash.slice(1)).get('k') ?? memory.get('k');
  if (!/^[\w-]{20,200}$/.test(k)) return '';
  memory.set('k', k);
  return k;
};
/** 呼叫 Apps Script 伺服器。連線失敗或逾時都回傳 network。 */
const server = (req) => new Promise((done) => {
  const timer = setTimeout(() => done({ error: 'network' }), 60_000);
  const finish = (value) => { clearTimeout(timer); done(value); };
  const ok = (text) => { try { finish(JSON.parse(text)); } catch { finish({ error: 'network' }); } };
  const fail = () => finish({ error: 'network' });
  if (!HOSTED) return google.script.run.withSuccessHandler(ok).withFailureHandler(fail).api(req);
  const k = deployment();
  if (!k) return finish({ error: 'no_key' });
  // 用純文字送出，瀏覽器才不會先送 Google 不支援的預先檢查。不帶登入資料，手機登入哪個帳號都一樣。
  fetch(`https://script.google.com/macros/s/${k}/exec`, { method: 'POST', body: JSON.stringify(req), credentials: 'omit', referrerPolicy: 'no-referrer' }).then((r) => r.text()).then(ok, fail);
});
/** 有些瀏覽器會擋內嵌網頁的儲存空間；擋住時只是重新整理後要再選一次活動、再輸入一次密碼。 */
const memory = {
  get(k) { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 不儲存 */ } },
};
let openAdmin; // 打開控制後台，由 admin.js 設定
let onLeaveAdmin; // 回到現場畫面，由 main.js 設定
