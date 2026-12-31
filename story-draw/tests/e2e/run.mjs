// 用假鏡頭走完整個櫃台流程。需要 ffmpeg 與 Playwright；執行：npm run e2e
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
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
    await page.screenshot({ path: join(dir, '0-login.png') });
    await page.fill('#code', code);
    await page.click('text=開始');
    await page.waitForFunction(() => document.getElementById('video').videoWidth > 0);
    return page;
  };
  const story = (account, extra = {}) => ({ screen: 'ig_story', account, ownStory: false, confident: true, mentions: ['demo.artist'], hashtags: ['新專輯live'], posted: '3 小時', ...extra });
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
  await m.waitForSelector('text=還沒有活動');
  await m.screenshot({ path: join(dir, '8-empty.png') });
  await m.click('button:has-text("建立活動")');
  await m.fill('[name=name]', '新專輯簽唱會');
  assert(await m.isHidden('[name=official_ig]') && await m.isHidden('[name=share_rule]'), '沒勾選時不用填');
  await m.click('text=要加上標籤');
  assert(await m.isHidden('[name=share_rule]'), '只要標籤時，不用選擇一或都要');
  await m.click('text=要標註 IG 帳號');
  await m.fill('[name=official_ig]', '@demo.artist');
  await m.fill('[name=hashtag]', '#新專輯Live');
  await m.check('[name=share_rule][value=all]');
  await m.check('[name=limit_per][value=day]');
  await m.fill('[name=max_gifts]', '2');
  await m.screenshot({ path: join(dir, '7-admin-rules.png'), fullPage: true });
  await m.click('button:text-is("建立")');
  await m.waitForSelector('h1:text-is("新專輯簽唱會")');
  const go = (name) => m.click(`[role=tab]:text-is("${name}")`);
  await go('規則');
  await m.fill('[name=purge_days]', '14'); // 尚未儲存，下面新增其他資料後仍要保留
  await go('日期');
  await m.fill('[name=from]', taipei(0));
  await m.fill('[name=to]', taipei(1));
  await m.click('button:text-is("新增日期")');
  await m.waitForFunction(() => document.querySelectorAll('.day').length === 2);
  await go('禮品');
  for (const [i, name] of ['簽名海報', '貼紙', '手燈'].entries()) {
    await m.fill('#panel-gifts form[id^=new-gift] [name=name]', name);
    const quota = { 簽名海報: '5', 貼紙: '1' }[name];
    if (quota) {
      await m.click('#panel-gifts form[id^=new-gift] >> text=限量兌換');
      await m.fill('#panel-gifts form[id^=new-gift] [name=quota]', quota);
    }
    await m.click('button:text-is("新增禮品")');
    await m.waitForFunction((n) => document.querySelectorAll('.gift-row').length === n, i + 1);
  }
  await m.screenshot({ path: join(dir, '9-admin-gifts.png') });
  await go('工作人員');
  const codes = {};
  for (const label of ['A 櫃台', 'B 櫃台']) {
    await m.fill('#panel-staff [name=label]', label);
    await m.click('button:text-is("新增並產生代碼")');
    await m.waitForSelector(`.newcode:has-text("${label}")`);
    codes[label] = await m.textContent('.newcode b');
  }
  await go('規則');
  assert.equal(await m.inputValue('[name=purge_days]'), '14', '新增其他資料不會清掉尚未儲存的內容');
  assert(await m.isChecked('[name=limit_per][value=day]') && await m.isChecked('[name=share_rule][value=all]'), '規則有存下來');

  const [a, b] = [await open(codes['A 櫃台']), await open(codes['B 櫃台'])];
  const gift = async (page, name) => { await page.click(`.gift:has-text("${name}")`); await page.click(`.gift.armed:has-text("${name}")`); };

  await snap(a, '1-camera');
  await shoot(a, story('some.fan_01'), '可以領');
  assert.equal(await a.locator('.chip.yes').count(), 2, '標註和標籤都有');
  await snap(a, '2-available');
  assert(await a.isDisabled(SUBMIT), '沒有勾選限動正確時不能登記');
  await a.check('.check input');
  await a.click(SUBMIT);
  await a.waitForSelector('#sheet h2:text-is("點選禮品")');
  await a.waitForSelector('.gift.low:has-text("只剩 5 份")');
  await a.waitForSelector('.gift.last:has-text("只剩 1 份")');
  await snap(a, '3a-gifts-left');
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

  await shoot(a, story('late.fan'), '可以領');
  await a.check('.check input');
  await a.click(SUBMIT);
  await a.waitForSelector('.gift:disabled:has-text("貼紙"):has-text("已換完")');
  await snap(a, '3c-sold-out');
  await a.click('text=未中獎／不兌換');
  await a.click('text=下一位');
  await a.waitForSelector('#low:has-text("貼紙已換完")');

  await shoot(b, story('some.fan_01'), '已經領過');
  await snap(b, '4-duplicate');
  await b.click('text=下一位');
  await shoot(b, story('some.fan_01'), '已經領過');
  await b.click('text=按錯了，要更正');
  await b.click('text=復原「貼紙」');
  await b.waitForSelector('#sheet h2:text-is("點選禮品")');
  await b.click('text=先到這裡，之後再換');

  await shoot(b, story('no.tag', { hashtags: [] }), '可以領');
  await b.waitForSelector('text=#新專輯Live 沒看到');
  await b.waitForSelector('.warn');
  await b.click('text=重拍');

  await shoot(b, story('some.fan_0l', { confident: false }), '有很像的帳號領過');
  await b.click('text=重拍');
  await shoot(b, story(null, { ownStory: true }), '這個畫面沒有帳號');
  await b.click('text=限動正確，接著拍個人檔案');
  await shoot(b, story('new.fan', { screen: 'ig_profile', mentions: [], posted: null }), '可以領');
  assert(await b.isChecked('.check input'), '補拍個人檔案時沿用已確認的限動');
  await b.check('.check input');
  await b.click(SUBMIT);
  await b.click('text=未中獎／不兌換');
  await b.waitForSelector('#sheet h2:text-is("兌換完成")');
  await b.click('text=下一位');

  await shoot(b, story('x', { screen: 'facebook' }), '手動核對');
  await b.fill('#m-account', 'https://www.facebook.com/profile.php?id=1000123');
  await b.click('text=查詢');
  await b.waitForSelector('#sheet h2:text-is("可以領")');
  await b.click('text=重拍');

  await go('統計');
  await m.click('text=更新');
  await m.waitForFunction(() => document.querySelector('.totals b')?.textContent === '1');
  assert.deepEqual(await m.locator('tr.sum td').allTextContents(), ['1', '1', '0'], '整個活動、第一天、第二天');
  await m.screenshot({ path: join(dir, '5-admin.png') });
  await m.setViewportSize({ width: 1100, height: 760 });
  await m.screenshot({ path: join(dir, '6-admin-wide.png') });
  const [file] = await Promise.all([m.waitForEvent('download'), m.click('text=下載表格')]);
  assert.match(readFileSync(await file.path(), 'utf8'), /"簽名海報","1","0","1"/);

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
