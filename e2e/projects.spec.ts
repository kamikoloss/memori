import { expect } from "@playwright/test";
import {
  createPage,
  createProject,
  line,
  pageApi,
  pagePath,
  projectPath,
  signIn,
  test,
  unique,
} from "./helpers";

test("プロジェクトを作って切り替えられ、ページは別々になる", async ({ page }) => {
  await signIn(page); // まだプロジェクトを持っていない人
  await page.goto("/");
  await expect(page.getByText("最初の1つを作ってください")).toBeVisible();
  const [diary, work] = [unique("日記"), unique("仕事")];
  const create = async (name: string) => {
    await page.getByLabel("新しいプロジェクト").fill(name);
    await page.getByRole("button", { name: "作る" }).click();
  };
  await create(diary);
  await expect(page).toHaveURL(projectPath(diary));
  await page.getByRole("link", { name: "新しいページ" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.type("予定\n");
  await expect(page).toHaveURL(pagePath("予定", diary));

  await page.getByRole("link", { name: "[memori]" }).click();
  await create(work);
  await expect(page).toHaveURL(projectPath(work));
  await expect(page.getByText("まだページがありません")).toBeVisible();

  await page.getByRole("link", { name: "[memori]" }).click();
  await expect(page.getByRole("list", { name: "プロジェクト" }).getByRole("link")).toHaveText([
    diary,
    work,
  ]);
  await page.getByRole("link", { name: diary }).click();
  await expect(page.locator(".card strong")).toHaveText(["予定"]);
});

test("リンク、2 hop リンク、補完は、プロジェクトの中だけで働く", async ({ page }) => {
  const { request } = page;
  const second = await createProject(request);
  await createPage(request, "こちら\n[話題] \n");
  await createPage(request, "話題\n最初の方");
  await createPage(request, "あちら\n[話題] [話の続き]", second);
  await createPage(request, "話題\n次の方", second);

  const related = async (title: string, project?: string) => {
    const res = await (await request.get(pageApi(title, project))).json();
    return res.related.direct.map((p: { title: string }) => p.title);
  };
  expect(await related("話題")).toEqual(["こちら"]);
  expect(await related("話題", second)).toEqual(["あちら"]);
  const { related: own } = await (await request.get(pageApi("こちら"))).json();
  expect(own.hops).toEqual([]);

  // 先にもう一方を開いても、候補は混ざらない
  await page.goto(pagePath("あちら", second));
  await expect(line(page, 1)).toContainText("話の続き");
  await page.getByRole("link", { name: "[memori]" }).click();
  await page.getByRole("link", { name: projectPath().slice(1) }).click();
  await page.getByRole("link", { name: "こちら" }).click();
  await line(page, 2).click();
  await page.keyboard.type("[話");
  await expect(page.locator(".cm-tooltip-autocomplete li")).toHaveText(["話題"]);
});

test("使えない名前と、使われている名前を断る", async ({ page, browser }) => {
  const post = async (name: unknown, by = page) =>
    (await by.request.post("/api/projects", { data: { name } })).status();
  for (const name of ["", "a/b", "api", "P", "..", "a".repeat(41), 1]) {
    expect(await post(name), String(name)).toBe(400);
  }
  const taken = await createProject(page.request);
  expect(await post(taken.toUpperCase())).toBe(409);
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  expect(await post(taken, other)).toBe(409);
  await other.context().close();

  await page.goto("/");
  await page.getByLabel("新しいプロジェクト").fill(taken);
  await page.getByRole("button", { name: "作る" }).click();
  await expect(page.getByRole("alert")).toHaveText("この名前はすでに使われています");
});

test("以前の URL は、最初のプロジェクトのページを開く", async ({ page }) => {
  await createPage(page.request, "昔のページ\n中身");
  await createProject(page.request);
  await page.goto(`/p/${encodeURIComponent("昔のページ")}`);
  await expect(page).toHaveURL(pagePath("昔のページ"));
  await expect(line(page, 1)).toHaveText("中身");
});
