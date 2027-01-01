import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPreview, isFetchable, parsePreview, sniffImage } from "./preview.ts";

const SELF = new URL("https://memori.gloxi.workers.dev/api/x");
const PNG = new Uint8Array(2000);
PNG.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

it("外のサイトだけを読みに行く", () => {
  const ok = (url: string, self = SELF) => isFetchable(new URL(url), self);
  for (const url of ["https://example.com/a", "http://memori.example.com/", "https://letters2.gloxi.workers.dev/"]) {
    expect(ok(url), url).toBe(true);
  }
  for (const url of [
    "ftp://example.com/",
    "https://user:pass@example.com/",
    "https://example.com:8443/",
    "http://localhost/",
    "http://localhost./",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://[::1]/",
    "http://[::ffff:10.0.0.1]/",
    "http://router/",
    "http://a.internal/",
    "http://printer.local/",
    SELF.href,
    "https://abc-memori.gloxi.workers.dev/",
  ]) {
    expect(ok(url), url).toBe(false);
  }
  const local = new URL("http://localhost:4173/");
  expect(ok("http://localhost:5000/", local)).toBe(true);
  expect(ok("http://localhost:4173/", local)).toBe(false);
  expect(ok("http://127.0.0.1:5000/", local)).toBe(false);
});

describe("HTML から取り出す", () => {
  const parse = (html: string) => {
    const { title, images } = parsePreview(html, new URL("https://example.com/a/b"));
    return { title, images: images.map((i) => i.url) };
  };
  it("代表画像を、本文の画像より先にする", () => {
    expect(
      parse(`<title>サイト名</title><meta content='/og.png?a=1&amp;b=2' property="og:image">
        <meta property="og:title" content="A &gt; B &#x1F600;&#39;"><img src="c.jpg">`),
    ).toEqual({
      title: "A > B 😀'",
      images: ["https://example.com/og.png?a=1&b=2", "https://example.com/a/c.jpg"],
    });
  });
  it("代表画像が無ければ、記事の中の小さくない画像にする", () => {
    expect(
      parse(`<title>
        題
        名</title><!-- <img src="x.png"> --><script>'<img src="y.png">'</script>
        <img src="logo.png"><article><img src="i.png" width=16><img src="z.svg">
        <img src="data:image/gif;base64,AA" data-src="//cdn.example.com/1.jpg" width="100%"></article>`),
    ).toEqual({ title: "題 名", images: ["https://cdn.example.com/1.jpg"] });
  });
  it("何も無くてもよい", () => {
    expect(parse("<p>本文")).toEqual({ title: null, images: [] });
  });
});

it("画像の種類を中身で見分ける", () => {
  const sniff = (head: string) => sniffImage(Uint8Array.from(head, (c) => c.charCodeAt(0)));
  expect(sniffImage(PNG)).toBe("image/png");
  expect(sniff("\xff\xd8\xff\xe0")).toBe("image/jpeg");
  expect(sniff("GIF89a")).toBe("image/gif");
  expect(sniff("RIFF\0\0\0\0WEBPVP8 ")).toBe("image/webp");
  expect(sniff("\0\0\0\x20ftypmif1\0\0\0\0mif1avif")).toBe("image/avif");
  expect(sniff("<svg xmlns=")).toBeNull();
});

describe("取りに行く", () => {
  afterEach(() => vi.unstubAllGlobals());
  const site = (pages: Record<string, () => Response>) => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return pages[url]?.() ?? new Response(null, { status: 404 });
    });
    return fetched;
  };
  const html = (body: string) => () => new Response(body, { headers: { "Content-Type": "text/html" } });
  const redirect = (Location: string) => () => new Response(null, { status: 302, headers: { Location } });

  it("使えない代表画像は飛ばして、次の画像にする", async () => {
    site({
      "https://a.jp/": html(`<title>題</title><meta property="og:image" content="/og"><img src="/1"><img src="/2">`),
      "https://a.jp/og": () => new Response("<svg/>", { headers: { "Content-Type": "image/png" } }),
      "https://a.jp/1": () => new Response(PNG.slice(0, 60)),
      "https://a.jp/2": () => new Response(PNG),
    });
    const { title, image } = await fetchPreview("https://a.jp/", SELF);
    expect([title, image?.type, image?.body.byteLength]).toEqual(["題", "image/png", 2000]);
  });
  it("転送先と画像の URL も確かめる", async () => {
    const fetched = site({
      "https://a.jp/": redirect("https://b.jp/"),
      "https://b.jp/": html(`<title>題</title><meta property="og:image" content="http://169.254.169.254/x">`),
      "https://c.jp/": redirect("http://127.0.0.1/"),
      "https://d.jp/": redirect("/"),
    });
    expect(await fetchPreview("https://a.jp/", SELF)).toEqual({ title: "題", image: null });
    expect(await fetchPreview("https://c.jp/", SELF)).toEqual({ title: null, image: null });
    expect(fetched).toEqual(["https://a.jp/", "https://b.jp/", "https://c.jp/"]);
    expect(await fetchPreview("https://d.jp/", SELF)).toEqual({ title: null, image: null });
    expect(fetched).toHaveLength(9);
  });
  it("大きすぎる画像はやめ、長い HTML は先頭だけを読む", async () => {
    let sent = 0;
    const endless = (first: Uint8Array) => () =>
      new Response(
        new ReadableStream({
          pull(c) {
            c.enqueue(sent++ ? new Uint8Array(1024 * 1024) : first);
          },
        }),
        { headers: { "Content-Type": "text/html" } },
      );
    site({
      "https://a.jp/": endless(new TextEncoder().encode(`<title>題</title><img src="/big">`)),
      "https://a.jp/big": endless(PNG),
    });
    const result = fetchPreview("https://a.jp/", SELF);
    expect(await result).toEqual({ title: "題", image: null });
    expect(sent).toBeLessThan(30);
  });
});
