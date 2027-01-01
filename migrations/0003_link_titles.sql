-- ほかのページが、このページへのリンクに使っている可能性のあるタイトル(JSON の配列)。
-- [title] と違うときは、リンク元の書き換えがまだ終わっていない。
-- 空の配列は、作ったばかりでタイトルをまだ入力している途中のページ
ALTER TABLE pages ADD COLUMN link_titles TEXT NOT NULL DEFAULT '[]';
UPDATE pages SET link_titles = json_array(title);
