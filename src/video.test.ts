import { describe, expect, it } from "vitest";
import { bracketVideos, excerptOf, imageOf, linkEdit, parseInline } from "./syntax";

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
  ])("[%s] は動画で、そのままなら普通のリンク", (url) => {
    const video = { type: "video", id: ID, href: url };
    expect(parseInline(`前[${url}]後`)).toEqual([{ ...video, from: 1, to: url.length + 3 }]);
    expect(parseInline(`前 ${url} 後`)).toMatchObject([{ type: "url", href: url }]);
  });

  it.each([
    "[https://www.youtube.com/]",
    "[https://www.youtube.com/@name]",
    "[https://www.youtube.com/playlist?list=PL123456789012]",
    `[https://youtu.be/${ID}x]`,
    "[https://youtu.be/short]",
    `[https://example.com/watch?v=${ID}]`,
    `[https://youtube.com.example.com/watch?v=${ID}]`,
    `[曲 https://youtu.be/${ID}]`,
    `[https://youtu.be/${ID} 曲]`,
  ])("%s は普通のリンク", (src) => {
    expect(parseInline(src)).toMatchObject([{ type: "url" }]);
  });

  it("bracketVideos は、そのまま書いた動画の URL だけを囲む", () => {
    const url = `https://youtu.be/${ID}`;
    expect(bracketVideos(`題 ${url}\n${url}を見た [* ${url}] (${url})`)).toBe(
      `題 ${url}\n[${url}]を見た [* [${url}]] ([${url}])`,
    );
    const same = `題\n[${url}] [名前 ${url}] \`${url}\` https://example.com/\ncode:a\n ${url}`;
    expect(bracketVideos(same)).toBe(same);
  });

  it("一覧のカードに出し、抜粋には入れない", () => {
    const url = `https://youtu.be/${ID}`;
    const text = `題\n前 [${url}] 後\n[https://example.com/a.png]`;
    expect(imageOf(text)).toBe(`https://i.ytimg.com/vi/${ID}/mqdefault.jpg`);
    expect(excerptOf(text)).toBe("前  後");
    expect(imageOf(`[${url}]\n${url}\ncode:a\n [${url}]`)).toBeNull();
    expect(excerptOf(`題\n${url}`)).toBe(url);
  });

  it("選んで Ctrl+K を押すと [ ] で囲む", () => {
    const url = `https://youtu.be/${ID}`;
    expect(linkEdit(url, 0, url.length)?.insert).toBe(`[${url}]`);
  });
});
