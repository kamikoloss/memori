import { randomUUID } from "node:crypto";
import { type APIRequestContext, test as base, expect, type Page } from "@playwright/test";

/** テスト同士がぶつからないよう、タイトルに付ける目印 */
export const unique = (name: string) => `${name}-${randomUUID().slice(0, 8)}`;

export const pagePath = (title: string) => `/p/${encodeURIComponent(title)}`;

export async function createPage(request: APIRequestContext, text: string) {
  const id = randomUUID();
  const res = await request.put(`/api/pages/${id}`, { data: { text, baseVersion: 0 } });
  expect(await res.json()).toMatchObject({ ok: true });
  return id;
}

export async function fetchText(page: Page, title: string): Promise<string | undefined> {
  const res = await page.request.get(`/api/page?title=${encodeURIComponent(title)}`);
  return (await res.json()).page?.text;
}

export const line = (page: Page, n: number) => page.locator(".cm-line").nth(n);

/** 新しい人としてログイン済みにする。手元の Worker は、この Cookie の人として扱う */
export async function signIn(page: Page) {
  const userId = `${randomUUID()}@example.com`;
  await page.context().addCookies([{ name: "dev_user", value: userId, domain: "localhost", path: "/" }]);
  return userId;
}

/** page が、新しい人としてログイン済みになっている test */
export const test = base.extend<{ userId: string }>({
  userId: [async ({ page }, use) => use(await signIn(page)), { auto: true }],
});
