import { expect, it } from "vitest";
import { normalizeProjectName, projectKey, projectNameError, sortProjects } from "./project";

it("日本語や英数字の名前を使える", () => {
  for (const name of ["日記", "サーバー", "work-2027", "a_b"]) expect(projectNameError(name)).toBeNull();
});

it("URL で困る名前は断る", () => {
  for (const name of ["", "a/b", "a b", "..", "a?", "50%", "API", "mcp", "p", "あ".repeat(41)]) {
    expect(projectNameError(name), name).not.toBeNull();
  }
});

it("表記の違いを無視して照合する", () => {
  expect(projectKey(" Ｗork ")).toBe("work");
  expect(normalizeProjectName("か\u3099")).toBe("が");
});

it("名前順に並べる", () => {
  const names = ["日記", "memo10", "Zoo", "買い物", "memo2", "アプリ", "apple", "Book"];
  expect(sortProjects(names.map((name) => ({ name }))).map((p) => p.name)).toEqual(
    ["apple", "Book", "memo2", "memo10", "Zoo", "アプリ", "日記", "買い物"],
  );
});
