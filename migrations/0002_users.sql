CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX passkeys_user ON passkeys (user_id);

-- Cookie のトークンそのものは保存せず、ハッシュだけを持つ
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expires ON sessions (expires_at);

-- パスキーの登録・ログインの途中経過。1回使うと消える
CREATE TABLE challenges (
  challenge TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  expires_at INTEGER NOT NULL
);
CREATE INDEX challenges_expires ON challenges (expires_at);

-- これより前に作られたページは user_id が NULL のまま残り、誰からも見えない
ALTER TABLE pages ADD COLUMN user_id TEXT REFERENCES users (id);
DROP INDEX pages_title;
DROP INDEX pages_updated;
CREATE UNIQUE INDEX pages_title ON pages (user_id, title_key);
CREATE INDEX pages_updated ON pages (user_id, updated_at DESC, id DESC);
