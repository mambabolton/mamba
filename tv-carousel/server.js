// TV Carousel server
// - 前台上傳: /            (手機 Pixel 用，大按鈕上傳)
// - 後台管理: /admin       (刪除、新增、拖曳排序、設定)
// - 電視播放: /tv          (直立電視全螢幕輪播，即時同步)
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin'; // 請務必改掉
const UPLOAD_PIN = process.env.UPLOAD_PIN || '';               // 留空 = 不需 PIN
const ROOT = __dirname;
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'playlist.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.avif'];
const VIDEO_EXT = ['.mp4', '.webm', '.mov', '.m4v', '.3gp', '.mkv'];
const MIME_EXT = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
  'image/heic': '.heic', 'image/heif': '.heif', 'image/avif': '.avif',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
  'video/3gpp': '.3gp', 'video/x-matroska': '.mkv',
};

// ---------- 資料存取 ----------
function loadDb() {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return {
      counter: 0, // 流水號，只增不減，不重複使用
      items: [],
      settings: { imageDuration: 8, shuffle: false, fit: 'contain', transition: 'fade' },
    };
  }
}
let db = loadDb();
function saveDb() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
saveDb();

function publicState() {
  return {
    version: Date.now(),
    settings: db.settings,
    items: db.items.map(({ id, seq, filename, originalName, type, size, uploadedAt }) => ({
      id, seq, filename, originalName, type, size, uploadedAt,
      url: '/media/' + encodeURIComponent(filename),
    })),
  };
}

// ---------- 即時推播 (Server-Sent Events) ----------
const clients = new Set();
function broadcast() {
  const payload = `event: playlist\ndata: ${JSON.stringify(publicState())}\n\n`;
  for (const res of clients) res.write(payload);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

// ---------- 上傳設定 ----------
function extFor(file) {
  const fromName = path.extname(file.originalname || '').toLowerCase();
  if (IMAGE_EXT.includes(fromName) || VIDEO_EXT.includes(fromName)) return fromName;
  return MIME_EXT[file.mimetype] || '';
}
function typeFor(file, ext) {
  if ((file.mimetype || '').startsWith('video/') || VIDEO_EXT.includes(ext)) return 'video';
  return 'image';
}

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    // 先用暫存名，寫入完成後再依流水號改名，確保編號依完成順序連續
    cb(null, 'tmp-' + crypto.randomBytes(8).toString('hex') + extFor(file));
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB
  fileFilter: (req, file, cb) => {
    const ok = /^(image|video)\//.test(file.mimetype || '') || extFor(file);
    cb(ok ? null : new Error('只接受圖片或影片檔'), Boolean(ok));
  },
});

function registerFiles(files) {
  const added = [];
  for (const f of files) {
    const ext = extFor(f) || path.extname(f.filename);
    db.counter += 1;
    const seq = db.counter;
    const filename = String(seq).padStart(4, '0') + ext; // 0001.jpg, 0002.mp4 ...
    fs.renameSync(f.path, path.join(UPLOAD_DIR, filename));
    const item = {
      id: crypto.randomUUID(),
      seq,
      filename,
      originalName: Buffer.from(f.originalname || '', 'latin1').toString('utf8'),
      type: typeFor(f, ext),
      size: f.size,
      uploadedAt: new Date().toISOString(),
    };
    db.items.push(item); // 新檔加在播放清單最後
    added.push(item);
  }
  saveDb();
  broadcast();
  return added;
}

// ---------- 驗證 ----------
function requireAdmin(req, res, next) {
  const hdr = req.headers.authorization || '';
  const [scheme, b64] = hdr.split(' ');
  if (scheme === 'Basic' && b64) {
    const pass = Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':');
    const a = Buffer.from(pass), b = Buffer.from(ADMIN_PASSWORD);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="TV Carousel Admin", charset="UTF-8"');
  res.status(401).send('需要後台密碼');
}
function requirePin(req, res, next) {
  if (!UPLOAD_PIN) return next();
  if ((req.headers['x-upload-pin'] || req.query.pin) === UPLOAD_PIN) return next();
  res.status(401).json({ error: 'PIN 錯誤' });
}

// ---------- 路由 ----------
const app = express();
app.use(express.json());

const page = (name) => (req, res) => res.sendFile(path.join(ROOT, 'public', name));
app.get('/', page('upload.html'));
app.get('/tv', page('tv.html'));
app.get('/admin', requireAdmin, page('admin.html'));
app.use('/static', express.static(path.join(ROOT, 'public')));
app.use('/media', express.static(UPLOAD_DIR, { maxAge: '1d' }));

app.get('/api/config', (req, res) => res.json({ pinRequired: Boolean(UPLOAD_PIN) }));
app.get('/api/playlist', (req, res) => res.json(publicState()));

app.get('/api/stream', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(`event: playlist\ndata: ${JSON.stringify(publicState())}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

// 前台上傳
app.post('/api/upload', requirePin, upload.array('files', 50), (req, res) => {
  const added = registerFiles(req.files || []);
  res.json({ added: added.map((i) => ({ seq: i.seq, filename: i.filename, type: i.type })) });
});

// 後台新增 (同一套流程，但需後台密碼)
app.post('/api/admin/upload', requireAdmin, upload.array('files', 50), (req, res) => {
  res.json({ added: registerFiles(req.files || []) });
});

// 刪除
app.delete('/api/admin/items/:id', requireAdmin, (req, res) => {
  const idx = db.items.findIndex((i) => i.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: '找不到項目' });
  const [item] = db.items.splice(idx, 1);
  fs.rm(path.join(UPLOAD_DIR, item.filename), { force: true }, () => {});
  saveDb();
  broadcast();
  res.json({ ok: true });
});

// 排序：傳入完整 id 陣列
app.put('/api/admin/order', requireAdmin, (req, res) => {
  const order = Array.isArray(req.body.order) ? req.body.order : null;
  if (!order) return res.status(400).json({ error: 'order 必須是陣列' });
  const byId = new Map(db.items.map((i) => [i.id, i]));
  const next = order.map((id) => byId.get(id)).filter(Boolean);
  for (const i of db.items) if (!next.includes(i)) next.push(i); // 避免遺漏
  db.items = next;
  saveDb();
  broadcast();
  res.json({ ok: true });
});

// 播放設定
app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const s = req.body || {};
  const cur = db.settings;
  if (s.imageDuration !== undefined) cur.imageDuration = Math.min(600, Math.max(1, Number(s.imageDuration) || 8));
  if (s.shuffle !== undefined) cur.shuffle = Boolean(s.shuffle);
  if (['contain', 'cover'].includes(s.fit)) cur.fit = s.fit;
  if (['fade', 'none'].includes(s.transition)) cur.transition = s.transition;
  saveDb();
  broadcast();
  res.json(cur);
});

app.use((err, req, res, next) => {
  if (req.files) for (const f of req.files) fs.rm(f.path, { force: true }, () => {});
  res.status(400).json({ error: err.message || '上傳失敗' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`TV Carousel 啟動於 http://0.0.0.0:${PORT}`);
  console.log(`  前台上傳  /        電視播放  /tv        後台管理  /admin`);
  if (ADMIN_PASSWORD === 'admin') console.log('  ⚠ 後台密碼仍為預設 "admin"，請設定環境變數 ADMIN_PASSWORD');
});
