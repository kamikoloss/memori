import { expect, type Page } from "@playwright/test";
import { breakable, createPage, fetchText, line, pagePath, projectPath, test, unique } from "./helpers";

let title: string;
test.beforeEach(() => {
  title = unique("表");
});

async function open(page: Page, body: string) {
  await createPage(page.request, `${title}\n${body}`);
  await page.goto(pagePath(title));
  await expect(page.locator(".cm-content").first()).toBeVisible();
}
const expectSaved = (page: Page, body: string) =>
  expect.poll(() => fetchText(page, title)).toBe(`${title}\n${body}`);
const cell = (page: Page, row: number, col: number) =>
  page.locator(".cm-table tr").nth(row).locator("td").nth(col);
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

test("ボタンで入れた表に続けて打て、行と列を増減できる", async ({ page }) => {
  await open(page, "上\n下");
  await line(page, 1).click();
  await page.getByRole("button", { name: "表を追加" }).click();
  await page.keyboard.type("品名");
  await page.keyboard.press("Tab");
  await page.keyboard.type("数");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("りんご");
  await expectSaved(page, "上\ntable:\n 品名\t数\t\n りんご\t3\t\n \t\t\n下");

  await page.getByRole("button", { name: "右に列を追加" }).click();
  await page.keyboard.type("x");
  await expectSaved(page, "上\ntable:\n 品名\t\t数\t\n りんご\tx\t3\t\n \t\t\t\n下");
  await page.getByRole("button", { name: "この列を削除" }).click();
  await cell(page, 0, 2).click();
  await page.getByRole("button", { name: "この列を削除" }).click();
  await cell(page, 2, 0).click();
  await page.getByRole("button", { name: "この行を削除" }).click();
  await expect.poll(() => focused(page)).toBe("2行目 1列目");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.type("みかん");
  await page.keyboard.press("Control+ArrowUp");
  await page.keyboard.type("!");
  await expectSaved(page, "上\ntable:\n 品名\t数\n みかん!\t\n りんご\t3\n下");

  // 名前
  await page.locator(".cm-table-name").click();
  await page.keyboard.type("在庫");
  await expectSaved(page, "上\ntable:在庫\n 品名\t数\n みかん!\t\n りんご\t3\n下");
  await page.reload();
  await expect(cell(page, 2, 1)).toHaveText("3");
});

test("矢印と Enter でセルと本文を行き来する", async ({ page }) => {
  await open(page, "上\ntable:\n a\tb\n c\td");
  await line(page, 1).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => focused(page)).toBe("1行目 1列目");
  for (const [key, expected] of [
    ["ArrowRight", "1行目 1列目"],
    ["ArrowRight", "1行目 2列目"],
    ["ArrowDown", "2行目 2列目"],
    ["ArrowLeft", "2行目 1列目"],
    ["ArrowUp", "1行目 1列目"],
    ["ArrowUp", "本文"],
    ["ArrowDown", "1行目 1列目"],
    ["Enter", "2行目 1列目"],
    ["Enter", "3行目 1列目"], // 最後の行なら足す
    ["Enter", "本文"], // 空の行なら終わる
  ] as const) {
    await page.keyboard.press(key);
    await expect.poll(() => focused(page), key).toBe(expected);
  }
  await page.keyboard.type("下");
  await expectSaved(page, "上\ntable:\n a\tb\n c\td\n下");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => focused(page)).toMatch(/^2行目/);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect.poll(() => focused(page)).toMatch(/^3行目/);
});

test("「table:名前」と打って Enter しても表になり、セルの中でリンクを使える", async ({ page }) => {
  const other = unique("行き先");
  await createPage(page.request, `${other}\n`);
  await open(page, "");
  await line(page, 1).click();
  await page.keyboard.type("table:予定");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`[${other.slice(0, -3)}`);
  await expect(page.getByRole("option")).toHaveText([other]);
  await page.waitForTimeout(100);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.type("済み");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("x");
  await expectSaved(page, `table:予定\n [${other}]\t済み[x]\t\n \t\t\n \t\t`);
  await expect(page.getByLabel("関連ページ")).toContainText(other);

  await cell(page, 0, 0).getByText(other).click();
  await expect(page).toHaveURL(pagePath(other));
  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("新");
  await page.keyboard.press("ArrowDown");
  await expectSaved(page, `table:予定\n [${other}新]\t済み[x]\t\n \t\t\n \t\t`);
  await page.goto(projectPath());
  await expect(page.locator(".card", { hasText: title })).toHaveText(`${title}予定\n${other}新  済みx`);
});

test("表の前後での編集では壊れず、2回の Backspace で表ごと消える", async ({ page }) => {
  const TABLE = "table:\n a\tb";
  await open(page, `上\n${TABLE}\n下`);
  const below = page.locator(".cm-line", { hasText: /^ ?下$/ });
  await below.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Tab");
  await expectSaved(page, `上\n${TABLE}\n\n 下`);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Control+ArrowUp");
  await expectSaved(page, `上\n${TABLE}\n下\n`);
  await page.keyboard.press("Control+ArrowUp");
  await expectSaved(page, `上\n下\n${TABLE}\n`);
  await page.keyboard.press("Control+ArrowDown");
  await expectSaved(page, `上\n${TABLE}\n下\n`);

  await line(page, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Delete");
  await expect(page.locator(".cm-table-selected")).toBeVisible();
  await below.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await expect(page.locator(".cm-table-selected")).toBeVisible();
  await expectSaved(page, `上\n${TABLE}\n下\n`);
  await page.keyboard.press("Backspace");
  await expectSaved(page, "上\n\n下\n");
  await page.keyboard.press("Control+z");
  await expect(cell(page, 0, 1)).toHaveText("b");
  await expectSaved(page, `上\n${TABLE}\n下\n`);
});

test("元に戻す、やり直す", async ({ page }) => {
  await open(page, "table:\n a\tb");
  await cell(page, 0, 1).click();
  await page.keyboard.type("c");
  await page.waitForTimeout(600); // 続けて打った分は、まとめて戻る
  await page.keyboard.press("Tab");
  await page.keyboard.type("d");
  await expectSaved(page, "table:\n a\tbc\n d\t");
  await page.keyboard.press("Control+z");
  await expectSaved(page, "table:\n a\tbc");
  await expect.poll(() => focused(page)).toBe("1行目 2列目");
  await page.keyboard.press("Control+z");
  await expectSaved(page, "table:\n a\tb");
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Control+Shift+Z");
  await expectSaved(page, "table:\n a\tbc\n d\t");
});

test("表計算ソフトからの貼り付けは、セルに分けて入る", async ({ page }) => {
  await open(page, "table:\n a\tb\n c\td");
  await cell(page, 1, 1).click();
  await page.locator(":focus").evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "1\t2\r\n3\t4\r\n");
    el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  });
  await expectSaved(page, "table:\n a\tb\t\n c\td1\t2\n \t3\t4");
  await expect.poll(() => focused(page)).toBe("3行目 3列目");
});

test("2つの画面で同時に編集しても、変換中でも、表が壊れない", async ({ page }) => {
  await open(page, "上\ntable:\n a\tb\n c\td\n下");
  const phone = await page.context().newPage();
  await phone.goto(pagePath(title));
  await cell(page, 1, 1).click();
  await page.keyboard.press("End");
  const ime = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await page.evaluate(() => {
    const w = window as unknown as { ends: number };
    w.ends = 0;
    document.addEventListener("compositionend", () => w.ends++);
  });
  await compose("に");

  // 変換中に、ほかの画面で上に行、左に列、同じセルに文字を足す
  await cell(phone, 0, 0).click();
  await phone.getByRole("button", { name: "下に行を追加" }).click();
  await phone.keyboard.type("行");
  await cell(phone, 0, 0).click();
  await phone.getByRole("button", { name: "右に列を追加" }).click();
  await phone.keyboard.type("列");
  await expect(cell(page, 0, 1)).toHaveText("列");
  await cell(phone, 2, 2).click();
  await phone.keyboard.press("Home");
  await phone.keyboard.type("x");
  await expect(cell(page, 2, 2)).toHaveText("xdに");
  await compose("にほ");
  await compose("にほんご");
  expect(await page.evaluate(() => (window as unknown as { ends: number }).ends)).toBe(0);
  await ime.send("Input.insertText", { text: "日本語" });
  const expected = "上\ntable:\n a\t列\tb\n 行\t\t\n c\t\txd日本語\n下";
  await expectSaved(page, expected);

  // つながっていない間に、両方で行と列を足す
  await page.keyboard.type("!");
  await expect(cell(phone, 2, 2)).toHaveText("xd日本語!");
  const setOnline = await breakable(page.context());
  await Promise.all([page.reload(), phone.reload()]);
  await cell(page, 2, 2).click();
  await cell(phone, 1, 0).click();
  await expect(page.getByRole("status")).toHaveText("");
  await setOnline(false);
  await expect(page.getByRole("status")).toContainText("接続が切れています");
  await page.getByRole("button", { name: "下に行を追加" }).click();
  await page.keyboard.type("P");
  await phone.getByRole("button", { name: "右に列を追加" }).click();
  await phone.keyboard.type("Q");
  await setOnline(true);
  await expect.poll(async () => (await fetchText(page, title))?.replace(/[^PQ]/g, "")).toMatch(/^(PQ|QP)$/);
  for (const device of [page, phone]) {
    await expect(device.locator(".cm-table tr")).toHaveCount(4);
    await expect(cell(device, 3, 2)).toHaveText("P");
    await expect(cell(device, 1, 1)).toHaveText("Q");
    await expect(device.locator(".cm-table tr").nth(3).locator("td")).toHaveCount(4);
  }
  await phone.close();
});

test("セルを選んでも下の行は動かず、広い表は中だけで横に動く", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const row = (text: string) => Array(8).fill(text).join("\t");
  await open(page, `table:\n ${row("見出し")}\n ${row("[中身]")}\n下`);
  const top = async () => (await page.locator(".cm-line", { hasText: /^下$/ }).boundingBox())!.y;
  const before = await top();
  await cell(page, 1, 1).click({ position: { x: 80, y: 20 } });
  await expect(cell(page, 1, 1)).toHaveText("[中身]");
  expect(await top()).toBeCloseTo(before, 0);
  for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
  await expect(cell(page, 1, 7)).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await page.locator(".cm-table-scroll").evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
});

test("表で終わるページでも、下を押すと続きを書ける。画像はセルに入る", async ({ page }) => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await open(page, "table:\n a\tb");
  await cell(page, 0, 0).click();
  await page.getByLabel("追加する画像").setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: png }]);
  await expect(cell(page, 0, 0).locator("img.cm-image")).toBeVisible();
  const box = (await page.locator(".cm-table").boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + box.height + 60);
  await page.keyboard.type("続き");
  await expect
    .poll(() => fetchText(page, title))
    .toMatch(new RegExp(`^${title}\ntable:\n a\\[/api/images/.*\\.png\\]\tb\n続き$`));
});
