import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { insertion } from "./editor/images";
import { imageError, imagePath, imageTypeOf, newImageFile, withoutImages } from "./image";
import { excerptOf, extractLinks, imageOf, parseInline } from "./syntax";

const path = imagePath(crypto.randomUUID(), newImageFile("image/jpeg"));

describe("アップロードした画像の記法", () => {
  it("画像として扱い、リンク、抜粋、検索には入れない", () => {
    expect(parseInline(`[${path}]`)).toMatchObject([{ type: "image", src: path }]);
    const text = `題\n前[${path}]後`;
    expect(extractLinks(text.split("\n"))).toEqual([]);
    expect(excerptOf(text)).toBe("前後");
    expect(withoutImages(text)).toBe("題\n前 後");
  });
  it("形が違うものは画像にしない", () => {
    for (const s of [`${path}x`, "/api/images/a/b.png", path.replace(".jpg", ".svg")]) {
      expect(parseInline(`[${s}]`)[0]?.type).toBe("link");
    }
    expect(imageTypeOf("../a.png")).toBeNull();
  });
  it("種類と大きさを確かめる", () => {
    expect(imageError("image/png", 1)).toBeNull();
    expect(imageError("image/svg+xml", 1)).toContain("PNG");
    expect(imageError("image/png", 0)).toContain("空");
    expect(imageError("image/png", 21 * 1024 * 1024)).toContain("20MB");
  });
});

it("一覧には、本文の最初の画像を出す", () => {
  const url = "https://example.com/a.png?x=1";
  expect(imageOf(`題\n[リンク]\n> [* 太字 [${url}]] [${path}]`)).toBe(url);
  expect(imageOf(`題\ncode:a\n [${url}]\n\`[${url}]\`\n前[${path}]`)).toBe(path);
  expect(imageOf(`[${url}]\n${url}\n[${url} 説明]`)).toBeNull();
});

describe("画像を入れる位置", () => {
  const insert = (doc: string, pos: number, { paths = ["/x"], ownLine = false, head = pos } = {}) => {
    const state = EditorState.create({ doc, selection: { anchor: head } });
    const { changes, caret } = insertion(state, { pos, ownLine }, paths, true);
    return [state.update({ changes }).state.doc.toString(), caret];
  };
  it("行末なら改行して続きを書けるようにし、インデントも引き継ぐ", () => {
    expect(insert("題\n a", 4, { paths: ["/x", "/y"] })).toEqual(["題\n a[/x]\n [/y]\n ", 16]);
  });
  it("行の途中ならその場に入れる", () => {
    expect(insert("題\nab", 3)).toEqual(["題\na[/x]b", 7]);
  });
  it("タイトルには入れず、次の行に入れる", () => {
    expect(insert("題名\n次", 1)).toEqual(["題名\n[/x]\n次", undefined]);
  });
  it("カーソルが別の場所に移っていたら動かさない", () => {
    expect(insert("題\nab", 4, { head: 0 })).toEqual(["題\nab[/x]", undefined]);
  });
  it("末尾に足すときは新しい行に入れる", () => {
    expect(insert("題\nab", 4, { ownLine: true, head: 0 })).toEqual(["題\nab\n[/x]", undefined]);
  });
});
