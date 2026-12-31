/** 建立元素；文字一律用 textContent，外來內容不會被當成 HTML。 */
export function el(tag, props = {}, ...children) {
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
export function icon(name) {
  const svg = document.createElementNS(NS, 'svg');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `/icons.svg#${name}`);
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
/** 活動日期，例如「1月10日 週日」。 */
export const dayText = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('zh-TW', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'short' });
