// 用假鏡頭測試即時掃描：真的執行辨識模型，Google 伺服器用模擬的。需先 npm install && npm run site
// 執行：npm run e2e:live，或 STORIES=資料夾 npm run e2e:live 改用資料夾裡的 01.jpg 到 10.jpg
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { google } from '../google.mjs';
import { takePhoto } from './scene.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = mkdtempSync(join(tmpdir(), 'story-live-'));
const site = new URL('../../dist/site/', import.meta.url).pathname;
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm' };
const server = createServer((req, res) => {
  const path = join(site, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!existsSync(path)) { res.writeHead(404); return res.end(); }
  res.setHeader('content-type', TYPES[path.split('.').pop()] ?? 'application/octet-stream');
  res.end(readFileSync(path));
}).listen(8798);
const KEY = 'AKfycb_test_deployment_id_000';
const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
const g = google();
const admin = (method, path, body) => g.api({ route: 'admin', code: g.adminKey, method, path, body });
function campaign(rules) {
  for (const c of admin('GET', 'campaigns').campaigns) admin('DELETE', `campaigns/${c.id}`, { confirm: c.name });
  const { id } = admin('POST', 'campaigns', { name: '即時掃描', official_ig: '', hashtag: '', share_rule: 'any', limit_per: 'campaign', max_gifts: 1, purge_days: 30, ...rules });
  admin('POST', `campaigns/${id}/days`, { from: today, to: today });
  admin('POST', `campaigns/${id}/gifts`, { name: '海報', day_id: null });
}
/** 打開鏡頭對準一張圖，直到出現查詢結果。 */
async function scan(jpg, name, after) {
  const clip = join(dir, `${name}.mjpeg`);
  copyFileSync(jpg, clip);
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`] });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'], reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.route('https://script.google.com/**', (route) => {
      assert.ok(route.request().url().endsWith(`/macros/s/${KEY}/exec`));
      route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: g.env.doPost({ postData: { contents: route.request().postData() } }).text });
    });
    // 真實手機直拿時，要求 1920×1080 會得到 1080×1920；假鏡頭不會轉向，所以在這裡對調。
    await page.addInitScript(() => {
      const media = navigator.mediaDevices;
      const real = media.getUserMedia.bind(media);
      media.getUserMedia = ({ video: { width, height, ...rest }, ...other }) => real({ ...other, video: { ...rest, width: height, height: width } });
    });
    await page.goto(`http://localhost:8798/#k=${KEY}`);
    await page.waitForSelector('#scan:not([hidden])');
    if (name === 'scene') await page.screenshot({ path: join(dir, '1-home.png') });
    await page.click('#live');
    await page.waitForSelector('#camera-text:has-text("讀到")', { timeout: 20_000 }).catch(async (e) => { await page.screenshot({ path: join(dir, 'failed.png') }); console.error(dir, errors, await page.innerText('body')); throw e; });
    const t = Date.now();
    await page.screenshot({ path: join(dir, `${name}-camera.png`) });
    await page.waitForSelector('#sheet .verdict');
    const result = { title: await page.textContent('#sheet h2'), handle: await page.textContent('#sheet .handle'), warn: await page.locator('#sheet .warn').count() > 0, ms: Date.now() - t };
    await page.screenshot({ path: join(dir, `${name}-result.png`) });
    await after?.(page);
    assert.deepEqual(errors, []);
    return result;
  } finally { await browser.close(); }
}
const redeem = async (page) => {
  await page.check('.check:last-of-type input');
  await page.click('text=確認登記，選擇禮品');
  await page.click('.gift');
  await page.click('.gift.armed');
  await page.waitForSelector('#sheet h2:text-is("兌換完成")');
  await page.waitForFunction(() => document.getElementById('upload').hidden);
};
try {
  if (process.env.STORIES) {
    campaign({ official_ig: 'googletaiwan', hashtag: 'googlepixel' });
    for (let i = 1; i <= 10; i++) {
      const no = String(i).padStart(2, '0');
      console.log(no, JSON.stringify(await scan(join(process.env.STORIES, `${no}.jpg`), no)));
    }
  } else {
    campaign({ official_ig: 'demo.artist' });
    const browser = await chromium.launch();
    const photo = await takePhoto(browser, dir);
    await browser.close();
    const first = await scan(photo, 'scene', redeem);
    assert.deepEqual([first.title, first.handle, first.warn], ['可以領', '@some.fan_01', false]);
    const again = await scan(photo, 'again');
    assert.deepEqual([again.title, again.handle], ['已經領過', '@some.fan_01']);
    const folder = [...g.folders.values()].find((f) => f.name === '照片');
    assert.equal(folder.files.length, 1, '掃描的畫面有存成照片');
  }
  console.log(`即時掃描測試通過，截圖在 ${dir}`);
} finally { server.close(); }
