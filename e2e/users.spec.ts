import { expect } from "@playwright/test";
import { createPage, fetchText, line, pagePath, test, unique } from "./helpers";

test("管理者は、ユーザーの管理から人を足し、外し、戻せる", async ({ page, browser, userId }) => {
  const title = unique("友達");
  await createPage(page.request, `${title}\n`);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "画像の管理" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ユーザーの管理" })).toHaveCount(0);
  await page.goto("/?users");
  await expect(page.getByText("管理者だけが使えます")).toBeVisible();
  await page.goto(pagePath(title));
  await line(page, 1).click();
  await page.keyboard.type("前");
  await expect.poll(() => fetchText(page, title)).toBe(`${title}\n前`);

  // Cookie が無ければ、手元の管理者になる
  const admin = await (await browser.newContext()).newPage();
  await admin.goto("/");
  await admin.getByRole("link", { name: "ユーザーの管理" }).click();
  await expect(admin).toHaveURL("/?users");
  const users = admin.getByRole("list", { name: "使える人" }).getByRole("listitem");
  await expect(users.filter({ hasText: "自分、管理者" }).getByRole("button")).toHaveCount(0);

  const email = `${unique("new")}@example.com`;
  await admin.getByLabel("使える人を追加").fill(email);
  await admin.getByRole("button", { name: "追加する" }).click();
  await expect(users.filter({ hasText: email })).toBeVisible();
  await admin.getByLabel("使える人を追加").fill(email);
  await admin.getByRole("button", { name: "追加する" }).click();
  await expect(admin.getByRole("alert")).toHaveText("すでに追加されています");

  admin.on("dialog", (dialog) => dialog.accept());
  await users.filter({ hasText: userId }).getByRole("button", { name: "外す" }).click();
  await expect(users.filter({ hasText: userId })).toHaveCount(0);
  // 開いたままの画面から打っても、もう保存されない
  await expect(page.getByText("接続が切れています")).toBeVisible({ timeout: 10_000 });
  await page.keyboard.type("後");
  expect((await page.request.get("/api/projects")).status()).toBe(403);

  const removed = admin.getByRole("list", { name: "外した人" }).getByRole("listitem");
  await removed.filter({ hasText: userId }).getByRole("button", { name: "戻す" }).click();
  await expect(users.filter({ hasText: userId })).toBeVisible();
  // つなぎ直せば、外されていた間に打った分も入る
  await expect.poll(() => fetchText(page, title), { timeout: 10_000 }).toBe(`${title}\n前後`);
  await admin.context().close();
});
