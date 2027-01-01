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

test("空の箇条書きでも、カーソルと変換中の文字が記号の後ろに出る", async ({ page }) => {
  await open(page, "\n\u3000\n下の行");
  const bullet = page.locator(".cm-bullet");
  /** 記号の右端から見た、カーソルの位置 */
  const caretGap = (n: number) =>
    bullet.nth(n).evaluate((el) => {
      const mark = getComputedStyle(el, "::after");
      const markRight =
        el.getBoundingClientRect().left + parseFloat(mark.left) + parseFloat(mark.width);
      return getSelection()!.getRangeAt(0).getBoundingClientRect().left - markRight;
    });

  await line(page, 2).click();
  expect(await caretGap(0)).toBeGreaterThan(3);

  await line(page, 1).click();
  await page.keyboard.press("Tab");
  expect(await caretGap(0)).toBeGreaterThan(3);
  await page.keyboard.press("Tab");
  expect(await caretGap(0)).toBeGreaterThan(3);
  await page.keyboard.press("Shift+Tab");
  expect(await caretGap(0)).toBeGreaterThan(3);

  const ime = await page.context().newCDPSession(page);
  const text = "にほんご";
  await ime.send("Input.imeSetComposition", { text, selectionStart: 4, selectionEnd: 4 });
  // 4文字ぶん (16px × 4) 進み、途中で切れていない
  expect(await caretGap(0)).toBeGreaterThan(60);
  await ime.send("Input.insertText", { text: "日本語" });
  await expectSaved(page, " 日本語\n\u3000\n下の行");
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

test("日本語の行だけ両端をそろえ、字下げとカーソルの位置はずれない", async ({ page }) => {
  const ja = "朝の川沿いを歩いていると、橋の下で鴨が二羽、流れに逆らわずに浮かんでいた。".repeat(3);
  const title = unique("両端");
  await createPage(
    page.request,
    `${title}\n ${ja}\n見出し [名前 https://example.com/${"path/".repeat(30)}]\n${"Only English words. ".repeat(9)}\ncode:a\n ${ja}`,
  );
  await page.goto(pagePath(title));
  await expect(line(page, 5)).toBeVisible();
  const align = (n: number) => line(page, n).evaluate((el) => getComputedStyle(el).textAlign);
  expect(await Promise.all([1, 2, 3, 5].map(align))).toEqual(["justify", "justify", "start", "start"]);

  /** 行の中の、文字だけでできた部分の n 文字目の位置 */
  const charBox = (n: number) =>
    line(page, 1).evaluate((el, n) => {
      const text = [...el.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!;
      const range = document.createRange();
      range.setStart(text, n);
      range.setEnd(text, n + 1);
      const { left, right, top, height } = range.getBoundingClientRect();
      return { left, right, top, height };
    }, n);
  const first = await charBox(0);
  let n = 1;
  while ((await charBox(n)).top === first.top) n++;
  const edge = await line(page, 1).evaluate((el) => el.getBoundingClientRect().right);
  expect((await charBox(n - 1)).right).toBeCloseTo(edge, 0);
  expect((await charBox(n)).left).toBeCloseTo(first.left, 0);

  const target = await charBox(n - 5);
  await page.mouse.click(target.left + 2, target.top + target.height / 2);
  expect(await page.evaluate(() => getSelection()!.focusOffset)).toBe(n - 5);

  // カーソルのある行で URL がそのまま見えても、手前の文字が間延びしない
  await line(page, 2).click({ position: { x: 5, y: 10 } });
  const heading = await line(page, 2).evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild!, 0);
    range.setEnd(el.firstChild!, 3);
    return range.getBoundingClientRect().width;
  });
  expect(heading).toBeLessThan(60);
});
