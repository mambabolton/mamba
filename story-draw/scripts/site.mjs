// 準備即時掃描網站：把網頁、辨識模型與執行程式放進同一個資料夾。套件版本固定在 package.json。
// 執行：npm install && npm run site
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { build } from './build.mjs';

const root = new URL('..', import.meta.url);
const out = new URL('dist/site/', root);
mkdirSync(new URL('reader/', out), { recursive: true });
writeFileSync(new URL('index.html', out), build()['site/index.html']);
const models = 'node_modules/@gutenye/ocr-models/assets/';
const runtime = 'node_modules/onnxruntime-web/dist/';
for (const [from, to] of [
  [`${models}ch_PP-OCRv4_det_infer.onnx`, 'det.onnx'], [`${models}ch_PP-OCRv4_rec_infer.onnx`, 'rec.onnx'], [`${models}ppocr_keys_v1.txt`, 'keys.txt'],
  [`${runtime}ort.wasm.min.js`, 'ort.wasm.min.js'], [`${runtime}ort-wasm-simd-threaded.mjs`, 'ort-wasm-simd-threaded.mjs'], [`${runtime}ort-wasm-simd-threaded.wasm`, 'ort-wasm-simd-threaded.wasm'],
]) copyFileSync(new URL(from, root), new URL(`reader/${to}`, out));
writeFileSync(new URL('reader/NOTICE.txt', out), 'det.onnx, rec.onnx, keys.txt: PaddleOCR PP-OCRv4 (Apache-2.0, https://github.com/PaddlePaddle/PaddleOCR), packaged by @gutenye/ocr-models (MIT)\nort*: ONNX Runtime Web (MIT, https://github.com/microsoft/onnxruntime)\n');
console.log('dist/site 已備妥');
