import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  addAuthenticator,
  createPage,
  fetchText,
  line,
  pagePath,
  signUp,
  unique,
} from "./helpers";

// ブラウザからの DELETE には必ず付く。無いと CSRF 対策で断られる
const headers = { Origin: "http://localhost:4173" };

test("登録、ログアウト、ログインができる", async ({ page }) => {
  await addAuthenticator(page);
  const name = await signUp(page);
  const title = unique("日記");
  await createPage(page.request, `${title}\n`);

  await page.getByRole("link", { name }).click();
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page.getByRole("button", { name: "ログインする" })).toBeVisible();
  expect((await page.request.get("/api/pages")).status()).toBe(401);

  await page.getByRole("button", { name: "ログインする" }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name })).toBeVisible();
});

test("使われている名前では登録できない", async ({ page, browser }) => {
  await addAuthenticator(page);
  const name = await signUp(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto("/");
  await other.getByLabel("はじめて使う").fill(name.toUpperCase());
  await other.getByRole("button", { name: "登録する" }).click();
  await expect(other.getByRole("alert")).toContainText("既に使われています");
});

test("ほかの人のページは見えず、変更も削除もできない", async ({ page, browser }) => {
  await addAuthenticator(page);
  await signUp(page);
  const title = unique("秘密");
  const id = await createPage(page.request, `${title}\n[共通の話題]`);

  const other = await (await browser.newContext()).newPage();
  await addAuthenticator(other);
  await signUp(other);
  const api = other.request;
  await createPage(api, `${unique("他人")}\n[共通の話題] [${title}]`);
  for (const path of [
    "/api/pages",
    `/api/page?title=${encodeURIComponent(title)}`,
    `/api/page?title=${encodeURIComponent("共通の話題")}`,
  ]) {
    expect(await (await api.get(path)).text()).not.toContain(id);
  }
  for (const baseVersion of [0, 1]) {
    const res = await api.put(`/api/pages/${id}`, { data: { text: `${title}\n改竄`, baseVersion } });
    expect(await res.json()).toEqual({ ok: false, reason: "conflict", page: null });
  }
  expect((await api.delete(`/api/pages/${id}`, { headers })).status()).toBe(204);
  expect(await fetchText(page, title)).toBe(`${title}\n[共通の話題]`);

  // 同じタイトルのページは、人ごとに作れる
  await createPage(api, `${title}\n別の人`);
  const related = await (
    await page.request.get(`/api/page?title=${encodeURIComponent(title)}`)
  ).json();
  expect(related.related).toEqual({ direct: [], hops: [] });
});

test("ログインしていないと API を使えない", async ({ request }) => {
  const id = randomUUID();
  expect((await request.get("/api/pages")).status()).toBe(401);
  expect((await request.get("/api/titles")).status()).toBe(401);
  expect((await request.get("/api/page?title=a")).status()).toBe(401);
  const data = { text: "a", baseVersion: 0 };
  expect((await request.put(`/api/pages/${id}`, { data })).status()).toBe(401);
  expect((await request.delete(`/api/pages/${id}`, { headers })).status()).toBe(401);
  expect((await request.post("/api/auth/passkeys/options", { data: {} })).status()).toBe(401);
});

test("ほかのサイトからの書き込みを断る", async ({ page }) => {
  await addAuthenticator(page);
  await signUp(page);
  const res = await page.request.post("/api/auth/logout", {
    headers: { Origin: "https://evil.example", "Content-Type": "text/plain" },
    data: "{}",
  });
  expect(res.status()).toBe(403);
});

test("同じ応答を使い回してログインできない", async ({ page, request }) => {
  await addAuthenticator(page);
  const name = await signUp(page);
  await page.getByRole("link", { name }).click();
  await page.getByRole("button", { name: "ログアウト" }).click();
  const sent = page.waitForRequest("**/api/auth/login/verify");
  await page.getByRole("button", { name: "ログインする" }).click();
  const data = (await sent).postDataJSON();
  await expect(page.getByRole("link", { name })).toBeVisible();
  expect((await request.post("/api/auth/login/verify", { data })).status()).toBe(400);
  expect(await (await request.get("/api/auth/me")).json()).toBeNull();
});

test("別の端末のパスキーを追加して、そちらでログインできる", async ({ page }) => {
  const { cdp, authenticatorId } = await addAuthenticator(page);
  const name = await signUp(page);
  await page.getByRole("link", { name }).click();
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
  await addAuthenticator(page);
  await page.getByRole("button", { name: "パスキーを追加" }).click();
  await expect(page.getByRole("status")).toContainText("追加しました");
  await page.getByRole("button", { name: "ログアウト" }).click();
  await page.getByRole("button", { name: "ログインする" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
});

test("期限が切れても、書きかけを失わずにログインし直せる", async ({ page }) => {
  await addAuthenticator(page);
  await signUp(page);
  const title = unique("長居");
  await createPage(page.request, `${title}\n`);
  await page.goto(pagePath(title));
  await line(page, 1).click();
  await page.context().clearCookies();
  await page.keyboard.type("書きかけ");
  await page.getByRole("button", { name: "ログインし直す" }).click();
  await expect.poll(() => fetchText(page, title), { timeout: 10_000 }).toBe(`${title}\n書きかけ`);
});
