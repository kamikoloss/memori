import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { titleOf } from "../src/syntax.ts";
import type { SaveRequest } from "../src/types.ts";
import { type AppEnv, auth, requireUser } from "./auth.ts";
import {
  deletePage,
  getPageByTitle,
  listPages,
  listTitles,
  MAX_TEXT_LENGTH,
  savePage,
} from "./pages.ts";
import { searchPages } from "./search.ts";

const MAX_TITLE_LENGTH = 200;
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

function pageId(id: string): string {
  if (!UUID_RE.test(id)) throw badRequest("ページ ID が不正です");
  return id;
}

app.use(async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.use(csrf());
app.route("/auth", auth);
app.use(requireUser);

app.get("/pages", async (c) =>
  c.json(await listPages(c.env.DB, c.get("user").id, c.req.query("cursor"))),
);
app.get("/search", async (c) => {
  const query = c.req.query("q")?.trim();
  if (!query) throw badRequest("q が必要です");
  if (query.length > MAX_QUERY_LENGTH) throw badRequest("検索する言葉が長すぎます");
  return c.json(await searchPages(c.env.DB, c.get("user").id, query));
});
app.get("/titles", async (c) => c.json(await listTitles(c.env.DB, c.get("user").id)));
app.get("/page", async (c) => {
  const title = c.req.query("title")?.trim();
  if (!title) throw badRequest("title が必要です");
  return c.json(await getPageByTitle(c.env.DB, c.get("user").id, title));
});
app.put("/pages/:id", async (c) => {
  const body = parseSave(await c.req.json().catch(() => null));
  return c.json(await savePage(c.env.DB, c.get("user").id, pageId(c.req.param("id")), body));
});
app.delete("/pages/:id", async (c) => {
  await deletePage(c.env.DB, c.get("user").id, pageId(c.req.param("id")));
  return c.body(null, 204);
});

app.notFound((c) => c.json({ error: "見つかりません" }, 404));
app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
  console.error(e);
  return c.json({ error: "サーバーでエラーが起きました" }, 500);
});

export default app;
