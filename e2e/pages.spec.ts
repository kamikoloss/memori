import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import {
  api,
  createPage,
  createProject,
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
  await page.keyboard.type(`[${topic.toUpperCase()}`);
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

test("ページを削除できる", async ({ page }) => {
  const title = unique("削除");
  await createPage(page.request, `${title}\n[どこか]`);
  await page.goto(pagePath(title));
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("button", { name: "ページを削除" }).click();
  await expect(page).toHaveURL(projectPath());
  expect(await fetchText(page, title)).toBeUndefined();
});

test("プロジェクト名と同じページは、一覧の先頭に2列分の大きさで出る", async ({ page }) => {
  const project = await createProject(page.request, unique("Home"));
  const title = project.toUpperCase();
  await createPage(page.request, `${title}\n入口`, project);
  // 一度に読み込む60件より後ろになるまで、新しいページを足す
  for (let n = 0; n < 61; n++) await createPage(page.request, `ページ${n}`, project);

  for (const [width, columns] of [[1280, 2], [400, 2], [340, 1]] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto(projectPath(project));
    const cards = page.locator(".cards li");
    await expect(cards.first()).toContainText(title);
    await expect(cards.nth(1)).toContainText("ページ60");
    const [top, other] = [(await cards.first().boundingBox())!, (await cards.nth(1).boundingBox())!];
    expect(top.width).toBeCloseTo(other.width * columns + 12 * (columns - 1), 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }

  // 続きを読んでも、二重に出たり抜けたりしない
  await page.getByRole("button", { name: "もっと見る" }).click();
  await expect(page.locator(".cards li")).toHaveCount(62);
  await expect(page.locator(".card strong", { hasText: title })).toHaveCount(1);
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
