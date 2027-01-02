-- どのページからも使われていないと、毎日の確認で分かったファイル。次の確認でもまだあれば消す。
-- 使っている本文が保存されたら、その行を消して数え直す(worker/unused.ts)
CREATE TABLE unused_files (
  file TEXT PRIMARY KEY,
  since INTEGER NOT NULL
) WITHOUT ROWID;

-- タイトルが空や重複のために、まだ pages に保存できていない本文が使っているファイル。
-- まだ pages に無いページもあるので、外部キーにはしない
CREATE TABLE draft_files (
  page_id TEXT PRIMARY KEY,
  files TEXT NOT NULL
) WITHOUT ROWID;
