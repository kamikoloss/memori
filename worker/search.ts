import { withoutImages } from "../src/image.ts";
import { MAX_INDEXED_LENGTH, toIndex, toMatch } from "../src/search.ts";
import type { PageCard, SearchResponse } from "../src/types.ts";

const MAX_RESULTS = 60;
const MAX_INDEXED_PAGES = 50;

/**
 * 保存のたびに索引を書くと、自動保存で D1 の書き込み行数と CPU 時間がかさむ。
 * そこで、前の検索より後に変わったページだけを、検索の直前にまとめて索引に入れる。
 * 1回で入れる量には上限があり、残りがあれば true を返す。
 */
async function updateIndex(db: D1Database, projectId: string): Promise<boolean> {
  const { results: stale } = await db
    .prepare(
      `SELECT p.id FROM pages p LEFT JOIN page_search_state s ON s.page_id = p.id
       WHERE p.project_id = ?1 AND s.version IS NOT p.version
       ORDER BY p.updated_at DESC, p.id DESC LIMIT ${MAX_INDEXED_PAGES + 1}`,
    )
    .bind(projectId)
    .all<{ id: string }>();
  if (!stale.length) return false;

  // 文字数の合計が上限を超える手前まで。長いページも、1つだけなら必ず入れる
  const { results: pages } = await db
    .prepare(
      `SELECT id, title, text, version FROM (
         SELECT id, title, substr(text, 1, ${MAX_INDEXED_LENGTH}) AS text, version, updated_at,
           row_number() OVER newest AS n,
           sum(min(length(text), ${MAX_INDEXED_LENGTH})) OVER newest AS total
         FROM pages WHERE project_id = ?1 AND id IN (SELECT value FROM json_each(?2))
         WINDOW newest AS (ORDER BY updated_at DESC, id DESC)
       ) WHERE n = 1 OR total <= ${MAX_INDEXED_LENGTH}`,
    )
    .bind(projectId, JSON.stringify(stale.slice(0, MAX_INDEXED_PAGES).map((p) => p.id)))
    .all<{ id: string; title: string; text: string; version: number }>();

  // 読んでから書くまでに、ページが変わった分や、並行する検索が先に入れた分は書かない
  const CURRENT = `FROM page_search_state s JOIN pages p ON p.id = s.page_id
    WHERE p.id = ?1 AND p.version = ?2 AND s.version <> ?2`;
  await db.batch(
    pages.flatMap(({ id, title, text, version }) => {
      const newline = text.indexOf("\n");
      const body = newline < 0 ? "" : withoutImages(text.slice(newline));
      return [
        db
          .prepare(
            `INSERT INTO page_search_state (page_id, version)
             SELECT id, 0 FROM pages WHERE id = ?1 ON CONFLICT DO NOTHING`,
          )
          .bind(id),
        db
          .prepare(
            `INSERT OR REPLACE INTO page_search (rowid, project_id, title, body)
             SELECT s.id, p.project_id, ?3, ?4 ${CURRENT}`,
          )
          .bind(id, version, toIndex(title), toIndex(body)),
        db
          .prepare(
            `UPDATE page_search_state SET version = ?2
             WHERE id = (SELECT s.id ${CURRENT})`,
          )
          .bind(id, version),
      ];
    }),
  );
  return pages.length < stale.length;
}

/** プロジェクトの中のページを探す。タイトルに含むものを先に、それぞれ新しい順に返す */
export async function searchPages(
  db: D1Database,
  projectId: string,
  query: string,
): Promise<SearchResponse> {
  const match = toMatch(projectId, query);
  if (!match) return { pages: [], more: false, indexing: false };
  const indexing = await updateIndex(db, projectId);
  // 索引の project_id でほかのプロジェクトの分を読まずに済ませ、pages の project_id で確実に絞る
  const { results } = await db
    .prepare(
      `SELECT p.id, p.title, p.excerpt, p.updated_at AS updatedAt
       FROM page_search
       JOIN page_search_state s ON s.id = page_search.rowid
       JOIN pages p ON p.id = s.page_id
       WHERE page_search MATCH ?1 AND p.project_id = ?2
       ORDER BY bm25(page_search, 0, 1, 0) < 0 DESC, p.updated_at DESC, p.id DESC
       LIMIT ${MAX_RESULTS + 1}`,
    )
    .bind(match, projectId)
    .all<PageCard>();
  return { pages: results.slice(0, MAX_RESULTS), more: results.length > MAX_RESULTS, indexing };
}
