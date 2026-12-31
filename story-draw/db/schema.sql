-- 限動抽獎防重複系統，SQLite / Cloudflare D1。時間一律為 UTC ISO 8601。
PRAGMA foreign_keys = ON;

CREATE TABLE campaigns (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  official_ig  TEXT,                     -- 必須標註的 IG 帳號；掃到它時不可當成粉絲
  hashtag      TEXT,                     -- 必須出現的標籤，不含 #
  share_rule   TEXT NOT NULL DEFAULT 'any' CHECK (share_rule IN ('any', 'all')),          -- 帳號與標籤擇一，或兩種都要
  limit_per    TEXT NOT NULL DEFAULT 'campaign' CHECK (limit_per IN ('campaign', 'day')), -- 每帳號整場一次，或每天一次
  max_gifts    INTEGER NOT NULL DEFAULT 1 CHECK (max_gifts BETWEEN 1 AND 50),             -- 每次資格可兌換幾種禮品
  allow_ig     INTEGER NOT NULL DEFAULT 1 CHECK (allow_ig IN (0, 1)),
  allow_fb     INTEGER NOT NULL DEFAULT 1 CHECK (allow_fb IN (0, 1)),
  purge_days   INTEGER NOT NULL DEFAULT 30 CHECK (purge_days BETWEEN 0 AND 365),          -- 最後一天結束後幾天清除帳號名稱
  purged_at    TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE campaign_days (
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id),
  date         TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'), -- 台灣日期，整日開放
  entered      INTEGER NOT NULL DEFAULT 0, -- 當天有效登記數，由觸發器維護，手機定時更新時不必重數整場紀錄
  redeemed     INTEGER NOT NULL DEFAULT 0, -- 當天有效兌換數，同上
  UNIQUE (campaign_id, date),
  UNIQUE (id, campaign_id)
);

CREATE TABLE gifts (
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id),
  day_id       TEXT,                     -- NULL 代表每一天都能換
  name         TEXT NOT NULL,
  quota        INTEGER CHECK (quota BETWEEN 1 AND 1000000), -- 限量幾份，NULL 代表不限量
  redeemed     INTEGER NOT NULL DEFAULT 0, -- 已兌換份數，由觸發器維護
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  FOREIGN KEY (day_id, campaign_id) REFERENCES campaign_days(id, campaign_id),
  UNIQUE (id, campaign_id)
);

CREATE TABLE staff (
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id),
  label        TEXT NOT NULL,            -- 例如「A 櫃台」
  code_hash    TEXT NOT NULL UNIQUE,     -- 登入代碼只存雜湊值
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  UNIQUE (id, campaign_id)
);

-- 一筆 entries 代表一個帳號在一個期間（整場或某一天）的資格，像一張兌換券。
CREATE TABLE entries (
  id              TEXT PRIMARY KEY,
  request_id      TEXT NOT NULL UNIQUE,  -- 網路重送時辨認同一次操作
  campaign_id     TEXT NOT NULL REFERENCES campaigns(id),
  day_id          TEXT NOT NULL,         -- 登記當天
  period_key      TEXT NOT NULL,         -- 整場一次為 '*'，每天一次為 day_id
  platform        TEXT NOT NULL CHECK (platform IN ('ig', 'fb')),
  account_key     TEXT NOT NULL CHECK (length(account_key) > 0),
  lookalike_key   TEXT NOT NULL,         -- 把易認錯的字元合併後的代碼，用來提醒相似帳號
  display_handle  TEXT,                  -- 給工作人員看的名稱，清除個資時設為 NULL
  capture_method  TEXT NOT NULL CHECK (capture_method IN ('photo', 'manual')),
  share_checked   INTEGER NOT NULL CHECK (share_checked = 1), -- 必須先確認限動或貼文
  status          TEXT NOT NULL DEFAULT 'registered'
                  CHECK (status IN ('registered', 'completed', 'voided')),
  staff_id        TEXT NOT NULL,
  registered_at   TEXT NOT NULL,
  completed_at    TEXT,
  voided_at       TEXT,
  voided_by       TEXT,
  void_reason     TEXT,
  FOREIGN KEY (day_id, campaign_id) REFERENCES campaign_days(id, campaign_id),
  FOREIGN KEY (staff_id, campaign_id) REFERENCES staff(id, campaign_id),
  FOREIGN KEY (voided_by, campaign_id) REFERENCES staff(id, campaign_id),
  UNIQUE (id, campaign_id),
  CHECK (period_key IN ('*', day_id)),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL),
  CHECK (status <> 'voided' OR (voided_at IS NOT NULL AND voided_by IS NOT NULL
         AND length(coalesce(void_reason, '')) > 0))
);

-- 核心規則：同活動、同期間、同平台、同帳號，只能有一筆有效資料。
CREATE UNIQUE INDEX one_entry_per_account
  ON entries (campaign_id, period_key, platform, account_key)
  WHERE status <> 'voided';
CREATE INDEX lookalike_accounts ON entries (campaign_id, platform, lookalike_key);

CREATE TABLE redemptions (
  id           TEXT PRIMARY KEY,
  request_id   TEXT NOT NULL UNIQUE,
  campaign_id  TEXT NOT NULL,
  entry_id     TEXT NOT NULL,
  day_id       TEXT NOT NULL,            -- 兌換當天，可能晚於登記當天；統計以此為準
  gift_id      TEXT NOT NULL,
  staff_id     TEXT NOT NULL,
  redeemed_at  TEXT NOT NULL,
  undone_at    TEXT,
  undone_by    TEXT,
  FOREIGN KEY (entry_id, campaign_id) REFERENCES entries(id, campaign_id),
  FOREIGN KEY (day_id, campaign_id) REFERENCES campaign_days(id, campaign_id),
  FOREIGN KEY (gift_id, campaign_id) REFERENCES gifts(id, campaign_id),
  FOREIGN KEY (staff_id, campaign_id) REFERENCES staff(id, campaign_id),
  FOREIGN KEY (undone_by, campaign_id) REFERENCES staff(id, campaign_id)
);
-- 同一張券，同一種禮品只能換一次。
CREATE UNIQUE INDEX one_redemption_per_gift ON redemptions (entry_id, gift_id) WHERE undone_at IS NULL;
CREATE INDEX redemptions_by_gift ON redemptions (gift_id);

-- 兌換與券用完在同一個動作內完成；券已結束時整筆取消。
CREATE TRIGGER redeem_guard BEFORE INSERT ON redemptions
WHEN (SELECT status FROM entries WHERE id = NEW.entry_id) IS NOT 'registered'
BEGIN
  SELECT RAISE(ABORT, 'entry_closed');
END;

-- 限量禮品換完就擋下；兩支手機同時搶最後一份時，只有一筆會成功。
CREATE TRIGGER redeem_quota BEFORE INSERT ON redemptions
WHEN (SELECT redeemed >= quota FROM gifts WHERE id = NEW.gift_id)
BEGIN
  SELECT RAISE(ABORT, 'sold_out');
END;

CREATE TRIGGER redeem_apply AFTER INSERT ON redemptions
BEGIN
  UPDATE gifts SET redeemed = redeemed + 1 WHERE id = NEW.gift_id;
  UPDATE campaign_days SET redeemed = redeemed + 1 WHERE id = NEW.day_id;
  UPDATE entries SET status = 'completed', completed_at = NEW.redeemed_at
  WHERE id = NEW.entry_id
    AND (SELECT count(*) FROM redemptions WHERE entry_id = NEW.entry_id AND undone_at IS NULL)
        >= (SELECT max_gifts FROM campaigns WHERE id = NEW.campaign_id);
END;

CREATE TRIGGER redeem_undo AFTER UPDATE OF undone_at ON redemptions
WHEN OLD.undone_at IS NULL AND NEW.undone_at IS NOT NULL
BEGIN
  UPDATE gifts SET redeemed = redeemed - 1 WHERE id = NEW.gift_id;
  UPDATE campaign_days SET redeemed = redeemed - 1 WHERE id = NEW.day_id;
  UPDATE entries SET status = 'registered', completed_at = NULL WHERE id = NEW.entry_id AND status = 'completed';
END;

CREATE TRIGGER entry_count AFTER INSERT ON entries
BEGIN
  UPDATE campaign_days SET entered = entered + 1 WHERE id = NEW.day_id;
END;

CREATE TRIGGER entry_uncount AFTER UPDATE OF status ON entries
WHEN OLD.status <> 'voided' AND NEW.status = 'voided'
BEGIN
  UPDATE campaign_days SET entered = entered - 1 WHERE id = NEW.day_id;
END;

CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id),
  staff_id     TEXT,
  entry_id     TEXT REFERENCES entries(id),
  action       TEXT NOT NULL CHECK (action IN
               ('registered', 'duplicate_blocked', 'redeemed', 'undone', 'completed', 'voided', 'purged')),
  detail       TEXT,                     -- 不可寫入帳號名稱，才能完整清除個資
  created_at   TEXT NOT NULL
);
CREATE INDEX audit_by_campaign ON audit_log (campaign_id, action, created_at);
