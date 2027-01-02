import { expect } from "@playwright/test";
import {
  api,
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
  await line(page, 0).click();
  await page.keyboard.type("予定");
  await expect(page).toHaveURL(pagePath("予定", diary));

  // プロジェクト名はプロジェクトのトップに、左上のアイコンはどこからでも一覧に戻る
  await page.locator("header").getByRole("link", { name: diary }).click();
  await expect(page).toHaveURL(projectPath(diary));
  await page.goBack();
  await expect(page).toHaveURL(pagePath("予定", diary));
  await page.getByRole("link", { name: "プロジェクトの一覧" }).click();
  await expect(page).toHaveURL("/");
  await create(work);
  await expect(page).toHaveURL(projectPath(work));
  await expect(page.getByText("まだページがありません")).toBeVisible();

  await page.getByRole("link", { name: "プロジェクトの一覧" }).click();
  await expect(page.getByRole("list", { name: "プロジェクト" }).getByRole("listitem")).toHaveText([
    work,
    diary,
  ]);
  await page.getByRole("link", { name: diary, exact: true }).click();
  await expect(page.locator(".card strong")).toHaveText(["予定"]);
});

test("画面を切り替えても、ヘッダーは動かず、ページの一覧だけが画面いっぱいに広がる", async ({ page }) => {
  await createPage(page.request, `長い\n${"行\n".repeat(80)}`);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 700 });
    const boxes = [];
    const inner = [];
    for (const path of ["/", projectPath(), pagePath("長い"), `${projectPath()}?settings`]) {
      await page.goto(path);
      await expect(page.locator("main")).not.toBeEmpty();
      const main = (await page.locator("main").boundingBox())!;
      const full = await page.evaluate(() => document.body.clientWidth);
      expect(main.width).toBe(path === projectPath() ? full : Math.min(full, 760));
      const { y, height } = (await page.locator("header").boundingBox())!;
      boxes.push([y, height, await page.locator(".logo").boundingBox()]);
      // プロジェクトの一覧には、検索欄が無い
      if (path !== "/") {
        inner.push(await page.locator(".page-box").boundingBox());
      }
    }
    expect(inner).toEqual(Array(inner.length).fill(inner[0]));
    expect(boxes).toEqual(Array(boxes.length).fill(boxes[0]));
  }
});

test("狭い画面で名前が長くても、ヘッダーは1行に収まる", async ({ page }) => {
  const long = await createProject(page.request, unique("とても長い名前のプロジェクト".repeat(2)));
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(projectPath(long));
  const header = page.locator("header");
  const parts = [".logo", "nav a:not(.logo)", ".page-box"];
  const boxes = [];
  for (const part of parts) boxes.push((await header.locator(part).boundingBox())!);
  const center = boxes.map((box) => box.y + box.height / 2);
  for (const y of center) expect(Math.abs(y - center[0]!)).toBeLessThan(2);
  for (const [i, box] of boxes.slice(1).entries()) {
    expect(box.x).toBeGreaterThanOrEqual(boxes[i]!.x + boxes[i]!.width);
  }
  expect(boxes[1]!.width).toBeGreaterThan(40);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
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
  await page.getByRole("link", { name: "プロジェクトの一覧" }).click();
  await page.getByRole("link", { name: projectPath().slice(1), exact: true }).click();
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

test("プロジェクトは名前順に並び、作ったり名前を変えたりするとすぐ並べ直す", async ({ page }) => {
  await signIn(page);
  const [a, b, c, d] = ["a", "B", "c", "D"].map((name) => unique(name)) as [string, string, string, string];
  await createProject(page.request, d);
  await createProject(page.request, b);
  await page.goto("/");
  const items = page.getByRole("list", { name: "プロジェクト" }).getByRole("listitem");
  await expect(items).toHaveText([b, d]);

  await page.getByLabel("新しいプロジェクト").fill(a);
  await page.getByRole("button", { name: "作る" }).click();
  await expect(page).toHaveURL(projectPath(a));
  await page.getByRole("link", { name: "プロジェクトの一覧" }).click();
  await expect(items).toHaveText([a, b, d]);

  await page.getByRole("link", { name: `${a} の設定` }).click();
  await page.getByLabel("プロジェクト名").fill(c);
  await page.locator("form", { hasText: "プロジェクト名" }).getByRole("button", { name: "変更する" }).click();
  await expect(page).toHaveURL(projectPath(c));
  await page.getByRole("link", { name: "プロジェクトの一覧" }).click();
  await expect(items).toHaveText([b, c, d]);
});

test("以前の URL は、最初のプロジェクトのページを開く", async ({ page }) => {
  await createPage(page.request, "昔のページ\n中身");
  await createProject(page.request, unique("0")); // 名前順では先に来る
  await page.goto(`/p/${encodeURIComponent("昔のページ")}`);
  await expect(page).toHaveURL(pagePath("昔のページ"));
  await expect(line(page, 1)).toHaveText("中身");
});

test("名前を変えると URL も変わり、ページはそのまま残る", async ({ page }) => {
  await createPage(page.request, "残るページ\n中身");
  const taken = await createProject(page.request);
  const next = unique("改名");
  // 設定は、プロジェクトの一覧からだけ開ける
  await page.goto(projectPath());
  await expect(page.getByRole("link", { name: "残るページ" })).toBeVisible();
  await expect(page.getByRole("link", { name: "設定" })).toHaveCount(0);
  await page.getByRole("link", { name: "プロジェクトの一覧" }).click();
  await page.getByRole("link", { name: `${projectPath().slice(1)} の設定` }).click();
  await expect(page).toHaveURL(`${projectPath()}?settings`);
  await expect(page.getByRole("link", { name: "プロジェクトの一覧" })).toBeVisible();
  const name = page.getByLabel("プロジェクト名");
  const submit = page.locator("form", { hasText: "プロジェクト名" }).getByRole("button", { name: "変更する" });
  await expect(submit).toBeDisabled();

  await name.fill(taken.toUpperCase());
  await submit.click();
  await expect(page.getByRole("alert")).toHaveText("この名前はすでに使われています");
  await name.fill("a/b");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("使えるのは");

  await name.fill(next);
  await submit.click();
  await expect(page).toHaveURL(projectPath(next));
  await page.getByRole("link", { name: "残るページ" }).click();
  await expect(line(page, 1)).toHaveText("中身");
  expect((await page.request.get(pageApi("残るページ"))).status()).toBe(404);

  // 大文字小文字だけの変更もできる
  const upper = next.toUpperCase();
  const res = await page.request.patch(api("", next), { data: { name: upper } });
  expect(await res.json()).toEqual({ name: upper, more: false });
});

test("名前を入力して確かめてから、中のページごと削除する", async ({ page }) => {
  const { request } = page;
  const kept = await createProject(request);
  await createPage(request, "消える\n[リンク]");
  await createPage(request, "消える2\n");
  await createPage(request, "残る\n[リンク]", kept);
  await request.get(api("/search?q=a")); // 索引に入れておく
  await page.goto(`${projectPath()}?settings`);
  await expect(page.getByText("すべてのページと画像が消えます。")).toBeVisible();
  const submit = page.getByRole("button", { name: "削除する" });
  await page.getByLabel("プロジェクトを削除").fill("違う名前");
  await expect(submit).toBeDisabled();
  await page.getByLabel("プロジェクトを削除").fill(projectPath().slice(1));
  await submit.click();

  await expect(page).toHaveURL("/");
  await expect(page.getByRole("list", { name: "プロジェクト" }).getByRole("listitem")).toHaveText([kept]);
  expect((await request.get(api("/pages"))).status()).toBe(404);
  const { pages } = await (await request.get(api("/pages", kept))).json();
  expect(pages.map((p: { title: string }) => p.title)).toEqual(["残る"]);

  // 同じ名前で作り直しても、前のページは出てこない
  await createProject(request, projectPath().slice(1));
  expect((await (await request.get(api("/pages"))).json()).pages).toEqual([]);
});
