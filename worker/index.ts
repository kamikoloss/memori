import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import type { Memo, MemoResponse } from "../src/memo.ts";
import { normalizeProjectName, projectNameError } from "../src/project.ts";
import { titleOf } from "../src/syntax.ts";
import {
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  type Me,
  type ProjectImages,
  type RenameResponse,
  type SaveRequest,
} from "../src/types.ts";
import { type AppEnv, requireUser } from "./access.ts";
import { admin } from "./admin.ts";
import { deleteSelectedImages, getImage, listImages, saveImage } from "./images.ts";
import { addMemo, addPreview } from "./memos.ts";
import {
  deletePage,
  getOthers,
  getPageByTitle,
  listPages,
  listTitles,
  savePage,
} from "./pages.ts";
import {
  canUseProject,
  createProject,
  deleteProject,
  listProjectIds,
  listProjects,
  type ProjectEnv,
  renameProject,
  requireProject,
  resumeSettling,
} from "./projects.ts";
import { settleProject } from "./relink.ts";
import { listRooms, notifyRelinked, refreshRooms, removeRooms, renameRooms } from "./rooms.ts";
import { searchPages } from "./search.ts";
import { withDeletesAt } from "./unused.ts";

const MAX_QUERY_LENGTH = 100;
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const app = new Hono<AppEnv>().basePath("/api");

const badRequest = (message: string) => new HTTPException(400, { message });

function parseSave(body: unknown): SaveRequest {
  const { text, baseVersion, titleEditing } = (body ?? {}) as Record<string, unknown>;
  if (typeof text !== "string") throw badRequest("text が必要です");
  if (!Number.isSafeInteger(baseVersion) || (baseVersion as number) < 0) {
    throw badRequest("baseVersion が不正です");
  }
  if (text.length > MAX_TEXT_LENGTH) throw badRequest("本文が長すぎます");
  const title = titleOf(text);
  if (!title) throw badRequest("タイトルが空です");
  if (title.length > MAX_TITLE_LENGTH) throw badRequest("タイトルが長すぎます");
  return { text, baseVersion: baseVersion as number, titleEditing: titleEditing === true };
}

function parseProjectName(body: unknown): string {
  const { name: input } = (body ?? {}) as Record<string, unknown>;
  const name = normalizeProjectName(typeof input === "string" ? input : "");
  const error = projectNameError(name);
  if (error) throw badRequest(error);
  return name;
}

function parseMemo(body: unknown): Memo {
  const { id, kind = "diary", date, time, text } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !UUID_RE.test(id)) throw badRequest("メモの ID が不正です");
  if (kind !== "diary" && kind !== "share") throw badRequest("メモの種類が不正です");
  if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(date)) throw badRequest("日付が不正です");
  if (typeof time !== "string" || !/^\d\d:\d\d$/.test(time)) throw badRequest("時刻が不正です");
  if (typeof text !== "string" || !text.trim()) throw badRequest("メモが空です");
  return { id, kind, date, time, text };
}

const nameTaken = () => new HTTPException(409, { message: "この名前はすでに使われています" });

function pageId(id: string): string {
  if (!UUID_RE.test(id)) throw badRequest("ページ ID が不正です");
  return id;
}

app.use(async (c, next) => {
  await next();
  if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
});

app.use(csrf());
app.use(requireUser);

app.get("/me", (c) => c.json<Me>({ role: c.get("role") }));
app.route("/users", admin);

app.get("/projects", async (c) => {
  try {
    await resumeSettling(c.env.DB, c.get("userId"), notifyRelinked(c.env.DB));
  } catch (e) {
    // 次に開いたときに続きをするので、一覧は返す
    console.error(e);
  }
  return c.json(await listProjects(c.env.DB, c.get("userId")));
});
app.post("/projects", async (c) => {
  const name = parseProjectName(await c.req.json().catch(() => null));
  const created = await createProject(c.env.DB, c.get("userId"), name);
  if (!created) throw nameTaken();
  return c.json(created, 201);
});

const project = new Hono<ProjectEnv>();
project.use(requireProject);
// プロジェクトがあるかどうかだけを答える。無ければ requireProject が 404 を返す
project.get("/", (c) => c.body(null, 204));
project.patch("/", async (c) => {
  const name = parseProjectName(await c.req.json().catch(() => null));
  const renamed = await renameProject(c.env.DB, c.get("projectId"), name);
  if (!renamed) throw nameTaken();
  await renameRooms(await listRooms(c.env.DB, c.get("projectId")), renamed.name);
  const more = await settleProject(c.env.DB, c.get("projectId"), notifyRelinked(c.env.DB));
  return c.json<RenameResponse>({ ...renamed, more });
});
project.delete("/", async (c) => {
  const rooms = await listRooms(c.env.DB, c.get("projectId"));
  await deleteProject(c.env.DB, c.env.IMAGES, c.get("projectId"));
  await removeRooms(rooms);
  return c.body(null, 204);
});
project.get("/pages", async (c) =>
  c.json(await listPages(c.env.DB, c.get("projectId"), c.req.query("cursor"))),
);
project.get("/search", async (c) => {
  const query = c.req.query("q")?.trim();
  if (!query) throw badRequest("q が必要です");
  if (query.length > MAX_QUERY_LENGTH) throw badRequest("検索する言葉が長すぎます");
  return c.json(await searchPages(c.env.DB, c.get("projectId"), query));
});
project.get("/titles", async (c) => c.json(await listTitles(c.env.DB, c.get("projectId"))));
project.get("/page", async (c) => {
  const title = c.req.query("title")?.trim();
  if (!title) throw badRequest("title が必要です");
  return c.json(await getPageByTitle(c.env.DB, c.get("userId"), c.get("projectId"), title));
});
project.get("/pages/:id/others", async (c) => {
  const id = pageId(c.req.param("id"));
  return c.json(await getOthers(c.env.DB, c.get("userId"), c.get("projectId"), id));
});
// 画面からの編集は部屋(routes/api/live)を通る。こちらは、画面を開かずに書き込むためのもの
project.put("/pages/:id", async (c) => {
  const body = parseSave(await c.req.json().catch(() => null));
  const id = pageId(c.req.param("id"));
  const projectId = c.get("projectId");
  const result = await savePage(c.env.DB, projectId, id, body, notifyRelinked(c.env.DB));
  if (result.ok) await refreshRooms(c.env.DB, [id]);
  return c.json(result);
});
project.post("/memos", async (c) => {
  const memo = parseMemo(await c.req.json().catch(() => null));
  const result = await addMemo(c.env.DB, c.get("projectId"), memo);
  if (!result.ok) {
    if (result.reason === "toolong") throw badRequest("長すぎて、ページに入りません");
    throw new HTTPException(503, { message: "混み合っています" });
  }
  const { pageId: id, title } = result;
  if (id) await refreshRooms(c.env.DB, [id]);
  if (!id || memo.kind !== "share") return c.json<MemoResponse>({ title });
  // メモはもう残っている。送ってすぐに画面を閉じられても、最後まで続ける
  const preview = (async () => {
    const self = new URL(c.req.url);
    const { DB, IMAGES } = c.env;
    const added = await addPreview(DB, IMAGES, c.get("projectId"), memo, self, notifyRelinked(DB));
    await refreshRooms(DB, [id]);
    return added;
  })().catch((e) => {
    console.error(e);
    return title;
  });
  c.executionCtx.waitUntil(preview);
  return c.json<MemoResponse>({ title: await preview });
});
project.delete("/pages/:id", async (c) => {
  const id = pageId(c.req.param("id"));
  const deleted = await deletePage(c.env.DB, c.get("projectId"), id);
  if (deleted) await removeRooms([id]);
  return c.body(null, 204);
});
project.post("/images", async (c) =>
  c.json(await saveImage(c.env.IMAGES, c.get("projectId"), c.req.raw), 201),
);
app.route("/projects/:project", project);

app.get("/images", async (c) => {
  const projects = await listProjectIds(c.env.DB, c.get("userId"));
  const list = await Promise.all(
    projects.map(async ({ id, name }) => ({
      project: name,
      images: await listImages(c.env.IMAGES, id),
    })),
  );
  // すべてのページの本文を調べるので、まとめて1回で済ませる
  const images = await withDeletesAt(c.env.DB, list.flatMap((p) => p.images));
  return c.json<ProjectImages[]>(
    list
      .filter((p) => p.images.length)
      .map((p) => ({ ...p, images: images.splice(0, p.images.length) })),
  );
});
app.post("/images/delete", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { paths?: unknown } | null;
  const projects = await listProjectIds(c.env.DB, c.get("userId"));
  await deleteSelectedImages(c.env.IMAGES, new Set(projects.map((p) => p.id)), body?.paths);
  return c.body(null, 204);
});
app.get("/images/:projectId/:file", async (c) => {
  const { projectId, file } = c.req.param();
  const allowed = await canUseProject(c.env.DB, c.get("userId"), projectId);
  const image = allowed && (await getImage(c.env.IMAGES, projectId, file));
  return image || c.notFound();
});

app.notFound((c) => c.json({ error: "見つかりません" }, 404));
app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
  console.error(e);
  return c.json({ error: "サーバーでエラーが起きました" }, 500);
});

export default app;
