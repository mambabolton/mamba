// 在手機上直接讀字：先找出文字的位置，再逐行辨識。影像不會離開手機。
// 模型是 PaddleOCR PP-OCRv4（Apache 2.0），用 ONNX Runtime Web（MIT）執行。

/** 下載後存在手機裡，下次打開不用再下載。換模型時改名稱裡的版本。 */
const MODEL_CACHE = 'reader-1';
async function modelFile(name, onBytes) {
  const url = new URL(`reader/${name}`, location.href.split('#')[0]).href;
  const cache = await globalThis.caches?.open(MODEL_CACHE).catch(() => null);
  const kept = await cache?.match(url);
  if (kept) { const bytes = await kept.arrayBuffer(); onBytes(bytes.byteLength); return bytes; }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name} ${res.status}`);
  const parts = [];
  const stream = res.body.getReader();
  for (let r = await stream.read(); !r.done; r = await stream.read()) { parts.push(r.value); onBytes(r.value.length); }
  const blob = new Blob(parts);
  await cache?.put(url, new Response(blob)).catch(() => {}); // 空間不足時照常使用，下次再下載
  return blob.arrayBuffer();
}

async function loadReader(onProgress = () => {}) {
  if (!globalThis.ort) await new Promise((ok, fail) => document.head.append(el('script', { src: 'reader/ort.wasm.min.js', onload: ok, onerror: fail })));
  const TOTAL = 30_400_000;
  let got = 0;
  const onBytes = (n) => { got += n; onProgress(Math.min(0.99, got / TOTAL)); };
  const [wasm, det, rec, keys] = await Promise.all(['ort-wasm-simd-threaded.wasm', 'det.onnx', 'rec.onnx', 'keys.txt'].map((f) => modelFile(f, onBytes)));
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.wasmPaths = new URL('reader/', location.href.split('#')[0]).href;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = true; // 在背景執行，畫面才不會卡住
  const open = (bytes) => ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  const detector = await open(det);
  const recognizer = await open(rec);
  return createReader(detector, recognizer, new TextDecoder().decode(keys));
}

/**
 * 模型有時漏掉帳號和時間中間的空白，「name_01 3 小時」會變成 name_013小时。
 * 時間一定是「小時、分鐘」前面的一到兩個數字，所以在這兩個位置裡找間隔最大的地方補回空白。
 */
function splitAge(found) {
  const text = found.map((f) => f.c);
  const gap = (i) => found[i].t - found[i - 1].t;
  const usual = found.slice(1).map((_, i) => gap(i + 1)).sort((a, b) => a - b)[(found.length - 1) >> 1];
  const unit = text.findIndex((c, i) => i > 1 && /[小分秒天]/.test(c) && /\d/.test(text[i - 1]));
  if (unit > 1) {
    const spots = [unit - 1, ...(unit > 2 && /\d/.test(text[unit - 2]) ? [unit - 2] : [])].filter((i) => /[A-Za-z0-9._]/.test(text[i - 1]));
    // 兩位數前面已經有空白時（01 12小時），不用再補
    const at = spots.sort((a, b) => gap(b) - gap(a))[0];
    if (at && !(spots.length < 2 && /\d/.test(text[unit - 2] ?? '')) && gap(at) > usual * 1.3) text[at] = ` ${text[at]}`;
  }
  return text.join('');
}

function createReader(detector, recognizer, keys) {
  const chars = ['', ...keys.replace(/\r/g, '').replace(/\n$/, '').split('\n'), ' '];
  const small = document.createElement('canvas');
  const strip = document.createElement('canvas');
  const contextOf = (canvas, w, h) => { canvas.width = w; canvas.height = h; return canvas.getContext('2d', { willReadFrequently: true }); };
  const tensor = (ctx, w, h, mean, std) => {
    const { data } = ctx.getImageData(0, 0, w, h);
    const n = w * h;
    const out = new Float32Array(3 * n);
    for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) out[c * n + i] = (data[i * 4 + 2 - c] / 255 - mean[c]) / std[c]; // 模型用 BGR
    return new ort.Tensor('float32', out, [1, 3, h, w]);
  };
  const run = async (session, input) => (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]];

  /** 找出每一行字的中心、大小與傾斜角度。 */
  async function detect(src, side) {
    const k = Math.min(1, side / Math.max(src.width, src.height));
    const fit = (v) => Math.max(32, Math.round(v * k / 32) * 32);
    const w = fit(src.width);
    const h = fit(src.height);
    const ctx = contextOf(small, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    const { data: map } = await run(detector, tensor(ctx, w, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]));
    const seen = new Uint8Array(w * h);
    const boxes = [];
    for (let start = 0; start < map.length; start++) {
      if (seen[start] || map[start] < 0.3) continue;
      const points = [start];
      seen[start] = 1;
      let sum = 0;
      let mx = 0;
      let my = 0;
      for (let i = 0; i < points.length; i++) {
        const x = points[i] % w;
        const y = (points[i] / w) | 0;
        sum += map[points[i]]; mx += x; my += y;
        for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) {
          const q = Y * w + X;
          if (!seen[q] && map[q] >= 0.3) { seen[q] = 1; points.push(q); }
        }
      }
      const n = points.length;
      if (n < 20 || sum / n < 0.5) continue;
      mx /= n; my /= n;
      let xx = 0;
      let yy = 0;
      let xy = 0;
      for (const p of points) { const dx = p % w - mx; const dy = ((p / w) | 0) - my; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
      let angle = 0.5 * Math.atan2(2 * xy, xx - yy);
      if (Math.abs(angle) > Math.PI / 4) angle = 0;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      let [u0, u1, v0, v1] = [1e9, -1e9, 1e9, -1e9];
      for (const p of points) {
        const dx = p % w - mx;
        const dy = ((p / w) | 0) - my;
        const u = dx * cos + dy * sin;
        const v = dy * cos - dx * sin;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      }
      const bw = u1 - u0 + 1;
      const bh = v1 - v0 + 1;
      const grow = bw * bh * 1.6 / (bw + bh); // 模型找到的範圍比字小，往外擴
      const u = (u0 + u1) / 2;
      const v = (v0 + v1) / 2;
      const sx = src.width / w;
      const sy = src.height / h;
      boxes.push({ x: (mx + u * cos - v * sin + 0.5) * sx, y: (my + u * sin + v * cos + 0.5) * sy, w: (bw + grow) * sx, h: (bh + grow) * sy, angle });
    }
    return boxes.sort((a, b) => a.y - b.y);
  }

  async function recognize(src, box) {
    const w = Math.max(16, Math.min(960, Math.round(48 * box.w / box.h)));
    const ctx = contextOf(strip, w, 48);
    ctx.setTransform(w / box.w, 0, 0, 48 / box.h, w / 2, 24);
    ctx.rotate(-box.angle);
    ctx.translate(-box.x, -box.y);
    ctx.drawImage(src, 0, 0);
    const { data, dims: [, steps, classes] } = await run(recognizer, tensor(ctx, w, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]));
    const found = [];
    let last = 0;
    let score = 0;
    for (let t = 0; t < steps; t++) {
      let best = 0;
      for (let i = 1; i < classes; i++) if (data[t * classes + i] > data[t * classes + best]) best = i;
      if (best && best !== last) { found.push({ c: chars[best], t }); score += data[t * classes + best]; }
      last = best;
    }
    return { ...box, text: splitAge(found), score: found.length ? score / found.length : 0 };
  }

  return {
    /** 讀出畫面上的每一行字，由上到下。 */
    async read(src, side = 960) {
      const boxes = (await detect(src, side)).filter((b) => b.w > b.h).slice(0, 16);
      const lines = [];
      for (const box of boxes) lines.push(await recognize(src, box));
      return lines.filter((l) => l.text && l.score > 0.6);
    },
  };
}
