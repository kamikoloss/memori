import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { api, createPage, fetchText, line, pagePath, projectPath, test } from "./helpers";

// 端末の日付と時刻を決めておく
const NOW = new Date("2027-01-02T06:40:00");
const DATE = "2027-01-02";
test.beforeEach(({ page }) => page.clock.setFixedTime(NOW));

const box = (page: Page) => page.getByRole("textbox", { name: "メモ" });
const write = async (page: Page, text: string) => {
  await box(page).fill(text);
  await page.getByRole("button", { name: "追記する" }).click();
};
const share = (params: Record<string, string>) => `/?${new URLSearchParams(params)}`;

test("メモを、日付のページの末尾に時刻を付けて足していく", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "メモを書く" }).click();
  await expect(page).toHaveURL("/?memo");
  await expect(box(page)).toBeFocused();
  await write(page, "1つ目");
  await expect(box(page)).toHaveValue("");
  await page.clock.setFixedTime(new Date("2027-01-02T07:05:00"));
  await box(page).fill("2つ目\n\n続き");
  await page.keyboard.press("Control+Enter");
  const added = page.getByRole("list", { name: "書いたメモ" }).getByRole("link");
  await expect(added).toHaveCount(2);
  expect(await fetchText(page, DATE)).toBe(`${DATE}\n06:40 1つ目\n07:05 2つ目\n 続き`);
  await added.first().click();
  await expect(line(page, 1)).toHaveText("06:40 1つ目");
});

test("共有された文章と URL を、書きかけの後ろに入れる", async ({ page }) => {
  await page.goto("/?memo");
  await box(page).fill("書きかけ");
  await page.goto(share({ "memo-title": "記事", memo: "https://youtu.be/dQw4w9WgXcQ" }));
  await expect(box(page)).toHaveValue("書きかけ\n記事\nhttps://youtu.be/dQw4w9WgXcQ");
  await expect(page).toHaveURL("/?memo");
  await page.reload();
  await expect(box(page)).toHaveValue("書きかけ\n記事\nhttps://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "追記する" }).click();
  await page.getByRole("list", { name: "書いたメモ" }).getByRole("link").click();
  await expect(page.locator(".cm-video")).toHaveCount(1);
});

test("日付のページを開いて入力していても、両方残る", async ({ page, context }) => {
  await createPage(page.request, `${DATE}\n`);
  await page.goto(pagePath(DATE));
  await line(page, 1).click();
  await page.keyboard.type("入力");
  const phone = await context.newPage();
  await phone.clock.setFixedTime(NOW);
  await phone.goto("/?memo");
  await write(phone, "スマホから");
  await expect(line(page, 2)).toHaveText("06:40 スマホから");
  await page.keyboard.type("の続き");
  await expect
    .poll(() => fetchText(page, DATE))
    .toBe(`${DATE}\n入力の続き\n06:40 スマホから`);
});

test("同じメモが何度届いても1つだけ入り、同時に届いた別のメモはすべて入る", async ({ page }) => {
  const memo = (id: string, text: string) =>
    page.request.post(api("/memos"), { data: { id, date: DATE, time: "06:40", text } });
  const id = randomUUID();
  const results = await Promise.all([
    ...[1, 2, 3].map(() => memo(id, "同じ")),
    memo(randomUUID(), "別1"),
    memo(randomUUID(), "別2"),
  ]);
  expect(results.map((res) => res.status())).toEqual(Array(5).fill(204));
  expect((await memo(id, "同じ")).status()).toBe(204);
  const lines = (await fetchText(page, DATE))!.split("\n");
  expect(lines[0]).toBe(DATE);
  expect(lines.slice(1).sort()).toEqual(["06:40 別1", "06:40 別2", "06:40 同じ"].sort());
  for (const bad of [{ date: "今日" }, { time: "6:40" }, { text: " " }, { id: "x" }]) {
    const data = { id: randomUUID(), date: DATE, time: "06:40", text: "a", ...bad };
    expect((await page.request.post(api("/memos"), { data })).status()).toBe(400);
  }
});

test("応答だけ失われたメモは、送り直しても二重に入らない", async ({ page }) => {
  await page.goto("/?memo");
  await page.route("**/memos", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await write(page, "一度だけ");
  await expect(page.getByText("まだ送れていません")).toBeVisible();
  await page.unroute("**/memos");
  await page.getByRole("button", { name: "送り直す" }).click();
  await expect(page.getByRole("list", { name: "書いたメモ" }).getByRole("link")).toBeVisible();
  expect(await fetchText(page, DATE)).toBe(`${DATE}\n06:40 一度だけ`);
});

test("ログインが切れていても、書いたメモは残り、ログインし直すと送られる", async ({ page }) => {
  await page.goto("/?memo");
  await expect(page.getByRole("combobox")).not.toHaveValue("");
  await page.route("**/api/**", (route) => route.fulfill({ status: 401, body: "" }));
  await write(page, "期限切れ");
  await box(page).fill("書きかけ");
  const login = page.getByRole("alert").getByRole("link", { name: "ログインし直す" });
  await expect(login).toBeVisible();
  await page.unroute("**/api/**");
  await login.click();
  await expect(page.getByRole("list", { name: "書いたメモ" })).toHaveCount(0);
  await expect(box(page)).toHaveValue("書きかけ");
  await expect.poll(() => fetchText(page, DATE)).toBe(`${DATE}\n06:40 期限切れ`);
});

test("プロジェクトが無くなっていたら、メモを入力欄に戻せる", async ({ page }) => {
  await page.goto("/?memo");
  await expect(page.getByRole("combobox")).toHaveValue(decodeURIComponent(projectPath().slice(1)));
  await page.request.delete(api(""), { headers: { Origin: "http://localhost:4173" } });
  await write(page, "行き先なし");
  await page.getByRole("button", { name: "入力欄に戻す" }).click();
  await expect(box(page)).toHaveValue("行き先なし");
  await expect(page.getByRole("list", { name: "書いたメモ" })).toHaveCount(0);
});

test.describe("Service Worker", () => {
  test.use({ serviceWorkers: "allow" });

  const ready = async (page: Page) => {
    await page.goto("/?memo");
    await expect(page.getByRole("combobox")).not.toHaveValue("");
    await expect
      .poll(() => page.evaluate(async () => !!(await caches.match("/")) && !!navigator.serviceWorker.controller))
      .toBe(true);
  };

  test("つながらなくても共有を受け取って書け、つながったら送られる", async ({ page, context }) => {
    await ready(page);
    await write(page, "最初");
    await expect(page.getByRole("list", { name: "書いたメモ" }).getByRole("link")).toBeVisible();
    await context.setOffline(true);
    await page.goto(share({ memo: "圏外".repeat(5000) }));
    await expect(box(page)).toHaveValue("圏外".repeat(5000));
    await write(page, "圏外のメモ");
    await expect(page.getByText("まだ送れていません")).toBeVisible();
    await page.goto("/?memo");
    await expect(page.getByText("圏外のメモ")).toBeVisible();
    await context.setOffline(false);
    await expect.poll(() => fetchText(page, DATE)).toBe(`${DATE}\n06:40 最初\n06:40 圏外のメモ`);
  });

  test("つながるときは、残してある古い画面を使わない", async ({ page }) => {
    await ready(page);
    await page.evaluate(async () => {
      const headers = { "Content-Type": "text/html" };
      await (await caches.open("memo")).put("/", new Response("<p>古い画面</p>", { headers }));
    });
    await page.goto("/?memo");
    await expect(box(page)).toBeVisible();
    await expect
      .poll(() => page.evaluate(async () => (await caches.match("/"))!.text()))
      .not.toContain("古い画面");
  });

  test("ホーム画面に追加できる", async ({ page, context }) => {
    await page.goto("/");
    const cdp = await context.newCDPSession(page);
    const { errors, data } = await cdp.send("Page.getAppManifest");
    expect(errors).toEqual([]);
    expect(JSON.parse(data!).shortcuts[0].url).toBe("/?memo");
    const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
    // テストはシークレットウィンドウで動くので、それだけは出る
    expect(installabilityErrors.filter((e) => e.errorId !== "in-incognito")).toEqual([]);
  });
});
