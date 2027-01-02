import { type Browser, expect, type Page } from "@playwright/test";
import { api, createPage, createProject, fetchText, line, pagePath, projectPath, signIn, test } from "./helpers";

/** 1x1 の PNG */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PATH = String.raw`\[/api/images/[0-9a-f-]{32,36}/[0-9a-f]{32}\.png\]`;
const file = (name = "a.png", mimeType = "image/png") => ({
  name,
  mimeType,
  buffer: Buffer.from(PNG, "base64"),
});

/** 画像を貼り付ける、または落とす */
const give = (page: Page, event: "paste" | "drop", n: number, text = "") =>
  line(page, n).evaluate(
    (el, { event, png, text }) => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      data.items.add(new File([bytes], "a.png", { type: "image/png" }));
      if (text) data.setData("text/plain", text);
      const { right: clientX, top, height } = el.getBoundingClientRect();
      const at = { clientX: clientX - 1, clientY: top + height / 2 };
      const init = { bubbles: true, cancelable: true };
      el.dispatchEvent(
        event === "paste"
          ? new ClipboardEvent("paste", { ...init, clipboardData: data })
          : new DragEvent("drop", { ...init, ...at, dataTransfer: data }),
      );
    },
    { event, png: PNG, text },
  );

const loaded = (page: Page, n = 0) =>
  expect
    .poll(() =>
      page.locator("img.cm-image").nth(n).evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1);

async function asOther(browser: Browser, run: (page: Page) => Promise<void>) {
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  await run(other);
  await other.context().close();
}

test("貼り付けた画像が表示され、保存される", async ({ page }) => {
  await createPage(page.request, "写真\n本文");
  await page.goto(pagePath("写真"));
  await line(page, 1).click();
  await page.keyboard.press("End");
  await give(page, "paste", 1);
  await loaded(page);
  await page.keyboard.type("続き");
  await expect
    .poll(() => fetchText(page, "写真"))
    .toMatch(new RegExp(`^写真\n本文${PATH}\n続き$`));
  await page.reload();
  await loaded(page);

  await expect(page.locator("img.cm-image")).toBeVisible();
});

test("画像を押すと重ねて開き、戻るでは画像だけが閉じる", async ({ page }) => {
  await page.route("https://example.com/a.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="1500"><rect width="3000" height="1500" fill="teal"/></svg>',
    }),
  );
  const filler = Array.from({ length: 60 }, (_, i) => `${i}`).join("\n");
  await createPage(page.request, `写真\n${filler}\n[https://example.com/a.svg]\n${filler}`);
  await page.goto(projectPath());
  await page.locator(".card", { hasText: "写真" }).click();
  const image = page.locator("img.cm-image");
  await expect(line(page, 1)).toBeVisible();
  await page.evaluate(() => scrollTo(0, 1200));
  await image.scrollIntoViewIfNeeded();
  // 画面を作り直していないことを、要素に付けた目印で確かめる
  const editor = page.locator(".editor");
  await editor.evaluate((el) => el.setAttribute("data-kept", ""));
  const top = () => page.evaluate(() => scrollY);
  const before = await top();
  const viewer = page.getByRole("dialog", { name: "画像" });
  const closed = async () => {
    await expect(viewer).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state)).toBeNull();
    await expect(page).toHaveURL(pagePath("写真"));
    await expect(editor).toHaveAttribute("data-kept");
    expect(await top()).toBe(before);
  };

  const closers = [
    () => page.goBack(),
    () => page.keyboard.press("Escape"),
    () => viewer.locator("img").click(),
    () => viewer.getByRole("button", { name: "閉じる" }).click(),
  ];
  for (const close of closers) {
    await image.click();
    await expect(viewer.locator("img")).toBeInViewport({ ratio: 1 });
    await close();
    await closed();
  }

  // 「進む」でもう一度開く
  await page.goForward();
  await expect(viewer).toBeVisible();
  await page.goBack();
  await closed();

  const popup = page.waitForEvent("popup");
  await image.click({ modifiers: ["ControlOrMeta"] });
  await popup;
  await expect(viewer).toHaveCount(0);

  // 余分な履歴は残らず、次の「戻る」で前の画面に戻る
  await page.goBack();
  await expect(page).toHaveURL(projectPath());
});

test("カーソルを合わせても画像のままで、下の行が動かない", async ({ page }) => {
  // 1200x600 の画像。読み込みを止めて、その前後の高さも比べる
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("https://example.com/a.svg", async (route) => {
    await held;
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="teal"/></svg>',
    });
  });
  const source = "[https://example.com/a.svg]";
  await createPage(page.request, `写真\n一\n${source}\n二`);
  await page.goto(pagePath("写真"));
  const image = page.locator("img.cm-image");
  const below = async () => (await line(page, 3).boundingBox())!.y;
  await expect(image).toBeAttached();
  const before = await below();
  release();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1200);
  expect(await below()).toBeCloseTo(before, 0);

  // 上下左右のどれで通っても、画像のまま
  await line(page, 1).click();
  await page.keyboard.press("End");
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowUp"]) {
    await page.keyboard.press(key);
    await expect(image).toBeVisible();
    expect(await below()).toBeCloseTo(before, 0);
  }

  // 1回の Backspace で、画像がまとめて消える
  await line(page, 3).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Backspace");
  await expect.poll(() => fetchText(page, "写真")).toBe("写真\n一\n\n二");

  // 手で打っている途中は記法が見え、抜けると画像になる
  await page.keyboard.type(source.slice(0, -1));
  await expect(line(page, 2)).toContainText("https://example.com/a.svg");
  await page.keyboard.type("]");
  await expect(image).toBeVisible();
  // 一度読み込んだ画像は、初めから同じ高さになる
  expect(await below()).toBeCloseTo(before, 0);
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 360, height: 640 }]) {
  test(`タイトルのすぐ下の画像だけを幅いっぱいに広げ、縦長なら切り取る(幅 ${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route("https://example.com/**", (route) => {
      const [, w, h] = /(\d+)x(\d+)/.exec(route.request().url())!;
      return route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>`,
      });
    });
    const src = (size: string) => `[https://example.com/${size}.svg]`;
    const image = page.locator("img.cm-image");
    const open = async (title: string, body: string) => {
      await createPage(page.request, `${title}\n${body}`);
      await page.goto(pagePath(title));
      await expect
        .poll(() => image.first().evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      const { width } = (await line(page, 0).boundingBox())!;
      return { full: width, box: (await image.first().boundingBox())! };
    };

    for (const [size, ratio] of [["200x100", 2], ["600x1800", 1 / 3]] as const) {
      const { full, box } = await open(size, `${src(size)}\n${src(size)}\n下`);
      expect(box.width).toBeCloseTo(full, 0);
      expect(box.height).toBeCloseTo(Math.min(full / ratio, 428), 0);
      expect((await image.nth(1).boundingBox())!.width).toBeLessThan(full / 1.5);

      // カーソルを合わせても大きさは変わらない
      // 測る間にもスクロールするので、2つの位置は同時に読む
      const below = () =>
        page.locator(".cm-line").evaluateAll((lines) => {
          const top = (n: number) => lines[n]!.getBoundingClientRect().y;
          return top(3) - top(0);
        });
      const before = await below();
      await line(page, 3).click();
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press("ArrowLeft");
        expect(await below()).toBeCloseTo(before, 0);
      }
    }
    const { full, box } = await open("字下げ", ` ${src("200x100")}`);
    expect(box.width).toBeLessThan(full / 1.5);
  });
}

test("画像と動画の前後にカーソルがあるときだけ、太い線を出す", async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="teal"/></svg>';
  let requests = 0;
  await page.route(/example\.com|i\.ytimg\.com/, async (route) => {
    requests++;
    await route.fulfill({ contentType: "image/svg+xml", body: svg });
  });
  await createPage(
    page.request,
    "写真\n一\n[https://example.com/a.svg]\n[https://youtu.be/dQw4w9WgXcQ]\n二",
  );
  await page.goto(pagePath("写真"));
  const image = page.locator(".cm-image");
  const video = page.locator(".cm-video");
  const caret = page.locator(".cm-caret-before, .cm-caret-after");
  await expect(video).toBeVisible();
  // カーソルに合わせてページがスクロールするので、タイトルからの距離で比べる。
  // 測る間にもスクロールするので、2つの位置は同時に読む
  const distance = () =>
    page.locator(".cm-line").evaluateAll((lines) => {
      const top = (n: number) => lines[n]!.getBoundingClientRect().y;
      return top(4) - top(0);
    });
  const before = await distance();

  await line(page, 1).click();
  await page.keyboard.press("End");
  await expect(caret).toHaveCount(0);
  for (const media of [image, video]) {
    for (const side of [/cm-caret-before/, /cm-caret-after/]) {
      await page.keyboard.press("ArrowRight");
      await expect(media).toHaveClass(side);
      await expect(caret).toHaveCount(1);
      expect(await distance()).toBeCloseTo(before, 0);
    }
  }
  // カーソルを動かしても、画像を読み込み直さない
  expect(requests).toBe(2);

  // 変換中は線を消し、確定した文字の後ろに普通のカーソルを出す
  const shadow = () => video.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(await shadow()).not.toBe("none");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
  await expect.poll(shadow).toBe("none");
  await cdp.send("Input.insertText", { text: "あ" });
  await expect(caret).toHaveCount(0);
  await expect(page.locator("[data-composing]")).toHaveCount(0);
  await expect(line(page, 3)).toHaveText("あ");

  await page.keyboard.press("Backspace");
  await expect(video).toHaveClass(/cm-caret-after/);
  await page.getByRole("searchbox").focus();
  await expect(caret).toHaveCount(0);
});

test("文字も一緒に貼り付けられたら、文字を優先する", async ({ page }) => {
  await createPage(page.request, "表\n");
  await page.goto(pagePath("表"));
  await line(page, 1).click();
  await give(page, "paste", 1, "1\t2");
  await expect.poll(() => fetchText(page, "表")).toBe("表\n1\t2");
});

test("落とした位置に入り、アップロード中に打った文字も残る", async ({ page }) => {
  await createPage(page.request, "写真\n一\n二");
  await page.goto(pagePath("写真"));
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/images", async (route) => {
    await held;
    await route.continue();
  });
  await line(page, 2).click();
  await give(page, "drop", 1);
  await expect(page.getByText("画像をアップロード中…")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.type("三");
  release();
  await loaded(page);
  await expect
    .poll(() => fetchText(page, "写真"))
    .toMatch(new RegExp(`^写真\n一${PATH}\n二三$`));
});

test("選んだ画像を末尾に追加し、使えないものは理由を出す", async ({ page }) => {
  await createPage(page.request, "写真\n本文");
  await page.goto(pagePath("写真"));
  const input = page.getByLabel("追加する画像");
  await input.setInputFiles([file("a.svg", "image/svg+xml")]);
  await expect(page.getByRole("alert")).toContainText("追加できる画像は");
  await input.setInputFiles([file(), file("b.png")]);
  await loaded(page, 1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect
    .poll(() => fetchText(page, "写真"))
    .toMatch(new RegExp(`^写真\n本文\n${PATH}\n${PATH}$`));
});

test("一覧、関連ページ、検索結果のカードに画像を出し、消えた画像なら抜粋を出す", async ({ page }) => {
  const headers = { "Content-Type": "image/png" };
  const res = await page.request.post(api("/images"), { headers, data: file().buffer });
  const { path } = await res.json();
  await createPage(page.request, `写真\n説明文 [元のページ]\n[${path}]`);
  await createPage(page.request, `消えた写真\n残った説明\n[${path.replace(/.{5}\.png$/, "00000.png")}]`);
  await createPage(page.request, "元のページ\n");

  const card = page.locator(".card", { hasText: /^写真/ });
  for (const url of ["", `?q=${encodeURIComponent("説明文")}`, null]) {
    await page.goto(url === null ? pagePath("元のページ") : projectPath() + url);
    await expect
      .poll(() => card.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(1);
    await expect(card).toHaveText("写真");
    // 画像はカードの全面に敷き、タイトルはその上に出す
    const [box, img] = [(await card.boundingBox())!, (await card.locator("img").boundingBox())!];
    expect(img.width).toBeCloseTo(box.width - 2, 0);
    expect(img.height).toBeCloseTo(box.height - 2, 0);
    const onTop = await card.locator("strong").evaluate((el) => {
      const { x, y, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + 5, y + height / 2));
    });
    expect(onTop).toBe(true);
  }

  await page.goto(projectPath());
  const gone = page.locator(".card", { hasText: "消えた写真" });
  await expect(gone).toContainText("残った説明");
  await expect(gone.locator("img")).toHaveCount(0);

  // 本文から画像を消したら、カードも抜粋に戻る
  await page.goto(pagePath("写真"));
  await line(page, 2).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Delete");
  await expect.poll(() => fetchText(page, "写真")).not.toContain(path);
  await page.goto(projectPath());
  await expect(card).toContainText("説明文");
});

test("画像のカードのタイトルの帯は、どのカードでも同じ高さにする", async ({ page }) => {
  const headers = { "Content-Type": "image/png" };
  const res = await page.request.post(api("/images"), { headers, data: file().buffer });
  const image = `[${(await res.json()).path}]`;
  const project = decodeURIComponent(projectPath().slice(1));
  const long = "とても長くて二行を超えてしまうタイトル".repeat(3);
  await createPage(page.request, `一行\n${image}`);
  await createPage(page.request, `${long}\n${image}`);
  await createPage(page.request, `${project}\n${image}`);
  const other = await createProject(page.request);
  await createPage(page.request, `${long}別\n${image}\n[/${project}/一行]`, other);

  const heights = (count: number) =>
    expect
      .poll(() =>
        page.locator(".cover .card-title").evaluateAll((all) =>
          all.map((el) => [el.clientHeight, el.scrollHeight]),
        ),
      )
      .toEqual(Array(count).fill([44, 44]));
  await page.goto(projectPath());
  await heights(3);
  await page.goto(pagePath("一行"));
  await expect(page.locator(".cover small")).toHaveText(other);
  await heights(1);
});

test("アップロードに失敗したら知らせ、本文は変えない", async ({ page }) => {
  await createPage(page.request, "写真\n本文");
  await page.goto(pagePath("写真"));
  await page.route("**/images", (route) => route.abort());
  await page.getByLabel("追加する画像").setInputFiles([file()]);
  await expect(page.getByRole("alert")).toContainText("アップロードできませんでした");
  await expect(page.getByText("画像をアップロード中…")).toHaveCount(0);
  await expect(line(page, 1)).toHaveText("本文");
});

test("ほかの人には見えず、プロジェクトを消すと画像も消える", async ({ page, browser }) => {
  const { request } = page;
  const post = (type: string, by = page, data = file().buffer) =>
    by.request.post(api("/images"), { headers: { "Content-Type": type }, data });
  const res = await post("image/png");
  expect(res.status()).toBe(201);
  const { path } = await res.json();
  const image = await request.get(path);
  expect(image.headers()).toMatchObject({
    "content-type": "image/png",
    "cache-control": "private, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
  });
  expect((await image.body()).equals(file().buffer)).toBe(true);

  await asOther(browser, async (other) => {
    expect((await other.request.get(path)).status()).toBe(404);
    expect((await post("image/png", other)).status()).toBe(404);
  });
  expect((await post("text/html")).status()).toBe(400);
  expect((await post("image/png", page, Buffer.alloc(0))).status()).toBe(400);
  expect((await post("image/png", page, Buffer.alloc(20 * 1024 * 1024 + 1))).status()).toBe(400);

  const headers = { Origin: "http://localhost:4173" };
  expect((await request.delete(api(""), { headers })).status()).toBe(204);
  expect((await request.get(path)).status()).toBe(404);
});
