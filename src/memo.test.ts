import { expect, it } from "vitest";
import { formatMemo, memoDate, memoTime, sharedText } from "./memo";
import { classifyLines } from "./syntax";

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

it("共有された題名と URL をまとめ、同じ内容は重ねない", () => {
  expect(sharedText([null, "https://example.com/", null])).toBe("https://example.com/");
  expect(sharedText(["記事", "https://example.com/", ""])).toBe("記事\nhttps://example.com/");
  expect(sharedText(["記事", "記事 https://example.com/", "https://example.com/"])).toBe(
    "記事 https://example.com/",
  );
});
