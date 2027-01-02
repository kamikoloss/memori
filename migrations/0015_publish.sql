-- 公開の範囲。private は1ページも出さない、selected は選んだページだけ、public はすべてのページ。
-- どれも初めは公開しない
ALTER TABLE projects ADD COLUMN publish TEXT NOT NULL DEFAULT 'private'
  CHECK (publish IN ('private', 'selected', 'public'));
-- selected のプロジェクトで公開するページ。ほかの範囲に変えても、選んだことは残す
ALTER TABLE pages ADD COLUMN selected INTEGER NOT NULL DEFAULT 0;

-- 公開用のバケットに置いたもの(worker/publish.ts)。置く前に行を作り、消した後に行を消すので、
-- 途中で止まっても、バケットにあるものは必ずここに載っている
CREATE TABLE published (
  key TEXT PRIMARY KEY,
  -- 何から作ったか。変わっていれば作り直す。空は、置いている途中
  hash TEXT NOT NULL,
  -- ページが使っている画像の、memori-files でのキー(JSON の配列)
  files TEXT NOT NULL DEFAULT '[]'
) WITHOUT ROWID;

-- 書き出しを同時に1つしか動かさないための印。1行だけ
CREATE TABLE publish_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  token TEXT NOT NULL,
  until INTEGER NOT NULL
);
INSERT INTO publish_lock VALUES (1, '', 0);
