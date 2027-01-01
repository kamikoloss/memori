-- 同時編集の部屋(Durable Object)に内容を残しているページ。
-- ほかのページから書き換えたときや、プロジェクトの削除のときに、知らせる相手を絞るために使う
CREATE TABLE page_rooms (
  page_id TEXT PRIMARY KEY REFERENCES pages (id) ON DELETE CASCADE
) WITHOUT ROWID;
