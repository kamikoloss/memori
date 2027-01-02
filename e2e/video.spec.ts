import { expect, type Page } from "@playwright/test";
import { createPage, fetchText, line, pagePath, projectPath, test } from "./helpers";

const ID = "dQw4w9WgXcQ";
const URL = `https://youtu.be/${ID}?si=abc`;

/** YouTube の代わりに返すサムネイル。release を呼ぶまで読み込みを止める */
async function thumbnails(page: Page, status = 200) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("https://i.ytimg.com/**", async (route) => {
    await held;
    const [width, height] = route.request().url().includes("/mq") ? [320, 180] : [480, 360];
    await route.fulfill({
      status,
      contentType: "image/svg+xml",
      body:
        status === 200
          ? `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%"/><rect y="${(height! - (width! * 9) / 16) / 2}" width="100%" height="${(width! * 9) / 16}" fill="teal"/></svg>`
          : "",
    });
  });
  return release;
}

const paste = (page: Page, n: number, text: string) =>
  line(page, n).evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    el.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  }, text);

const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((img: HTMLImageElement) => img.naturalWidth);

for (const status of [200, 500]) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
    test(`貼った URL を [ ] で囲むとサムネイルになり、下の行が動かない(${status}、幅 ${viewport.width})`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize(viewport);
      const release = await thumbnails(page, status);
      await createPage(page.request, "動画\n\n下");
      await page.goto(pagePath("動画"));
      await line(page, 1).click();
      await paste(page, 1, URL);
      const video = page.locator(".cm-video");
      // そのままなら、普通のリンク
      await expect(line(page, 1).locator(".cm-url-link")).toHaveText(URL);
      await expect(video).toHaveCount(0);
      await page.keyboard.press("Shift+Home");
      // 狭い画面では URL が折り返すので、行頭まで選ぶ
      await page.keyboard.press("Shift+Home");
      await page.keyboard.press("Control+k");
      await expect(video).toBeVisible();
      const below = async () => (await line(page, 2).boundingBox())!.y;
      const before = await below();
      const box = (await video.boundingBox())!;
      expect(box.width / box.height).toBeCloseTo(16 / 9, 1);

      const done = page.waitForResponse("https://i.ytimg.com/**");
      release();
      await done;
      if (status === 200) await expect.poll(() => width(page, ".cm-video img")).toBe(480);
      expect(await below()).toBe(before);

      // 続けて書いても、カーソルを動かしても、サムネイルのまま
      await page.keyboard.type("を見た");
      // 狭い画面では、続きの文字が次の行に折り返す
      const typed = await below();
      for (const key of ["ArrowUp", "ArrowDown", "Home", "ArrowRight", "ArrowDown", "ArrowUp"]) {
        await page.keyboard.press(key);
        await expect(video).toBeVisible();
        expect(await below()).toBe(typed);
      }
      await expect.poll(() => fetchText(page, "動画")).toBe(`動画\n[${URL}]を見た\n下`);

      // 押すと、新しいタブで動画を開く
      await context.route("https://youtu.be/**", (route) => route.fulfill({ body: "動画" }));
      const popup = page.waitForEvent("popup");
      await video.click();
      await expect(await popup).toHaveURL(URL);
      await expect(video).toBeVisible();

      // 1回の Backspace でまとめて消える
      await page.keyboard.press("End");
      for (const _ of "を見た") await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Backspace");
      await expect.poll(() => fetchText(page, "動画")).toBe("動画\nを見た\n下");
    });
  }
}

test("一覧のカードにサムネイルを出す", async ({ page }) => {
  (await thumbnails(page))();
  await createPage(page.request, `動画\n説明\n[${URL}]`);
  await page.goto(projectPath());
  await expect.poll(() => width(page, ".card .video img")).toBe(320);
  await expect(page.locator(".card")).toHaveText("動画");

  await createPage(page.request, `リンク\n${URL}`);
  await page.reload();
  const link = page.locator(".card", { hasText: "リンク" });
  await expect(link).toContainText(URL);
  await expect(link.locator("img")).toHaveCount(0);
});
