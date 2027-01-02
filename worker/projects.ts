import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import type { R2Bucket } from "void/cloudflare";
import { projectKey } from "../src/project.ts";
import type { Project } from "../src/types.ts";
import type { AppEnv } from "./access.ts";
import { deleteImages } from "./images.ts";
import { type OnRelink, settleProject } from "./relink.ts";
import { ownedBy } from "./users.ts";

export type ProjectEnv = AppEnv & { Variables: { projectId: string } };

/** 名前の変更に伴うリンク元の書き換えが途中で止まっているプロジェクトがあれば、続きをする */
export async function resumeSettling(db: D1Database, userId: string, onRelink: OnRelink) {
  const row = await db
    .prepare(`SELECT id FROM projects WHERE user_id ${ownedBy("?1")} AND link_keys <> '[]' LIMIT 1`)
    .bind(userId)
    .first<{ id: string }>();
  if (row) await settleProject(db, row.id, onRelink);
}

export async function listProjects(db: D1Database, userId: string): Promise<Project[]> {
  const { results } = await db
    .prepare(`SELECT name FROM projects WHERE user_id ${ownedBy("?1")} ORDER BY created_at, id`)
    .bind(userId)
    .all<Project>();
  return results;
}

/** 画像のように、プロジェクトをまたいで扱うときに使う */
export async function listProjectIds(
  db: D1Database,
  userId: string,
): Promise<{ id: string; name: string }[]> {
  const { results } = await db
    .prepare(`SELECT id, name FROM projects WHERE user_id ${ownedBy("?1")} ORDER BY created_at, id`)
    .bind(userId)
    .all<{ id: string; name: string }>();
  return results;
}

/** 同じ名前がすでに使われていたら null を返す */
export async function createProject(
  db: D1Database,
  userId: string,
  name: string,
): Promise<Project | null> {
  const { meta } = await db
    .prepare(
      `INSERT INTO projects (id, name, name_key, user_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (name_key) DO NOTHING`,
    )
    .bind(crypto.randomUUID(), name, projectKey(name), userId, Date.now())
    .run();
  return meta.changes ? { name } : null;
}

export async function countPages(db: D1Database, id: string): Promise<number> {
  const row = await db
    .prepare("SELECT count(*) AS n FROM pages WHERE project_id = ?1")
    .bind(id)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** 同じ名前がほかで使われていたら null を返す。続けて settleProject でリンク元を書き換える */
export async function renameProject(
  db: D1Database,
  id: string,
  name: string,
): Promise<Project | null> {
  const { meta } = await db
    .prepare(
      `UPDATE OR IGNORE projects SET name = ?1, name_key = ?2,
         link_keys = CASE WHEN name = ?1 THEN link_keys
           ELSE json_insert(link_keys, '$[#]', name_key) END
       WHERE id = ?3`,
    )
    .bind(name, projectKey(name), id)
    .run();
  return meta.changes ? { name } : null;
}

/** 中のページと画像もすべて消す。別のプロジェクトからのリンクは、本文に残す。リンクと検索の索引は、ページと一緒に消える */
export async function deleteProject(
  db: D1Database,
  bucket: R2Bucket,
  id: string,
): Promise<void> {
  // 先にプロジェクトを消すと、画像の削除に失敗したときに、消し直せない画像が残る
  await deleteImages(bucket, id);
  await db.batch([
    db.prepare("DELETE FROM pages WHERE project_id = ?1").bind(id),
    db.prepare("DELETE FROM projects WHERE id = ?1").bind(id),
  ]);
}

/** 画像の URL のように、名前ではなく ID で指定されたプロジェクトを使ってよい人か確かめる */
export async function canUseProject(db: D1Database, userId: string, id: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 FROM projects WHERE id = ?1 AND user_id ${ownedBy("?2")}`)
    .bind(id, userId)
    .first();
  return row !== null;
}

/** この人が使ってよいプロジェクトの ID。共有を作るときは、ここと canUseProject の条件を広げる */
export async function findProject(
  db: D1Database,
  userId: string,
  name: string,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT id FROM projects WHERE name_key = ?1 AND user_id ${ownedBy("?2")}`)
    .bind(projectKey(name), userId)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** URL のプロジェクトを使ってよい人か確かめる */
export const requireProject = createMiddleware<ProjectEnv>(async (c, next) => {
  const id = await findProject(c.env.DB, c.get("userId"), c.req.param("project") ?? "");
  if (!id) throw new HTTPException(404, { message: "プロジェクトがありません" });
  c.set("projectId", id);
  await next();
});
