CREATE TABLE pages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  -- 大文字小文字や空白の違いを無視して照合するためのキー(src/syntax.ts の titleKey)
  title_key TEXT NOT NULL,
  text TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX pages_title ON pages (title_key);
CREATE INDEX pages_updated ON pages (updated_at DESC, id DESC);

-- ページからリンク先タイトルへの参照。リンク先のページはまだ無くてもよい
CREATE TABLE links (
  page_id TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  target_title TEXT NOT NULL,
  PRIMARY KEY (page_id, target_key)
) WITHOUT ROWID;
CREATE INDEX links_target ON links (target_key);
