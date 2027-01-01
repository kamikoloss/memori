import { expect, it } from "vitest";
import { MAX_INDEXED_LENGTH, toIndex, toMatch } from "./search";

it("2文字ずつに分け、言葉の終わりには1文字も入れる", () => {
  expect(toIndex("全文検索")).toBe("全文 文検 検索 索 ");
  expect(toIndex("a")).toBe("a ");
  expect(toIndex("")).toBe("");
});

it("空白と改行をまたいだ組は作らない", () => {
  expect(toIndex(" 牛乳\n\n\t卵 ")).toBe("牛乳 乳 卵 ");
});

it("大文字小文字と全角半角の違いを無視する", () => {
  expect(toIndex("ＡＢｃ　ｶﾞ")).toBe(toIndex("abc ガ"));
});

it("2つのコードでできた文字を割らない", () => {
  expect(toIndex("𠮷野😀")).toBe("𠮷野 野😀 😀 ");
});

it("長すぎる本文は途中まで入れる", () => {
  expect(toIndex("あ".repeat(MAX_INDEXED_LENGTH + 1))).toBe(toIndex("あ".repeat(MAX_INDEXED_LENGTH)));
  // 正規化で18文字に増える文字でも、D1 の上限の 2MB を超えない
  const longest = toIndex("\ufdfa".repeat(MAX_INDEXED_LENGTH));
  expect(new TextEncoder().encode(longest).length).toBeLessThan(2_000_000);
});

it("検索式は、続けて並ぶ語として探す", () => {
  expect(toMatch("u", "全文検索")).toBe('project_id : "u" AND {title body} : ("全文 文検 検索")');
});

it("1文字は前方一致で探す", () => {
  expect(toMatch("u", "索")).toBe('project_id : "u" AND {title body} : ("索"*)');
});

it("空白で区切った言葉は、すべて含むものに絞る", () => {
  expect(toMatch("u", "牛乳　卵 牛乳")).toBe(
    'project_id : "u" AND {title body} : ("牛乳" AND "卵"*)',
  );
});

it("検索式の記号は、ただの文字として扱う", () => {
  expect(toMatch("u", '"*')).toBe('project_id : "u" AND {title body} : ("""*")');
});

it("探せる文字が無ければ null", () => {
  expect(toMatch("u", " \u0000 ")).toBeNull();
});
