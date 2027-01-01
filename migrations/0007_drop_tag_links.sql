-- #タグ の記法をやめたので、タグだけから作られたリンクを消す。
-- 同じページを [リンク] でも指しているものは残す
DELETE FROM links WHERE EXISTS (
  SELECT 1 FROM pages p WHERE p.id = links.page_id
    AND instr(lower(p.text), lower('#' || links.target_title))
    AND NOT instr(lower(p.text), lower('[' || links.target_title || ']'))
);
