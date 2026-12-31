// 用假鏡頭走完整個櫃台流程。需要 ffmpeg 與 Playwright；執行：npm run e2e
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeCamera } from './scene.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../..', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'story-draw-'));
const PORT = 8799;
const URL_ = `http://localhost:${PORT}`;
const local = ['-c', 'tests/e2e/wrangler.jsonc', '--persist-to', join(dir, 'state')];
const wrangler = join(root, 'node_modules/wrangler/bin/wrangler.js');
const run = (args) => execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

run([wrangler, 'd1', 'execute', 'story-draw', '--local', ...local, '--file', 'db/schema.sql']);

const ADMIN_KEY = 'e2e-admin-key-123456';
const server = spawn(process.execPath, [wrangler, 'dev', ...local, '--var', `ADMIN_KEY:${ADMIN_KEY}`, '--port', String(PORT)], { cwd: root, stdio: 'ignore', detached: true });
let browser;
try {
  browser = await chromium.launch();
  await fakeCamera(browser, dir);
  await browser.close();
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${dir}/cam.y4m`] });
  for (let i = 0; i < 60 && !(await fetch(`${URL_}/api/version`).catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 250));

  const errors = [];
  const open = async (code) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce', permissions: ['camera'] });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(URL_);
    await page.fill('#code', code);
    await page.click('text=開始');
    await page.waitForFunction(() => document.getElementById('video').videoWidth > 0);
    return page;
  };
  const story = (account, extra = {}) => ({ screen: 'ig_story', account, ownStory: false, confident: true, mentions: ['demo.artist'], posted: '3 小時', ...extra });
  const shoot = async (page, seen, title) => {
    await fetch(`${URL_}/api/__seen`, { method: 'POST', body: JSON.stringify(seen) });
    await page.click('#shoot');
    await page.waitForSelector(`#sheet h2:text-is("${title}")`);
  };
  const snap = (page, name) => page.screenshot({ path: join(dir, `${name}.png`) });
  const SUBMIT = 'text=確認登記，選擇禮品';
  // 在管理頁建立兩天的活動。日期取台灣的今天與明天，今天整天開放。
  const taipei = (days) => new Date(Date.now() + 8 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  const m = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  m.setDefaultTimeout(10_000);
  m.on('pageerror', (e) => errors.push(e.message));
  await m.goto(`${URL_}/admin.html`);
  await m.fill('#key', ADMIN_KEY);
  await m.click('text=登入');
  await m.fill('[name=name]', '新專輯簽唱會');
  await m.fill('[name=official_ig]', '@demo.artist');
  await m.check('[name=limit_per][value=day]');
  await m.fill('[name=max_gifts]', '2');
  await m.click('button:text-is("建立")');
  await m.waitForSelector('h2:text-is("新專輯簽唱會")');
  await m.fill('[name=purge_days]', '14'); // 尚未儲存，下面新增其他資料後仍要保留
  const add = async (title, submit, fill) => {
    const card = m.locator('.card', { hasText: title });
    const before = await card.locator('.item').count();
    const form = card.locator('form', { hasText: submit });
    await fill(form);
    await form.locator(`button:text-is("${submit}")`).click();
    await m.waitForFunction(([t, k]) => [...document.querySelectorAll('.card')].find((c) => c.textContent.includes(t))?.querySelectorAll('.item').length > k, [title, before]);
  };
  for (const d of [0, 1]) await add('活動日期', '新增一天', async (f) => {
    await f.locator('[name=date]').fill(taipei(d));
    await f.locator('[name=start]').fill('00:00');
    await f.locator('[name=end]').fill('00:00');
  });
  for (const [name, total] of [['簽名海報', '1'], ['貼紙', '200'], ['手燈', '30']]) await add('哪一天可換', '新增禮品', async (f) => {
    await f.locator('[name=name]').fill(name);
    await f.locator('[name=total]').fill(total);
  });
  const codes = {};
  for (const [label, role] of [['A 櫃台', 'staff'], ['B 櫃台', 'staff'], ['主管', 'admin']]) {
    await add('權限', '新增並產生代碼', async (f) => { await f.locator('[name=label]').fill(label); await f.locator('[name=role]').selectOption(role); });
    codes[label] = await m.textContent('.newcode b');
  }
  assert.equal(await m.locator('.day').count(), 2, '兩天都有建立');
  assert.equal(await m.inputValue('[name=purge_days]'), '14', '新增其他資料不會清掉尚未儲存的內容');
  assert(await m.isChecked('[name=limit_per][value=day]'), '分日多次兌換有存下來');
  await m.screenshot({ path: join(dir, '5-admin.png') });
  await m.setViewportSize({ width: 1100, height: 900 });
  await m.screenshot({ path: join(dir, '6-admin-wide.png'), fullPage: true });

  const [a, b, boss] = [await open(codes['A 櫃台']), await open(codes['B 櫃台']), await open(codes['主管'])];
  const gift = async (page, name) => { await page.click(`.gift:has-text("${name}")`); await page.click(`.gift.armed:has-text("${name}")`); };

  await snap(a, '1-camera');
  await shoot(a, story('some.fan_01'), '可以領');
  await snap(a, '2-available');
  assert(await a.isDisabled(SUBMIT), '沒有勾選限動正確時不能登記');
  await a.check('.check input');
  await a.click(SUBMIT);
  await a.waitForSelector('#sheet h2:text-is("點選要兌換的禮品")');
  await a.click('.gift:has-text("簽名海報")');
  await snap(a, '3-gifts');
  await a.click('.gift.armed');
  await a.waitForSelector('.used:has-text("簽名海報")');
  await snap(a, '3b-gift-used');

  await shoot(b, story('some.fan_01'), '還有禮品可換');
  await b.click('text=查看禮品');
  assert.equal(await b.locator('.gift:has-text("簽名海報")').count(), 0, '另一支手機看到海報已兌換');
  await gift(b, '貼紙');
  await b.waitForSelector('#sheet h2:text-is("兌換完成")');
  await b.click('text=下一位');
  await gift(a, '手燈'); // A 的畫面是舊的，伺服器要擋下
  await a.waitForSelector('#sheet h2:text-is("兌換完成")');
  assert.equal(await a.locator('.used').count(), 2, '不會換到第三種');
  await a.click('text=下一位');

  await shoot(b, story('some.fan_01'), '已經領過');
  await snap(b, '4-duplicate');
  await b.click('text=下一位');
  await shoot(boss, story('some.fan_01'), '已經領過');
  await boss.click('text=主管更正');
  await boss.click('text=復原「貼紙」');
  await boss.waitForSelector('#sheet h2:text-is("點選要兌換的禮品")');
  await boss.click('text=先到這裡，之後再換');

  await shoot(b, story('some.fan_0l', { confident: false }), '有很像的帳號領過');
  await b.click('text=重拍');
  await shoot(b, story(null, { ownStory: true }), '這個畫面沒有帳號');
  await b.click('text=限動正確，接著拍個人檔案');
  await shoot(b, story('new.fan', { screen: 'ig_profile', mentions: [], posted: null }), '可以領');
  assert(await b.isChecked('.check input'), '補拍個人檔案時沿用已確認的限動');
  await b.check('.check input');
  await b.click(SUBMIT);
  await b.waitForSelector('.gift:has-text("簽名海報"):disabled');
  await b.click('text=未中獎／不兌換');
  await b.waitForSelector('#sheet h2:text-is("兌換完成")');
  await b.click('text=下一位');

  await shoot(b, story('x', { screen: 'facebook' }), '手動核對');
  await b.fill('#m-account', 'https://www.facebook.com/profile.php?id=1000123');
  await b.click('text=查詢');
  await b.waitForSelector('#sheet h2:text-is("可以領")');
  await b.click('text=重拍');

  await b.context().setOffline(true);
  await b.click('#shoot');
  await b.waitForSelector('text=連線中斷');
  assert.deepEqual(errors, []);
  console.log(`流程測試通過，截圖在 ${dir}`);
} catch (e) {
  // 失敗時留下每一頁的畫面，方便查原因。
  for (const [i, page] of (browser?.contexts() ?? []).flatMap((c) => c.pages()).entries()) await page.screenshot({ path: join(dir, `failed-${i}.png`), fullPage: true });
  console.error(`失敗畫面在 ${dir}`);
  throw e;
} finally {
  await browser?.close();
  process.kill(-server.pid);
}
