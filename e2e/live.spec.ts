import { expect, type Page } from "@playwright/test";
import {
  api,
  breakable,
  createPage,
  createProject,
  fetchText,
  line,
  pagePath,
  projectPath,
  signIn,
  test,
  unique,
} from "./helpers";

const text = (page: Page) => page.locator(".cm-content");

/** 同じ人の、別の端末 */
async function otherDevice(page: Page): Promise<Page> {
  const context = await page.context().browser()!.newContext();
  await context.addCookies(await page.context().cookies());
  return context.newPage();
}

test("2つの端末で同時に編集すると、互いの編集がすぐに届き、両方とも残る", async ({ page }) => {
  const title = unique("同時");
  await createPage(page.request, `${title}\n最初の行\n最後の行`);
  const phone = await otherDevice(page);
  await Promise.all([page.goto(pagePath(title)), phone.goto(pagePath(title))]);

  await line(page, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.type("とPC");
  await expect(line(phone, 1)).toHaveText("最初の行とPC");

  await line(phone, 2).click();
  await phone.keyboard.press("End");
  await line(page, 1).click();
  await page.keyboard.press("End");
  await Promise.all([
    page.keyboard.type("から入力", { delay: 30 }),
    phone.keyboard.type("にスマホ", { delay: 30 }),
  ]);
  const expected = `${title}\n最初の行とPCから入力\n最後の行にスマホ`;
  await expect.poll(() => fetchText(page, title)).toBe(expected);
  for (const device of [page, phone]) {
    await expect(line(device, 1)).toHaveText("最初の行とPCから入力");
    await expect(line(device, 2)).toHaveText("最後の行にスマホ");
    await expect(device.getByRole("status")).toHaveText("");
  }

  // 元に戻すのは、自分の編集だけ
  await page.keyboard.press("ControlOrMeta+z");
  await expect(line(phone, 1)).not.toHaveText("最初の行とPCから入力");
  await expect(line(phone, 2)).toHaveText("最後の行にスマホ");
  await phone.context().close();
});

test("タイトルの変更も、URL とリンク元を含めてほかの端末に届く", async ({ page }) => {
  const [old, from] = [unique("旧"), unique("元")];
  await createPage(page.request, `${old}\n`);
  await createPage(page.request, `${from}\n[${old}]\n`);
  const [phone, tablet] = [await otherDevice(page), await otherDevice(page)];
  await Promise.all([
    page.goto(pagePath(old)),
    phone.goto(pagePath(old)),
    tablet.goto(pagePath(from)),
  ]);
  await line(tablet, 2).click();
  await tablet.keyboard.type("編集中");
  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("新");
  await page.keyboard.press("ArrowDown");
  await expect(phone).toHaveURL(pagePath(`${old}新`));
  await expect(line(tablet, 1)).toHaveText(`${old}新`);
  await tablet.keyboard.type("の続き");
  await expect.poll(() => fetchText(page, from)).toBe(`${from}\n[${old}新]\n編集中の続き`);
  await Promise.all([phone.context().close(), tablet.context().close()]);
});

test("つながっていない間に両方で編集しても、戻ったら混ざる", async ({ page }) => {
  const title = unique("圏外");
  await createPage(page.request, `${title}\n1行目\n2行目`);
  const setOnline = await breakable(page.context());
  const phone = await otherDevice(page);
  await Promise.all([page.goto(pagePath(title)), phone.goto(pagePath(title))]);
  await line(phone, 2).click();
  await phone.keyboard.press("End");
  await phone.keyboard.type("あ");
  await expect(line(page, 2)).toHaveText("2行目あ");

  await setOnline(false);
  await line(page, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.type("電車の中");
  await expect(page.getByRole("status")).toContainText("接続が切れています");
  await phone.keyboard.type("い");
  await expect.poll(() => fetchText(page, title)).toBe(`${title}\n1行目\n2行目あい`);
  await setOnline(true);
  const expected = `${title}\n1行目電車の中\n2行目あい`;
  await expect.poll(() => fetchText(page, title), { timeout: 10_000 }).toBe(expected);
  await expect(line(page, 2)).toHaveText("2行目あい");
  await expect(line(phone, 1)).toHaveText("1行目電車の中");
  await expect(page.getByRole("status")).toHaveText("");
  await phone.context().close();
});

test("画面を通さない書き込みも、編集中の内容と混ざる", async ({ page }) => {
  const title = unique("外から");
  const id = await createPage(page.request, `${title}\n元\n`);
  await page.goto(pagePath(title));
  await line(page, 2).click();
  await page.keyboard.type("手元");
  await expect.poll(() => fetchText(page, title)).toBe(`${title}\n元\n手元`);
  await page.request.put(api(`/pages/${id}`), {
    data: { text: `${title}\n外\n手元`, baseVersion: 2 },
  });
  await expect(line(page, 1)).toHaveText("外");
  await page.keyboard.type("の続き");
  await expect.poll(() => fetchText(page, title)).toBe(`${title}\n外\n手元の続き`);
});

test("ほかの端末でページが削除されたら知らせ、編集を止める", async ({ page }) => {
  const title = unique("削除");
  await createPage(page.request, `${title}\n本文`);
  const phone = await otherDevice(page);
  await Promise.all([page.goto(pagePath(title)), phone.goto(pagePath(title))]);
  await line(phone, 1).click();
  await phone.keyboard.type("x");
  await expect(line(page, 1)).toContainText("x");
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("button", { name: "ページを削除" }).click();
  await expect(page).toHaveURL(projectPath());
  await expect(phone.getByRole("alert")).toContainText("削除されました");
  await expect(text(phone)).toHaveAttribute("contenteditable", "false");
  expect(await fetchText(page, title)).toBeUndefined();
  await phone.context().close();
});

test("プロジェクトの名前の変更と削除が、開いている画面に届く", async ({ page }) => {
  const title = unique("開いたまま");
  await createPage(page.request, `${title}\n`);
  const phone = await otherDevice(page);
  await phone.goto(pagePath(title));
  await line(phone, 1).click();
  await phone.keyboard.type("書きかけ");
  await expect(phone.getByRole("status")).toHaveText("保存中…");

  const name = unique("新しい名前");
  await page.request.patch(api(""), { data: { name } });
  await expect(phone).toHaveURL(pagePath(title, name));
  await line(phone, 1).click();
  await phone.keyboard.press("End");
  await phone.keyboard.type("の続き");
  await expect.poll(() => fetchText(page, title, encodeURIComponent(name))).toBe(
    `${title}\n書きかけの続き`,
  );

  const headers = { Origin: "http://localhost:4173" };
  expect((await page.request.delete(api("", encodeURIComponent(name)), { headers })).status()).toBe(204);
  await expect(phone.getByRole("alert")).toContainText("削除されました");
  await phone.context().close();
});

test("ほかの人、ほかのプロジェクト、ほかのサイトからはつながらない", async ({ page, request }) => {
  const title = unique("秘密");
  const id = await createPage(page.request, title);
  const project = projectPath().slice(1);
  const second = await createProject(page.request);
  const cookie = (user: string) => `dev_user=${user}`;
  const me = (await page.context().cookies()).find((c) => c.name === "dev_user")!.value;
  const other = await (await page.context().browser()!.newContext()).newPage();
  const stranger = await signIn(other);
  const theirs = await createProject(other.request);
  await other.context().close();

  const status = async (path: string, user: string, origin?: string) => {
    const res = await request.get(`/api/live/${path}`, {
      headers: {
        Cookie: cookie(user),
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        ...(origin && { Origin: origin }),
      },
    });
    return res.status();
  };
  const here = "http://localhost:4173";
  expect(await status(`${project}/${id}`, stranger, here)).toBe(404);
  expect(await status(`${theirs}/${id}`, stranger, here)).toBe(404);
  expect(await status(`${second}/${id}`, me, here)).toBe(404);
  expect(await status(`${project}/x`, me, here)).toBe(404);
  expect(await status(`${project}/${id}`, me, "https://evil.example")).toBe(403);
  expect(await status(`${project}/${id}`, me)).toBe(403);
});
