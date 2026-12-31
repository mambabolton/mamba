// 產生建立活動用的 SQL 與櫃台登入代碼。用法見 README。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { hashCode } from '../src/app.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('用法：node scripts/new-campaign.mjs 活動設定.json 輸出.sql');
const c = JSON.parse(readFileSync(input, 'utf8'));
const q = (v) => (v == null ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`);
const iso = (v) => {
  if (!/(Z|[+-]\d\d:\d\d)$/.test(v)) throw new Error(`時間要包含時區，例如 +08:00：${v}`);
  return new Date(v).toISOString();
};
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

const id = randomUUID();
const sql = [`INSERT INTO campaigns (id, name, starts_at, ends_at, official_ig, purge_after) VALUES (${[id, c.name, iso(c.starts_at), iso(c.ends_at), c.official_ig?.replace(/^@/, '').toLowerCase(), iso(c.purge_after)].map(q)});`];
for (const p of c.prizes) {
  if (!Number.isInteger(p.total) || p.total < 0) throw new Error(`獎項數量不正確：${p.name}`);
  sql.push(`INSERT INTO prizes (id, campaign_id, name, total, remaining) VALUES (${q(randomUUID())}, ${q(id)}, ${q(p.name)}, ${p.total}, ${p.total});`);
}
for (const s of c.staff) {
  const code = newCode();
  sql.push(`INSERT INTO staff (id, campaign_id, label, role, code_hash) VALUES (${[randomUUID(), id, s.label, s.admin ? 'admin' : 'staff', await hashCode(code)].map(q)});`);
  console.log(`${s.label}\t${code}`);
}
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${sql.join('\n')}\n`);
