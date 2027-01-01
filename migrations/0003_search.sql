-- 全文検索の索引。本文は持たず、src/search.ts が2文字ずつに分けた語だけを入れる。
-- 語は空白で区切って渡すので、ASCII の記号もすべて語の一部として扱う
CREATE VIRTUAL TABLE page_search USING fts5 (
  user_id,
  title,
  body,
  content = '',
  contentless_delete = 1,
  tokenize = "ascii tokenchars '!""#$%&''()*+,-./:;<=>?@[\]^_`{|}~'"
);

-- どのページのどの時点の内容を索引に入れたか。pages と updated_at が違えば、次の検索で入れ直す。
-- 既存のページはここに行が無いので、最初の検索で索引に入る
CREATE TABLE page_search_state (
  id INTEGER PRIMARY KEY, -- page_search の rowid
  page_id TEXT NOT NULL UNIQUE REFERENCES pages (id) ON DELETE CASCADE,
  updated_at INTEGER NOT NULL
);

-- ページを消すと、外部キーで上の行が消え、続けて索引からも消える
CREATE TRIGGER page_search_delete AFTER DELETE ON page_search_state BEGIN
  DELETE FROM page_search WHERE rowid = old.id;
END;
