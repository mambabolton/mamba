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
/** 呼叫 Apps Script 伺服器。連線失敗或逾時都回傳 network。 */
const server = (req) => new Promise((done) => {
  const timer = setTimeout(() => done({ error: 'network' }), 60_000);
  const finish = (value) => { clearTimeout(timer); done(value); };
  google.script.run
    .withSuccessHandler((text) => finish(JSON.parse(text)))
    .withFailureHandler(() => finish({ error: 'network' }))
    .api(req);
});
/** 有些瀏覽器會擋內嵌網頁的儲存空間；擋住時只是重新整理後要再登入。 */
const memory = {
  get(k) { try { return sessionStorage.getItem(k) ?? ''; } catch { return ''; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* 不儲存 */ } },
};
