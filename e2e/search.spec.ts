import { type APIRequestContext, expect, type Page } from "@playwright/test";
import type { SearchResponse } from "../src/types";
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

const headers = { Origin: "http://localhost:4173" };

async function search(
  request: APIRequestContext,
  query: string,
  project?: string,
): Promise<SearchResponse> {
  const res = await request.get(api(`/search?q=${encodeURIComponent(query)}`, project));
  expect(res.status()).toBe(200);
  return res.json();
}
const titles = async (request: APIRequestContext, query: string, project?: string) =>
  (await search(request, query, project)).pages.map((p) => p.title);

const box = (page: Page) => page.getByRole("searchbox", { name: /ページを検索/ });

test("タイトルと本文を探し、開いて戻っても結果が残る", async ({ page }) => {
  await createPage(page.request, "買い物メモ\n牛乳と卵");
  await createPage(page.request, "日記\n今日は買い物に行った");
  await createPage(page.request, "関係ない話\n買った物");
  await page.goto(projectPath());
  await box(page).fill("買い物");
  const cards = page.locator(".card strong");
  await expect(cards).toHaveText(["買い物メモ", "日記"]); // タイトルに含むものが先
  await expect(page).toHaveURL(`${projectPath()}?q=${encodeURIComponent("買い物")}`);

  await page.getByRole("link", { name: "日記" }).click();
  await expect(page).toHaveURL(pagePath("日記"));
  await page.goBack();
  await expect(box(page)).toHaveValue("買い物");
  await expect(cards).toHaveText(["買い物メモ", "日記"]);

  await box(page).fill("どこにもない");
  await expect(page.getByRole("status")).toHaveText("見つかりませんでした。");
  await box(page).fill("");
  await expect(cards).toHaveCount(3);
  await expect(page).toHaveURL(projectPath());
});

test("ページを開いたまま探せて、戻ると元のページに戻る", async ({ page }) => {
  await createPage(page.request, "読みかけ\n本文");
  await createPage(page.request, "探しもの\n中身");
  await page.goto(pagePath("読みかけ"));
  await line(page, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.type("の続き");
  await box(page).pressSequentially("探し", { delay: 20 });
  await expect(page.locator(".card strong")).toHaveText(["探しもの"]);
  // 画面が切り替わっても、そのまま打ち続けられる
  await page.keyboard.type("もの");
  await expect(page).toHaveURL(`${projectPath()}?q=${encodeURIComponent("探しもの")}`);
  await page.goBack();
  await expect(line(page, 1)).toHaveText("本文の続き");
  await expect(box(page)).toHaveValue("");
});

test("入力した言葉をタイトルにして、新しいページを書ける", async ({ page }) => {
  await createPage(page.request, "既にある\n中身");
  await page.goto(projectPath());
  const create = page.getByRole("link", { name: "新しいページ" });
  await box(page).fill("これから書く");
  await create.click();
  await expect(page).toHaveURL(pagePath("これから書く"));
  await expect(line(page, 0)).toHaveText("これから書く");
  await expect(box(page)).toHaveValue("");
  // 待っていた検索が、あとから画面を切り替えない
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(pagePath("これから書く"));

  // 同じタイトルのページがあれば、それを開く
  await box(page).fill("既にある");
  await create.click();
  await expect(line(page, 1)).toHaveText("中身");
});

test("変換中は探さず、確定してから探す", async ({ page }) => {
  await createPage(page.request, "日本語の話\n");
  await page.goto(projectPath());
  const sent: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname.endsWith("/search")) sent.push(url.searchParams.get("q")!);
  });
  await box(page).click();
  const ime = await page.context().newCDPSession(page);
  await ime.send("Input.imeSetComposition", { text: "にほんご", selectionStart: 4, selectionEnd: 4 });
  await page.waitForTimeout(600);
  expect(sent).toEqual([]);
  await ime.send("Input.insertText", { text: "日本語" });
  await expect(page.getByRole("link", { name: "日本語の話" })).toBeVisible();
  await expect.poll(() => sent).toEqual(["日本語"]);
});

test("1文字、記号、複数の言葉、表記の違いでも探せる", async ({ page }) => {
  const { request } = page;
  await createPage(request, "A\nC++ と \"引用\" と it's 100% [* 太字] a\\b (x) 😀");
  await createPage(request, "B\nＡＢＣ ガラス\n改行 また\nぐ");
  for (const q of ["C++", "c+", "+", '"', '"引用"', "'", "it's", "%", "*", "[*", "\\", "(", "😀", "太 引用"]) {
    expect(await titles(request, q), q).toEqual(["A"]);
  }
  for (const q of ["abc", "ＡＢ", "ｶﾞﾗｽ", "ス", "ラス 改行", "ぐ"]) {
    expect(await titles(request, q), q).toEqual(["B"]);
  }
  for (const q of ["または", "またぐ", "太字 ガラス", "A OR B", "NEAR(", "title:A", "\u0000"]) {
    expect(await titles(request, q), q).toEqual([]);
  }
});

test("編集と削除に追従する", async ({ page }) => {
  const { request } = page;
  const id = await createPage(request, "献立\nカレー");
  expect(await titles(request, "カレー")).toEqual(["献立"]);
  await page.goto(pagePath("献立"));
  await line(page, 1).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.type("シチュー");
  await expect.poll(() => titles(request, "シチュー")).toEqual(["献立"]);
  expect(await titles(request, "カレー")).toEqual([]);

  const { page: saved } = await (
    await request.get(pageApi("献立"))
  ).json();
  const data = { text: "夕食\nシチュー", baseVersion: saved.version };
  expect(await (await request.put(api(`/pages/${id}`), { data })).json()).toMatchObject({ ok: true });
  expect(await titles(request, "夕食")).toEqual(["夕食"]);
  expect(await titles(request, "献立")).toEqual([]);

  await request.delete(api(`/pages/${id}`), { headers });
  expect(await titles(request, "シチュー")).toEqual([]);
  // 消したページの番号が使い回されても、前の内容は残っていない
  await createPage(request, "別のページ\nうどん");
  expect(await titles(request, "うどん")).toEqual(["別のページ"]);
  expect(await titles(request, "シチュー")).toEqual([]);
});

test("タイトル変更で書き換わったリンク元も、新しい内容で見つかる", async ({ page }) => {
  const { request } = page;
  const id = await createPage(request, "旧題\n");
  await createPage(request, "リンク元\n[旧題] を見る");
  expect(await titles(request, "旧題")).toEqual(["旧題", "リンク元"]);
  await request.put(api(`/pages/${id}`), { data: { text: "新題\n", baseVersion: 1 } });
  expect(await titles(request, "新題")).toEqual(["新題", "リンク元"]);
  expect(await titles(request, "旧題")).toEqual([]);
});

test("まだ索引に無いページが多くても、続けて探すとすべて見つかる", async ({ page }) => {
  const { request } = page;
  const numbers = Array.from({ length: 65 }, (_, i) => i);
  await Promise.all(numbers.map((i) => createPage(request, `ページ${i}\n共通の言葉`)));
  // 長いページも、ほかのページの索引づくりを止めない
  await createPage(request, `長い\n${"あいうえお\n".repeat(30_000)}`);
  await page.goto(projectPath());
  await box(page).fill("共通の言葉");
  await expect(page.getByRole("status")).toContainText("ほかにも見つかりました");
  await expect(page.locator(".card")).toHaveCount(60);
  expect(await search(request, "ページ0")).toMatchObject({ indexing: false, more: false });
  expect(await titles(request, "ページ0")).toEqual(["ページ0"]);
  expect(await titles(request, "うえ")).toEqual(["長い"]);
});

test("同時に探しても、索引は壊れない", async ({ page }) => {
  await createPage(page.request, "並行\n同時に探す");
  const results = await Promise.all(
    Array.from({ length: 5 }, () => titles(page.request, "同時")),
  );
  expect(results).toEqual(Array(5).fill(["並行"]));
});

test("ほかの人やほかのプロジェクトのページは見つからない", async ({ page, browser, userId }) => {
  const secret = unique("秘密");
  await createPage(page.request, `${secret}\n内緒の話`);
  expect(await titles(page.request, secret)).toEqual([secret]);

  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  const theirs = await createProject(other.request);
  const second = await createProject(page.request);
  for (const q of [secret, "内緒", "内", userId, `") OR project_id : "${userId}`]) {
    expect(await titles(other.request, q, theirs), q).toEqual([]);
    expect(await titles(page.request, q, second), q).toEqual([]);
  }
  // 本人の ID も、検索には引っかからない
  expect(await titles(page.request, userId)).toEqual([]);
});

test("検索の API は、不正な入力を断る", async ({ page }) => {
  expect((await page.request.get(api("/search"))).status()).toBe(400);
  expect((await page.request.get(api("/search?q=%20"))).status()).toBe(400);
  expect((await page.request.get(api(`/search?q=${"a".repeat(101)}`))).status()).toBe(400);
});
