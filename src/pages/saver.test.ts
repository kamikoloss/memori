import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SaveRequest, SaveResponse } from "../types";
import { PageSaver } from "./saver";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const ok = (version: number): SaveResponse => ({ ok: true, version, updatedAt: 0 });

function setup(save: (body: SaveRequest) => Promise<SaveResponse>) {
  const calls: SaveRequest[] = [];
  const saver = new PageSaver({
    page: { id: "x", version: 1, text: "題" },
    save: (_id, body) => {
      calls.push(body);
      return save(body);
    },
    onStatus: () => {},
    onSaved: () => {},
  });
  return { saver, calls };
}

it("続けて入力した分は1回にまとめて保存する", async () => {
  const { saver, calls } = setup(async (b) => ok(b.baseVersion + 1));
  saver.change("題\na");
  await vi.advanceTimersByTimeAsync(500);
  saver.change("題\nab");
  await vi.advanceTimersByTimeAsync(1000);
  expect(calls).toEqual([{ text: "題\nab", baseVersion: 1 }]);
  expect(saver.status).toBe("saved");
});

it("保存中の入力は、終わってから新しい version で保存する", async () => {
  const resolvers: ((r: SaveResponse) => void)[] = [];
  const { saver, calls } = setup(() => new Promise((r) => resolvers.push(r)));
  saver.change("題\n1");
  const done = saver.flush();
  saver.change("題\n2");
  expect(calls).toHaveLength(1);
  resolvers[0]!(ok(2));
  await vi.advanceTimersByTimeAsync(0);
  resolvers[1]!(ok(3));
  await done;
  expect(calls.map((c) => c.baseVersion)).toEqual([1, 2]);
  expect(saver.dirty).toBe(false);
});

it("通信に失敗したら再試行する", async () => {
  let online = false;
  const { saver, calls } = setup(async (b) => {
    if (!online) throw new Error("offline");
    return ok(b.baseVersion + 1);
  });
  saver.change("題\na");
  await saver.flush();
  expect(saver.status).toBe("error");
  online = true;
  await vi.advanceTimersByTimeAsync(5000);
  expect(saver.status).toBe("saved");
  expect(calls).toHaveLength(2);
});

it("競合したら止まり、overwrite で相手の version の上に保存する", async () => {
  const { saver, calls } = setup(async (b) =>
    b.baseVersion === 7
      ? ok(8)
      : {
          ok: false,
          reason: "conflict",
          page: { id: "x", title: "題", text: "題\n他", version: 7, updatedAt: 0 },
        },
  );
  saver.change("題\na");
  await saver.flush();
  expect(saver.status).toBe("conflict");
  saver.change("題\nab");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(calls).toHaveLength(1);
  await saver.overwrite();
  expect(calls.at(-1)).toEqual({ text: "題\nab", baseVersion: 7 });
  expect(saver.status).toBe("saved");
});

it("タイトルが空なら送らない", async () => {
  const { saver, calls } = setup(async () => ok(2));
  saver.change("\n本文");
  await saver.flush();
  expect(saver.status).toBe("untitled");
  expect(calls).toHaveLength(0);
});
