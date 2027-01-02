import { devices, expect, type Page } from "@playwright/test";
import {
  api,
  createPage,
  createProject,
  fetchText,
  line,
  pageApi,
  pagePath,
  projectPath,
  signIn,
  test,
  unique,
} from "./helpers";

const OTHERS = "ほかのプロジェクトの関連ページ";
const headers = { "Content-Type": "application/json" };
const mine = () => decodeURIComponent(projectPath().slice(1));

const rename = async (page: Page, project: string, id: string, text: string, baseVersion = 1) => {
  const res = await page.request.put(api(`/pages/${id}`, project), { data: { text, baseVersion } });
  expect(await res.json()).toMatchObject({ ok: true, more: false });
};
const othersOf = async (page: Page, title: string, project?: string) => {
  const { others } = await (await page.request.get(pageApi(title, project))).json();
  return others.map((p: { project: string; title: string }) => `${p.project}/${p.title}`);
};

test("別のプロジェクトのページと一覧へ移り、関連ページにはプロジェクト名が付いて出る", async ({
  page,
}) => {
  const work = await createProject(page.request);
  await createPage(page.request, `元\n[/${work}/会議 メモ]\n[/${work}]\n[/${work}/まだ無い]\n[会議 メモ]`);
  await createPage(page.request, "会議 メモ\n別の中身", work);
  await createPage(page.request, "二つ目\n[会議 メモ]", work);

  await page.goto(pagePath("元"));
  const others = page.getByRole("region", { name: OTHERS });
  await expect(others.locator(".card")).toHaveText([`${work}会議 メモ別の中身`]);
  // 2 hop リンクは、プロジェクトの中だけ
  await expect(page.getByText("二つ目")).toHaveCount(0);
  await line(page, 1).locator(".cm-page-link").click();
  await expect(page).toHaveURL(pagePath("会議 メモ", work));
  await expect(line(page, 1)).toHaveText("別の中身");
  await expect(others.locator(".card")).toContainText([`${mine()}元`]);
  await others.getByRole("link").click();
  await expect(page).toHaveURL(pagePath("元"));

  await line(page, 2).locator(".cm-page-link").click();
  await expect(page).toHaveURL(projectPath(work));
  await page.goBack();
  await line(page, 3).locator(".cm-page-link").click();
  await expect(line(page, 0)).toHaveText("まだ無い");
  await expect(others.locator(".card")).toContainText([`${mine()}元`]);
});

test("ほかの人のプロジェクトは、無いプロジェクトと見分けが付かない", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  const theirs = await createProject(other.request);
  const none = unique("無い");
  const id = await createPage(other.request, `秘密\n[/${mine()}/公開]`, theirs);
  await createPage(page.request, "公開\n");
  await createPage(page.request, `元\n[/${theirs}/秘密]\n[/${none}/秘密]\n`);
  expect(await othersOf(page, "元")).toEqual([]);
  expect(await othersOf(page, "公開")).toEqual([]);
  expect(await othersOf(other, "秘密", theirs)).toEqual([]);

  // 名前が変わっても、ほかの人のリンクは変えない
  await rename(other, theirs, id, `秘密2\n[/${mine()}/公開]`);
  expect(await fetchText(page, "元")).toBe(`元\n[/${theirs}/秘密]\n[/${none}/秘密]\n`);

  for (const [n, name] of [[1, theirs], [2, none]] as const) {
    await page.goto(pagePath("元"));
    await line(page, n).locator(".cm-page-link").click();
    await expect(page.getByText(`プロジェクト「${name}」は見つかりません`)).toBeVisible();
  }
  await page.goto(pagePath("元"));
  await line(page, 3).click();
  await page.keyboard.type(`[/${theirs.slice(0, -1)}`);
  await expect(line(page, 3)).toContainText(theirs.slice(0, -1));
  await expect(page.getByRole("option")).toHaveCount(0);
  await other.context().close();
});

test("リンク先のページの名前が変わると、開いている画面のリンクも書き換わる", async ({ page }) => {
  const { request } = page;
  const work = await createProject(request);
  const id = await createPage(request, "旧\n", work);
  const from = `[/${work}/旧] の続き\n[旧] [/${work}/旧]\ntable:\n a\t[/${work}/旧]\n`;
  await createPage(request, from);
  await createPage(request, "旧\n同じ名前の、別のページ");
  await createPage(request, `まとめ\n[旧 の続き]`);
  await createPage(request, `自分\n[/${work}/旧]`, work);
  await page.goto(pagePath("旧 の続き"));
  await expect(line(page, 0)).toHaveText(`/${work}/旧 の続き`);

  await rename(page, work, id, "新\n");
  await expect(line(page, 0)).toHaveText(`/${work}/新 の続き`);
  await expect(page).toHaveURL(pagePath("新 の続き"));
  expect(await fetchText(page, "新 の続き")).toBe(
    `[/${work}/新] の続き\n[旧] [/${work}/新]\ntable:\n a\t[/${work}/新]\n`,
  );
  await expect.poll(() => fetchText(page, "まとめ")).toBe("まとめ\n[新 の続き]");
  expect(await fetchText(page, "自分", work)).toBe(`自分\n[/${work}/新]`);
  expect(await othersOf(page, "新", work)).toEqual([`${mine()}/新 の続き`]);
  const { related } = await (await request.get(pageApi("新", work))).json();
  expect(related.direct.map((p: { title: string }) => p.title)).toEqual(["自分"]);
});

test("プロジェクトの名前を変えるとリンク元も書き換わり、消すとリンクは文字として残る", async ({
  page,
}) => {
  const { request } = page;
  const [work, next] = [await createProject(request), unique("改名")];
  await createPage(request, "会議\n", work);
  await createPage(request, `元\n[/${work}/会議] [/${work}]\n[/${work}]`);
  await Promise.all(
    Array.from({ length: 45 }, (_, i) => createPage(request, `多い${i}\n[/${work}/会議]`)),
  );
  const settings = await page.context().newPage();
  await page.goto(pagePath("元"));
  await expect(line(page, 2)).toHaveText(`/${work}`);

  await settings.goto(`${projectPath(work)}?settings`);
  await settings.getByLabel("プロジェクト名").fill(next);
  await settings.locator("form", { hasText: "プロジェクト名" }).getByRole("button", { name: "変更する" }).click();
  await expect(settings).toHaveURL(projectPath(next));
  await expect(line(page, 1)).toHaveText(`/${next}/会議 /${next}`);
  const text = `元\n[/${next}/会議] [/${next}]\n[/${next}]`;
  expect(await fetchText(page, "元")).toBe(text);
  for (const i of [0, 22, 44]) {
    expect(await fetchText(page, `多い${i}`)).toBe(`多い${i}\n[/${next}/会議]`);
  }
  expect(await othersOf(page, "会議", next)).toHaveLength(46);
  // 開いたままの画面が知らない、新しい名前へも移れる
  await line(page, 2).locator(".cm-page-link").click();
  await expect(page).toHaveURL(projectPath(next));
  await expect(page.locator(".card strong")).toHaveText(["会議"]);

  expect((await request.delete(api("", next), { headers })).status()).toBe(204);
  expect(await fetchText(page, "元")).toBe(text);
  expect(await othersOf(page, "元")).toEqual([]);
  await page.goto(pagePath("元"));
  await line(page, 2).locator(".cm-page-link").click();
  await expect(page.getByText(`プロジェクト「${next}」は見つかりません`)).toBeVisible();
  // 同じ名前で作り直すと、またつながる
  await createProject(request, next);
  await createPage(request, "会議\n", next);
  expect(await othersOf(page, "元")).toEqual([`${next}/会議`]);
});

test("リンク元が多くて途中で止まっても、プロジェクトの一覧を開くと続きが書き換わる", async ({
  page,
}) => {
  const { request } = page;
  const [work, next] = [await createProject(request), unique("改名")];
  const titles = Array.from({ length: 205 }, (_, i) => `元${i}`);
  for (let i = 0; i < titles.length; i += 20) {
    await Promise.all(titles.slice(i, i + 20).map((t) => createPage(request, `${t}\n[/${work}]`)));
  }
  const res = await request.patch(api("", work), { data: { name: next } });
  expect(await res.json()).toEqual({ name: next, more: true });
  await page.goto("/");
  await expect(page.getByRole("link", { name: next, exact: true })).toBeVisible();
  const texts = await Promise.all(titles.map((t) => fetchText(page, t)));
  expect(texts).toEqual(titles.map((t) => `${t}\n[/${next}]`));
});

test("[/ でプロジェクト、続けてページの候補が出て、Ctrl+K と表でも使える", async ({ page }) => {
  const { request } = page;
  const work = await createProject(request, unique("仕事"));
  await createPage(request, "会議 メモ\n", work);
  await createPage(request, "元\n\ntable:\n 品\t数\n");
  await page.goto(pagePath("元"));
  const option = page.getByRole("option");
  const others = page.getByRole("region", { name: OTHERS });

  await line(page, 1).click();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("/仕");
  await expect(option).toHaveText([`/${work}`]);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(option).toHaveText([`/${work}/会議 メモ`]);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.type("!");
  await expect.poll(() => fetchText(page, "元")).toContain(`\n[/${work}/会議 メモ]!\n`);
  // 保存すると、読み込み直さなくても関連ページに出る
  await expect(others).toContainText("会議 メモ");

  const cell = page.locator(".cm-table td").nth(3);
  await page.locator(".cm-table td").nth(1).click();
  await page.keyboard.press("Enter");
  await page.keyboard.type(`[/${work}/会`);
  await expect(option).toHaveText([`/${work}/会議 メモ`]);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await line(page, 0).click();
  await cell.locator(".cm-page-link").click();
  await expect(page).toHaveURL(pagePath("会議 メモ", work));
});

test("タイトルの中でも、選んだ文字を Ctrl+K でリンクにできる", async ({ page }) => {
  const work = await createProject(page.request);
  await createPage(page.request, "会議\n", work);
  await createPage(page.request, "題\n");
  await page.goto(pagePath("題"));
  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type(` /${work}/会議`);
  for (let i = 0; i < work.length + 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+k");
  await expect.poll(() => fetchText(page, "題 会議")).toBe(`題 [/${work}/会議]\n`);
  await line(page, 1).click();
  await expect(page).toHaveURL(pagePath("題 会議"));
  await line(page, 0).locator(".cm-page-link").click();
  await expect(page).toHaveURL(pagePath("会議", work));
});

test("スマホの [ ] ボタンから、別のプロジェクトのページを選べる", async ({ page, browser }) => {
  const work = await createProject(page.request, unique("仕事"));
  await createPage(page.request, "会議\n", work);
  await createPage(page.request, "元\nメモ \n");
  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL: "http://localhost:4173" });
  await context.addCookies(await page.context().cookies());
  const phone = await context.newPage();
  await phone.goto(pagePath("元"));
  // フォーカスがないときの最初のタップでは、カーソルがタイトルに入る
  await line(phone, 0).tap();
  await line(phone, 1).tap();
  await phone.keyboard.press("End");
  await phone.getByRole("button", { name: "リンクにする" }).tap();
  await phone.keyboard.type("/");
  await phone.getByRole("option", { name: `/${work}` }).tap();
  await phone.getByRole("option", { name: `/${work}/会議` }).tap();
  await expect.poll(() => fetchText(phone, "元")).toBe(`元\nメモ [/${work}/会議]\n`);
  await context.close();
});
