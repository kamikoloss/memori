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

/** 指紋認証などの代わりに自動で応答する、仮想のパスキー */
export async function addAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}

export async function signUp(page: Page, name = unique("人")) {
  await page.goto("/");
  await page.getByLabel("はじめて使う").fill(name);
  await page.getByRole("button", { name: "登録する" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
  return name;
}

/** page が、新しく登録した人としてログイン済みになっている test */
export const test = base.extend({
  page: async ({ page }, use) => {
    await addAuthenticator(page);
    await signUp(page);
    await use(page);
  },
});
