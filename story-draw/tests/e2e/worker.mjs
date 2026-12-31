// 只供本機測試：以預先指定的內容代替付費辨識，其餘程式與正式版相同。
import { createApp } from '../../src/app.mjs';

let seen = null;
let lastImage = '';
const app = createApp({ recognize: async (image) => { lastImage = image; if (!seen) throw new Error('down'); return seen; } });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/__seen') { seen = await request.json(); return new Response('ok'); }
    if (pathname === '/api/__image') return new Response(lastImage);
    return app.fetch(request, env);
  },
};
