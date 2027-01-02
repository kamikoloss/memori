import { devices, expect, type Page } from "@playwright/test";
import { createPage, fetchText, line, pagePath, test, unique } from "./helpers";

let title: string;

async function open(page: Page, body: string) {
  title = unique("題");
  await createPage(page.request, `${title}\n${body}`);
  await page.goto(pagePath(title));
  await expect(page.locator(".cm-content")).toBeVisible();
}
const expectSaved = (page: Page, body: string) =>
  expect.poll(() => fetchText(page, title)).toBe(`${title}\n${body}`);

test("Ctrl+K で [ ] を入れて候補を出し、もう一度押すと後ろへ抜ける", async ({ page }) => {
  await open(page, "[買い物]\n前後");
  await line(page, 2).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+k");
  await expect(line(page, 2)).toHaveText("前[]後");
  await expect(page.getByRole("option", { name: "買い物" })).toBeVisible();
  await page.keyboard.type("新しい");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("!");
  await expectSaved(page, "[買い物]\n前[新しい]!後");

  // ] を打っても抜けられ、] は増えない
  await page.keyboard.press("End");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("別]!");
  await expectSaved(page, "[買い物]\n前[新しい]!後[別]!");
});

test("Ctrl+K で選んだ文字をリンクにする。押しっぱなしでも1回だけ", async ({ page }) => {
  await open(page, "買い物");
  await line(page, 1).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.down("Control");
  await page.keyboard.down("k");
  for (let i = 0; i < 4; i++) await page.keyboard.down("k"); // 自動連打
  await page.keyboard.up("k");
  await page.keyboard.up("Control");
  await expectSaved(page, "[買い物]");
});

test("タイトルの文字もリンクにできる。URL は囲まない", async ({ page }) => {
  await open(page, "本文");
  await line(page, 0).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+k");
  await expect(line(page, 0)).toHaveText(title.replace("題", "[題]"));
  await expect.poll(() => fetchText(page, title)).toBe(`${title.replace("題", "[題]")}\n本文`);

  await page.keyboard.press("End");
  await page.keyboard.type(" https://example.com");
  for (let i = 0; i < 19; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+k");
  await expect(line(page, 0)).toHaveText(`${title.replace("題", "[題]")} https://example.com`);
});

test("マウスの画面ではボタンを出さない", async ({ page }) => {
  await open(page, "本文");
  await line(page, 1).click();
  await expect(page.locator(".cm-link-button")).toBeHidden();
});

test.describe("スマホ", () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["Pixel 7"];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  const button = (page: Page) => page.getByRole("button", { name: "リンクにする" });

  test("入力している間だけボタンが出て、リンクにできる", async ({ page }) => {
    await open(page, "買い物");
    await expect(button(page)).toBeHidden();
    await line(page, 0).tap();
    await expect(button(page)).toBeVisible();
    await line(page, 1).tap();
    await expect(button(page)).toBeInViewport({ ratio: 1 });
    const box = (await button(page).boundingBox())!;
    const image = (await page.getByRole("button", { name: "画像を追加" }).boundingBox())!;
    expect([box.width, box.height, box.y]).toEqual([image.width, image.height, image.y]);

    // 長押しで文字を選んだ状態
    await page.evaluate(() => {
      const text = document.querySelectorAll(".cm-line")[1]!;
      getSelection()!.selectAllChildren(text);
    });
    await button(page).tap();
    await expectSaved(page, "[買い物]");
    await expect(page.locator(".cm-content")).toBeFocused();
  });

  test("変換中に押すと、そこまでの文字を確定してから [ ] を入れる", async ({ page }) => {
    await open(page, "今日");
    // フォーカスがないときの最初のタップでは、カーソルがタイトルに入る
    await line(page, 0).tap();
    await line(page, 1).tap();
    await expect(button(page)).toBeVisible();
    await page.keyboard.press("End");
    const ime = await page.context().newCDPSession(page);
    for (const text of ["に", "にほ", "にほん"]) {
      const end = text.length;
      await ime.send("Input.imeSetComposition", { text, selectionStart: end, selectionEnd: end });
    }
    await button(page).tap();
    await expect(line(page, 1)).toHaveText("今日にほん[]");
    await expect(page.locator(".cm-content")).toBeFocused();
    await ime.send("Input.imeSetComposition", { text: "ご", selectionStart: 1, selectionEnd: 1 });
    await ime.send("Input.insertText", { text: "語" });
    await button(page).tap();
    await page.keyboard.type("!");
    await expectSaved(page, "今日にほん[語]!");
  });
});
