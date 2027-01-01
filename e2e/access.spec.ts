import { expect } from "@playwright/test";
import {
  api,
  breakable,
  createPage,
  createProject,
  fetchText,
  line,
  pageApi,
  pagePath,
  projectPath,
  signIn,
  test,
  unique,
} from "./helpers";

// ブラウザからの DELETE には必ず付く。無いと CSRF 対策で断られる
const headers = { Origin: "http://localhost:4173" };

test("ほかの人のプロジェクトとページは見えず、変更も削除もできない", async ({ page, browser }) => {
  const title = unique("秘密");
  const id = await createPage(page.request, `${title}\n[共通の話題]`);
  const mine = decodeURIComponent(projectPath().slice(1));

  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  const { request } = other;
  const theirs = await createProject(request);
  expect(await (await request.get("/api/projects")).json()).toEqual([{ name: theirs }]);

  const body = { text: `${title}\n改竄`, baseVersion: 1 };
  for (const res of [
    await request.get(api("/pages")),
    await request.get(api("/titles")),
    await request.get(api("/search?q=a")),
    await request.get(pageApi(title)),
    await request.put(api(`/pages/${id}`), { data: body }),
    await request.delete(api(`/pages/${id}`), { headers }),
    await request.get(api("")),
    await request.patch(api(""), { data: { name: unique("改名") } }),
    await request.delete(api(""), { headers }),
  ]) {
    expect(res.status()).toBe(404);
  }
  await other.goto(projectPath());
  await expect(other.getByText(`プロジェクト「${mine}」は見つかりません`)).toBeVisible();

  // 自分のプロジェクトを通しても、ほかのプロジェクトのページには届かない
  for (const baseVersion of [0, 1]) {
    const res = await request.put(api(`/pages/${id}`, theirs), { data: { ...body, baseVersion } });
    expect(await res.json()).toEqual({ ok: false, reason: "conflict", page: null });
  }
  expect((await request.delete(api(`/pages/${id}`, theirs), { headers })).status()).toBe(204);
  expect(await fetchText(page, title)).toBe(`${title}\n[共通の話題]`);
  await other.context().close();
});

test("ほかのサイトからの書き込みを断る", async ({ page }) => {
  const title = unique("守る");
  const id = await createPage(page.request, title);
  const res = await page.request.delete(api(`/pages/${id}`), {
    headers: { Origin: "https://evil.example" },
  });
  expect(res.status()).toBe(403);
  expect(await fetchText(page, title)).toBe(title);
});

test("ログインの期限が切れても、書きかけを失わずに続けられる", async ({ page }) => {
  const title = unique("長居");
  await createPage(page.request, `${title}\n`);
  const setOnline = await breakable(page.context());
  await page.goto(pagePath(title));
  await line(page, 1).click();
  // 期限が切れたとき、Access は Worker を呼ばずに 401 を返す。WebSocket もつながらない
  await page.route("**/api/**", (route) => {
    expect(route.request().headers()["x-requested-with"]).toBe("XMLHttpRequest");
    return route.fulfill({ status: 401, body: "" });
  });
  await setOnline(false);
  await page.keyboard.type("書きかけ");
  const notice = page.getByRole("alert");
  await expect(notice.getByRole("link")).toHaveAttribute("target", "_blank");
  await page.unroute("**/api/**");
  await setOnline(true);
  await expect.poll(() => fetchText(page, title), { timeout: 10_000 }).toBe(`${title}\n書きかけ`);
  await expect(notice).toHaveCount(0);
});
