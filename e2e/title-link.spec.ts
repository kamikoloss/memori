import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { api, createPage, fetchText, line, pageApi, pagePath, test, unique } from "./helpers";

const put = async (request: APIRequestContext, id: string, text: string, baseVersion = 1) =>
  (await request.put(api(`/pages/${id}`), { data: { text, baseVersion } })).json();

const fetchPage = async (page: Page, title: string) =>
  (await page.request.get(pageApi(title))).json();

test("タイトルのリンクは、カーソルがあるときだけ記法を見せ、押すと開く", async ({ page }) => {
  const [target, other] = [unique("先"), unique("他")];
  await createPage(page.request, `${target}\n`);
  await createPage(page.request, `${other}\n[${target}]`);
  const title = `${target} の設計`;
  await createPage(page.request, `[${target}] の設計\n本文`);

  // 名前、URL、一覧には [ ] が入らず、[ ] 付きの URL でも開ける
  await page.goto(pagePath(`[${target}] の設計`));
  await expect(line(page, 0)).toHaveText(title);
  await expect(page).toHaveTitle(new RegExp(`^${title} - `));
  const { pages } = await (await page.request.get(api("/pages"))).json();
  expect(pages[0].title).toBe(title);

  await expect(page.getByRole("region", { name: "関連ページ" })).toContainText(target);
  await expect(page.getByRole("region", { name: `「${target}」でつながるページ` })).toContainText(
    other,
  );

  await line(page, 0).click({ position: { x: 600, y: 10 } });
  await expect(line(page, 0)).toHaveText(`[${target}] の設計`);
  await line(page, 1).click();
  await expect(line(page, 0)).toHaveText(title);
  await line(page, 0).locator(".cm-page-link").click();
  await expect(page).toHaveURL(pagePath(target));
  await expect(page.getByRole("region", { name: "関連ページ" })).toContainText(title);
});

test("候補からタイトルにリンクを入れられ、自分の名前は候補に出ない", async ({ page }) => {
  const word = unique("候補");
  await createPage(page.request, `${word}\n`);
  await createPage(page.request, `${word}の設計\n`);
  await page.goto(pagePath(`${word}の設計`));
  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" [候補");
  await expect(page.getByRole("option")).toHaveText([word]);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect.poll(() => fetchText(page, `${word}の設計 ${word}`)).toBe(
    `${word}の設計 [${word}]\n`,
  );
});

test("タイトル全体が自分へのリンクなら、ただの文字として編集できる", async ({ page }) => {
  const [title, from] = [unique("自分"), unique("元")];
  await createPage(page.request, `[${title}]\n`);
  await createPage(page.request, `${from}\n[${title}]`);
  await page.goto(pagePath(title));
  await expect(line(page, 0)).toHaveText(title);
  await expect(page.getByRole("region", { name: "関連ページ" })).toContainText(from);
  await expect(page.getByRole("region", { name: "でつながるページ" })).toHaveCount(0);
  await line(page, 0).click();
  await expect(line(page, 0)).toHaveText(`[${title}]`);
  await expect(page).toHaveURL(pagePath(title));
});

test("リンクを付け外ししても、リンク元は書き換わらない", async ({ page }) => {
  const [name, from] = [unique("設計"), unique("元")];
  const id = await createPage(page.request, `memo ${name}`);
  await createPage(page.request, `${from}\n[memo ${name}]`);
  expect(await put(page.request, id, `[memo] ${name}`)).toMatchObject({ ok: true });
  expect(await put(page.request, id, `memo ${name}`, 2)).toMatchObject({ ok: true });
  expect((await fetchPage(page, from)).page).toMatchObject({
    version: 1,
    text: `${from}\n[memo ${name}]`,
  });
});

test("リンク先の名前が変わると、タイトルの中のリンクも、その先のリンクも続けて書き換わる", async ({
  page,
}) => {
  const { request } = page;
  const [old, c] = [unique("旧"), unique("C")];
  const id = await createPage(request, old);
  await createPage(request, `[${old}] の設計\n[${old}]`);
  await createPage(request, `[${old} の設計] の続き`);
  await createPage(request, `${c}\n[${old} の設計] [${old} の設計 の続き]`);
  await page.goto(pagePath(`${old} の設計`));
  await expect(line(page, 0)).toHaveText(`${old} の設計`);

  await put(request, id, `${old}新`);
  const next = `${old}新 の設計`;
  await expect.poll(() => fetchText(page, c)).toBe(`${c}\n[${next}] [${next} の続き]`);
  expect(await fetchText(page, next)).toBe(`[${old}新] の設計\n[${old}新]`);
  expect(await fetchText(page, `${next} の続き`)).toBe(`[${next}] の続き`);
  // 開いている画面にも届く
  await expect(line(page, 0)).toHaveText(next);
  await expect(page).toHaveURL(pagePath(next));
});

test("名前が重なるときと、互いにリンクしているときは、タイトルを書き換えない", async ({ page }) => {
  const { request } = page;
  const [a, b] = [unique("A"), unique("B")];
  const idA = await createPage(request, a);
  await createPage(request, `[${a}] メモ\n[${a}]`);
  await createPage(request, `${a}新 メモ`);
  expect(await put(request, idA, `${a}新`)).toMatchObject({ ok: true, more: false });
  expect(await fetchText(page, `${a} メモ`)).toBe(`[${a}] メモ\n[${a}新]`);

  const idB = await createPage(request, b);
  await createPage(request, `[${b}] y`);
  expect(await put(request, idB, `[${b} y] z`)).toMatchObject({ ok: true, more: false });
  expect(await fetchText(page, `${b} y`)).toBe(`[${b}] y`);
  expect(await fetchText(page, `${b} y z`)).toBe(`[${b} y] z`);
});
