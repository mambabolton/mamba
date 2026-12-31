// 產生一張傾斜、反光的模擬手機照片，當成假鏡頭的畫面。
import { execFileSync } from 'node:child_process';

export async function fakeCamera(browser, dir) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  await page.setContent(`<body style="margin:0;height:1920px;background:linear-gradient(140deg,#7a6652,#3b3029);display:grid;place-items:center;font-family:sans-serif;perspective:1800px;overflow:hidden">
    <div style="width:700px;height:1440px;border-radius:80px;border:16px solid #111;overflow:hidden;position:relative;color:#fff;background:linear-gradient(#5b3a8c,#d2607a 60%,#e9a15b);transform:rotateY(18deg) rotateX(8deg) rotate(4deg);filter:blur(1.1px) contrast(.85)">
      <div style="position:absolute;top:70px;left:24px;right:24px;height:4px;background:#fffb"></div>
      <div style="position:absolute;top:96px;left:28px;display:flex;gap:16px;align-items:center;font-size:27px;font-weight:600"><i style="width:62px;height:62px;border-radius:50%;background:#cde"></i>some.fan_01<span style="opacity:.7">3 小時</span></div>
      <div style="position:absolute;top:360px;left:90px;width:520px;background:#fff;color:#111;border-radius:24px;font-size:25px"><div style="padding:18px">demo.artist</div><div style="height:560px;background:#246"></div></div>
      <div style="position:absolute;top:1080px;left:220px;font-size:34px;background:#fff;color:#a3c;padding:8px 16px">@demo.artist</div>
      <div style="position:absolute;inset:0;background:linear-gradient(115deg,transparent 30%,#fff5 42%,transparent 55%)"></div>
    </div></body>`);
  await page.screenshot({ path: `${dir}/scene.jpg`, type: 'jpeg', quality: 88 });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', `${dir}/scene.jpg`, '-t', '1', '-r', '5', '-pix_fmt', 'yuv420p', `${dir}/cam.y4m`]);
}
