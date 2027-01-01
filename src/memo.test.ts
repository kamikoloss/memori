import { expect, it } from "vitest";
import { fetchedTitle, formatMemo, memoDate, memoTime, sharedPage, shareText } from "./memo";
import { classifyLines, isLinkable, urlOf } from "./syntax";

const memo = (text: string) => formatMemo({ time: "06:40", text });

it("端末の日付と時刻を、桁をそろえて書く", () => {
  const date = new Date(2027, 0, 2, 6, 5);
  expect([memoDate(date), memoTime(date)]).toEqual(["2027-01-02", "06:05"]);
});

it("2行目からは字下げし、空行は省く", () => {
  expect(memo("牛乳\n")).toBe("06:40 牛乳");
  expect(memo("\n 買うもの\r\n牛乳\r\n\r\n 低脂肪\n")).toBe("06:40 買うもの\n 牛乳\n  低脂肪");
});

it("行の先頭で働く記法は、次の行から始める", () => {
  const code = memo("code:a.js\n a\n\n b");
  expect(code).toBe("06:40\n code:a.js\n  a\n \n  b");
  expect(memo("> 引用")).toBe("06:40\n > 引用");
  const table = `題\n${memo("table:表\n a\tb")}`;
  expect(classifyLines(table.split("\n")).map((l) => l.kind)).toEqual([
    "title",
    "text",
    "table-start",
    "table",
  ]);
});

it("共有された題名を1行目にして、同じ内容は重ねない", () => {
  const url = "https://example.com/";
  expect(shareText(null, url, null)).toBe(url);
  expect(shareText("記事", url, "")).toBe(`記事\n${url}`);
  expect(shareText("記事", `記事 ${url}`, url)).toBe(`記事\n${url}`);
  expect(shareText("記事", "記事", null)).toBe("記事");
  expect(shareText("記事", "記事の感想", url)).toBe(`記事\n記事の感想\n${url}`);
  expect(shareText(url, url, null)).toBe(url);
  expect(shareText("", " ", null)).toBe("");
});

it("共有された題名は、記法として働かず、リンクできる名前にする", () => {
  expect(shareText("[重要] お知らせ", "[本文]", null)).toBe("［重要］ お知らせ\n[本文]");
  expect(shareText("/r/a", null, null)).toBe("r/a");
  expect(shareText("- 項目", null, null)).toBe("項目");
});

it("1行目をタイトルにし、タイトルに使えない部分は本文に残す", () => {
  expect(sharedPage("記事\n\n 本文\n")).toEqual({ title: "記事", body: "\n 本文" });
  expect(sharedPage("記事 https://a.jp/b\n感想")).toEqual({
    title: "記事",
    body: "https://a.jp/b\n感想",
  });
  expect(sharedPage("見て https://a.jp/b すごい")).toEqual({
    title: "見て すごい",
    body: "見て https://a.jp/b すごい",
  });
  for (const [url, title] of [
    ["https://www.example.com/", "example.com"],
    ["https://example.com/%E8%A8%98%E4%BA%8B/?a=1#b", "example.com/記事/?a=1"],
    ["https://example.com/%E8[1]", "example.com/%E8［1］"],
  ] as const) {
    expect(sharedPage(url)).toEqual({ title, body: url });
    expect(isLinkable(title)).toBe(true);
  }
  const long = "あ".repeat(300);
  expect(sharedPage(long)).toEqual({ title: `${"あ".repeat(150)}…`, body: long });
});

it("URL だけの共有には、取ってきた題名を付ける", () => {
  const url = "https://a.jp/b";
  expect(fetchedTitle(`${url}\n感想`, "[速報] 記事")).toBe("［速報］ 記事");
  expect(fetchedTitle(url, "あ".repeat(300))).toBe(`${"あ".repeat(150)}…`);
  expect(fetchedTitle(url, null)).toBeNull();
  expect(fetchedTitle(url, url)).toBeNull();
  expect(fetchedTitle(`記事\n${url}`, "別の題名")).toBeNull();
});

it("本文の最初の URL を見つける", () => {
  expect(urlOf("題\ncode:a\n https://a.jp/1\n見て https://a.jp/2。\nhttps://a.jp/3")).toBe("https://a.jp/2");
  expect(urlOf("題\n[名前 https://a.jp/1]")).toBe("https://a.jp/1");
  expect(urlOf("題\n本文")).toBeNull();
});
