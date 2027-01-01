import { expect, test } from "@playwright/test";
import { createPage, fetchText, line, pagePath, signIn, unique } from "./helpers";

// ブラウザからの DELETE には必ず付く。無いと CSRF 対策で断られる
const headers = { Origin: "http://localhost:4173" };

test("ほかの人のページは見えず、変更も削除もできない", async ({ page, browser }) => {
  await signIn(page);
  const title = unique("秘密");
  const id = await createPage(page.request, `${title}\n[共通の話題]`);

  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  const api = other.request;
  await createPage(api, `${unique("他人")}\n[共通の話題] [${title}]`);
  for (const path of [
    "/api/pages",
    `/api/page?title=${encodeURIComponent(title)}`,
    `/api/page?title=${encodeURIComponent("共通の話題")}`,
  ]) {
    expect(await (await api.get(path)).text()).not.toContain(id);
  }
  for (const baseVersion of [0, 1]) {
    const res = await api.put(`/api/pages/${id}`, { data: { text: `${title}\n改竄`, baseVersion } });
    expect(await res.json()).toEqual({ ok: false, reason: "conflict", page: null });
  }
  expect((await api.delete(`/api/pages/${id}`, { headers })).status()).toBe(204);
  expect(await fetchText(page, title)).toBe(`${title}\n[共通の話題]`);

  // 同じタイトルのページは、人ごとに作れる
  await createPage(api, `${title}\n別の人`);
  const related = await (
    await page.request.get(`/api/page?title=${encodeURIComponent(title)}`)
  ).json();
  expect(related.related).toEqual({ direct: [], hops: [] });
});

test("ほかのサイトからの書き込みを断る", async ({ page }) => {
  await signIn(page);
  const title = unique("守る");
  const id = await createPage(page.request, title);
  const res = await page.request.delete(`/api/pages/${id}`, {
    headers: { Origin: "https://evil.example" },
  });
  expect(res.status()).toBe(403);
  expect(await fetchText(page, title)).toBe(title);
});

test("ログインの期限が切れても、書きかけを失わずに続けられる", async ({ page }) => {
  await signIn(page);
  const title = unique("長居");
  await createPage(page.request, `${title}\n`);
  await page.goto(pagePath(title));
  await line(page, 1).click();
  // 期限が切れたとき、Access は Worker を呼ばずに 401 を返す
  await page.route("**/api/**", (route) => {
    expect(route.request().headers()["x-requested-with"]).toBe("XMLHttpRequest");
    return route.fulfill({ status: 401, body: "" });
  });
  await page.keyboard.type("書きかけ");
  const notice = page.getByRole("alert");
  await expect(notice.getByRole("link")).toHaveAttribute("target", "_blank");
  await page.unroute("**/api/**");
  await expect.poll(() => fetchText(page, title), { timeout: 10_000 }).toBe(`${title}\n書きかけ`);
  await expect(notice).toHaveCount(0);
});
