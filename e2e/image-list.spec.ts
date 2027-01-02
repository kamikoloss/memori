import { expect, type Page } from "@playwright/test";
import { api, createPage, createProject, fetchText, pagePath, signIn, test } from "./helpers";

/** 1x1 の PNG */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const headers = { Origin: "http://localhost:4173" };

async function upload(page: Page, project?: string): Promise<string> {
  const res = await page.request.post(api("/images", project), {
    headers: { "Content-Type": "image/png" },
    data: PNG,
  });
  expect(res.status()).toBe(201);
  return (await res.json()).path;
}
const status = async (page: Page, path: string) => (await page.request.get(path)).status();

test("すべてのプロジェクトの画像を一覧で見て、選んだものをまとめて消せる", async ({ page }) => {
  const kept = await upload(page);
  const used = await upload(page);
  await createPage(page.request, `写真\n[${used}]\n本文`);
  const other = await createProject(page.request);
  const others = [await upload(page, other), await upload(page, other)];

  await page.goto("/");
  await page.getByRole("link", { name: "画像の管理" }).click();
  await expect(page).toHaveURL("/?images");
  await expect(page.getByRole("status")).toContainText("全部で 4 枚");
  const remove = page.getByRole("button", { name: "削除する" });
  await expect(remove).toBeDisabled();

  // 大きさの文字を押すと画像を開き、閉じても選択は変わらない
  await page.locator(`.thumb a[href="${used}"]`).click();
  await expect(page.getByRole("dialog", { name: "画像" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL("/?images");
  await expect(remove).toBeDisabled();

  await page.getByRole("region", { name: other }).getByLabel("すべて選ぶ").check();
  await page.locator(".thumb", { has: page.locator(`img[src="${used}"]`) }).click();
  await expect(page.getByRole("status")).toContainText("3 枚を選択中");

  page.once("dialog", (dialog) => dialog.dismiss());
  await remove.click();
  await expect(page.getByRole("status")).toContainText("3 枚を選択中");
  expect(await status(page, used)).toBe(200);

  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("3 枚の画像を削除しますか");
    void dialog.accept();
  });
  await remove.click();
  await expect(page.getByRole("status")).toContainText("全部で 1 枚");
  await expect(page.getByRole("region", { name: other })).toHaveCount(0);
  expect(await status(page, kept)).toBe(200);
  for (const path of [used, ...others]) expect(await status(page, path)).toBe(404);

  // 本文は変わらず、ページはそのまま開ける
  await page.goto(pagePath("写真"));
  await expect(page.getByText("本文")).toBeVisible();
});

test("ほかの人の画像は一覧に出ず、消せない", async ({ page, browser }) => {
  const path = await upload(page);
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  const project = await createProject(other.request);
  const own = await upload(other, project);

  const list = await (await other.request.get("/api/images")).json();
  expect(list).toMatchObject([{ project, images: [{ path: own, size: PNG.length }] }]);

  const post = async (paths: unknown) =>
    (await other.request.post("/api/images/delete", { headers, data: { paths } })).status();
  expect(await post([own, path])).toBe(404);
  expect(await post([])).toBe(400);
  expect(await post(["/api/images/../x.png"])).toBe(400);
  expect(await status(page, path)).toBe(200);
  expect(await status(other, own)).toBe(200);
  expect(await post([own])).toBe(204);
  expect(await status(other, own)).toBe(404);
  await other.context().close();
});

test("消すのに失敗したら知らせ、選択を残す", async ({ page }) => {
  await upload(page);
  await page.goto("/?images");
  await page.getByLabel("すべて選ぶ").check();
  await page.route("**/images/delete", (route) => route.abort());
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByRole("alert")).toContainText("削除できませんでした");
  await expect(page.getByRole("status")).toContainText("1 枚を選択中");
});

test("どのページにも使われていない画像を、消える時刻と一緒に赤枠で見せる", async ({ page }) => {
  const [used, linked, unused] = [await upload(page), await upload(page), await upload(page)];
  const other = await createProject(page.request);
  await createPage(page.request, `写真\n[${used}]`);
  await createPage(page.request, `別のプロジェクト\n[名前 http://localhost:4173${linked}]`, other);

  await page.goto("/?images");
  const thumb = (path: string) => page.locator(".thumb", { has: page.locator(`img[src="${path}"]`) });
  await expect(thumb(unused)).toHaveClass(/unused/);
  await expect(thumb(unused)).toContainText("に削除");
  await expect(page.locator(".thumb.unused")).toHaveCount(1);
  await expect(page.getByText("赤枠は")).toBeVisible();

  await createPage(page.request, `もう1枚\n[${unused}]`);
  await page.reload();
  await expect(thumb(unused)).toBeVisible();
  await expect(page.locator(".thumb.unused")).toHaveCount(0);
  await expect(page.getByText("赤枠は")).toHaveCount(0);
});

test("タイトルが空でまだ保存できていないページの画像は、使っているとみなす", async ({ page }) => {
  const path = await upload(page);
  await createPage(page.request, "題\n本文");
  await page.goto(pagePath("題"));
  await page.getByText("本文").click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(`[${path}]`);
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Delete");
  const deletesAt = async () =>
    (await (await page.request.get("/api/images")).json())[0].images[0].deletesAt;
  await expect.poll(deletesAt).toBeNull();
  expect(await fetchText(page, "題")).toBeDefined();
});
