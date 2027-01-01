import { describe, expect, it } from "vitest";
import { classifyLines, excerptOf, extractLinks, parseInline, titleKey, titleOf } from "./syntax";

describe("parseInline", () => {
  it("ページリンクの位置とタイトルを返す", () => {
    expect(parseInline("前[設計 メモ]後")).toEqual([
      { type: "link", from: 1, to: 8, title: "設計 メモ" },
    ]);
  });

  it("装飾の組み合わせと入れ子のリンク", () => {
    const [node] = parseInline("[**/ 大事な[リンク]]");
    expect(node).toMatchObject({ type: "deco", bold: 2, italic: true, strike: false });
    expect(node).toMatchObject({ children: [{ type: "link", title: "リンク", from: 8, to: 13 }] });
  });

  it("[[太字]]", () => {
    expect(parseInline("[[太字]]")).toMatchObject([
      { type: "deco", bold: 1, innerFrom: 2, innerTo: 4, from: 0, to: 6 },
    ]);
  });

  it.each([
    ["[https://example.com 例]", "例"],
    ["[例 https://example.com]", "例"],
    ["[https://example.com]", "https://example.com"],
    ["https://example.com", "https://example.com"],
  ])("外部リンク %s", (src, label) => {
    const [node] = parseInline(src);
    if (node?.type !== "url") throw new Error("url ではない");
    expect(node.href).toBe("https://example.com");
    expect(src.slice(node.labelFrom, node.labelTo)).toBe(label);
  });

  it("http(s) 以外のスキームは外部リンクにしない", () => {
    expect(parseInline("[javascript:alert(1) x]")[0]?.type).toBe("link");
  });

  it("画像・タグ・インラインコード", () => {
    expect(parseInline("[https://example.com/a.png]")[0]?.type).toBe("image");
    expect(parseInline("#日本語 a#b")).toMatchObject([{ type: "tag", title: "日本語" }]);
    expect(parseInline("`[リンクではない]`")).toMatchObject([{ type: "code" }]);
  });

  it.each(["[", "[]", "[ ]", "[閉じない", "`", "#", "]"])("未完成の記法 %s はただの文字", (src) => {
    expect(parseInline(src)).toEqual([]);
  });
});

describe("classifyLines", () => {
  it("コードブロックはインデントが戻ると終わる", () => {
    const lines = ["題", " code:a.ts", "  x", "    y", " z", "> 引用"];
    expect(classifyLines(lines)).toEqual([
      { kind: "title", indent: 0 },
      { kind: "code-start", indent: 1 },
      { kind: "code", indent: 2 },
      { kind: "code", indent: 2 },
      { kind: "text", indent: 1 },
      { kind: "quote", indent: 0 },
    ]);
  });
});

it("extractLinks はコード内を無視し、重複を除く", () => {
  expect(
    extractLinks(["[題]", "[A] #B [* [C]]", "code:x", " [D]", "[A] `[E]`"]),
  ).toEqual(["A", "B", "C"]);
});

it("titleKey は表記の揺れを吸収する", () => {
  expect(titleKey(" Hello  World ")).toBe("hello_world");
  expect(titleKey("ＡＢＣ　設計")).toBe(titleKey("abc 設計"));
});

it("titleOf は1行目を返す", () => {
  expect(titleOf(" 題 \n本文")).toBe("題");
  expect(titleOf("")).toBe("");
});

it("excerptOf は記法を取り除く", () => {
  expect(excerptOf("題\n\n [* 太字と[リンク]] `x`\n[https://example.com 例] #タグ")).toBe(
    "太字とリンク x\n例 #タグ",
  );
});
