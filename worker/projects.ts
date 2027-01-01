import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { projectKey } from "../src/project.ts";
import type { Project } from "../src/types.ts";
import type { AppEnv } from "./access.ts";

export type ProjectEnv = AppEnv & { Variables: { projectId: string } };

export async function listProjects(db: D1Database, userId: string): Promise<Project[]> {
  const { results } = await db
    .prepare("SELECT name FROM projects WHERE user_id = ?1 ORDER BY created_at, id")
    .bind(userId)
    .all<Project>();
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

/** 同じ名前がほかで使われていたら null を返す */
export async function renameProject(
  db: D1Database,
  id: string,
  name: string,
): Promise<Project | null> {
  const { meta } = await db
    .prepare("UPDATE OR IGNORE projects SET name = ?1, name_key = ?2 WHERE id = ?3")
    .bind(name, projectKey(name), id)
    .run();
  return meta.changes ? { name } : null;
}

/** 中のページもすべて消す。リンクと検索の索引は、ページと一緒に消える */
export async function deleteProject(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM pages WHERE project_id = ?1").bind(id),
    db.prepare("DELETE FROM projects WHERE id = ?1").bind(id),
  ]);
}

/** URL のプロジェクトを使ってよい人か確かめる。共有を作るときは、ここの条件を広げる */
export const requireProject = createMiddleware<ProjectEnv>(async (c, next) => {
  const row = await c.env.DB.prepare("SELECT id FROM projects WHERE name_key = ?1 AND user_id = ?2")
    .bind(projectKey(c.req.param("project") ?? ""), c.get("userId"))
    .first<{ id: string }>();
  if (!row) throw new HTTPException(404, { message: "プロジェクトがありません" });
  c.set("projectId", row.id);
  await next();
});
