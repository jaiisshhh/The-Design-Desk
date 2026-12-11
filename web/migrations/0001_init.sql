-- System Design Academy: accounts + one progress document per user (Cloudflare D1 / SQLite).

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash   TEXT NOT NULL,          -- base64 PBKDF2-SHA256 output
  salt        TEXT NOT NULL,          -- base64 random 16 bytes
  iterations  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  last_login  INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,       -- SHA-256 of the cookie token; the token itself is never stored
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS progress (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  doc         TEXT NOT NULL,          -- the whole progress document (JSON)
  version     INTEGER NOT NULL,       -- incremented on every write; used for conflict detection
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key          TEXT PRIMARY KEY,      -- "<ip>|<username>"
  count        INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
