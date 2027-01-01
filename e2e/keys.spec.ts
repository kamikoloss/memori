import { expect } from "@playwright/test";
import { createPage, fetchText, line, pagePath, test } from "./helpers";

test("操作のヘルプに載せたキーが働く", async ({ page, context }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "操作のヘルプ" }).click();
  await expect(page).toHaveURL("/?keys");
  await expect(page.getByRole("heading", { name: "操作のヘルプ" })).toBeVisible();

  const title = "操作";
  await createPage(page.request, `${title}\na\nb\nc`);
  await page.goto(pagePath(title));
  await line(page, 3).click();
  const press = async (key: string, body: string) => {
    await page.keyboard.press(key);
    await expect
      .poll(async () => (await page.locator(".cm-line").allTextContents()).slice(1).join("\n"), key)
      .toBe(body);
  };
  // 行の入れ替え。Ctrl でも Alt でも同じ
  await press("Control+ArrowUp", "a\nc\nb");
  await press("Control+ArrowDown", "a\nb\nc");
  await press("Control+ArrowDown", "a\nb\nc"); // 末尾より下には動かない
  await press("Alt+ArrowUp", "a\nc\nb");
  await press("Alt+ArrowDown", "a\nb\nc");
  // 選んだ行をまとめて
  await page.keyboard.press("Shift+ArrowUp");
  await press("Control+ArrowUp", "b\nc\na");
  await press("Tab", " b\n c\na");
  await press("Shift+Tab", "b\nc\na");

  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("d");
  await press("Control+Shift+K", "b\nc\na");
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" x y");
  await page.keyboard.press("Control+ArrowLeft");
  await press("Control+Enter", "b\nc\na x y\n");
  await page.keyboard.type("z");
  await expect(line(page, 4)).toHaveText("z");
  await page.keyboard.press("Control+ArrowUp");
  await expect.poll(() => fetchText(page, title)).toBe(`${title}\nb\nc\nz\na x y`);

  const before = "b\nc\nz\na x y";
  await page.keyboard.press("Control+z");
  await expect(line(page, 3)).not.toHaveText("z");
  await press("Control+y", before);
  await page.keyboard.press("Control+z");
  await expect(line(page, 3)).not.toHaveText("z");
  await press("Control+Shift+Z", before);

  // ページの先頭へ動き、リンクを新しいタブで開く
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n[行き先]");
  await page.keyboard.press("Control+Home");
  const opened = context.waitForEvent("page");
  await page.getByText("行き先").click({ modifiers: ["Control"] });
  await expect(await opened).toHaveURL(pagePath("行き先"));
});

test("Alt+↑↓ で行を入れ替えたあとだけ、Alt を離したときのブラウザの動作を止める", async ({ page }) => {
  await createPage(page.request, "Alt\na\nb");
  await page.goto(pagePath("Alt"));
  await line(page, 2).click();
  await page.evaluate(() => {
    const log: boolean[] = [];
    addEventListener("keyup", (e) => e.key === "Alt" && log.push(e.defaultPrevented));
    Object.assign(window, { log });
  });
  await page.keyboard.press("Alt");
  await page.keyboard.press("Alt+ArrowUp");
  await expect(line(page, 1)).toHaveText("b");
  await page.keyboard.press("Alt");
  expect(await page.evaluate(() => (window as unknown as { log: boolean[] }).log)).toEqual([
    false,
    true,
    false,
  ]);
});
