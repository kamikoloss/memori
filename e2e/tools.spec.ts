import { devices, expect, type Page } from "@playwright/test";
import { createPage, fetchText, line, pagePath, test, unique } from "./helpers";

let title: string;
async function open(page: Page, body: string) {
  title = unique("道具");
  await createPage(page.request, `${title}\n${body}`);
  await page.goto(pagePath(title));
  await expect(page.locator(".cm-content")).toBeVisible();
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const LONG = Array.from({ length: 80 }, (_, i) => `${i}行目`).join("\n");

/** 今のカーソルの下端が、ボタンの上端より上にあるか */
const caretAboveTools = (page: Page) =>
  page.evaluate(() => {
    const at = getSelection()!.getRangeAt(0).startContainer;
    const row = (at instanceof Element ? at : at.parentElement!).closest(".cm-line")!;
    const tools = document.querySelector(".page-tools")!.getBoundingClientRect();
    return row.getBoundingClientRect().bottom <= tools.top;
  });

test("広い画面では本文の外に並び、入力中でなくても使える", async ({ page }) => {
  await open(page, LONG);
  await expect(page.locator("footer")).toHaveCount(0);
  const column = (await page.locator("#root").boundingBox())!;
  for (const name of ["画像を追加", "表を追加", "その他の操作"]) {
    await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    const box = (await button(page, name).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(column.x + column.width);
  }
  const chooser = page.waitForEvent("filechooser");
  await button(page, "画像を追加").click();
  await chooser;
});

test("削除はサブメニューの中にあり、確認でやめれば消えない", async ({ page }) => {
  await open(page, "本文");
  const remove = button(page, "ページを削除");
  await expect(remove).toHaveCount(0);
  await button(page, "その他の操作").click();
  await expect(remove).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(remove).toHaveCount(0);
  await button(page, "その他の操作").click();
  await line(page, 1).click();
  await expect(remove).toHaveCount(0);

  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("元に戻せません");
    void dialog.dismiss();
  });
  await button(page, "その他の操作").click();
  await remove.click();
  await expect(remove).toHaveCount(0);
  expect(await fetchText(page, title)).toBe(`${title}\n本文`);
});

test.describe("スマホ", () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["Pixel 7"];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  test("キーボードが出ても、ボタンはその上にあり、カーソルを隠さない", async ({ page }) => {
    await open(page, LONG);
    await line(page, 0).tap();
    await line(page, 3).tap();
    // キーボードの分だけ、見えている範囲が縮んだことにする
    const visible = 450;
    await page.evaluate((height) => {
      const v = window.visualViewport!;
      Object.defineProperty(v, "height", { value: height, configurable: true });
      v.dispatchEvent(new Event("resize"));
    }, visible);
    const box = (await button(page, "表を追加").boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(visible);
    for (let i = 0; i < 25; i++) await page.keyboard.press("ArrowDown");
    await expect.poll(() => caretAboveTools(page)).toBe(true);
  });

  test("変換中に表を足すと、そこまでの文字を確定してから、カーソルの下に入る", async ({ page }) => {
    await open(page, "今日\n下");
    await line(page, 0).tap();
    await line(page, 1).tap();
    await page.keyboard.press("End");
    const ime = await page.context().newCDPSession(page);
    await ime.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
    await button(page, "表を追加").tap();
    await expect(page.locator(".cm-table td:focus-within")).toHaveCount(1);
    await expect(button(page, "リンクにする")).toBeInViewport({ ratio: 1 });
    await page.keyboard.type("x");
    await expect
      .poll(() => fetchText(page, title))
      .toMatch(new RegExp(`^${title}\n今日にほん\ntable:\n x\t[^]*\n下$`));
  });

  test("画像を選ぶ前後で、カーソルの位置が変わらない", async ({ page }) => {
    await open(page, "前後\n下");
    await line(page, 0).tap();
    await line(page, 1).tap();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    const chooser = page.waitForEvent("filechooser");
    await button(page, "画像を追加").tap();
    await expect(page.locator(".cm-content")).toBeFocused();
    await (await chooser).setFiles({
      name: "a.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await expect
      .poll(() => fetchText(page, title))
      .toMatch(new RegExp(`^${title}\n前\\[/api/images/[^\\]]+\\]後\n下$`));
  });
});
