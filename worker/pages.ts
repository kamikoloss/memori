import {
  excerptOf,
  extractLinks,
  imageOf,
  isLinkable,
  renameLinks,
  titleKey,
  titleLinks,
  titleOf,
} from "../src/syntax.ts";
import {
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  type Page,
  type PageCard,
  type PageListResponse,
  type PageResponse,
  type Related,
  type SaveRequest,
  type SaveResponse,
} from "../src/types.ts";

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

export async function listPages(
  db: D1Database,
  projectId: string,
  cursor?: string,
): Promise<PageListResponse> {
  const [time = "", id = ""] = cursor?.split("_") ?? [];
  const after = cursor ? "AND (p.updated_at, p.id) < (?2, ?3)" : "";
  const statement = db.prepare(
    `SELECT ${CARD} FROM pages p WHERE p.project_id = ?1 ${after}
     ORDER BY p.updated_at DESC, p.id DESC LIMIT ${PAGE_SIZE + 1}`,
  );
  const { results } = await (
    cursor ? statement.bind(projectId, Number(time), id) : statement.bind(projectId)
  ).all<PageCard>();
  const pages = results.slice(0, PAGE_SIZE);
  const last = pages.at(-1);
  return {
    pages,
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

async function findRelated(
  db: D1Database,
  projectId: string,
  id: string | null,
  key: string,
): Promise<Related> {
  const [outgoing, incoming, hops] = await db.batch<PageCard & { hop: string; hopTitle: string }>([
    db
      .prepare(
        `SELECT ${CARD} FROM links l JOIN pages p ON p.title_key = l.target_key
         WHERE l.page_id = ?1 AND p.project_id = ?2 AND p.id <> ?1`,
      )
      .bind(id, projectId),
    db
      .prepare(
        `SELECT ${CARD} FROM links l JOIN pages p ON p.id = l.page_id
         WHERE l.target_key = ?1 AND p.project_id = ?2 AND p.id IS NOT ?3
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

export async function getPageByTitle(
  db: D1Database,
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
  };
}

/** タイトルが同じページ */
export const findPage = (db: D1Database, projectId: string, title: string) =>
  db
    .prepare("SELECT id, text, version FROM pages WHERE project_id = ?1 AND title_key = ?2")
    .bind(projectId, titleKey(title))
    .first<Pick<Page, "id" | "text" | "version">>();

const isDuplicate = (e: unknown) =>
  e instanceof Error && /UNIQUE constraint failed: pages\..*title_key/.test(e.message);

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

/**
 * リンク元を書き換えるたびに呼ぶ。renamed は、タイトルの中のリンクが書き換わって名前も変わったページ。
 * そのページへのリンクも書き換えが要る。D1 のクエリ数の上限があるので、続きはそのページの部屋で行う
 */
type OnRelink = (ids: string[], renamed: string[]) => Promise<void>;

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
    const { meta } = (await db.batch([...along, write])).at(-1)!;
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

/** 1回のリクエストで書き換えるリンク元は RELINK_PAGES * RELINK_ROUNDS 件まで(D1 のクエリ数の上限) */
const RELINK_PAGES = 40;
const RELINK_ROUNDS = 7;
/** まとめて渡す JSON の文字数の目安。D1 の1つの値は 2MB まで */
const RELINK_CHARS = 600_000;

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
  const keys = new Set(old.map(titleKey));
  const ownLinks = titleLinks(ownText.split("\n", 1)[0]!).map((link) => titleKey(link.title));

  let after = "";
  let changed = 0;
  let missed = false;
  for (let round = 0; keys.size; round++) {
    if (round === RELINK_ROUNDS) return changed > 0;
    const { results } = await db
      .prepare(
        `SELECT id, version, text FROM pages
         WHERE id IN (SELECT page_id FROM links
                      WHERE target_key IN (SELECT value FROM json_each(?1)))
           AND project_id = ?2 AND id <> ?3 AND id > ?4
         ORDER BY id LIMIT ${RELINK_PAGES}`,
      )
      .bind(JSON.stringify([...keys]), projectId, id, after)
      .all<Pick<Page, "id" | "version" | "text">>();
    if (round === 0 && results.length && !(await store([...old, title]))) return true;

    const renamed = await renameTitles(db, projectId, results, keys, title, ownLinks);
    const groups: Relinked[][] = [];
    let chars = Infinity;
    for (const page of results) {
      const newTitle = renamed.get(page.id);
      const keepTitle = newTitle === undefined;
      const text = renameLinks(page.text, keys, title, keepTitle);
      if (text === page.text || text.length > MAX_TEXT_LENGTH) continue;
      if (chars + text.length > RELINK_CHARS) {
        groups.push([]);
        chars = 0;
      }
      chars += text.length;
      // 1行目に前の名前へのリンクが残るなら、links にも残す
      const keepsLink = titleLinks(text.split("\n", 1)[0]!).some((l) => keys.has(titleKey(l.title)));
      groups.at(-1)!.push([
        page.id,
        page.version,
        text,
        excerptOf(text),
        newTitle ?? null,
        keepTitle ? null : titleKey(newTitle),
        keepsLink ? 1 : 0,
      ]);
    }
    for (const group of groups) {
      const ids = await relinkPages(db, group, keys, title);
      changed += ids.length;
      if (ids.length < group.length) missed = true;
      if (ids.length) await onRelink(ids, ids.filter((relinked) => renamed.has(relinked)));
    }
    if (results.length < RELINK_PAGES) break;
    after = results.at(-1)!.id;
  }
  if (missed) return true;
  await store([title]);
  return false;
}

type Relinked = [
  id: string,
  version: number,
  text: string,
  excerpt: string,
  title: string | null,
  key: string | null,
  keepsLink: 0 | 1,
];

/**
 * タイトルの中のリンクも書き換えるページと、その新しい名前。
 * 名前がほかのページと重なる、長すぎる、互いのタイトルにリンクしていて終わらなくなる場合は含めない
 */
async function renameTitles(
  db: D1Database,
  projectId: string,
  pages: Pick<Page, "id" | "text">[],
  keys: ReadonlySet<string>,
  title: string,
  ownLinks: string[],
): Promise<Map<string, string>> {
  const renamed = new Map<string, string>();
  const byKey = new Map<string, string>();
  for (const { id, text } of pages) {
    const line = text.split("\n", 1)[0]!;
    const newLine = renameLinks(line, keys, title);
    if (newLine === line) continue;
    const newTitle = titleOf(newLine);
    const key = titleKey(newTitle);
    const oldKey = titleKey(titleOf(line));
    if (newTitle.length > MAX_TITLE_LENGTH || byKey.has(key)) continue;
    if (ownLinks.some((link) => link.includes(oldKey))) continue;
    renamed.set(id, newTitle);
    byKey.set(key, id);
  }
  if (!renamed.size) return renamed;
  const { results } = await db
    .prepare(
      `SELECT id, title_key AS key FROM pages WHERE project_id = ?1
       AND title_key IN (SELECT value FROM json_each(?2))`,
    )
    .bind(projectId, JSON.stringify([...byKey.keys()]))
    .all<{ id: string; key: string }>();
  for (const { id, key } of results) {
    const wanted = byKey.get(key)!;
    if (wanted !== id) renamed.delete(wanted);
  }
  return renamed;
}

/**
 * 読み取ったあとに保存されたページは飛ばし、書き換えたページの ID を返す。
 * 本人の編集ではないので updated_at は変えない(一覧の順番が保たれ、索引への書き込みも減る)。
 */
async function relinkPages(
  db: D1Database,
  pages: Relinked[],
  keys: Set<string>,
  title: string,
): Promise<string[]> {
  const json = JSON.stringify(pages);
  const targets = JSON.stringify(pages.map(([id, version, , , , , keepsLink]) => [id, version, keepsLink]));
  // version が変わる前に links を直す。batch は1つのトランザクションになる
  const fresh = `FROM json_each(?1) j
    JOIN pages p ON p.id = j.value ->> 0 AND p.version = j.value ->> 1`;
  const statements = [
    db
      .prepare(
        `DELETE FROM links WHERE page_id IN (SELECT p.id ${fresh} WHERE NOT j.value ->> 2)
         AND target_key IN (SELECT value FROM json_each(?2))`,
      )
      .bind(targets, JSON.stringify([...keys])),
    db
      .prepare(
        `INSERT OR IGNORE INTO links (page_id, target_key, target_title)
         SELECT p.id, ?2, ?3 ${fresh}`,
      )
      .bind(targets, titleKey(title), title),
    db
      .prepare(
        `UPDATE pages SET text = j.value ->> 2, excerpt = j.value ->> 3, version = version + 1,
           title = coalesce(j.value ->> 4, title), title_key = coalesce(j.value ->> 5, title_key)
         FROM json_each(?1) j
         WHERE pages.id = j.value ->> 0 AND pages.version = j.value ->> 1
         RETURNING pages.id`,
      )
      .bind(json),
  ];
  try {
    const [, , updated] = await db.batch<{ id: string }>(statements);
    return updated!.results.map((row) => row.id);
  } catch (e) {
    // 確かめたあとに、同じ名前のページができた。1つも書き換えていないので、読み直してやり直す
    if (isDuplicate(e)) return [];
    throw e;
  }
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

export async function deletePage(db: D1Database, projectId: string, id: string): Promise<boolean> {
  // リンクは外部キーの ON DELETE CASCADE で一緒に消える
  const { meta } = await db
    .prepare("DELETE FROM pages WHERE id = ?1 AND project_id = ?2")
    .bind(id, projectId)
    .run();
  return meta.changes > 0;
}
