import { describe, expect, it } from "vitest";
import { excerptOf, imageOf, linkEdit, parseInline } from "./syntax";

const ID = "dQw4w9WgXcQ";

describe("YouTube の URL", () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?app=desktop&v=${ID}&t=10s`,
    `https://m.youtube.com/watch?v=${ID}#a`,
    `https://music.youtube.com/watch?v=${ID}&list=RD_x`,
    `https://youtu.be/${ID}?si=a-b_c`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
  ])("%s は動画", (url) => {
    const video = { type: "video", id: ID, href: url };
    expect(parseInline(`前 ${url} 後`)).toEqual([{ ...video, from: 2, to: 2 + url.length }]);
    expect(parseInline(`[${url}]`)).toEqual([{ ...video, from: 0, to: url.length + 2 }]);
  });

  it.each([
    "https://www.youtube.com/",
    "https://www.youtube.com/@name",
    "https://www.youtube.com/playlist?list=PL123456789012",
    `https://youtu.be/${ID}x`,
    "https://youtu.be/short",
    `https://example.com/watch?v=${ID}`,
    `https://youtube.com.example.com/watch?v=${ID}`,
    `[曲 https://youtu.be/${ID}]`,
    `[https://youtu.be/${ID} 曲]`,
  ])("%s は普通のリンク", (src) => {
    expect(parseInline(src)).toMatchObject([{ type: "url" }]);
  });

  it("すぐ後ろに続く日本語や括弧は含めない", () => {
    const url = `https://youtu.be/${ID}`;
    expect(parseInline(`(${url})`)).toMatchObject([{ type: "video", href: url, to: 1 + url.length }]);
    expect(parseInline(`${url}を見た`)).toMatchObject([{ type: "video", to: url.length }]);
  });

  it("一覧のカードに出し、抜粋には入れない", () => {
    const url = `https://youtu.be/${ID}`;
    const text = `題\n前 ${url} 後\n[https://example.com/a.png]`;
    expect(imageOf(text)).toBe(`https://i.ytimg.com/vi/${ID}/mqdefault.jpg`);
    expect(excerptOf(text)).toBe("前  後");
    expect(imageOf(`${url}\ncode:a\n ${url}`)).toBeNull();
  });

  it("選んで Ctrl+K を押すと [ ] で囲む", () => {
    const url = `https://youtu.be/${ID}`;
    expect(linkEdit(url, 0, url.length)?.insert).toBe(`[${url}]`);
  });
});
