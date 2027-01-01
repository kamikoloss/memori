-- ページのまとまり。リンクや検索は、同じプロジェクトの中だけで働く
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- 大文字小文字の違いを無視して照合するためのキー(src/project.ts の projectKey)。
  -- あとで共有しても URL が変わらないよう、人をまたいで重複させない
  name_key TEXT NOT NULL UNIQUE,
  -- 作った人(pages.user_id と同じメールアドレス)。今は本人だけが使える
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX projects_user ON projects (user_id, created_at);

-- すでにページがある人には最初のプロジェクトを作り、ページをすべて移す
INSERT INTO projects (id, name, name_key, user_id, created_at)
  SELECT lower(hex(randomblob(16))), name, name, user_id, created_at
  FROM (
    SELECT user_id, min(created_at) AS created_at,
      'main' || CASE row_number() OVER first WHEN 1 THEN '' ELSE '-' || row_number() OVER first END
        AS name
    FROM pages WHERE user_id IS NOT NULL GROUP BY user_id
    WINDOW first AS (ORDER BY user_id LIKE '%@%' DESC, min(created_at), user_id)
  );

-- 索引もプロジェクトごとに分ける。空にしておけば、次の検索で入れ直される
DELETE FROM page_search_state;
DROP TABLE page_search;
CREATE VIRTUAL TABLE page_search USING fts5 (
  project_id,
  title,
  body,
  content = '',
  contentless_delete = 1,
  tokenize = "ascii tokenchars '!""#$%&''()*+,-./:;<=>?@[\]^_`{|}~'"
);

-- NULL は、持ち主のいない古いページ。誰からも見えない
ALTER TABLE pages ADD COLUMN project_id TEXT REFERENCES projects (id);
UPDATE pages SET project_id = (SELECT id FROM projects WHERE user_id = pages.user_id);
DROP INDEX pages_title;
DROP INDEX pages_updated;
ALTER TABLE pages DROP COLUMN user_id;
CREATE UNIQUE INDEX pages_title ON pages (project_id, title_key);
CREATE INDEX pages_updated ON pages (project_id, updated_at DESC, id DESC);
