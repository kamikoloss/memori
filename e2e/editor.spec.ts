import { expect, type Page, test } from "@playwright/test";

const KEY = "memori:draft";

async function open(page: Page, text: string) {
  await page.addInitScript(([k, t]) => localStorage.setItem(k!, t!), [KEY, text]);
  await page.goto("/");
  await expect(page.locator(".cm-content")).toBeVisible();
}
const line = (page: Page, n: number) => page.locator(".cm-line").nth(n);
const saved = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);

test("カーソルのある行だけ記法を表示する", async ({ page }) => {
  await open(page, "題\n前の [リンク] です\n[* 太字] の行");
  await expect(line(page, 1)).toHaveText("前の リンク です");
  await expect(line(page, 2)).toHaveText("太字 の行");

  await line(page, 2).click();
  await expect(line(page, 2)).toHaveText("[* 太字] の行");
  await page.keyboard.press("ArrowUp");
  await expect(line(page, 1)).toHaveText("前の [リンク] です");
  await expect(line(page, 2)).toHaveText("太字 の行");
});

test("クリックだけで範囲選択にならない", async ({ page }) => {
  await open(page, "題\n[*** とても大きい] 文字と [https://example.com/long/long/url ラベル] の後ろ");
  const box = (await line(page, 1).boundingBox())!;
  await page.mouse.move(box.x + 250, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 252, box.y + box.height / 2);
  await page.mouse.up();
  await expect(line(page, 1)).toContainText("[*** とても大きい]");
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
});

test("リンクのクリックはページを開き、カーソルを動かさない", async ({ page }) => {
  await open(page, "題\n前の [リンク] です");
  await page.getByText("リンク", { exact: true }).click();
  await expect(page.getByRole("status")).toContainText("「リンク」");
  await expect(line(page, 1)).toHaveText("前の リンク です");
});

test("箇条書きのインデント操作", async ({ page }) => {
  await open(page, "題\n");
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
  expect(await saved(page)).toBe("題\n a\n  b\n c\nd");
});

test("リンクの補完", async ({ page }) => {
  await open(page, "題\n[設計メモ] [買い物]\n");
  await line(page, 2).click();
  await page.keyboard.type("[設計");
  await expect(page.getByRole("option")).toHaveText(["設計メモ"]);
  await page.waitForTimeout(100); // 開いた直後の確定操作は CodeMirror が無視する
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.type("!");
  expect(await saved(page)).toBe("題\n[設計メモ] [買い物]\n[設計メモ]!");
});

test("IME の変換中は DOM を組み替えず、確定後に装飾する", async ({ page }) => {
  await open(page, "題\n [* 太字] と\n下の行");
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
  expect(await saved(page)).toBe("題\n [* 太字] と[日本語]\n下の行");

  await page.keyboard.press("ArrowDown");
  await expect(line(page, 1)).toHaveText(" 太字 と日本語");
});
