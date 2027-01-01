import { type APIRequestContext, expect, type Page } from "@playwright/test";
import {
  api,
  createPage,
  createProject,
  fetchText,
  line,
  pageApi,
  pagePath,
  signIn,
  test,
  unique,
} from "./helpers";

const put = async (
  request: APIRequestContext,
  id: string,
  data: { text: string; baseVersion: number; titleEditing?: boolean },
) => (await request.put(api(`/pages/${id}`), { data })).json();

const fetchPage = async (page: Page, title: string) =>
  (await page.request.get(pageApi(title))).json();

test("タイトルを打ち終えたら、リンク元のリンクだけが一度で書き換わる", async ({ page }) => {
  const [old, from] = [unique("旧"), unique("元")];
  await createPage(page.request, `${old}\n本文`);
  const body = (title: string) => `${from}\n${old} [${title}] #${title}\ncode:x\n [${old}]`;
  await createPage(page.request, body(old));
  await page.goto(pagePath(old));
  const related = page.getByRole("region", { name: "関連ページ" });
  await expect(related).toContainText(from);

  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("途中");
  await expect(page).toHaveURL(pagePath(`${old}途中`));
  // 自動保存されても、打ち終えるまでは書き換えない
  expect(await fetchText(page, from)).toBe(body(old));
  await expect(related).toContainText(from);

  await page.keyboard.type("完成");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => fetchText(page, from)).toBe(body(`${old}途中完成`));
  await expect(related).toContainText(from);
  expect((await fetchPage(page, from)).page.version).toBe(2);
});

test("タイトルを変えてすぐリンク元へ移動しても、書き換わった内容が開き、競合しない", async ({
  page,
}) => {
  const [old, from] = [unique("旧"), unique("元")];
  await createPage(page.request, `${old}\n`);
  await createPage(page.request, `${from}\n[${old}]\n`);
  await page.goto(pagePath(old));
  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("新");
  await page.getByRole("link", { name: from }).click();
  await expect(line(page, 1)).toHaveText(`${old}新`);
  await line(page, 2).click();
  await page.keyboard.type("続き");
  await expect.poll(() => fetchText(page, from)).toBe(`${from}\n[${old}新]\n続き`);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("書き換えの前に閉じても、次に開いたときに書き換わる", async ({ page }) => {
  const [old, from] = [unique("旧"), unique("元")];
  const id = await createPage(page.request, `${old}\n`);
  await createPage(page.request, `${from}\n[${old}]`);
  await put(page.request, id, { text: `${old}新\n`, baseVersion: 1, titleEditing: true });
  expect(await fetchText(page, from)).toBe(`${from}\n[${old}]`);
  await page.goto(pagePath(`${old}新`));
  await expect.poll(() => fetchText(page, from)).toBe(`${from}\n[${old}新]`);
});

test("リンク元を編集中だった場合は、黙って上書きせず競合になる", async ({ page }) => {
  const [old, from] = [unique("旧"), unique("元")];
  const id = await createPage(page.request, `${old}\n`);
  const fromId = await createPage(page.request, `${from}\n[${old}]`);
  await put(page.request, id, { text: `${old}新\n`, baseVersion: 1 });
  expect(
    await put(page.request, fromId, { text: `${from}\n[${old}] 追記`, baseVersion: 1 }),
  ).toMatchObject({ ok: false, reason: "conflict", page: { text: `${from}\n[${old}新]`, version: 2 } });
});

test("書き換えの対象と、一覧の順番", async ({ page, browser }) => {
  const { request } = page;
  const [old, a, b] = [unique("旧"), unique("A"), unique("B")];
  const id = await createPage(request, `${old}\n`);
  await createPage(request, `${a}\n[${old}] [${old}新]`);
  await createPage(request, b);

  await test.step("一覧の順番は変わらず、リンクは新しいタイトルにつながる", async () => {
    await put(request, id, { text: `${old}新\n`, baseVersion: 1 });
    expect(await fetchText(page, a)).toBe(`${a}\n[${old}新] [${old}新]`);
    const { pages } = await (await request.get(api("/pages"))).json();
    expect(pages.map((p: { title: string }) => p.title)).toEqual([`${old}新`, b, a]);
    expect(pages[2].excerpt).toBe(`${old}新 ${old}新`);
    expect((await fetchPage(page, old)).related.direct).toEqual([]);
  });

  await test.step("リンクにできないタイトルの間は待つ", async () => {
    await put(request, id, { text: `${old}[仮]\n`, baseVersion: 2 });
    expect(await fetchText(page, a)).toBe(`${a}\n[${old}新] [${old}新]`);
    await put(request, id, { text: `${old}決定\n`, baseVersion: 3 });
    expect(await fetchText(page, a)).toBe(`${a}\n[${old}決定] [${old}決定]`);
  });

  await test.step("元のタイトルで別のページが作られていたら、そのリンクは変えない", async () => {
    await put(request, id, { text: `${old}他\n`, baseVersion: 4, titleEditing: true });
    await createPage(request, `${old}決定\n別のページ`);
    await put(request, id, { text: `${old}他\n`, baseVersion: 5 });
    expect(await fetchText(page, a)).toBe(`${a}\n[${old}決定] [${old}決定]`);
  });

  await test.step("入力途中で作られたページは、途中のタイトルへのリンクを変えない", async () => {
    const [part, c] = [unique("途中"), unique("C")];
    await createPage(request, `${c}\n[${part}]`);
    const fresh = crypto.randomUUID();
    await put(request, fresh, { text: part, baseVersion: 0, titleEditing: true });
    await put(request, fresh, { text: `${part}完成`, baseVersion: 1 });
    expect(await fetchText(page, c)).toBe(`${c}\n[${part}]`);
  });

  await test.step("ほかの人やほかのプロジェクトのページは変えない", async () => {
    const other = await (await browser.newContext()).newPage();
    await signIn(other);
    const theirs = await createProject(other.request);
    const second = await createProject(request);
    const shared = unique("共通");
    await createPage(other.request, `${b}\n[${shared}]`, theirs);
    await createPage(request, `${b}\n[${shared}]`, second);
    const mine = await createPage(request, shared);
    await put(request, mine, { text: `${shared}新`, baseVersion: 1 });
    expect(await fetchText(other, b, theirs)).toBe(`${b}\n[${shared}]`);
    expect(await fetchText(page, b, second)).toBe(`${b}\n[${shared}]`);
    await other.context().close();
  });
});

test("リンク元が多くても、残らず書き換わる", async ({ page }) => {
  const { request } = page;
  const old = unique("旧");
  const id = await createPage(request, old);
  const titles = Array.from({ length: 45 }, (_, i) => `${old}元${i}`);
  await Promise.all(titles.map((t) => createPage(request, `${t}\n[${old}]`)));
  expect(await put(request, id, { text: `${old}新`, baseVersion: 1 })).toMatchObject({
    ok: true,
    more: false,
  });
  const texts = await Promise.all(titles.map((t) => fetchText(page, t)));
  expect(texts).toEqual(titles.map((t) => `${t}\n[${old}新]`));
});
