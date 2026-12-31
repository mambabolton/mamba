-- 限動抽獎防重複系統，SQLite / Cloudflare D1。時間一律為 UTC ISO 8601。
PRAGMA foreign_keys = ON;

CREATE TABLE campaigns (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  starts_at    TEXT NOT NULL,
  ends_at      TEXT NOT NULL,
  allow_ig     INTEGER NOT NULL DEFAULT 1 CHECK (allow_ig IN (0, 1)),
  allow_fb     INTEGER NOT NULL DEFAULT 1 CHECK (allow_fb IN (0, 1)),
  official_ig  TEXT,                     -- 粉絲必須標註的帳號；掃到它時不可當成粉絲
  purge_after  TEXT NOT NULL,            -- 此時間後清除帳號名稱
  purged_at    TEXT,
  CHECK (ends_at > starts_at),
  CHECK (purge_after >= ends_at)
);

CREATE TABLE prizes (
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id),
  name         TEXT NOT NULL,
  total        INTEGER NOT NULL CHECK (total >= 0),
  remaining    INTEGER NOT NULL CHECK (remaining >= 0 AND remaining <= total),
  UNIQUE (id, campaign_id)
);

CREATE TABLE staff (
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id),
  label        TEXT NOT NULL,            -- 例如「A 櫃台」
  role         TEXT NOT NULL CHECK (role IN ('staff', 'admin')),
  code_hash    TEXT NOT NULL,            -- 登入代碼只存雜湊值
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  UNIQUE (id, campaign_id)
);
CREATE UNIQUE INDEX staff_by_code ON staff (code_hash);

CREATE TABLE entries (
  id              TEXT PRIMARY KEY,
  request_id      TEXT NOT NULL UNIQUE,  -- 網路重送時辨認同一次操作
  campaign_id     TEXT NOT NULL REFERENCES campaigns(id),
  platform        TEXT NOT NULL CHECK (platform IN ('ig', 'fb')),
  account_key     TEXT NOT NULL CHECK (length(account_key) > 0),
  lookalike_key   TEXT NOT NULL,         -- 把易認錯的字元合併後的代碼，用來提醒相似帳號
  display_handle  TEXT,                  -- 給工作人員看的名稱，清除個資時設為 NULL
  capture_method  TEXT NOT NULL CHECK (capture_method IN ('photo', 'manual')),
  share_checked   INTEGER NOT NULL CHECK (share_checked = 1), -- 必須先確認限動或貼文
  status          TEXT NOT NULL DEFAULT 'registered'
                  CHECK (status IN ('registered', 'completed', 'voided')),
  prize_id        TEXT,
  staff_id        TEXT NOT NULL,
  registered_at   TEXT NOT NULL,
  completed_at    TEXT,
  voided_at       TEXT,
  voided_by       TEXT,
  void_reason     TEXT,
  FOREIGN KEY (prize_id, campaign_id) REFERENCES prizes(id, campaign_id),
  FOREIGN KEY (staff_id, campaign_id) REFERENCES staff(id, campaign_id),
  FOREIGN KEY (voided_by, campaign_id) REFERENCES staff(id, campaign_id),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL),
  CHECK (status <> 'voided' OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
         AND length(coalesce(void_reason, '')) > 0))
);

-- 核心規則：同活動、同平台、同帳號，只能有一筆有效資料。
CREATE UNIQUE INDEX one_draw_per_account
  ON entries (campaign_id, platform, account_key)
  WHERE status <> 'voided';

CREATE INDEX lookalike_accounts ON entries (campaign_id, platform, lookalike_key);

-- 完成抽獎時同步扣庫存；庫存不足時整筆操作失敗。
CREATE TRIGGER take_prize AFTER UPDATE OF status ON entries
WHEN OLD.status = 'registered' AND NEW.status = 'completed' AND NEW.prize_id IS NOT NULL
BEGIN
  UPDATE prizes SET remaining = remaining - 1 WHERE id = NEW.prize_id;
END;

CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id),
  staff_id     TEXT,
  entry_id     TEXT REFERENCES entries(id),
  action       TEXT NOT NULL CHECK (action IN
               ('registered', 'duplicate_blocked', 'completed', 'voided', 'purged')),
  detail       TEXT,                     -- 不可寫入帳號名稱，才能完整清除個資
  created_at   TEXT NOT NULL
);
CREATE INDEX audit_by_campaign ON audit_log (campaign_id, created_at);
