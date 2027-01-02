import { devices, expect, type Page } from "@playwright/test";
import { createPage, fetchText, line, pagePath, projectPath, test, unique } from "./helpers";

let title: string;
test.beforeEach(() => {
  title = unique("題");
});

async function open(page: Page, body: string) {
  await createPage(page.request, title + body);
  await page.goto(pagePath(title));
  await expect(line(page, 0)).toBeVisible();
}
const expectText = (page: Page, text: string) => expect.poll(() => fetchText(page, title)).toBe(text);
const selected = (page: Page) => page.evaluate(() => getSelection()!.toString());

test("矢印や Backspace では、タイトルと本文の間をまたがない", async ({ page }) => {
  await open(page, "\nあ\nい");
  await line(page, 1).click();
  await page.keyboard.press("Home");
  for (const key of ["ArrowUp", "ArrowLeft", "Control+Home", "PageUp", "Backspace", "Control+Backspace"]) {
    await page.keyboard.press(key);
  }
  await page.keyboard.type("1");
  await expectText(page, `${title}\n1あ\nい`);

  await line(page, 0).click();
  await page.keyboard.press("End");
  for (const key of ["ArrowDown", "ArrowRight", "Control+End", "PageDown", "Delete", "Control+Delete"]) {
    await page.keyboard.press(key);
  }
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  // 行の入れ替えも、タイトルとはしない
  await page.keyboard.press("Control+ArrowDown");
  await line(page, 1).click();
  await page.keyboard.press("Control+ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type("2");
  await expectText(page, `${title}\n1あ2\nい`);

  // 本文の行をすべて消しても、タイトルには入らない
  await page.keyboard.press("Control+Shift+K");
  await page.keyboard.press("Control+Shift+K");
  await page.keyboard.press("Control+Shift+K");
  await page.keyboard.type("う");
  await expectText(page, `${title}\nう`);
});

test("範囲選択は、タイトルか本文のどちらかに収まる", async ({ page }) => {
  await open(page, "\nあい\nうえ");
  await line(page, 1).click();
  await page.keyboard.press("Control+A");
  expect(await selected(page)).toBe("あい\nうえ");
  await line(page, 0).click();
  await page.keyboard.press("Control+A");
  expect(await selected(page)).toBe(title);
  await line(page, 0).click({ clickCount: 3 });
  expect(await selected(page)).toBe(title);

  await line(page, 2).click();
  await page.keyboard.press("End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowUp");
  expect(await selected(page)).toBe("あい\nうえ");

  // 本文からタイトルまでドラッグする
  const [from, to] = [(await line(page, 2).boundingBox())!, (await line(page, 0).boundingBox())!];
  await page.mouse.move(from.x + 200, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + 10, { steps: 5 });
  await page.mouse.up();
  expect(await selected(page)).toBe("あい\nうえ");
  await page.keyboard.type("か");
  await expectText(page, `${title}\nか`);
});

test("タイトルでは Enter で改行も移動もせず、変換の確定はできる", async ({ page }) => {
  await open(page, "\nあ");
  await line(page, 0).click();
  await page.keyboard.press("End");
  for (const key of ["Enter", "Shift+Enter", "Control+Enter"]) await page.keyboard.press(key);
  const ime = await page.context().newCDPSession(page);
  await ime.send("Input.imeSetComposition", { text: "かい", selectionStart: 2, selectionEnd: 2 });
  await ime.send("Input.insertText", { text: "会" });
  await page.keyboard.press("Enter");
  await page.keyboard.type("!");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.type("?");
  title += "会!?";
  await expectText(page, `${title}\nあ`);
});

test("線の下を押すと、本文が空でも書きはじめられる", async ({ page }) => {
  const below = async () => {
    const box = (await line(page, 0).boundingBox())!;
    await page.mouse.click(box.x + 50, box.y + box.height + 60);
  };
  // タイトルだけで、本文の行がないページ
  await open(page, "");
  await below();
  await page.keyboard.type("あ");
  await expectText(page, `${title}\nあ`);

  // まだ何も書いていないページ。タイトルを後から書いてもよい
  title = unique("新");
  await page.goto(`${projectPath()}?new`);
  await expect(line(page, 1)).toBeVisible();
  await below();
  await page.keyboard.type("い");
  await line(page, 0).click();
  await page.keyboard.type(title);
  await expectText(page, `${title}\nい`);
});

test("本文の最初が表でも、タイトルとの間をまたがない", async ({ page }) => {
  await open(page, "\ntable:\n a\tb");
  const cell = page.locator(".cm-table td").first();
  await cell.click();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type("1");
  await expectText(page, `${title}\ntable:\n a1\tb`);
  await line(page, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Delete");
  await expect(page.locator(".cm-table-selected")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("2");
  title += "2";
  await expectText(page, `${title}\ntable:\n a1\tb`);
});

test("新しいページでも、タイトルの下に線を引く", async ({ page }) => {
  await page.goto(`${projectPath()}?new`);
  const border = () => line(page, 0).evaluate((el) => getComputedStyle(el).borderBottomWidth);
  await expect.poll(border).toBe("1px");
  const before = await line(page, 0).boundingBox();
  await line(page, 0).click();
  await page.keyboard.type(title);
  expect(await line(page, 0).boundingBox()).toEqual(before);
});

test.describe("スマホ", () => {
  const { viewport, userAgent, isMobile, hasTouch } = devices["Pixel 7"];
  test.use({ viewport, userAgent, isMobile, hasTouch });

  test("タップでは、タイトルと本文を行き来できる", async ({ page }) => {
    await open(page, "\nあ\nい");
    // フォーカスがないときの最初のタップでは、カーソルがタイトルに入る
    await line(page, 0).tap();
    await line(page, 2).tap();
    await page.keyboard.press("End");
    await page.keyboard.type("2");
    await expectText(page, `${title}\nあ\nい2`);
    await line(page, 0).tap();
    await page.keyboard.press("Home");
    await page.keyboard.type("1");
    await expect(line(page, 0)).toHaveText(`1${title}`);
  });

  test("線の下をタップすると、本文の行がなくても書きはじめられる", async ({ page }) => {
    await open(page, "");
    await line(page, 0).tap();
    const box = (await line(page, 0).boundingBox())!;
    await page.touchscreen.tap(box.x + 50, box.y + box.height + 60);
    await page.keyboard.type("あ");
    await expectText(page, `${title}\nあ`);
  });
});
