import { randomUUID } from "node:crypto";
import { type APIRequestContext, test as base, type BrowserContext, expect, type Page } from "@playwright/test";

/** テスト同士がぶつからないよう、タイトルに付ける目印 */
export const unique = (name: string) => `${name}-${randomUUID().slice(0, 8)}`;

/** 今のテストが使うプロジェクト。テストごとに新しく作る */
let current = "";

export const projectPath = (project = current) => `/${encodeURIComponent(project)}`;
export const pagePath = (title: string, project = current) =>
  `${projectPath(project)}/${encodeURIComponent(title)}`;
export const api = (path: string, project = current) => `/api/projects/${project}${path}`;
export const pageApi = (title: string, project = current) =>
  api(`/page?title=${encodeURIComponent(title)}`, project);

export async function createProject(request: APIRequestContext, name = unique("project")) {
  const res = await request.post("/api/projects", { data: { name } });
  expect(res.status()).toBe(201);
  return name;
}

export async function createPage(request: APIRequestContext, text: string, project = current) {
  const id = randomUUID();
  const res = await request.put(api(`/pages/${id}`, project), { data: { text, baseVersion: 0 } });
  expect(await res.json()).toMatchObject({ ok: true });
  return id;
}

export async function fetchText(
  page: Page,
  title: string,
  project = current,
): Promise<string | undefined> {
  const res = await page.request.get(pageApi(title, project));
  return (await res.json()).page?.text;
}

export const line = (page: Page, n: number) => page.locator(".cm-line").nth(n);

/** 新しい WebSocket もつながらなくして、今あるものも切る */
export async function breakable(context: BrowserContext) {
  let online = true;
  const open = new Set<() => void>();
  await context.routeWebSocket("**/api/live/**", (ws) => {
    if (!online) {
      void ws.close({ code: 1012 });
      return;
    }
    const server = ws.connectToServer();
    const close = () => {
      void ws.close({ code: 1012 });
      void server.close();
    };
    open.add(close);
  });
  return async (next: boolean) => {
    online = next;
    if (!next) for (const close of open) close();
    open.clear();
    // つなぎ直すまでの間は、失敗するたびに延び、長さもばらつく。本物のブラウザのように、
    // 通信が戻ったことを知らせて、すぐにつなぎ直させる
    if (next) {
      await Promise.all(context.pages().map((p) => p.evaluate(() => dispatchEvent(new Event("online")))));
    }
  };
}

/** 新しい人としてログイン済みにする。手元の Worker は、この Cookie の人として扱う */
export async function signIn(page: Page) {
  const userId = `${randomUUID()}@example.com`;
  await page.context().addCookies([{ name: "dev_user", value: userId, domain: "localhost", path: "/" }]);
  return userId;
}

/** page が、新しい人としてログイン済みで、プロジェクトを1つ持っている test */
export const test = base.extend<{ userId: string }>({
  userId: [
    async ({ page }, use) => {
      const userId = await signIn(page);
      current = await createProject(page.request);
      await use(userId);
    },
    { auto: true },
  ],
});
