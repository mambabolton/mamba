// 用模擬的 Google 環境走完整個現場流程。需要 Playwright；執行：npm run e2e
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../../scripts/build.mjs';
import { google } from '../google.mjs';
import { takePhoto } from './scene.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = mkdtempSync(join(tmpdir(), 'story-draw-'));
const PORT = 8799;
const URL_ = `http://localhost:${PORT}`;
let ocr = '';
const g = google({ ocrText: () => ocr });
const files = build();
// 代替 google.script.run，把呼叫轉給模擬環境。
const STUB = `<script>window.google={script:{run:{withSuccessHandler(ok){return{withFailureHandler(fail){return{api(req){fetch('/run',{method:'POST',body:JSON.stringify(req)}).then(r=>r.text()).then(ok,fail)}}}}}}}}</script>`;
const server = createServer(async (req, res) => {
  if (req.url === '/run') {
    let body = '';
    for await (const part of req) body += part;
    return res.end(g.env.api(JSON.parse(body)));
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(files['index.html'].replace('<head>', `<head>${STUB}`));
}).listen(PORT);
const ADMIN_KEY = g.adminKey;
let browser;
try {
  browser = await chromium.launch();
  const photo = await takePhoto(browser, dir);
  const errors = [];
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(URL_);
    await page.waitForSelector('#scan:not([hidden])');
    return page;
  };
  const TAGS = '\ndemo.artist\n@demo.artist\n#新專輯Live';
  /** 拍照、等文字辨識填好帳號，再查詢。 */
  const shoot = async (page, account, title, tags = TAGS) => {
    ocr = `9:41 5G\n${account} 3 小時${tags}`;
    await page.setInputFiles('#file', photo);
    await page.waitForFunction((v) => document.getElementById('m-account')?.value === v, account);
    await page.click('text=查詢');
    await page.waitForSelector(`#sheet h2:text-is("${title}")`);
  };
  const snap = (page, name) => page.screenshot({ path: join(dir, `${name}.png`) });
  const SUBMIT = 'text=確認登記，選擇禮品';
  // 在管理頁建立兩天的活動。日期取台灣的今天與明天，今天整天開放。
  const taipei = (days) => new Date(Date.now() + 8 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
  const m = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  m.setDefaultTimeout(10_000);
  m.on('pageerror', (e) => errors.push(e.message));
  await m.goto(URL_);
  await m.waitForSelector('text=今天沒有活動');
  await m.screenshot({ path: join(dir, '0-start.png') });
  await m.click('#start .open-admin');
  await m.waitForSelector('#key');
  await m.screenshot({ path: join(dir, '0b-password.png') });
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
  await go('設定');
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
  await go('設定');
  assert.equal(await m.inputValue('[name=purge_days]'), '14', '新增其他資料不會清掉尚未儲存的內容');
  assert(await m.isChecked('[name=limit_per][value=day]') && await m.isChecked('[name=share_rule][value=all]'), '規則有存下來');

  const [a, b] = [await open(), await open()];
  const gift = async (page, name) => { await page.click(`.gift:has-text("${name}")`); await page.click(`.gift.armed:has-text("${name}")`); };

  await snap(a, '1-home');
  ocr = '';
  await a.setInputFiles('#file', photo);
  await a.waitForSelector('text=照片上讀不到帳號');
  await a.click('text=重拍');
  ocr = `some.fan_01 3 小時${TAGS}`;
  await a.setInputFiles('#file', photo);
  await a.waitForSelector('text=已填入讀到的帳號');
  await snap(a, '1b-read');
  await a.click('text=重拍');
  await shoot(a, 'some.fan_01', '可以領');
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

  await shoot(b, 'some.fan_01', '還有禮品可換');
  await b.click('text=查看禮品');
  assert.equal(await b.locator('.gift:has-text("簽名海報")').count(), 0, '另一支手機看到海報已兌換');
  await gift(b, '貼紙');
  await b.waitForSelector('#sheet h2:text-is("兌換完成")');
  await b.click('text=下一位');
  await gift(a, '手燈'); // A 的畫面是舊的，伺服器要擋下
  await a.waitForSelector('#sheet h2:text-is("兌換完成")');
  assert.equal(await a.locator('.used').count(), 2, '不會換到第三種');
  await a.click('text=下一位');

  await shoot(a, 'late.fan', '可以領');
  await a.check('.check input');
  await a.click(SUBMIT);
  await a.waitForSelector('.gift:disabled:has-text("貼紙"):has-text("已換完")');
  await snap(a, '3c-sold-out');
  await a.click('text=未中獎／不兌換');
  await a.click('text=下一位');
  await a.waitForSelector('#low:has-text("貼紙已換完")');

  await shoot(b, 'some.fan_01', '已經領過');
  await snap(b, '4-duplicate');
  await b.click('text=下一位');
  await shoot(b, 'some.fan_01', '已經領過');
  await b.click('text=按錯了，要更正');
  await b.click('text=復原「貼紙」');
  await b.waitForSelector('#sheet h2:text-is("點選禮品")');
  await b.click('text=先到這裡，之後再換');

  await shoot(b, 'no.tag', '可以領', '\n@demo.artist');
  await b.waitForSelector('text=#新專輯Live 沒看到');
  await b.waitForSelector('.warn');
  await b.click('text=取消');

  await shoot(b, 'some.fan_0l', '有很像的帳號領過');
  await b.click('text=取消');
  ocr = '你的限時動態 3 小時';
  await b.setInputFiles('#file', photo);
  await b.waitForSelector('text=這個畫面只有「你的限時動態」');
  await b.click('text=畫面沒有帳號，再拍個人檔案');
  await b.waitForSelector('text=現在拍粉絲的個人檔案頁');
  await shoot(b, 'new.fan', '可以領', '');
  assert(await b.isChecked('.check input'), '補拍個人檔案時沿用已確認的限動');
  assert.equal(await b.locator('.warn').count(), 0);
  await b.check('.check input');
  await b.click(SUBMIT);
  await b.click('text=未中獎／不兌換');
  await b.waitForSelector('#sheet h2:text-is("兌換完成")');
  await b.click('text=下一位');

  await b.click('#manual');
  await b.fill('#m-account', 'https://www.facebook.com/profile.php?id=1000123');
  await b.click('text=查詢');
  await b.waitForSelector('#sheet h2:text-is("可以領")');
  await b.click('text=取消');

  await go('統計');
  await m.click('text=更新');
  await m.waitForFunction(() => document.querySelector('.totals b')?.textContent === '1');
  assert.deepEqual(await m.locator('tr.sum td').allTextContents(), ['1', '1', '0'], '整個活動、第一天、第二天');
  await m.screenshot({ path: join(dir, '5-admin.png') });
  await m.setViewportSize({ width: 1100, height: 760 });
  await m.screenshot({ path: join(dir, '6-admin-wide.png') });
  const own = [...g.books.values()].find((b) => b.name === '新專輯簽唱會 兌換紀錄');
  assert.ok((await m.getAttribute('a:text-is("試算表")', 'href')).includes(own.id));
  assert.ok((await m.getAttribute('a:text-is("資料夾")', 'href')).includes(own.parent.id));
  assert.ok(own.table('統計').some((r) => r.slice(0, 4).join() === '簽名海報,1,1,0'));
  const folder = [...g.folders.values()].find((f) => f.parent === own.parent);
  const saved = Object.fromEntries(['some.fan_01', 'late.fan', 'new.fan'].map((n) => [n, folder.files.filter((f) => f.name.includes(n)).length]));
  assert.deepEqual(saved, { 'some.fan_01': 1, 'late.fan': 1, 'new.fan': 2 }, '重拍的照片不存，補拍個人檔案時兩張都存');

  // 從後台回到現場；重新打開後台不用再輸入密碼；同一天有兩場時可以選
  await m.setViewportSize({ width: 390, height: 844 });
  await m.click('[aria-label=回活動列表]');
  await m.screenshot({ path: join(dir, '6b-list.png') });
  await m.click('[aria-label=回現場畫面]');
  await m.waitForSelector('#scan:not([hidden])');
  assert(await m.isHidden('#switch'), '只有一場活動時不用選');
  await m.click('#scan .open-admin');
  await m.click('button:has-text("建立活動")');
  await m.fill('[name=name]', '第二場活動');
  await m.click('button:text-is("建立")');
  await m.waitForSelector('h1:text-is("第二場活動")');
  await go('日期');
  await m.fill('[name=from]', taipei(0));
  await m.click('button:text-is("新增日期")');
  await m.waitForSelector('.day');
  await m.click('[aria-label=回活動列表]');
  await m.click('[aria-label=回現場畫面]');
  await m.waitForSelector('#scan:not([hidden])');
  await m.click('#switch');
  await m.waitForSelector('text=選擇現在的活動');
  await m.screenshot({ path: join(dir, '0c-choose.png') });
  await m.click('#choices button:has-text("第二場活動")');
  await m.waitForSelector('#campaign:text-is("第二場活動")');
  await m.reload();
  await m.waitForSelector('#campaign:text-is("第二場活動")');

  await b.context().setOffline(true);
  await b.click('#manual');
  await b.fill('#m-account', 'off.line');
  await b.click('text=查詢');
  await b.waitForSelector('text=連線中斷');
  // 刪除活動
  await m.click('#scan .open-admin');
  const remove = async (name, typed) => {
    await m.click(`.campaign:has-text("${name}")`);
    await go('設定');
    await m.click('text=刪除這場活動');
    if (typed) { await m.fill('[name=confirm]', typed); await m.locator('[name=confirm]').scrollIntoViewIfNeeded(); await m.screenshot({ path: join(dir, '7b-delete.png') }); }
    await m.click('button:text-is("確定刪除")');
  };
  await remove('第二場活動');
  await m.waitForFunction(() => document.querySelectorAll('.campaign').length === 1);
  await remove('新專輯簽唱會', '打錯');
  await m.waitForSelector('text=名稱不一樣，沒有刪除');
  await m.fill('[name=confirm]', '新專輯簽唱會');
  await m.click('button:text-is("確定刪除")');
  await m.waitForSelector('text=還沒有活動');

  assert.deepEqual(errors, []);
  console.log(`流程測試通過，截圖在 ${dir}`);
} catch (e) {
  // 失敗時留下每一頁的畫面，方便查原因。
  for (const [i, page] of (browser?.contexts() ?? []).flatMap((c) => c.pages()).entries()) await page.screenshot({ path: join(dir, `failed-${i}.png`), fullPage: true });
  console.error(`失敗畫面在 ${dir}`);
  throw e;
} finally {
  await browser?.close();
  server.close();
}
