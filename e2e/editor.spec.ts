import { expect, type Page } from "@playwright/test";
import { createPage, fetchText, line, pagePath, test, unique } from "./helpers";

let title: string;
test.beforeEach(() => {
  title = unique("題");
});

/** 本文だけを渡してページを開く */
async function open(page: Page, body: string) {
  await createPage(page.request, `${title}\n${body}`);
  await page.goto(pagePath(title));
  await expect(page.locator(".cm-content")).toBeVisible();
}
const expectSaved = (page: Page, body: string) =>
  expect.poll(() => fetchText(page, title)).toBe(`${title}\n${body}`);

test("カーソルのある行だけ記法を表示する", async ({ page }) => {
  await open(page, "前の [リンク] です\n[* 太字] の行");
  await expect(line(page, 1)).toHaveText("前の リンク です");
  await expect(line(page, 2)).toHaveText("太字 の行");

  await line(page, 2).click();
  await expect(line(page, 2)).toHaveText("[* 太字] の行");
  await page.keyboard.press("ArrowUp");
  await expect(line(page, 1)).toHaveText("前の [リンク] です");
  await expect(line(page, 2)).toHaveText("太字 の行");
});

test("クリックだけで範囲選択にならない", async ({ page }) => {
  await open(page, "[*** とても大きい] 文字と [https://example.com/long/long/url ラベル] の後ろ");
  const box = (await line(page, 1).boundingBox())!;
  await page.mouse.move(box.x + 250, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 252, box.y + box.height / 2);
  await page.mouse.up();
  await expect(line(page, 1)).toContainText("[*** とても大きい]");
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
});

test("箇条書きのインデント操作", async ({ page }) => {
  await open(page, "");
  await line(page, 1).click();
  await page.keyboard.press("Tab");
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("b");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("c");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("d");
  await expectSaved(page, " a\n  b\n c\nd");
});

test("リンクの補完", async ({ page }) => {
  const memo = unique("設計メモ");
  await open(page, `[${memo}] [買い物]\n`);
  await line(page, 2).click();
  await page.keyboard.type(`[${memo.slice(0, -2)}`);
  await expect(page.getByRole("option")).toHaveText([memo]);
  await page.waitForTimeout(100); // 開いた直後の確定操作は CodeMirror が無視する
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.type("!");
  await expectSaved(page, `[${memo}] [買い物]\n[${memo}]!`);
});

test("IME の変換中は DOM を組み替えず、確定後に装飾する", async ({ page }) => {
  await open(page, " [* 太字] と\n下の行");
  await line(page, 1).click();
  await page.keyboard.press("End");
  const ime = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    ime.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });

  await page.evaluate(() => {
    const w = window as unknown as { ends: number };
    w.ends = 0;
    document.addEventListener("compositionend", () => w.ends++);
  });
  for (const t of ["[", "[に", "[にほ", "[にほんご", "[日本語"]) await compose(t);
  await expect(line(page, 1)).toHaveText(" [* 太字] と[日本語");
  // 途中で変換が打ち切られていない
  expect(await page.evaluate(() => (window as unknown as { ends: number }).ends)).toBe(0);

  await ime.send("Input.insertText", { text: "[日本語]" });
  await expect(line(page, 1).locator(".cm-page-link")).toHaveText("日本語");
  await expectSaved(page, " [* 太字] と[日本語]\n下の行");

  await page.keyboard.press("ArrowDown");
  await expect(line(page, 1)).toHaveText(" 太字 と日本語");
});
