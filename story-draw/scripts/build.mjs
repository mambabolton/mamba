// 把 src/ 與 public/ 合併成 dist/ 裡的三個檔案，可直接貼進 Apps Script。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const read = (path, encoding = 'utf8') => readFileSync(new URL(path, root), encoding);
const data = (path, type) => `data:${type};base64,${read(path, 'base64')}`;
const fill = (text, values) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name] ?? (() => { throw new Error(`缺少 ${name}`); })());

export function build() {
  const version = read('VERSION').trim();
  const files = readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.gs')).sort();
  const code = `// 由 npm run build 產生，請改 src/ 裡的檔案。版本 ${version}\n\n${files.map((f) => read(`src/${f}`)).join('\n').replace('__VERSION__', version)}`;
  const css = fill(read('public/style.css'), { font: data('public/fonts/google-sans.woff2', 'font/woff2') });
  // admin.js 與 main.js 各自包在區塊裡，同名的變數不會互相影響。
  const block = (name) => `{\n${read(`public/${name}.js`).replaceAll('{{empty}}', data('public/images/empty-campaigns.webp', 'image/webp'))}}`;
  const page = fill(read('public/index.html'), {
    head: `<style>\n${css}</style>`,
    icons: read('public/icons.svg').replace('<svg ', '<svg hidden ').trim(),
    script: `<script>\n(() => {\n${read('public/dom.js')}\n${block('admin')}\n${block('main')}\n})();\n</script>`,
    login: data('public/images/login.webp', 'image/webp'),
  });
  return { 'Code.gs': code, 'index.html': page, 'appsscript.json': read('src/appsscript.json') };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  mkdirSync(new URL('dist/', root), { recursive: true });
  for (const [name, text] of Object.entries(build())) {
    writeFileSync(new URL(`dist/${name}`, root), text);
    console.log(name, `${Math.round(Buffer.byteLength(text) / 1024)} KB`);
  }
}
