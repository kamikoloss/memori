-- 一覧のカードに出す、本文の最初の画像の URL(src/syntax.ts の imageOf)。画像がなければ NULL
ALTER TABLE pages ADD COLUMN image TEXT;

-- 既存のページの分。2行目以降を `[` で区切り、画像の URL になっている最初のものを取り出す。
-- コードブロックの中などは見分けず、時間がかかりすぎないよう `[` は1000個目までしか見ないが、
-- 次にそのページを保存したときに正しい値になる
WITH RECURSIVE parts (id, n, rest) AS (
  SELECT id, 0, substr(text, instr(text, char(10)))
  FROM pages
  WHERE instr(text, char(10)) AND (text LIKE '%[/api/images/%' OR text LIKE '%[http%')
  UNION ALL
  SELECT id, n + 1, substr(rest, instr(rest, '[') + 1) FROM parts
  WHERE instr(rest, '[') AND n < 1000
),
found (id, n, src) AS (
  SELECT id, n, substr(rest, 1, instr(rest, ']') - 1)
  FROM parts
  WHERE n AND instr(rest, ']') AND (rest LIKE '/api/images/%' OR rest LIKE 'http://%' OR rest LIKE 'https://%')
),
images (id, n, src) AS (
  SELECT id, n, src FROM found
  WHERE NOT instr(src, ' ') AND NOT instr(src, char(9)) AND NOT instr(src, char(10))
    AND NOT instr(src, char(0x3000)) AND NOT instr(src, '[')
    AND (src LIKE '/api/images/%'
      OR src LIKE '%.png' OR src LIKE '%.png?%' OR src LIKE '%.jpg' OR src LIKE '%.jpg?%'
      OR src LIKE '%.jpeg' OR src LIKE '%.jpeg?%' OR src LIKE '%.gif' OR src LIKE '%.gif?%'
      OR src LIKE '%.webp' OR src LIKE '%.webp?%' OR src LIKE '%.svg' OR src LIKE '%.svg?%'
      OR src LIKE '%.avif' OR src LIKE '%.avif?%')
)
UPDATE pages SET image = first.src
FROM (SELECT id, src, min(n) FROM images GROUP BY id) AS first
WHERE pages.id = first.id;
