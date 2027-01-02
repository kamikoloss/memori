import { projectKey } from "../src/project.ts";
import {
  excerptOf,
  imageOf,
  isLinkable,
  projectLinkText,
  titleKey,
  titleLinks,
  titleOf,
} from "../src/syntax.ts";
import type {
  OtherCard,
  Page,
  PageCard,
  PageListResponse,
  PageResponse,
  Related,
  SaveRequest,
  SaveResponse,
} from "../src/types.ts";
import {
  isDuplicate,
  type LinkRow,
  linkRows,
  type OnRelink,
  projectKeysOf,
  RELINK_PAGES,
  relinkAll,
  rowKey,
} from "./relink.ts";
import { keepFiles } from "./unused.ts";

const PAGE_SIZE = 60;
const MAX_RELATED = 200;
export const CARD = "p.id, p.title, p.excerpt, p.image, p.updated_at AS updatedAt";
const FULL = "id, title, text, version, updated_at AS updatedAt, link_titles AS linkTitles";

type PageRow = Omit<Page, "linksSettled"> & { linkTitles: string };

const toPage = ({ linkTitles, ...page }: PageRow): Page => ({
  ...page,
  linksSettled: linkTitles === JSON.stringify([page.title]),
});

const toCard = ({ id, title, excerpt, image, updatedAt }: PageCard): PageCard => ({
  id,
  title,
  excerpt,
  image,
  updatedAt,
});

/** 新しい順。プロジェクト名と同じ名前のページは、いつ更新したものでも先頭に出す */
export async function listPages(
  db: D1Database,
  projectId: string,
  cursor?: string,
): Promise<PageListResponse> {
  const [time = "", id = ""] = cursor?.split("_") ?? [];
  const after = cursor ? "AND (p.updated_at, p.id) < (?2, ?3)" : "";
  const name = "(SELECT name_key FROM projects WHERE id = ?1)";
  const statement = db.prepare(
    `SELECT ${CARD} FROM pages p WHERE p.project_id = ?1 AND p.title_key <> ${name} ${after}
     ORDER BY p.updated_at DESC, p.id DESC LIMIT ${PAGE_SIZE + 1}`,
  );
  const [rest, top] = await db.batch<PageCard>([
    cursor ? statement.bind(projectId, Number(time), id) : statement.bind(projectId),
    db
      .prepare(`SELECT ${CARD} FROM pages p WHERE p.project_id = ?1 AND p.title_key = ${name}`)
      .bind(projectId),
  ]);
  const results = rest!.results;
  const pages = results.slice(0, PAGE_SIZE);
  const last = pages.at(-1);
  return {
    // 続きを読むときは、もう出してある
    pages: cursor ? pages : [...top!.results, ...pages],
    next: results.length > PAGE_SIZE && last ? `${last.updatedAt}_${last.id}` : null,
  };
}

/** リンク補完に使うタイトル。まだページのないリンク先も含む */
export async function listTitles(db: D1Database, projectId: string): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT title FROM pages WHERE project_id = ?1
       UNION ALL
       SELECT min(l.target_title) FROM pages p JOIN links l ON l.page_id = p.id
       WHERE p.project_id = ?1
         AND l.target_key NOT IN (SELECT title_key FROM pages WHERE project_id = ?1)
       GROUP BY l.target_key`,
    )
    .bind(projectId)
    .all<{ title: string }>();
  return results.map((r) => r.title);
}

/** 同じプロジェクトの中で [/プロジェクト名/ページ名] と書いたリンクも、ふつうのリンクと同じに扱う */
const OWN = "(SELECT name_key FROM projects WHERE id = ?2)";

async function findRelated(
  db: D1Database,
  projectId: string,
  id: string | null,
  key: string,
): Promise<Related> {
  const [outgoing, incoming, hops] = await db.batch<PageCard & { hop: string; hopTitle: string }>([
    db
      .prepare(
        `SELECT ${CARD} FROM pages p
         WHERE p.project_id = ?2 AND p.id <> ?1 AND p.title_key IN (
           SELECT target_key FROM links WHERE page_id = ?1
           UNION SELECT target_key FROM project_links WHERE page_id = ?1 AND project_key = ${OWN})`,
      )
      .bind(id, projectId),
    db
      .prepare(
        `SELECT ${CARD} FROM pages p
         WHERE p.project_id = ?2 AND p.id IS NOT ?3 AND p.id IN (
           SELECT page_id FROM links WHERE target_key = ?1
           UNION SELECT page_id FROM project_links WHERE target_key = ?1 AND project_key = ${OWN})
         ORDER BY p.updated_at DESC LIMIT ${MAX_RELATED}`,
      )
      .bind(key, projectId, id),
    db
      .prepare(
        `SELECT ${CARD}, mine.target_key AS hop, mine.target_title AS hopTitle
         FROM links mine
         JOIN links other ON other.target_key = mine.target_key AND other.page_id <> mine.page_id
         JOIN pages p ON p.id = other.page_id
         WHERE mine.page_id = ?1 AND p.project_id = ?2 AND p.title_key <> mine.target_key
           AND mine.target_key <> ?3
         ORDER BY p.updated_at DESC LIMIT ${MAX_RELATED}`,
      )
      .bind(id, projectId, key),
  ]);

  const direct = new Map<string, PageCard>();
  for (const row of [...outgoing!.results, ...incoming!.results]) direct.set(row.id, toCard(row));
  const groups = new Map<string, Related["hops"][number]>();
  for (const row of hops!.results) {
    const group = groups.get(row.hop) ?? { title: row.hopTitle, pages: [] };
    group.pages.push(toCard(row));
    groups.set(row.hop, group);
  }
  return { direct: [...direct.values()], hops: [...groups.values()] };
}

/**
 * 別のプロジェクトにある関連ページ。userId の人が使えるプロジェクトのものだけを返す。
 * 見てよい範囲が人によって違うので、全員に同じものを配る部屋(room.ts)からは送らない。
 * 共有を作るときは、ここの user_id の条件も広げる
 */
async function findOthers(
  db: D1Database,
  userId: string,
  projectId: string,
  id: string | null,
  key: string,
): Promise<OtherCard[]> {
  const [outgoing, incoming] = await db.batch<OtherCard>([
    db
      .prepare(
        `SELECT ${CARD}, pr.name AS project FROM project_links l
         JOIN projects pr ON pr.name_key = l.project_key
         JOIN pages p ON p.project_id = pr.id AND p.title_key = l.target_key
         WHERE l.page_id = ?1 AND pr.user_id = ?2 AND pr.id <> ?3`,
      )
      .bind(id, userId, projectId),
    db
      .prepare(
        `SELECT ${CARD}, pr.name AS project FROM project_links l
         JOIN pages p ON p.id = l.page_id
         JOIN projects pr ON pr.id = p.project_id
         WHERE l.project_key = (SELECT name_key FROM projects WHERE id = ?3) AND l.target_key = ?1
           AND pr.user_id = ?2 AND pr.id <> ?3
         ORDER BY p.updated_at DESC LIMIT ${MAX_RELATED}`,
      )
      .bind(key, userId, projectId),
  ]);
  const others = new Map<string, OtherCard>();
  for (const row of [...outgoing!.results, ...incoming!.results]) {
    others.set(row.id, { ...toCard(row), project: row.project });
  }
  return [...others.values()];
}

/** ページがなければ空 */
export async function getOthers(
  db: D1Database,
  userId: string,
  projectId: string,
  id: string,
): Promise<OtherCard[]> {
  const page = await findRow(db, projectId, id);
  return page ? findOthers(db, userId, projectId, id, titleKey(page.title)) : [];
}

export async function getPageByTitle(
  db: D1Database,
  userId: string,
  projectId: string,
  title: string,
): Promise<PageResponse> {
  // タイトルに [ ] を付けたまま探されたら、外した名前のページを開く
  const plain = titleOf(title);
  const row = await db
    .prepare(
      `SELECT ${FULL} FROM pages WHERE project_id = ?1 AND title_key IN (?2, ?3)
       ORDER BY title_key = ?2 DESC LIMIT 1`,
    )
    .bind(projectId, titleKey(title), titleKey(plain))
    .first<PageRow>();
  const key = titleKey(row?.title ?? plain);
  return {
    page: row && toPage(row),
    related: await findRelated(db, projectId, row?.id ?? null, key),
    others: await findOthers(db, userId, projectId, row?.id ?? null, key),
  };
}

/** タイトルが同じページ */
export const findPage = (db: D1Database, projectId: string, title: string) =>
  db
    .prepare("SELECT id, text, version FROM pages WHERE project_id = ?1 AND title_key = ?2")
    .bind(projectId, titleKey(title))
    .first<Pick<Page, "id" | "text" | "version">>();

/** ほかのプロジェクトのページは、無いものとして扱う */
export async function getPage(db: D1Database, projectId: string, id: string): Promise<Page | null> {
  const row = await findRow(db, projectId, id);
  return row && toPage(row);
}

const findRow = (db: D1Database, projectId: string, id: string) =>
  db
    .prepare(`SELECT ${FULL} FROM pages WHERE id = ?1 AND project_id = ?2`)
    .bind(id, projectId)
    .first<PageRow>();

/** タイトルを変えたら、リンク元も書き換える。along は、本文と同じトランザクションで先に実行する */
export async function savePage(
  db: D1Database,
  projectId: string,
  id: string,
  { text, baseVersion, titleEditing = false }: SaveRequest,
  onRelink: OnRelink,
  along: D1PreparedStatement[] = [],
): Promise<SaveResponse> {
  const title = titleOf(text);
  const key = titleKey(title);
  const now = Date.now();

  const find = () => findRow(db, projectId, id);
  const conflict = (page: PageRow | null): SaveResponse => ({
    ok: false,
    reason: "conflict",
    page: page && toPage(page),
  });
  const current = await find();
  // 前回の保存は届いたが応答だけ失われた場合の再送を、競合と誤判定しない
  if (current && current.text === text) {
    const { version, updatedAt } = current;
    if (titleEditing || toPage(current).linksSettled) return { ok: true, version, updatedAt };
    const more = await settleLinks(db, projectId, id, text, current.linkTitles, onRelink);
    return { ok: true, version, updatedAt, more, related: await findRelated(db, projectId, id, key) };
  }
  if ((current?.version ?? 0) !== baseVersion) return conflict(current);

  const version = baseVersion + 1;
  const linkTitles = current?.linkTitles ?? JSON.stringify(titleEditing ? [] : [title]);
  try {
    const write = current
      ? db
          .prepare(
            `UPDATE pages SET title = ?1, title_key = ?2, text = ?3, excerpt = ?4,
               version = ?5, updated_at = ?6, image = ?9
             WHERE id = ?7 AND version = ?8`,
          )
          .bind(title, key, text, excerptOf(text), version, now, id, baseVersion, imageOf(text))
      : db
          .prepare(
            `INSERT INTO pages
               (id, title, title_key, text, excerpt, version, created_at, updated_at, project_id,
                link_titles, image)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?9, ?10)
             ON CONFLICT (id) DO NOTHING`,
          )
          .bind(
            id,
            title,
            key,
            text,
            excerptOf(text),
            version,
            now,
            projectId,
            linkTitles,
            imageOf(text),
          );
    const { meta } = (await db.batch([...along, ...keepFiles(db, text), write])).at(-1)!;
    // 読み取りから書き込みまでの間に、別の保存が先に入った
    if (!meta.changes) return conflict(await find());
  } catch (e) {
    if (isDuplicate(e)) return { ok: false, reason: "duplicate" };
    throw e;
  }

  const linksChanged = await updateLinks(db, id, text);
  // ここから先で失敗しても、同じ内容の再送で続きができる
  const settling = !titleEditing && linkTitles !== JSON.stringify([title]);
  const more = settling && (await settleLinks(db, projectId, id, text, linkTitles, onRelink));
  // タイトルの入力中は、まだ書き換えていないリンク元が関連ページから消えて見えるので返さない
  const related =
    linksChanged || settling || (!current && !titleEditing)
      ? await findRelated(db, projectId, id, key)
      : undefined;
  return { ok: true, version, updatedAt: now, related, more };
}

/**
 * 以前のタイトルへのリンクを今のタイトルに書き換える。まだ残っていれば true を返す。
 * 途中で止まっても、さらにタイトルが変わっても続きができるよう、
 * リンク元に残りうるタイトルをすべて link_titles に持っておく。
 */
async function settleLinks(
  db: D1Database,
  projectId: string,
  id: string,
  ownText: string,
  linkTitles: string,
  onRelink: OnRelink,
): Promise<boolean> {
  const title = titleOf(ownText);
  // リンクにできないタイトルの間は待ち、次にタイトルが変わったときに書き換える
  if (!isLinkable(title)) return false;

  let stored = linkTitles;
  const store = async (titles: string[]) => {
    const next = JSON.stringify(titles);
    if (next === stored) return true;
    const { meta } = await db
      .prepare("UPDATE pages SET link_titles = ?1 WHERE id = ?2 AND link_titles = ?3")
      .bind(next, id, stored)
      .run();
    stored = next;
    return meta.changes > 0;
  };

  let old = (JSON.parse(linkTitles) as string[]).filter((t) => t !== title);
  if (old.length) {
    // 以前のタイトルで別のページが作られていたら、リンクはそのページのものとして残す
    const { results } = await db
      .prepare(
        `SELECT title_key AS key FROM pages WHERE project_id = ?1 AND id <> ?2
         AND title_key IN (SELECT value FROM json_each(?3))`,
      )
      .bind(projectId, id, JSON.stringify(old.map(titleKey)))
      .all<{ key: string }>();
    const taken = new Set(results.map((r) => r.key));
    old = old.filter((t) => !taken.has(titleKey(t)));
  }
  if (!old.length) {
    await store([title]);
    return false;
  }
  const keys = new Set(old.map(titleKey));
  const projectKeys = await projectKeysOf(db, projectId);
  const result = await relinkAll(
    db,
    {
      // 別のプロジェクトにあるページは、同じ人のものだけを、このプロジェクトを指すリンクに限って書き換える
      sources: (after) =>
        db
          .prepare(
            `SELECT p.id, p.project_id AS projectId, p.version, p.text
             FROM pages p JOIN projects s ON s.id = p.project_id
             WHERE p.id IN (
                 SELECT l.page_id FROM links l JOIN pages q ON q.id = l.page_id
                 WHERE l.target_key IN (SELECT value FROM json_each(?1)) AND q.project_id = ?3
                   AND l.target_title <> ?6
                 UNION
                 SELECT page_id FROM project_links
                 WHERE project_key IN (SELECT value FROM json_each(?2))
                   AND target_key IN (SELECT value FROM json_each(?1)) AND target_title <> ?6)
               AND s.user_id = (SELECT user_id FROM projects WHERE id = ?3)
               AND p.id <> ?4 AND p.id > ?5
             ORDER BY p.id LIMIT ${RELINK_PAGES}`,
          )
          .bind(
            JSON.stringify([...keys]),
            JSON.stringify([...projectKeys]),
            projectId,
            id,
            after,
            title,
          ),
      rewrite: (link, from) => {
        if (link.title === null || !keys.has(titleKey(link.title))) return null;
        if (link.type === "link") return from === projectId ? title : null;
        return projectKeys.has(projectKey(link.project))
          ? projectLinkText(link.project, title)
          : null;
      },
      ownLinks: titleLinks(ownText.split("\n", 1)[0]!).map((link) => titleKey(link.title ?? "")),
      begin: () => store([...old, title]),
    },
    onRelink,
  );
  if (result === "done") await store([title]);
  return result === "more";
}

/** D1 の書き込み行数を抑えるため、増減したリンクだけを書き換える */
async function updateLinks(db: D1Database, id: string, text: string): Promise<boolean> {
  const wanted = linkRows(text);
  const { results } = await db
    .prepare(
      `SELECT '' AS project, target_key AS key FROM links WHERE page_id = ?1
       UNION ALL SELECT project_key, target_key FROM project_links WHERE page_id = ?1`,
    )
    .bind(id)
    .all<Omit<LinkRow, "title">>();
  const existing = new Set(results.map(rowKey));
  const removed = results.filter((row) => !wanted.has(rowKey(row)));
  const added = [...wanted.values()].filter((row) => !existing.has(rowKey(row)));
  if (!removed.length && !added.length) return false;

  // 1文ずつだとクエリ数の上限に近づくので、JSON で渡してまとめて処理する
  const run = (rows: Omit<LinkRow, "title">[], sql: string) =>
    rows.length ? [db.prepare(sql).bind(id, JSON.stringify(rows))] : [];
  const own = (row: { project: string }) => !row.project;
  const other = (row: { project: string }) => !!row.project;
  await db.batch([
    ...run(
      removed.filter(own),
      `DELETE FROM links WHERE page_id = ?1
       AND target_key IN (SELECT value ->> 'key' FROM json_each(?2))`,
    ),
    ...run(
      removed.filter(other),
      `DELETE FROM project_links WHERE page_id = ?1 AND (project_key, target_key) IN
         (SELECT value ->> 'project', value ->> 'key' FROM json_each(?2))`,
    ),
    ...run(
      added.filter(own),
      `INSERT OR IGNORE INTO links (page_id, target_key, target_title)
       SELECT ?1, value ->> 'key', value ->> 'title' FROM json_each(?2)`,
    ),
    ...run(
      added.filter(other),
      `INSERT OR IGNORE INTO project_links (page_id, project_key, target_key, target_title)
       SELECT ?1, value ->> 'project', value ->> 'key', value ->> 'title' FROM json_each(?2)`,
    ),
  ]);
  return true;
}

export async function deletePage(db: D1Database, projectId: string, id: string): Promise<boolean> {
  // リンクは外部キーの ON DELETE CASCADE で一緒に消える
  const { meta } = await db
    .prepare("DELETE FROM pages WHERE id = ?1 AND project_id = ?2")
    .bind(id, projectId)
    .run();
  return meta.changes > 0;
}
