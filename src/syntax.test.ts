import { describe, expect, it } from "vitest";
import {
  cellsOf,
  classifyLines,
  excerptOf,
  extractLinks,
  imageOf,
  isLinkable,
  linkEdit,
  parseInline,
  isLinkableFrom,
  rewriteLinks,
  titleKey,
  titleOf,
} from "./syntax";

/** 同じプロジェクトへのリンクだけを書き換える */
const renameLinks = (text: string, from: ReadonlySet<string>, to: string, keepTitle = false) =>
  rewriteLinks(
    text,
    (link) => (link.type === "link" && from.has(titleKey(link.title)) ? to : null),
    keepTitle,
  );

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

  it("画像・インラインコード", () => {
    expect(parseInline("[https://example.com/a.png]")[0]?.type).toBe("image");
    expect(parseInline("`[リンクではない]`")).toMatchObject([{ type: "code" }]);
  });

  it.each(["[", "[]", "[ ]", "[閉じない", "`", "]", "#タグ"])("記法ではない %s はただの文字", (src) => {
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

describe("表", () => {
  const TABLE = " table:在庫\n  [品名]\t数\n  \t[a\n  b]\t3\n 後";

  it("字下げした行が続くところまでが表。下に行がなければただの文字", () => {
    expect(classifyLines(`題\n${TABLE}`.split("\n"))).toEqual([
      { kind: "title", indent: 0 },
      { kind: "table-start", indent: 1 },
      { kind: "table", indent: 2 },
      { kind: "table", indent: 2 },
      { kind: "table", indent: 2 },
      { kind: "text", indent: 1 },
    ]);
    expect(classifyLines(["題", "table:", "後"])[1]!.kind).toBe("text");
    expect(classifyLines(["table:", " a"])[0]!.kind).toBe("title");
  });

  it("セルはタブで分かれ、空のセルも残る", () => {
    const cells = (line: string) =>
      cellsOf(line, { kind: "table", indent: 1 }).map(({ from, to }) => line.slice(from, to));
    expect(cells(" a\tb c\t")).toEqual(["a", "b c", ""]);
    expect(cells(" \tb")).toEqual(["", "b"]);
    expect(cells("\ta\tb")).toEqual(["a", "b"]);
  });

  it("リンクはセルの中だけで働き、書き換えられる", () => {
    const text = "題\ntable:[旧]\n [旧]\t[旧\t旧]\t[* [旧]]";
    expect(extractLinks(text.split("\n"))).toEqual(["旧"]);
    expect(renameLinks(text, new Set(["旧"]), "新")).toBe(
      "題\ntable:[旧]\n [新]\t[旧\t旧]\t[* [新]]",
    );
    expect(renameLinks("題\ntable:\n [旧]", new Set(["旧"]), "a\tb")).toBe("題\ntable:\n [旧]");
  });

  it("抜粋には名前とセルの文字だけを出し、画像も見つける", () => {
    expect(excerptOf(`題\n${TABLE}`)).toBe("在庫\n品名  数\n[a\nb]  3\n後");
    expect(excerptOf("題\ntable:\n \t\n a\t\tb")).toBe("a  b");
    expect(imageOf("題\ntable:\n a\t[https://example.com/a.png]")).toBe("https://example.com/a.png");
  });
});

it("extractLinks はコード内を無視し、重複を除く", () => {
  expect(
    extractLinks(["[題]の[* [X]] `[Y]`", "[A] #X [B] [* [C]]", "code:x", " [D]", "[A] `[E]`"]),
  ).toEqual(["題", "A", "B", "C"]);
});

it("titleKey は表記の揺れを吸収する", () => {
  expect(titleKey(" Hello  World ")).toBe("hello_world");
  expect(titleKey("ＡＢＣ　設計")).toBe(titleKey("abc 設計"));
});

it("titleOf は1行目を返す", () => {
  expect(titleOf(" 題 \n本文")).toBe("題");
  expect(titleOf("")).toBe("");
});

it.each([
  ["[memori] の設計", "memori の設計"],
  ["[ memori ]", "memori"],
  ["[a][b]", "ab"],
  ["[* 太字] `[x]` [例 https://example.com] [] [閉じない", "[* 太字] `[x]` [例 https://example.com] [] [閉じない"],
])("titleOf(%s) は、リンクの [ ] だけを除く", (line, expected) => {
  expect(titleOf(`${line}\n[本文]`)).toBe(expected);
});

it("excerptOf は記法を取り除く", () => {
  expect(excerptOf("題\n\n [* 太字と[リンク]] `x`\n[https://example.com 例] #タグ")).toBe(
    "太字とリンク x\n例 #タグ",
  );
});

describe("renameLinks", () => {
  const rename = (body: string, to = "新", from = "旧 名") =>
    renameLinks(`題\n${body}`, new Set([titleKey(from)]), to).slice(2);

  it("リンクだけを書き換え、同じ文字列やコードは変えない", () => {
    expect(rename("旧 名 #旧 [旧 名] [旧 名2] `[旧 名]`\n> [* 太字 [旧 名]]")).toBe(
      "旧 名 #旧 [新] [旧 名2] `[旧 名]`\n> [* 太字 [新]]",
    );
    expect(rename("code:x\n [旧 名]\n[旧 名]")).toBe("code:x\n [旧 名]\n[新]");
  });

  it("1行目のリンクも書き換え、keepTitle なら残す", () => {
    const text = "[旧] の設計\n[旧]";
    expect(renameLinks(text, new Set(["旧"]), "新")).toBe("[新] の設計\n[新]");
    expect(renameLinks(text, new Set(["旧"]), "新", true)).toBe("[旧] の設計\n[新]");
  });

  it("表記が違っても同じページへのリンクなら書き換える", () => {
    expect(rename("[ＡＢＣ　x] [ abc X ]", "新", "abc x")).toBe("[新] [新]");
  });

  it("外部リンクのラベルは変えない", () => {
    expect(rename("[旧 https://example.com]", "新", "旧")).toBe("[旧 https://example.com]");
  });

  it("$ を含むタイトルもそのまま入る", () => {
    expect(rename("[旧 名]", "$& $1")).toBe("[$& $1]");
  });

  it("記法が崩れるなら変えない", () => {
    expect(rename("a` [旧 名]", "b`c")).toBe("a` [旧 名]");
    expect(rename("[旧 名]", "b`c")).toBe("[b`c]");
  });
});

it.each([
  ["設計 メモ", true],
  ["a`b", true],
  ["案 [仮]", false],
  ["a]", false],
  ["* 重要", false],
  ["https://example.com", false],
])("isLinkable(%s) は %s", (title, expected) => {
  expect(isLinkable(title)).toBe(expected);
});

describe("linkEdit", () => {
  /** 《 》 が選択範囲、| がカーソル */
  const apply = (marked: string) => {
    const bar = marked.indexOf("|");
    const from = bar >= 0 ? bar : marked.indexOf("《");
    const to = bar >= 0 ? bar : marked.indexOf("》") - 1;
    const line = marked.replace(/[|《》]/g, "");
    const edit = linkEdit(line, from, to);
    if (!edit) return null;
    const text = line.slice(0, edit.from) + edit.insert + line.slice(edit.to);
    return `${text.slice(0, edit.cursor)}|${text.slice(edit.cursor)}`;
  };

  it.each([
    ["前《買い物》後", "前[買い物]|後"],
    ["前《 買い物 》後", "前 [買い物]| 後"],
    ["[* 《太字》]", "[* [太字]|]"],
    ["《例 https://example.com》", "[例 https://example.com]|"],
    ["前|後", "前[|]後"],
    ["|  項目", "  [|]項目"],
    ["前[|]後", "前|後"],
    ["前[買|い物]後", "前[買い物]|後"],
    ["[買い物|]", "[買い物]|"],
  ])("%s → %s", (before, after) => expect(apply(before)).toBe(after));

  it.each(["[買《い》物]", "[《買い物》]", "《[買い物]》", "前[買《い物]後》", "`a|b`", "a《  》b"])(
    "%s は変えない",
    (before) => expect(apply(before)).toBeNull(),
  );
});

describe("別のプロジェクトへのリンク", () => {
  const link = (src: string) => {
    const [node] = parseInline(src);
    return node?.type === "project-link" ? [node.project, node.title] : node?.type;
  };

  it.each<[string, unknown]>([
    ["[/仕事/会議 メモ]", ["仕事", "会議 メモ"]],
    ["[/仕事/a/b]", ["仕事", "a/b"]],
    ["[/仕事]", ["仕事", null]],
    ["[/仕事/]", ["仕事", null]],
    ["[/ 斜体]", "deco"],
    ["[/_ 斜体]", "deco"],
    ["[/- 仕事/メモ]", "deco"],
    // プロジェクト名にならないものは、これまでどおり同じプロジェクトのページ
    ["[/a b/c]", "link"],
    ["[/a.b]", "link"],
    ["[/api/x]", "link"],
    ["[//a]", "link"],
    ["[/]", "link"],
    ["[a/b]", "link"],
    ["[/仕事/x https://example.com]", "url"],
    ["[/api/images/0123/a.png]", "link"],
  ])("%s", (src, expected) => expect(link(src)).toEqual(expected));

  it("同じプロジェクトへのリンクには数えない", () => {
    expect(extractLinks(["題", "[a] [/仕事/b] [* [/仕事]]"])).toEqual(["a"]);
    expect(isLinkable("/仕事/b")).toBe(false);
    expect(isLinkableFrom("仕事", "/仕事/b")).toBe(true);
    expect(isLinkableFrom("仕事", "a]")).toBe(false);
  });

  it("タイトルと抜粋では、ページ名だけにする", () => {
    expect(titleOf("[/仕事/会議] の続き")).toBe("会議 の続き");
    expect(titleOf("[/仕事] の予定")).toBe("仕事 の予定");
    expect(excerptOf("題\n[/仕事/会議] へ")).toBe("会議 へ");
  });

  it("書き換える。記法が崩れるなら変えない", () => {
    const to = (name: string) => (text: string) =>
      rewriteLinks(text, (l) => (l.type === "project-link" ? `/${name}/${l.title}` : null));
    expect(to("新")("題\n[a] [/旧/a] `[/旧/a]`\ntable:\n x\t[/旧/b]")).toBe(
      "題\n[a] [/新/a] `[/旧/a]`\ntable:\n x\t[/新/b]",
    );
    expect(to("_")("題\n[/旧/- a]")).toBe("題\n[/旧/- a]");
  });

  it("選んだ文字を囲める", () => {
    expect(linkEdit("/仕事/会議", 0, 6)?.insert).toBe("[/仕事/会議]");
  });
});
