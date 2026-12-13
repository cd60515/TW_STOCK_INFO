-- 台股戰情室 瀏覽紀錄(Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS visits (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       INTEGER NOT NULL,          -- UTC 毫秒
  day      TEXT    NOT NULL,          -- 台北日期 YYYY-MM-DD
  hour     INTEGER NOT NULL,          -- 台北時間 0-23
  ip       TEXT    NOT NULL,
  country  TEXT,                      -- ISO 3166-1 alpha-2
  region   TEXT,
  city     TEXT,
  asn      INTEGER,
  isp      TEXT,
  colo     TEXT,                      -- Cloudflare 機房
  device   TEXT,                      -- 手機 / 平板 / 桌機
  os       TEXT,
  browser  TEXT,
  ua       TEXT,
  page     TEXT,
  ref      TEXT,                      -- 來源網域
  vid      TEXT,                      -- 瀏覽器匿名識別碼(localStorage)
  lang     TEXT,
  screen   TEXT
);
CREATE INDEX IF NOT EXISTS visits_ts  ON visits (ts);
CREATE INDEX IF NOT EXISTS visits_day ON visits (day);
CREATE INDEX IF NOT EXISTS visits_ip  ON visits (ip, ts);

CREATE TABLE IF NOT EXISTS login_fail (
  ip TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_fail_ip ON login_fail (ip, ts);
