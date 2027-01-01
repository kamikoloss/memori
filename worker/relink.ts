import { projectKey } from "../src/project.ts";
import {
  type AnyLinkNode,
  excerptOf,
  findLinks,
  projectLinkText,
  rewriteLinks,
  titleKey,
  titleLinks,
  titleOf,
} from "../src/syntax.ts";
import { MAX_TEXT_LENGTH, MAX_TITLE_LENGTH } from "../src/types.ts";

/** ページの名前やプロジェクトの名前が変わったときに、リンク元の本文を書き換える */

/** 名前も変わったページ */
export interface RenamedPage {
  id: string;
  projectId: string;
}

/**
 * リンク元を書き換えるたびに呼ぶ。renamed は、タイトルの中のリンクが書き換わって名前も変わったページ。
 * そのページへのリンクも書き換えが要る。D1 のクエリ数の上限があるので、続きはそのページの部屋で行う
 */
export type OnRelink = (ids: string[], renamed: RenamedPage[]) => Promise<void>;

interface SourcePage extends RenamedPage {
  version: number;
  text: string;
}

interface Relink {
  /** リンク元を ID の順に、after の次から RELINK_PAGES 件まで。id、projectId、version、text を返す */
  sources: (after: string) => D1PreparedStatement;
  /** projectId は、リンクが書かれているページのもの */
  rewrite: (link: AnyLinkNode, projectId: string) => string | null;
  /** 名前が変わったページ自身の、タイトルの中のリンク先(titleKey) */
  ownLinks?: string[];
  /** 最初に書き換える前に呼ぶ。false なら、ほかで変わったのでやり直す */
  begin?: () => Promise<boolean>;
}

/** 1回のリクエストで書き換えるリンク元は RELINK_PAGES * RELINK_ROUNDS 件まで(D1 のクエリ数の上限) */
export const RELINK_PAGES = 40;
const RELINK_ROUNDS = 5;
/** まとめて渡す JSON の文字数の目安。D1 の1つの値は 2MB まで */
const RELINK_CHARS = 600_000;

/** done は全部終わった、more は続きがある、stopped は続けても進まない */
export async function relinkAll(
  db: D1Database,
  relink: Relink,
  onRelink: OnRelink,
): Promise<"done" | "more" | "stopped"> {
  let after = "";
  let changed = 0;
  let missed = false;
  for (let round = 0; ; round++) {
    if (round === RELINK_ROUNDS) return changed ? "more" : "stopped";
    const { results } = await relink.sources(after).all<SourcePage>();
    if (round === 0 && results.length && relink.begin && !(await relink.begin())) return "more";

    const titles = await renameTitles(db, results, relink);
    const groups: Relinked[][] = [];
    let chars = Infinity;
    for (const page of results) {
      const title = titles.get(page.id);
      const text = rewriteLinks(
        page.text,
        (link) => relink.rewrite(link, page.projectId),
        title === undefined,
      );
      if (text === page.text || text.length > MAX_TEXT_LENGTH) continue;
      if (chars + text.length > RELINK_CHARS) {
        groups.push([]);
        chars = 0;
      }
      chars += text.length;
      groups.at(-1)!.push({ page, text, title });
    }
    for (const group of groups) {
      const ids = new Set(await relinkPages(db, group));
      changed += ids.size;
      if (ids.size < group.length) missed = true;
      const renamed = group.filter(
        ({ page, title }) =>
          ids.has(page.id) && title !== undefined && title !== titleOf(page.text),
      );
      if (ids.size) {
        await onRelink(
          [...ids],
          renamed.map(({ page: { id, projectId } }) => ({ id, projectId })),
        );
      }
    }
    if (results.length < RELINK_PAGES) break;
    after = results.at(-1)!.id;
  }
  return missed ? "more" : "done";
}

interface Relinked {
  page: SourcePage;
  text: string;
  /** undefined なら、タイトルの中のリンクは前のまま残す */
  title: string | undefined;
}

/**
 * タイトルの中のリンクも書き換えるページと、その新しい名前。
 * 名前がほかのページと重なる、長すぎる、互いのタイトルにリンクしていて終わらなくなる場合は含めない
 */
async function renameTitles(
  db: D1Database,
  pages: SourcePage[],
  { rewrite, ownLinks = [] }: Relink,
): Promise<Map<string, string>> {
  const renamed = new Map<string, string>();
  const byKey = new Map<string, string>();
  const keyOf = (projectId: string, key: string) => `${projectId}/${key}`;
  const wanted: [projectId: string, key: string][] = [];
  for (const { id, projectId, text } of pages) {
    const line = text.split("\n", 1)[0]!;
    const newLine = rewriteLinks(line, (link) => rewrite(link, projectId));
    if (newLine === line) continue;
    const newTitle = titleOf(newLine);
    const key = titleKey(newTitle);
    const oldKey = titleKey(titleOf(line));
    if (newTitle.length > MAX_TITLE_LENGTH || byKey.has(keyOf(projectId, key))) continue;
    if (ownLinks.some((link) => link.includes(oldKey))) continue;
    renamed.set(id, newTitle);
    byKey.set(keyOf(projectId, key), id);
    wanted.push([projectId, key]);
  }
  if (!renamed.size) return renamed;
  const { results } = await db
    .prepare(
      `SELECT p.id, p.project_id AS projectId, p.title_key AS key
       FROM json_each(?1) j
       JOIN pages p ON p.project_id = j.value ->> 0 AND p.title_key = j.value ->> 1`,
    )
    .bind(JSON.stringify(wanted))
    .all<{ id: string; projectId: string; key: string }>();
  for (const { id, projectId, key } of results) {
    const page = byKey.get(keyOf(projectId, key))!;
    if (page !== id) renamed.delete(page);
  }
  return renamed;
}

/** links か project_links の1行。project が空なら、同じプロジェクトへのリンク */
export interface LinkRow {
  project: string;
  key: string;
  title: string;
}

export const rowKey = ({ project, key }: Pick<LinkRow, "project" | "key">) => `${project}/${key}`;

/** 本文のリンクを、重複なしで返す */
export function linkRows(text: string): Map<string, LinkRow> {
  const rows = new Map<string, LinkRow>();
  for (const link of findLinks(text.split("\n"))) {
    const project = link.type === "link" ? "" : projectKey(link.project);
    const row = { project, key: titleKey(link.title ?? ""), title: link.title ?? "" };
    if (!project && !row.key) continue;
    if (!rows.has(rowKey(row))) rows.set(rowKey(row), row);
  }
  return rows;
}

/**
 * 読み取ったあとに保存されたページは飛ばし、書き換えたページの ID を返す。
 * 本人の編集ではないので updated_at は変えない(一覧の順番が保たれ、索引への書き込みも減る)。
 */
async function relinkPages(db: D1Database, pages: Relinked[]): Promise<string[]> {
  type Row = [id: string, version: number, project: string, key: string, title: string];
  const removed: Row[] = [];
  const added: Row[] = [];
  for (const { page, text } of pages) {
    const before = linkRows(page.text);
    const after = linkRows(text);
    const add = (to: Row[], { project, key, title }: LinkRow) =>
      to.push([page.id, page.version, project, key, title]);
    for (const [key, row] of before) if (!after.has(key)) add(removed, row);
    for (const [key, row] of after) if (before.get(key)?.title !== row.title) add(added, row);
  }

  // version が変わる前に links を直す。batch は1つのトランザクションになる
  const fresh = `FROM json_each(?1) j
    JOIN pages p ON p.id = j.value ->> 0 AND p.version = j.value ->> 1`;
  const statements: D1PreparedStatement[] = [];
  // D1 のクエリ数を抑えるため、要らない文は実行しない
  const each = (rows: Row[], sql: string) => {
    if (rows.length) statements.push(db.prepare(sql).bind(JSON.stringify(rows)));
  };
  const own = ([, , project]: Row) => !project;
  const other = ([, , project]: Row) => !!project;
  each(
    removed.filter(own),
    `DELETE FROM links WHERE (page_id, target_key) IN (SELECT p.id, j.value ->> 3 ${fresh})`,
  );
  each(
    removed.filter(other),
    `DELETE FROM project_links WHERE (page_id, project_key, target_key) IN
       (SELECT p.id, j.value ->> 2, j.value ->> 3 ${fresh})`,
  );
  each(
    added.filter(own),
    `INSERT OR REPLACE INTO links (page_id, target_key, target_title)
     SELECT p.id, j.value ->> 3, j.value ->> 4 ${fresh}`,
  );
  each(
    added.filter(other),
    `INSERT OR REPLACE INTO project_links (page_id, project_key, target_key, target_title)
     SELECT p.id, j.value ->> 2, j.value ->> 3, j.value ->> 4 ${fresh}`,
  );
  const values = pages.map(({ page, text, title = null }) => [
    page.id,
    page.version,
    text,
    excerptOf(text),
    title,
    title === null ? null : titleKey(title),
  ]);
  statements.push(
    db
      .prepare(
        `UPDATE pages SET text = j.value ->> 2, excerpt = j.value ->> 3, version = version + 1,
           title = coalesce(j.value ->> 4, title), title_key = coalesce(j.value ->> 5, title_key)
         FROM json_each(?1) j
         WHERE pages.id = j.value ->> 0 AND pages.version = j.value ->> 1
         RETURNING pages.id`,
      )
      .bind(JSON.stringify(values)),
  );
  try {
    const results = await db.batch<{ id: string }>(statements);
    return results.at(-1)!.results.map((row) => row.id);
  } catch (e) {
    // 確かめたあとに、同じ名前のページができた。1つも書き換えていないので、読み直してやり直す
    if (isDuplicate(e)) return [];
    throw e;
  }
}

export const isDuplicate = (e: unknown) =>
  e instanceof Error && /UNIQUE constraint failed: pages\..*title_key/.test(e.message);

/**
 * このプロジェクトへのリンクに使われている名前(projectKey)。今の名前と、書き換えが残っている以前の名前。
 * 以前の名前で同じ人が別のプロジェクトを作っていたら、リンクはそのプロジェクトのものとして残す
 */
export async function projectKeysOf(db: D1Database, projectId: string): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      `SELECT name_key AS key FROM projects WHERE id = ?1
       UNION
       SELECT j.value FROM projects p, json_each(p.link_keys) j
       WHERE p.id = ?1 AND j.value NOT IN (SELECT name_key FROM projects WHERE user_id = p.user_id)`,
    )
    .bind(projectId)
    .all<{ key: string }>();
  return new Set(results.map((r) => r.key));
}

/** プロジェクトの名前を変えたあと、以前の名前へのリンクを書き換える。まだ残っていれば true を返す */
export async function settleProject(
  db: D1Database,
  projectId: string,
  onRelink: OnRelink,
): Promise<boolean> {
  const project = await db
    .prepare("SELECT name, link_keys AS linkKeys FROM projects WHERE id = ?1")
    .bind(projectId)
    .first<{ name: string; linkKeys: string }>();
  if (!project || project.linkKeys === "[]") return false;
  const keys = await projectKeysOf(db, projectId);
  // 書き換え済みのページを読み直して、先へ進めなくならないようにする
  keys.delete(projectKey(project.name));
  const result = await relinkAll(
    db,
    {
      // 書き換えるのは、同じ人のプロジェクトにあるページだけ
      sources: (after) =>
        db
          .prepare(
            `SELECT p.id, p.project_id AS projectId, p.version, p.text
             FROM pages p JOIN projects s ON s.id = p.project_id
             WHERE p.id IN (SELECT page_id FROM project_links
                            WHERE project_key IN (SELECT value FROM json_each(?1)))
               AND s.user_id = (SELECT user_id FROM projects WHERE id = ?2) AND p.id > ?3
             ORDER BY p.id LIMIT ${RELINK_PAGES}`,
          )
          .bind(JSON.stringify([...keys]), projectId, after),
      rewrite: (link) =>
        link.type === "project-link" && keys.has(projectKey(link.project))
          ? projectLinkText(project.name, link.title)
          : null,
    },
    onRelink,
  );
  if (result === "done") {
    await db
      .prepare("UPDATE projects SET link_keys = '[]' WHERE id = ?1 AND link_keys = ?2")
      .bind(projectId, project.linkKeys)
      .run();
  }
  return result === "more";
}
