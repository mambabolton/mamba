// 模擬 Apps Script 環境，在 Node 裡執行 dist 的伺服器程式。只實作用到的功能，並檢查常見的錯誤用法。
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { build } from '../scripts/build.mjs';

export function google({ now = () => new Date(), ocrText = () => '', before: before_ } = {}) {
  let locked = false;
  let guard = false; // 設定完成後，所有寫入都必須在鎖裡
  const books = new Map();
  const strict = () => { if (guard && !locked) throw new Error('沒有取得鎖就寫入試算表'); };
  const makeBook = (id, name) => {
  const sheets = new Map();
  const write = id === 'book' ? strict : () => {}; // 只有總表需要鎖
  const makeSheet = (name) => {
    const s = { cells: [], formats: [], rows: 1000, cols: 26 };
    const cell = (r, c) => s.cells[r]?.[c] ?? '';
    const sheet = {
      getName: () => name,
      getLastRow: () => { for (let r = s.cells.length; r > 0; r--) if (s.cells[r - 1]?.some((v) => v !== '' && v !== undefined)) return r; return 0; },
      getMaxRows: () => s.rows, getMaxColumns: () => s.cols,
      insertRowsAfter: (_, n) => { write(); s.rows += n; }, insertColumnsAfter: (_, n) => { s.cols += n; },
      deleteRow: (r) => { write(); s.cells.splice(r - 1, 1); s.formats.splice(r - 1, 1); s.rows -= 1; },
      clearContents: () => { write(); s.cells = []; }, setFrozenRows() {},
      getRange(row, col, h, w) {
        if (row < 1 || h < 1 || row + h - 1 > s.rows || col + w - 1 > s.cols) throw new Error('範圍超出試算表');
        const range = {
          getDisplayValues: () => Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => cell(row - 1 + r, col - 1 + c))),
          setNumberFormat(f) { write(); for (let r = 0; r < h; r++) s.formats[row - 1 + r] = f; return range; },
          setValues(values) {
            write();
            if (values.length !== h || values.some((v) => v.length !== w)) throw new Error('資料大小與範圍不符');
            values.forEach((line, r) => line.forEach((v, c) => {
              let t = String(v);
              if (/^[=+]/.test(t)) t = '#ERROR!';
              else if (t.startsWith("'")) t = t.slice(1);
              else if (s.formats[row - 1 + r] !== '@' && /^\d[\d-]*$/.test(t)) t = `已被改寫:${t}`; // 真的試算表會轉成日期或數字
              (s.cells[row - 1 + r] ??= [])[col - 1 + c] = t;
            }));
            return range;
          },
          setFontWeight: () => range,
        };
        return range;
      },
    };
    sheets.set(name, sheet);
    return sheet;
  };
    makeSheet('工作表1');
    const table = (n) => { const s = sheets.get(n); const last = s?.getLastRow(); return last ? s.getRange(1, 1, last, s.getMaxColumns()).getDisplayValues() : []; };
    const book = {
      id, name, trashed: false, table, sheets, getId: () => id, setSpreadsheetTimeZone() {}, setTrashed(v) { book.trashed = v; }, setName(v) { book.name = v; }, moveTo(f) { book.parent = f; },
      getSheetByName: (n) => sheets.get(n) ?? null, insertSheet: (n) => makeSheet(n), getSheets: () => [...sheets.values()],
      deleteSheet: (s) => { if (sheets.size < 2) throw new Error('不能刪除最後一個分頁'); sheets.delete(s.getName()); },
    };
    books.set(id, book);
    return book;
  };
  const book = makeBook('book', '限動兌換');
  const props = new Map();
  const folders = new Map();
  const makeFolder = (name) => {
    const f = { id: randomUUID(), name, files: [], trashed: false, access: 'PRIVATE' };
    f.getName = () => f.name; f.isTrashed = () => f.trashed; f.getSharingAccess = () => f.access;
    f.setName = (v) => { f.name = v; return f; }; f.moveTo = (to) => { f.parent = to; return f; };
    f.getId = () => f.id;
    f.setTrashed = (v) => { f.trashed = v; };
    f.createFolder = (n) => { const made = makeFolder(n); made.parent = f; return made; };
    f.createFile = (blob) => { f.files.push(blob); return { getUrl: () => `https://drive.google.com/file/${f.files.length}` }; };
    folders.set(f.id, f);
    return f;
  };
  const alerts = [];
  const triggers = [];
  const temp = new Set();
  let uiOpen = true;
  let typed = null;
  const chain = (name) => new Proxy({}, { get: (_, k) => (k === 'create' ? () => triggers.push({ getHandlerFunction: () => name }) : () => chain(name)) });
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(+now()); } }
  const env = {
    console: { error() {} }, Date: FakeDate,
    SpreadsheetApp: { openById: (id) => books.get(id), create: (n) => makeBook(randomUUID(), n), getActiveSpreadsheet: () => book, flush() {}, getUi: () => { if (!uiOpen) throw new Error('網頁裡沒有試算表介面'); return { ButtonSet: {}, Button: { OK: 'OK' }, prompt: () => ({ getSelectedButton: () => (typed === null ? 'CANCEL' : 'OK'), getResponseText: () => typed }), alert: (...a) => alerts.push(a.join('\n')) }; } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v), deleteProperty: (k) => props.delete(k), getProperties: () => Object.fromEntries(props) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { if (locked) throw new Error('重複取得鎖'); locked = true; return true; }, releaseLock: () => { locked = false; } }) },
    Utilities: {
      DigestAlgorithm: {}, Charset: {}, getUuid: randomUUID,
      computeDigest: (_, t) => [...new Int8Array(createHash('sha256').update(t).digest())],
      formatDate: (d) => new Date(+d + 8 * 3_600_000).toISOString().slice(0, 19).replace('T', ' '),
      base64Decode: (t) => Buffer.from(t, 'base64'), newBlob: (bytes, type, name) => ({ bytes, type, name }),
    },
    DriveApp: {
      Access: { PRIVATE: 'PRIVATE' }, getFolderById: (id) => folders.get(id), getFileById: (id) => books.get(id), createFolder: makeFolder,
      getFoldersByName: (n) => { const list = [...folders.values()].filter((f) => f.name === n); return { hasNext: () => list.length > 0, next: () => list.shift() }; },
    },
    Drive: { Files: { create: (file, blob, options) => { if (options) throw new Error('Invalid value for ocrLanguage'); const id = randomUUID(); temp.add(id); return { id }; }, remove: (id) => temp.delete(id) } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ text, setMimeType() { return this; } }) },
    DocumentApp: { openById: () => ({ getBody: () => ({ getText: () => ocrText() }) }) },
    ScriptApp: { getProjectTriggers: () => triggers, newTrigger: chain },
  };
  const context = vm.createContext(env);
  const before = new Set(Object.keys(context));
  vm.runInContext(build()['Code.gs'], context);
  const publicFunctions = Object.keys(context).filter((k) => !before.has(k) && !k.endsWith('_')).sort();
  before_?.({ book, makeFolder, props });
  const setup = () => { guard = false; uiOpen = true; context.setup(); guard = true; uiOpen = false; };
  setup();
  return {
    env: context, publicFunctions, props, folders, books, triggers, alerts, temp, setup,
    changePassword(text) { typed = text; uiOpen = true; context.changePassword(); uiOpen = false; },
    adminKey: props.get('ADMIN_KEY'),
    api: (req) => JSON.parse(context.api(JSON.parse(JSON.stringify(req)))),
    table: book.table,
    get locked() { return locked; },
  };
}
