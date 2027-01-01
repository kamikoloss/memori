import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import {
  api,
  createPage,
  fetchText,
  line,
  pagePath,
  projectPath,
  test,
  unique,
} from "./helpers";

test("新しいページを書くと保存され、一覧から開き直せる", async ({ page }) => {
  const title = unique("買い物");
  await page.goto(`${projectPath()}?new`);
  await page.locator(".cm-content").click();
  await page.keyboard.type(`${title}\n`);
  await page.keyboard.type("[* 牛乳] を買う");
  // 保存を待たずに移動しても失われない
  await page.getByRole("link", { name: projectPath().slice(1) }).click();
  const card = page.getByRole("link", { name: title });
  await expect(card).toContainText("牛乳 を買う");
  await card.click();
  await expect(page).toHaveURL(pagePath(title));
  await expect(line(page, 1)).toHaveText("牛乳 を買う");
});

test("リンクをたどって、まだないページを作れる", async ({ page }) => {
  const from = unique("元");
  const to = unique("先");
  await createPage(page.request, `${from}\n[${to}] へ`);
  await page.goto(pagePath(from));
  await page.getByText(to, { exact: true }).click();
  await expect(page).toHaveURL(pagePath(to));
  await expect(line(page, 0)).toHaveText(to);
  await expect(page.getByRole("region", { name: "関連ページ" })).toContainText(from);
  // 開いただけでは作られない
  expect(await fetchText(page, to)).toBeUndefined();

  await line(page, 1).click();
  await page.keyboard.type("書いた");
  await expect.poll(() => fetchText(page, to)).toBe(`${to}\n書いた`);
  await page.goBack();
  await expect(line(page, 0)).toHaveText(from);
});

test("同じリンクを持つページが 2 hop リンクに出て、編集に追従する", async ({ page }) => {
  const [a, b, topic] = [unique("A"), unique("B"), unique("話題")];
  await createPage(page.request, `${b}\n[${topic}]`);
  await createPage(page.request, `${a}\n`);
  await page.goto(pagePath(a));
  const hop = page.getByRole("region", { name: `「${topic}」でつながるページ` });
  await expect(hop).toHaveCount(0);
  await line(page, 1).click();
  await page.keyboard.type(`#${topic.toUpperCase()}`);
  await expect(page.getByRole("region", { name: /でつながるページ/ })).toContainText(b);
});

test("タイトルを変えると URL も変わり、同じページのまま保存される", async ({ page }) => {
  const title = unique("旧");
  await createPage(page.request, `${title}\n本文`);
  await page.goto(pagePath(title));
  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("改");
  await expect(page).toHaveURL(pagePath(`${title}改`));
  expect(await fetchText(page, title)).toBeUndefined();
  expect(await fetchText(page, `${title}改`)).toBe(`${title}改\n本文`);
});

test("同じタイトルのページは保存せず、知らせる", async ({ page }) => {
  const title = unique("重複");
  await createPage(page.request, `${title}\n元の内容`);
  await page.goto(`${projectPath()}?new`);
  await page.locator(".cm-content").click();
  await page.keyboard.type(title);
  await expect(page.getByRole("status")).toContainText("同じタイトル");
  expect(await fetchText(page, title)).toBe(`${title}\n元の内容`);
});

test("別の場所で更新されていたら、どちらを残すか選べる", async ({ page }) => {
  const title = unique("競合");
  const id = await createPage(page.request, `${title}\n最初`);
  const url = api(`/pages/${id}`);
  await page.goto(pagePath(title));
  await expect(line(page, 1)).toHaveText("最初");
  await page.request.put(url, { data: { text: `${title}\n他から1`, baseVersion: 1 } });

  await line(page, 1).click();
  await page.keyboard.type("手元");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "今の内容で上書きする" }).click();
  await expect.poll(() => fetchText(page, title)).toContain("手元");
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.request.put(url, { data: { text: `${title}\n他から2`, baseVersion: 3 } });
  await line(page, 1).click();
  await page.keyboard.type("x");
  await page.getByRole("button", { name: "最新の内容を読み込む" }).click();
  await expect(line(page, 1)).toHaveText("他から2");
});

test("通信が切れても、戻ったら保存される", async ({ page, context }) => {
  const title = unique("圏外");
  await createPage(page.request, `${title}\n`);
  await page.goto(pagePath(title));
  await line(page, 1).click();
  await context.setOffline(true);
  await page.keyboard.type("電車の中");
  await expect(page.getByRole("status")).toContainText("保存できませんでした");
  await context.setOffline(false);
  await expect.poll(() => fetchText(page, title), { timeout: 10_000 }).toBe(`${title}\n電車の中`);
});

test("ページを削除できる", async ({ page }) => {
  const title = unique("削除");
  await createPage(page.request, `${title}\n[どこか]`);
  await page.goto(pagePath(title));
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "ページを削除" }).click();
  await expect(page).toHaveURL(projectPath());
  expect(await fetchText(page, title)).toBeUndefined();
});

test("API は不正な入力を断る", async ({ page }) => {
  const { request } = page;
  const put = (id: string, data: unknown) => request.put(api(`/pages/${id}`), { data });
  const id = randomUUID();
  expect((await put("x", { text: "a", baseVersion: 0 })).status()).toBe(400);
  expect((await put(id, { text: "\n本文", baseVersion: 0 })).status()).toBe(400);
  expect((await put(id, { text: "a", baseVersion: -1 })).status()).toBe(400);
  expect((await put(id, { text: "a".repeat(201), baseVersion: 0 })).status()).toBe(400);
  expect((await request.get(api("/page"))).status()).toBe(400);
  expect((await request.get("/api/nothing")).status()).toBe(404);
});
