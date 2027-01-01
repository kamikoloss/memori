import { expect } from "@playwright/test";
import { createPage, line, pagePath, test } from "./helpers";

test("記法のヘルプの見え方が、エディターでの表示と合っている", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "記法のヘルプ" }).click();
  await expect(page).toHaveURL("/?help");
  const rows = page.locator(".help > table > tbody > tr:has(td)");
  await expect(rows.first()).toBeVisible();
  const examples = await rows.evaluateAll((trs) =>
    trs.map((tr) => ({
      source: tr.querySelector("code")!.textContent!,
      result: tr.querySelector(".editor")!.textContent!,
      classes: [...tr.querySelectorAll(".editor [class]")].map((el) => el.className),
    })),
  );
  expect(examples.length).toBeGreaterThan(10);

  // 画像と動画は読み込めないので、画像や動画として扱われることだけ確かめる
  const image = examples.find(({ source }) => source.includes(".png"))!;
  await createPage(page.request, `ヘルプの画像\n${image.source}`);
  await page.goto(pagePath("ヘルプの画像"));
  await expect(line(page, 1).locator(".cm-image")).toHaveCount(1);

  const video = examples.find(({ source }) => source.includes("youtu.be"))!;
  await createPage(page.request, `ヘルプの動画\n${video.source}`);
  await page.goto(pagePath("ヘルプの動画"));
  await expect(line(page, 1).locator(".cm-video")).toHaveCount(1);

  const table = examples.find(({ source }) => source.startsWith("table:"))!;
  await createPage(page.request, `ヘルプの表\n${table.source}`);
  await page.goto(pagePath("ヘルプの表"));
  await expect(page.locator(".cm-table")).toBeVisible();
  for (const selector of [".cm-table-name", "td"]) {
    const texts = await page.locator(`.cm-table ${selector}`).allTextContents();
    expect(texts.join("")).not.toBe("");
    expect(table.result).toContain(texts.join(""));
  }

  const others = examples.filter((e) => ![image, video, table].includes(e));
  await createPage(page.request, `ヘルプの例\n${others.map((e) => e.source).join("\n")}`);
  await page.goto(pagePath("ヘルプの例"));
  let n = 1;
  for (const { source, result, classes } of others) {
    const lines = source.split("\n").map(() => line(page, n++));
    const texts = await Promise.all(lines.map((l) => l.textContent()));
    expect(texts.join("").replace(/\s/g, ""), source).toBe(result.replace(/\s/g, ""));
    for (const name of new Set(classes.flatMap((c) => c.split(" ")))) {
      const own = page.locator(`.cm-content .${name}`);
      const found = await Promise.all(
        lines.map(async (l) => (await l.and(own).count()) + (await l.locator(`.${name}`).count())),
      );
      expect(Math.max(...found), `${source} の ${name}`).toBeGreaterThan(0);
    }
  }
});
