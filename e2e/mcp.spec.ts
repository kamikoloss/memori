import { type APIRequestContext, expect } from "@playwright/test";
import {
  createPage,
  createProject,
  fetchText,
  line,
  pagePath,
  projectPath,
  signIn,
  test,
  unique,
} from "./helpers";

const mine = () => decodeURIComponent(projectPath().slice(1));

async function rpc(request: APIRequestContext, method: string, params: object) {
  const res = await request.post("/mcp", {
    headers: { Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method, params },
  });
  expect(res.status()).toBe(200);
  const body = await res.text();
  const json = res.headers()["content-type"]?.includes("event-stream")
    ? /^data: (.*)$/m.exec(body)![1]!
    : body;
  return JSON.parse(json).result;
}

interface Result {
  error: boolean;
  /** 1つ目の中身 */
  data: any;
  content: { type: string; text: string; data: string; mimeType: string }[];
}

async function call(request: APIRequestContext, name: string, args: object = {}): Promise<Result> {
  const { content, isError = false } = await rpc(request, "tools/call", { name, arguments: args });
  const text = content[0].text;
  return { error: isError, data: isError || !text ? text : JSON.parse(text), content };
}

test("つなぐと、使える道具と説明が返る", async ({ page }) => {
  const init = await rpc(page.request, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  expect(init).toMatchObject({ protocolVersion: "2025-11-25", serverInfo: { name: "memori" } });
  expect(init.instructions).toContain("[ページ名]");
  const { tools } = await rpc(page.request, "tools/list", {});
  const byName = new Map(tools.map((t: { name: string }) => [t.name, t]));
  expect(byName.size).toBe(22);
  expect(byName.get("read_page")).toMatchObject({
    annotations: { readOnlyHint: true },
    inputSchema: { required: ["project", "title"] },
  });
  expect(byName.get("delete_page")).toMatchObject({ annotations: { destructiveHint: true } });
});

test("ページを作り、探し、読み、直し、消せる", async ({ page: { request } }) => {
  const project = mine();
  expect((await call(request, "list_projects")).data).toEqual([{ name: project }]);
  const created = await call(request, "create_page", { project, title: "買い物", body: "牛乳\n[店]" });
  expect(created.data).toMatchObject({ title: "買い物", version: 1 });
  expect((await call(request, "create_page", { project, title: "買い物" })).error).toBe(true);

  await call(request, "append_to_page", { project, title: "買い物", text: "卵" });
  const edits = [{ old_text: "牛乳", new_text: "豆乳" }];
  expect((await call(request, "edit_page", { project, title: "買い物", edits })).error).toBe(false);
  expect((await call(request, "edit_page", { project, title: "買い物", edits })).error).toBe(true);

  const read = await call(request, "read_page", { project, title: "買い物" });
  expect(read.data).toMatchObject({ exists: true, version: 3, next_offset: null });
  expect(read.content[1]!.text).toBe("買い物\n豆乳\n[店]\n卵");
  const found = await call(request, "search_pages", { project, query: "豆乳" });
  expect(found.data.pages).toMatchObject([{ title: "買い物" }]);
  expect((await call(request, "list_titles", { project })).data.sort()).toEqual(["店", "買い物"].sort());
  const missing = await call(request, "read_page", { project, title: "店" });
  expect(missing.data).toMatchObject({ exists: false, related: ["買い物"] });

  const replace = { project, title: "買い物", text: "買い物\n全部" };
  expect((await call(request, "replace_page", { ...replace, version: 2 })).error).toBe(true);
  expect((await call(request, "replace_page", { ...replace, version: 3 })).data.version).toBe(4);
  const deleted = await call(request, "delete_page", { project, title: "買い物" });
  expect(deleted.content[1]!.text).toBe("買い物\n全部");
  expect((await call(request, "list_pages", { project })).data.pages).toEqual([]);
});

test("開いている画面にもすぐに出て、打った内容も残る", async ({ page }) => {
  const title = unique("同時");
  await createPage(page.request, `${title}\n一行目\n`);
  await page.goto(pagePath(title));
  await line(page, 2).click();
  await page.keyboard.type("画面から");
  await call(page.request, "edit_page", {
    project: mine(),
    title,
    edits: [{ old_text: "一行目", new_text: "AI から" }],
  });
  await expect(line(page, 1)).toHaveText("AI から");
  await expect.poll(() => fetchText(page, title)).toBe(`${title}\nAI から\n画面から`);
});

test("名前を変えると、リンク元も書き換わる", async ({ page }) => {
  const project = mine();
  await createPage(page.request, "前の名前\n本文");
  await createPage(page.request, "リンク元\n[前の名前]");
  const renamed = await call(page.request, "rename_page", {
    project,
    title: "前の名前",
    new_title: "次の名前",
  });
  expect(renamed.data.title).toBe("次の名前");
  await expect.poll(() => fetchText(page, "リンク元")).toBe("リンク元\n[次の名前]");
  expect(await fetchText(page, "次の名前")).toBe("次の名前\n本文");

  const next = unique("改名");
  expect((await call(page.request, "rename_project", { project, new_name: next })).data).toEqual({ name: next });
  expect((await call(page.request, "delete_project", { project: next })).error).toBe(false);
  expect((await call(page.request, "list_projects")).data).toEqual([]);
});

test("メモを足せる", async ({ page }) => {
  const args = { project: mine(), text: "散歩", date: "2027-01-02", time: "06:40" };
  expect((await call(page.request, "add_memo", args)).data.title).toBe("2027-01-02");
  expect(await fetchText(page, "2027-01-02")).toBe("2027-01-02\n06:40 散歩");
  const { data } = await call(page.request, "add_memo", { project: mine(), text: "今" });
  expect(data.title).toMatch(/^\d{4}-\d\d-\d\d$/);
  expect(await fetchText(page, data.title)).toMatch(/\d\d:\d\d 今$/);
});

test("画像を追加し、見て、消せる", async ({ page: { request } }) => {
  const project = mine();
  const data =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const { path, notation } = (await call(request, "add_image", { project, data })).data;
  expect(notation).toBe(`[${path}]`);
  expect((await call(request, "view_image", { path })).content).toEqual([
    { type: "image", data, mimeType: "image/png" },
  ]);
  expect((await call(request, "list_images", { project })).data).toMatchObject([
    { project, images: [{ path, deletesAt: expect.any(String) }] },
  ]);
  expect((await call(request, "delete_images", { paths: [path] })).data).toEqual({ deleted: 1 });
  expect((await call(request, "view_image", { path })).error).toBe(true);
  expect((await call(request, "add_image", { project, data: "AAAA" })).error).toBe(true);
});

test("ほかの人のプロジェクトは使えず、ほかのサイトからも呼べない", async ({ page, browser }) => {
  const project = mine();
  await createPage(page.request, "秘密\n本文");
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  await createProject(other.request);
  for (const [name, args] of [
    ["list_pages", {}],
    ["read_page", { title: "秘密" }],
    ["append_to_page", { title: "秘密", text: "改竄" }],
    ["delete_page", { title: "秘密" }],
    ["add_memo", { text: "改竄" }],
    ["add_image", { url: "https://example.com/a.png" }],
    ["delete_project", {}],
  ] as const) {
    const { error } = await call(other.request, name, { project, ...args });
    expect(error, name).toBe(true);
  }
  await other.context().close();
  expect(await fetchText(page, "秘密")).toBe("秘密\n本文");

  const res = await page.request.post("/mcp", {
    headers: { Origin: "https://evil.example", Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
  });
  expect(res.status()).toBe(403);
});

test("公開の範囲を変え、ページを公開できる", async ({ page: { request } }) => {
  const project = mine();
  await call(request, "create_page", { project, title: "見せる", body: "本文" });
  const share = { project, title: "見せる", visibility: "public" };
  expect((await call(request, "set_page_public", share)).error).toBe(true);
  expect((await call(request, "set_project_publish", { project, mode: "selected" })).data).toMatchObject({ pages: 0 });
  expect((await call(request, "set_page_public", share)).data.url).toContain("https://memori.gloxi.net/");
  expect((await call(request, "read_page", { project, title: "見せる" })).data.publicUrl).toContain("https://");
  await call(request, "set_project_publish", { project, mode: "private" });
  expect((await call(request, "get_project_publish", { project })).data).toMatchObject({ pages: 0, url: null });
});
