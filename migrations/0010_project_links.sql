-- [/プロジェクト名/ページ名] と書いた、別のプロジェクトへのリンク。links と同じく、リンク先はまだ無くてもよい。
-- 書いてある名前をそのまま持つ。プロジェクトがあるか、見てよい人かは、読むときに projects と照らして決める
CREATE TABLE project_links (
  page_id TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  -- src/project.ts の projectKey
  project_key TEXT NOT NULL,
  -- [/プロジェクト名] だけなら、どちらも空の文字列
  target_key TEXT NOT NULL,
  target_title TEXT NOT NULL,
  PRIMARY KEY (page_id, project_key, target_key)
) WITHOUT ROWID;
CREATE INDEX project_links_target ON project_links (project_key, target_key);

-- ほかのページが、このプロジェクトへのリンクに使っている可能性のある、以前の名前のキー(JSON の配列)。
-- 空でなければ、リンク元の書き換えがまだ終わっていない
ALTER TABLE projects ADD COLUMN link_keys TEXT NOT NULL DEFAULT '[]';
