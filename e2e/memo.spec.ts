import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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
const make = (page: Page) => page.getByRole("button", { name: "ページを作る" }).click();
const kind = (page: Page, name: string) =>
  page.getByRole("group", { name: "メモの種類" }).getByRole("button", { name });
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

test("共有された内容から、1件ずつ新しいページを作り、日記の書きかけとは混ぜない", async ({ page }) => {
  await createPage(page.request, "記事\n前からある");
  await page.goto("/?memo");
  await box(page).fill("日記の書きかけ");
  const shared = share({ "memo-title": "記事", memo: "https://youtu.be/dQw4w9WgXcQ" });
  await page.goto(shared);
  await expect(box(page)).toHaveValue("記事\nhttps://youtu.be/dQw4w9WgXcQ");
  await expect(page).toHaveURL("/?memo&kind=share");
  await page.reload();
  await expect(box(page)).toHaveValue("記事\nhttps://youtu.be/dQw4w9WgXcQ");
  await expect(page.getByText("「記事」という新しいページを作ります")).toBeVisible();
  await make(page);
  const added = page.getByRole("list", { name: "書いたメモ" }).getByRole("link");
  await expect(added).toHaveText(/ \/ 記事 \(2\)$/);
  expect(await fetchText(page, "記事")).toBe("記事\n前からある");
  expect(await fetchText(page, "記事 (2)")).toBe("記事 (2)\n[https://youtu.be/dQw4w9WgXcQ]");
  expect(await fetchText(page, DATE)).toBeUndefined();
  await added.click();
  await expect(page.locator(".cm-video")).toHaveCount(1);
  await page.goto("/?memo");
  await expect(box(page)).toHaveValue("日記の書きかけ");
});

test.describe("共有した URL の画像", () => {
  const png = Buffer.concat([
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
    Buffer.alloc(2000),
  ]);
  // 「題名」を Shift_JIS で書いたもの
  const sjis = Buffer.concat([
    Buffer.from(`<meta charset="Shift_JIS"><title>`),
    Buffer.from([0x91, 0xe8, 0x96, 0xbc]),
    Buffer.from(`</title><meta property="og:image" content="/og.png">`),
  ]);
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url!);
    if (req.url === "/moved") res.writeHead(302, { Location: "/sjis" }).end();
    else if (req.url === "/sjis") res.writeHead(200, { "Content-Type": "text/html" }).end(sjis);
    else if (req.url === "/og.png") res.writeHead(200, { "Content-Type": "image/png" }).end(png);
    else res.writeHead(500).end();
  });
  let site = "";
  test.beforeAll(async () => {
    await new Promise<void>((done) => server.listen(0, done));
    site = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  test.afterAll(() => void server.close());

  const post = (page: Page, text: string, id: string = randomUUID(), kind = "share") =>
    page.request.post(api("/memos"), { data: { id, kind, date: DATE, time: "06:40", text } });

  test("題名と画像を1枚入れ、送り直しても増えない", async ({ page }) => {
    await page.goto(share({ memo: `${site}/moved` }));
    await make(page);
    const added = page.getByRole("list", { name: "書いたメモ" }).getByRole("link");
    await expect(added).toHaveText(/ \/ 題名$/);
    await added.click();
    const image = page.locator("img.cm-image");
    await expect(image).toHaveCount(1);
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

    const id = randomUUID();
    const before = hits.length;
    for (let i = 0; i < 2; i++) {
      expect(await (await post(page, `${site}/sjis`, id)).json()).toEqual({ title: "題名 (2)" });
    }
    expect(hits.slice(before)).toEqual(["/sjis", "/og.png"]);
    expect(await fetchText(page, "題名 (2)")).toMatch(
      new RegExp(`^題名 \\(2\\)\n${site}/sjis\n\\[/api/images/[^\\]]+\\.png\\]$`),
    );
  });

  test("取れないとき、動画や画像があるとき、日記では、書いたままを残す", async ({ page }) => {
    const before = hits.length;
    await post(page, `記事\n${site}/error`);
    expect(hits.slice(before)).toEqual(["/error"]);
    expect(await fetchText(page, "記事")).toBe(`記事\n${site}/error`);
    await post(page, `動画\nhttps://youtu.be/dQw4w9WgXcQ\n${site}/sjis`);
    await post(page, `日記 ${site}/sjis`, randomUUID(), "diary");
    expect(hits).toHaveLength(before + 1);
    expect(await fetchText(page, DATE)).toBe(`${DATE}\n06:40 日記 ${site}/sjis`);
  });
});

test("種類を切り替えると書いた内容を持っていき、移った先の書きかけには混ぜない", async ({ page }) => {
  await page.goto(share({ memo: "共有の文章" }));
  await expect(box(page)).toHaveValue("共有の文章");
  await kind(page, "日記").click();
  await expect(box(page)).toHaveValue("共有の文章");
  await expect(page).toHaveURL("/?memo");
  await page.goto(share({ memo: "2つ目" }));
  await expect(box(page)).toHaveValue("2つ目");
  await expect(kind(page, "日記")).toContainText("書きかけあり");
  await kind(page, "日記").click();
  await expect(box(page)).toHaveValue("共有の文章");
  await write(page, "共有の文章");
  await expect.poll(() => fetchText(page, DATE)).toBe(`${DATE}\n06:40 共有の文章`);
  await kind(page, "共有").click();
  await expect(box(page)).toHaveValue("2つ目");
});

test("種類を分ける前に端末に残ったメモと書きかけは、日記として扱う", async ({ page }) => {
  await page.goto("/");
  const project = decodeURIComponent(projectPath().slice(1));
  const old = { id: randomUUID(), project, date: "2027-01-01", time: "23:50", text: "前の\n[a]", at: 1, state: "waiting" };
  await page.evaluate((entry) => {
    localStorage.setItem(`memo:${entry.id}`, JSON.stringify(entry));
    localStorage.setItem("memo-draft", "前の書きかけ");
  }, old);
  await page.goto("/?memo");
  await expect(box(page)).toHaveValue("前の書きかけ");
  await expect
    .poll(() => fetchText(page, "2027-01-01"))
    .toBe("2027-01-01\n23:50 前の\n [a]");
});

test("同じ共有が何度届いても1ページだけで、同時に届いた同じ題名はそれぞれ残る", async ({ page }) => {
  const send = (id: string, text = "題\n本文") =>
    page.request.post(api("/memos"), {
      data: { id, kind: "share", date: DATE, time: "06:40", text },
    });
  const id = randomUUID();
  const results = await Promise.all([send(id), send(id), send(randomUUID()), send(randomUUID())]);
  expect(results.map((res) => res.status())).toEqual(Array(4).fill(200));
  const again = await (await send(id)).json();
  expect((await fetchText(page, again.title))!.split("\n")).toEqual([again.title, "本文"]);
  const { pages } = await (await page.request.get(api("/pages"))).json();
  expect(pages.map((p: { title: string }) => p.title).sort()).toEqual(["題", "題 (2)", "題 (3)"]);
  // 消したあとに送り直されても、作り直さない
  await page.request.delete(api(`/pages/${id}`), { headers: { Origin: "http://localhost:4173" } });
  expect(await (await send(id)).json()).toEqual({ title: null });
  expect(await fetchText(page, again.title)).toBeUndefined();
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
  expect(results.map((res) => res.status())).toEqual(Array(5).fill(200));
  expect((await memo(id, "同じ")).status()).toBe(200);
  const lines = (await fetchText(page, DATE))!.split("\n");
  expect(lines[0]).toBe(DATE);
  expect(lines.slice(1).sort()).toEqual(["06:40 別1", "06:40 別2", "06:40 同じ"].sort());
  for (const bad of [{ date: "今日" }, { time: "6:40" }, { text: " " }, { id: "x" }, { kind: "x" }]) {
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
    await box(page).fill("圏外の共有");
    await make(page);
    await kind(page, "日記").click();
    await write(page, "圏外のメモ");
    await expect(page.getByText("まだ送れていません")).toHaveCount(2);
    await page.goto("/?memo");
    await expect(page.getByText("圏外のメモ")).toBeVisible();
    await context.setOffline(false);
    await expect.poll(() => fetchText(page, DATE)).toBe(`${DATE}\n06:40 最初\n06:40 圏外のメモ`);
    await expect.poll(() => fetchText(page, "圏外の共有")).toBe("圏外の共有");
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
