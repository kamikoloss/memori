-- ログインは Cloudflare Access に任せる。pages.user_id は、users の id ではなくメールアドレスになる。
-- SQLite では外部キーだけを外せないので、pages と、pages を参照する links を作り直す
CREATE TABLE new_pages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  -- 大文字小文字や空白の違いを無視して照合するためのキー(src/syntax.ts の titleKey)
  title_key TEXT NOT NULL,
  text TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- Cloudflare Access でログインした人のメールアドレス(小文字)。
  -- これより前に作られたページは以前の値のまま残り、誰からも見えない
  user_id TEXT,
  -- 説明は 0003_link_titles.sql
  link_titles TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO new_pages
  (id, title, title_key, text, excerpt, version, created_at, updated_at, user_id, link_titles)
  SELECT id, title, title_key, text, excerpt, version, created_at, updated_at, user_id, link_titles
  FROM pages;

CREATE TABLE new_links (
  page_id TEXT NOT NULL REFERENCES new_pages (id) ON DELETE CASCADE,
  target_key TEXT NOT NULL,
  target_title TEXT NOT NULL,
  PRIMARY KEY (page_id, target_key)
) WITHOUT ROWID;
INSERT INTO new_links (page_id, target_key, target_title)
  SELECT page_id, target_key, target_title FROM links;

-- 検索の索引は空にする。次の検索で入れ直される
DELETE FROM page_search_state;
DROP TABLE links;
DROP TABLE pages;
ALTER TABLE new_pages RENAME TO pages;
ALTER TABLE new_links RENAME TO links;
CREATE UNIQUE INDEX pages_title ON pages (user_id, title_key);
CREATE INDEX pages_updated ON pages (user_id, updated_at DESC, id DESC);
CREATE INDEX links_target ON links (target_key);

DROP TABLE passkeys;
DROP TABLE sessions;
DROP TABLE challenges;
DROP TABLE users;
