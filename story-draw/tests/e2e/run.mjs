// 用假鏡頭走完整個櫃台流程。需要 ffmpeg 與 Playwright；執行：npm run e2e
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

const day = 86_400_000;
const at = (days) => new Date(Date.now() + days * day).toISOString();
const campaign = { ...JSON.parse(readFileSync(join(root, 'scripts/campaign.example.json'), 'utf8')), starts_at: at(-1), ends_at: at(1), purge_after: at(30) };
writeFileSync(join(dir, 'c.json'), JSON.stringify(campaign));
const codes = Object.fromEntries(run(['scripts/new-campaign.mjs', join(dir, 'c.json'), join(dir, 'c.sql')]).trim().split('\n').map((l) => l.split('\t')));
for (const f of ['db/schema.sql', join(dir, 'c.sql')]) run([wrangler, 'd1', 'execute', 'story-draw', '--local', ...local, '--file', f]);

const server = spawn(process.execPath, [wrangler, 'dev', ...local, '--port', String(PORT)], { cwd: root, stdio: 'ignore', detached: true });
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
  const SUBMIT = 'text=確認登記，讓粉絲抽獎';
  const [a, b] = [await open(codes['A 櫃台']), await open(codes['B 櫃台'])];

  await snap(a, '1-camera');
  await shoot(a, story('some.fan_01'), '可以抽');
  await snap(a, '2-available');
  assert(await a.isDisabled(SUBMIT), '沒有勾選限動正確時不能登記');
  await a.check('.check input');
  await a.click(SUBMIT);
  await a.waitForSelector('text=已登記，請抽獎');
  await shoot(b, story('some.fan_01'), '已登記，還沒抽');
  await b.click('text=返回');
  await a.click('text=簽名海報');
  await a.waitForSelector('#sheet h2:text-is("完成")');
  await a.click('text=下一位');

  await shoot(b, story('some.fan_01'), '已經抽過');
  await snap(b, '3-duplicate');
  await b.click('text=下一位');
  await shoot(b, story('some.fan_0l', { confident: false }), '有很像的帳號抽過');
  await b.click('text=重拍');
  await shoot(b, story(null, { ownStory: true }), '這個畫面沒有帳號');
  await snap(b, '4-no-account');
  await b.click('text=限動正確，接著拍個人檔案');
  await shoot(b, story('new.fan', { screen: 'ig_profile', mentions: [], posted: null }), '可以抽');
  assert(await b.isChecked('.check input'), '補拍個人檔案時沿用已確認的限動');
  await b.click('text=重拍');

  await shoot(b, story('x', { screen: 'facebook' }), '手動核對');
  await b.fill('#m-account', 'https://www.facebook.com/profile.php?id=1000123');
  await b.click('text=查詢');
  await b.waitForSelector('text=可以抽');
  await b.check('.check input');
  await b.click(SUBMIT);
  await b.click('text=未中獎');
  await b.waitForSelector('#sheet h2:text-is("完成")');
  await b.click('text=下一位');

  await b.context().setOffline(true);
  await b.click('#shoot');
  await b.waitForSelector('text=連線中斷');
  assert.deepEqual(errors, []);
  console.log(`流程測試通過，截圖在 ${dir}`);
} finally {
  await browser?.close();
  process.kill(-server.pid);
}
