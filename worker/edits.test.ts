import { expect, test } from "vitest";
import { applyEdits } from "./edits.ts";

test("上から順に置き換える", () => {
  const edits = [
    { from: "い", to: "$& う" },
    { from: "う", to: "え" },
  ];
  expect(applyEdits("あ\nい", edits)).toEqual({ ok: true, text: "あ\n$& え" });
});

test.each([
  ["無い", "か"],
  ["2か所ある", "い"],
  ["重なって2か所ある", "うう"],
])("置き換える場所が%sときは断る", (_, from) => {
  expect(applyEdits("あいいううう", [{ from: "あ", to: "" }, { from, to: "x" }]).ok).toBe(false);
});
