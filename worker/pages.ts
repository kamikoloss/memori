import { excerptOf, extractLinks, titleKey, titleOf } from "../src/syntax.ts";
import type {
  Page,
  PageCard,
  PageListResponse,
  PageResponse,
  Related,
  SaveRequest,
  SaveResponse,
} from "../src/types.ts";

const PAGE_SIZE = 60;
const MAX_RELATED = 200;
const CARD = "p.id, p.title, p.excerpt, p.updated_at AS updatedAt";
const FULL = "id, title, text, version, updated_at AS updatedAt";

const toCard = ({ id, title, excerpt, updatedAt }: PageCard): PageCard => ({
  id,
  title,
  excerpt,
  updatedAt,
});

export async function listPages(
  db: D1Database,
  userId: string,
  cursor?: string,
): Promise<PageListResponse> {
  const [time = "", id = ""] = cursor?.split("_") ?? [];
  const after = cursor ? "AND (p.updated_at, p.id) < (?2, ?3)" : "";
  const statement = db.prepare(
    `SELECT ${CARD} FROM pages p WHERE p.user_id = ?1 ${after}
     ORDER BY p.updated_at DESC, p.id DESC LIMIT ${PAGE_SIZE + 1}`,
  );
  const { results } = await (
    cursor ? statement.bind(userId, Number(time), id) : statement.bind(userId)
  ).all<PageCard>();
  const pages = results.slice(0, PAGE_SIZE);
  const last = pages.at(-1);
  return {
    pages,
    next: results.length > PAGE_SIZE && last ? `${last.updatedAt}_${last.id}` : null,
  };
}

/** リンク補完に使うタイトル。まだページのないリンク先も含む */
export async function listTitles(db: D1Database, userId: string): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT title FROM pages WHERE user_id = ?1
       UNION ALL
       SELECT min(l.target_title) FROM pages p JOIN links l ON l.page_id = p.id
       WHERE p.user_id = ?1
         AND l.target_key NOT IN (SELECT title_key FROM pages WHERE user_id = ?1)
       GROUP BY l.target_key`,
    )
    .bind(userId)
    .all<{ title: string }>();
  return results.map((r) => r.title);
}

async function findRelated(
  db: D1Database,
  userId: string,
  id: string | null,
  key: string,
): Promise<Related> {
  const [outgoing, incoming, hops] = await db.batch<PageCard & { hop: string; hopTitle: string }>([
    db
      .prepare(
        `SELECT ${CARD} FROM links l JOIN pages p ON p.title_key = l.target_key
         WHERE l.page_id = ?1 AND p.user_id = ?2 AND p.id <> ?1`,
      )
      .bind(id, userId),
    db
      .prepare(
        `SELECT ${CARD} FROM links l JOIN pages p ON p.id = l.page_id
         WHERE l.target_key = ?1 AND p.user_id = ?2 AND p.id IS NOT ?3
         ORDER BY p.updated_at DESC LIMIT ${MAX_RELATED}`,
      )
      .bind(key, userId, id),
    db
      .prepare(
        `SELECT ${CARD}, mine.target_key AS hop, mine.target_title AS hopTitle
         FROM links mine
         JOIN links other ON other.target_key = mine.target_key AND other.page_id <> mine.page_id
         JOIN pages p ON p.id = other.page_id
         WHERE mine.page_id = ?1 AND p.user_id = ?2 AND p.title_key <> mine.target_key
         ORDER BY p.updated_at DESC LIMIT ${MAX_RELATED}`,
      )
      .bind(id, userId),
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

export async function getPageByTitle(
  db: D1Database,
  userId: string,
  title: string,
): Promise<PageResponse> {
  const key = titleKey(title);
  const page = await db
    .prepare(`SELECT ${FULL} FROM pages WHERE user_id = ?1 AND title_key = ?2`)
    .bind(userId, key)
    .first<Page>();
  return { page, related: await findRelated(db, userId, page?.id ?? null, key) };
}

const isDuplicate = (e: unknown) =>
  e instanceof Error && /UNIQUE constraint failed: pages\..*title_key/.test(e.message);

export async function savePage(
  db: D1Database,
  userId: string,
  id: string,
  { text, baseVersion }: SaveRequest,
): Promise<SaveResponse> {
  const title = titleOf(text);
  const key = titleKey(title);
  const now = Date.now();

  const find = () =>
    db
      .prepare(`SELECT ${FULL} FROM pages WHERE id = ?1 AND user_id = ?2`)
      .bind(id, userId)
      .first<Page>();
  const current = await find();
  // 前回の保存は届いたが応答だけ失われた場合の再送を、競合と誤判定しない
  if (current && current.text === text) {
    return { ok: true, version: current.version, updatedAt: current.updatedAt };
  }
  if ((current?.version ?? 0) !== baseVersion) {
    return { ok: false, reason: "conflict", page: current };
  }

  const version = baseVersion + 1;
  try {
    const { meta } = current
      ? await db
          .prepare(
            `UPDATE pages SET title = ?1, title_key = ?2, text = ?3, excerpt = ?4,
               version = ?5, updated_at = ?6
             WHERE id = ?7 AND version = ?8`,
          )
          .bind(title, key, text, excerptOf(text), version, now, id, baseVersion)
          .run()
      : await db
          .prepare(
            `INSERT INTO pages
               (id, title, title_key, text, excerpt, version, created_at, updated_at, user_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8)
             ON CONFLICT (id) DO NOTHING`,
          )
          .bind(id, title, key, text, excerptOf(text), version, now, userId)
          .run();
    // 読み取りから書き込みまでの間に、別の保存が先に入った
    if (!meta.changes) return { ok: false, reason: "conflict", page: await find() };
  } catch (e) {
    if (isDuplicate(e)) return { ok: false, reason: "duplicate" };
    throw e;
  }

  const linksChanged = await updateLinks(db, id, text);
  const titleChanged = !current || titleKey(current.title) !== key;
  const related = linksChanged || titleChanged ? await findRelated(db, userId, id, key) : undefined;
  return { ok: true, version, updatedAt: now, related };
}

/** D1 の書き込み行数を抑えるため、増減したリンクだけを書き換える */
async function updateLinks(db: D1Database, id: string, text: string): Promise<boolean> {
  const wanted = new Map<string, string>();
  for (const title of extractLinks(text.split("\n"))) {
    const key = titleKey(title);
    if (key && !wanted.has(key)) wanted.set(key, title);
  }
  const { results } = await db
    .prepare("SELECT target_key AS key FROM links WHERE page_id = ?1")
    .bind(id)
    .all<{ key: string }>();
  const existing = new Set(results.map((r) => r.key));
  const removed = [...existing].filter((key) => !wanted.has(key));
  const added = [...wanted].filter(([key]) => !existing.has(key));
  if (!removed.length && !added.length) return false;

  // 1文ずつだとクエリ数の上限に近づくので、JSON で渡してまとめて処理する
  await db.batch([
    db
      .prepare(
        `DELETE FROM links WHERE page_id = ?1
         AND target_key IN (SELECT value FROM json_each(?2))`,
      )
      .bind(id, JSON.stringify(removed)),
    db
      .prepare(
        `INSERT OR IGNORE INTO links (page_id, target_key, target_title)
         SELECT ?1, value ->> 0, value ->> 1 FROM json_each(?2)`,
      )
      .bind(id, JSON.stringify(added)),
  ]);
  return true;
}

export async function deletePage(db: D1Database, userId: string, id: string): Promise<void> {
  // リンクは外部キーの ON DELETE CASCADE で一緒に消える
  await db.prepare("DELETE FROM pages WHERE id = ?1 AND user_id = ?2").bind(id, userId).run();
}
