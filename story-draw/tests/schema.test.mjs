import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const schema = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
const T = '2027-01-10T10:00:00Z';

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  for (const c of ['c1', 'c2']) {
    db.prepare("INSERT INTO campaigns (id, name, starts_at, ends_at, purge_after) VALUES (?, ?, '2027-01-10', '2027-01-11', '2027-02-10')").run(c, c);
    db.prepare("INSERT INTO staff (id, campaign_id, label, role, code_hash) VALUES (?, ?, 'A', 'admin', ?)").run(`s-${c}`, c, c);
  }
  db.exec("INSERT INTO prizes VALUES ('p1', 'c1', '海報', 1, 1)");
  let n = 0;
  const register = ({ campaign = 'c1', platform = 'ig', account = 'some.fan', request = `r${++n}`, checked = 1 } = {}) => {
    const id = `e${++n}`;
    db.prepare(`INSERT INTO entries (id, request_id, campaign_id, platform, account_key, lookalike_key, display_handle, capture_method, share_checked, staff_id, registered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'photo', ?, ?, ?)`).run(id, request, campaign, platform, account, account, account, checked, `s-${campaign}`, T);
    return id;
  };
  return { db, register };
}

test('同活動同帳號第二次登記被拒絕，抽完之後也一樣', () => {
  const { db, register } = setup();
  const id = register();
  assert.throws(() => register(), /UNIQUE/);
  db.prepare("UPDATE entries SET status = 'completed', completed_at = ?, prize_id = 'p1' WHERE id = ?").run(T, id);
  assert.throws(() => register(), /UNIQUE/);
});

test('不同帳號、平台或活動可以各自登記', () => {
  const { register } = setup();
  register();
  register({ account: 'other.fan' });
  register({ platform: 'fb' });
  register({ campaign: 'c2' });
});

test('作廢必須有原因與操作者，作廢後才可重新登記', () => {
  const { db, register } = setup();
  const id = register();
  assert.throws(() => db.prepare("UPDATE entries SET status = 'voided' WHERE id = ?").run(id), /CHECK/);
  db.prepare("UPDATE entries SET status = 'voided', voided_at = ?, voided_by = 's-c1', void_reason = '掃錯人' WHERE id = ?").run(T, id);
  register();
  assert.throws(() => register(), /UNIQUE/);
});

test('同一個 request_id 不會產生兩筆', () => {
  const { register } = setup();
  register({ request: 'same' });
  assert.throws(() => register({ request: 'same', account: 'other.fan' }), /UNIQUE/);
});

test('沒有確認限動不能登記，獎品不會發超過庫存，也不能發別場的獎品', () => {
  const { db, register } = setup();
  assert.throws(() => register({ checked: 0 }), /CHECK/);
  const take = db.prepare(`UPDATE entries SET status = 'completed', completed_at = '${T}', prize_id = 'p1' WHERE id = ?`);
  take.run(register());
  assert.throws(() => take.run(register({ account: 'late.fan' })), /CHECK/);
  const other = register({ campaign: 'c2' });
  assert.throws(() => db.prepare("UPDATE entries SET prize_id = 'p1' WHERE id = ?").run(other), /FOREIGN KEY/);
});

test('清除個資後保留筆數，但不留帳號名稱', () => {
  const { db, register } = setup();
  register();
  register({ account: 'other.fan' });
  db.exec("UPDATE entries SET account_key = 'purged:' || id, display_handle = NULL WHERE campaign_id = 'c1'");
  const rows = db.prepare('SELECT account_key, display_handle FROM entries').all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.account_key.startsWith('purged:') && r.display_handle === null));
});
