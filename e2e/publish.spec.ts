import { expect, type Page } from "@playwright/test";
import { api, createPage, createProject, pagePath, projectPath, test, unique } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const get = async (page: Page, path: string) => (await page.request.get(api(path))).json();
const origin = "https://memori.gloxi.net";

test("プロジェクトの設定で、公開の範囲を選べる", async ({ page }) => {
  await createPage(page.request, "一\n本文");
  await createPage(page.request, "二\n本文");
  await page.goto(`${projectPath()}?settings`);
  await expect(button(page, "非公開")).toHaveAttribute("aria-pressed", "true");

  const apply = page.locator("form", { hasText: "公開の範囲" }).getByRole("button", { name: "変更する" });
  await expect(apply).toBeDisabled();

  // 選ぶだけなら説明が変わるだけで、設定は変わらない
  await button(page, "選択公開").click();
  await expect(page.getByText("選んだページだけを、だれでも読めます")).toBeVisible();
  await button(page, "公開").click();
  await expect(page.getByText("すべてのページを、だれでも読めます")).toBeVisible();
  expect(await get(page, "/publish")).toMatchObject({ mode: "private" });

  page.once("dialog", (dialog) => dialog.dismiss());
  await apply.click();
  expect(await get(page, "/publish")).toMatchObject({ mode: "private" });
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("すべてのページを、だれでも");
    void dialog.accept();
  });
  await apply.click();
  await expect(page.getByText("2 ページを公開中")).toBeVisible();
  await expect(page.getByRole("link", { name: origin })).toHaveAttribute("href", origin + projectPath());

  await expect(apply).toBeDisabled();

  await button(page, "非公開").click();
  await expect(page.getByText("2 ページを公開中")).toBeVisible();
  await apply.click();
  await expect(page.getByText("ページを公開中")).toHaveCount(0);
  await page.reload();
  await expect(button(page, "非公開")).toHaveAttribute("aria-pressed", "true");
  expect(await get(page, "/publish")).toEqual({ mode: "private", pages: 0, url: null, live: false });
});

test("選択公開では、ページの画面から公開し、やめられる", async ({ page }) => {
  const title = unique("選ぶ");
  const id = await createPage(page.request, `${title}\n本文`);
  await createPage(page.request, "ほか\n本文");
  const select = "だれでも読めるように公開";
  const globe = page.getByRole("link", { name: "公開中のページを開く" });

  await page.goto(pagePath(title));
  await button(page, "その他の操作").click();
  await expect(button(page, "ページを削除")).toBeVisible();
  // 非公開のプロジェクトでは選べない
  await expect(button(page, select)).toHaveCount(0);
  const put = (selected: unknown) => page.request.put(api(`/pages/${id}/publish`), { data: { selected } });
  expect((await put(true)).status()).toBe(400);

  await page.request.put(api("/publish"), { data: { mode: "selected" } });
  await page.reload();
  await expect(globe).toHaveCount(0);
  await button(page, "その他の操作").click();
  await button(page, select).click();
  await expect(globe).toHaveAttribute("href", origin + pagePath(title));
  expect(await get(page, "/publish")).toMatchObject({ pages: 1, live: true });

  await button(page, "その他の操作").click();
  await button(page, "公開をやめる").click();
  await expect(globe).toHaveCount(0);
  expect(await get(page, "/publish")).toMatchObject({ pages: 0, live: false });
  expect((await put("はい")).status()).toBe(400);
});

test("ほかの人のプロジェクトの公開は変えられない", async ({ page, browser }) => {
  const mine = await createProject(page.request);
  const context = await browser.newContext({ baseURL: "http://localhost:4173" });
  await context.addCookies([{ name: "dev_user", value: `${unique("x")}@example.com`, domain: "localhost", path: "/" }]);
  const res = await context.request.put(api("/publish", mine), { data: { mode: "public" } });
  expect(res.status()).toBe(404);
  await context.close();
  expect((await page.request.put(api("/publish", mine), { data: { mode: "all" } })).status()).toBe(400);
});
