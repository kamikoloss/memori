import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DurableObjectStorage, R2Bucket } from "void/cloudflare";
import { imagePath } from "../src/image.ts";
import { docFrom, setText } from "../src/ytext.ts";
import { pack } from "../src/live.ts";
import * as Y from "yjs";
import { deletePage, getPage, savePage } from "./pages.ts";
import { PageRoom, type Peer } from "./room.ts";
import { roomStore } from "./store.ts";
import { createDb } from "./testDb.ts";
import { sweepUnusedFiles, withDeletesAt } from "./unused.ts";

const DAY = 24 * 60 * 60 * 1000;
/** ある日の UTC 0時 */
const T0 = 20_000 * DAY;
const PROJECT = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

let db: D1Database;
let keys: Set<string>;
let bucket: R2Bucket;

beforeEach(() => {
  const created = createDb();
  db = created.db;
  const project = created.sqlite.prepare(
    "INSERT INTO projects (id, name, name_key, user_id, created_at) VALUES (?1, ?1, ?1, 'me', 0)",
  );
  for (const id of [PROJECT, OTHER]) project.run(id);
  keys = new Set();
  bucket = {
    // 2件ずつに分けて返す
    list: async ({ cursor = "0" }: { cursor?: string } = {}) => {
      const all = [...keys].sort();
      const end = Number(cursor) + 2;
      const objects = all.slice(Number(cursor), end).map((key) => ({ key }));
      return end < all.length ? { objects, truncated: true, cursor: String(end) } : { objects, truncated: false };
    },
    delete: async (list: string[]) => list.forEach((key) => keys.delete(key)),
  } as unknown as R2Bucket;
});
afterEach(() => void vi.useRealTimers());

let n = 0;
function addFile(projectId = PROJECT): string {
  const file = `${(++n).toString(16).padStart(32, "0")}.png`;
  keys.add(`${projectId}/${file}`);
  return imagePath(projectId, file);
}
const exists = (path: string) => keys.has(path.slice("/api/images/".length));
const sweep = (day: number, wait = async () => {}) => sweepUnusedFiles(db, bucket, T0 + day * DAY, wait);

async function save(id: string, text: string, projectId = PROJECT) {
  const baseVersion = (await getPage(db, projectId, id))?.version ?? 0;
  const result = await savePage(db, projectId, id, { text, baseVersion }, async () => {});
  expect(result.ok).toBe(true);
}

it("使われていないものだけを、見つけた次の日に消す", async () => {
  const [used, unused] = [addFile(), addFile()];
  await save("a", `題\n[${used}]`);
  expect(await sweep(0)).toEqual([]);
  // 同じ回が二度届いても、早まらない
  expect(await sweep(0)).toEqual([]);
  expect(await sweep(1)).toHaveLength(1);
  expect([exists(used), exists(unused)]).toEqual([true, false]);
  expect(await sweep(2)).toEqual([]);
});

it("画像として表示されない書き方でも、別のプロジェクトのページでも、使っているとみなす", async () => {
  const paths = Array.from({ length: 8 }, () => addFile());
  const [link, full, code, table, text, title, query, other] = paths;
  await save("a", `題\n[名前 https://memori.example${link}]\nhttps://memori.example${full}\ncode:x\n ${code}`);
  await save("b", `表\ntable:x\n あ\t[${table}]\n文字の途中${text}です\n\`${query}?x=1\``);
  await save("c", `${title}`);
  await save("d", `題\n[${other}]`, OTHER);
  for (const day of [0, 1, 2]) await sweep(day);
  expect(paths.every(exists)).toBe(true);
});

it("確認と確認の間に一度でも使われたら、数え直す", async () => {
  const path = addFile();
  await sweep(0);
  await save("a", `題\n[${path}]`);
  await save("a", "題\n");
  expect(await sweep(1)).toEqual([]);
  expect(exists(path)).toBe(true);
  expect(await sweep(2)).toHaveLength(1);
});

it("消す直前に使われたら、消さない", async () => {
  const [path, flicker] = [addFile(), addFile()];
  await sweep(0);
  const deleted = await sweep(1, async () => {
    await save("a", `題\n[${path}]`);
    await save("b", `別\n[${flicker}]`);
    await save("b", "別\n");
  });
  expect(deleted).toEqual([]);
  expect([exists(path), exists(flicker)]).toEqual([true, true]);
});

it("途中で失敗したら、何も消さない", async () => {
  const path = addFile();
  await sweep(0);
  const { prepare } = db;
  for (const broken of ["FROM pages", "FROM unused_files", "draft_files"]) {
    db.prepare = (sql) => {
      if (sql.includes(broken)) throw new Error("DB に届かない");
      return prepare(sql);
    };
    await expect(sweep(1)).rejects.toThrow();
    expect(exists(path)).toBe(true);
  }
  db.prepare = prepare;
  // 直す前に何日か空いても、次の確認で消える
  expect(await sweep(3)).toHaveLength(1);
});

it("知らない形のファイルには触らない", async () => {
  keys.add("memo.txt").add(`${PROJECT}/a.pdf`).add("x/y/z.png");
  for (const day of [0, 1, 2]) expect(await sweep(day)).toEqual([]);
  expect(keys.size).toBe(3);
});

it("消える時刻は、実際に消える回と合う", async () => {
  const [used, unused] = [addFile(), addFile()];
  await save("a", `題\n[${used}]`);
  const at = async (now: number) => {
    const images = [used, unused].map((path) => ({ path, size: 1, uploadedAt: 0 }));
    return (await withDeletesAt(db, images, now)).map((i) => i.deletesAt);
  };
  expect(await at(T0 - 1)).toEqual([null, T0 + DAY]);
  await sweep(0);
  expect(await at(T0 + 1)).toEqual([null, T0 + DAY]);
  // 1回抜けたら、その次の回
  expect(await at(T0 + DAY + 1)).toEqual([null, T0 + 2 * DAY]);
});

/** 本物の保存先をつないだ部屋。1つの画面が開いている */
async function openRoom(id: string, storage = new Map<string, unknown>()) {
  const fake = {
    get: async (key: string | string[]) =>
      Array.isArray(key) ? new Map(key.map((k) => [k, storage.get(k)])) : storage.get(key),
    put: async (key: string | object, value?: unknown) => {
      for (const [k, v] of typeof key === "string" ? [[key, value]] : Object.entries(key)) {
        storage.set(k as string, v);
      }
    },
    deleteAll: async () => storage.clear(),
  } as unknown as DurableObjectStorage;
  const peer: Peer = {
    id: "peer",
    state: { projectId: PROJECT, titleEditing: false },
    send: async () => {},
    close: () => {},
    setState: () => {},
  };
  const room = (await PageRoom.open(
    {
      store: roomStore(fake, db, id),
      find: () => getPage(db, PROJECT, id),
      save: (body) => savePage(db, PROJECT, id, body, async () => {}),
      peers: () => [peer],
    },
    true,
  ))!;
  const doc = docFrom();
  return {
    storage,
    edit: async (text: string) => {
      setText(doc, text);
      await room.receive(peer, pack(1, Y.encodeStateAsUpdate(doc)) as never);
      await vi.advanceTimersByTimeAsync(2000);
    },
    leave: () => room.leave(peer),
    /** メモリから消える */
    evict: () => room["close"](),
  };
}
const drafts = async () =>
  (await db.prepare("SELECT page_id FROM draft_files").all()).results.length;

it("タイトルが空や重複でまだ保存できない本文が使っていれば、保存か破棄されるまで消さない", async () => {
  vi.useFakeTimers();
  const path = addFile();
  await save("a", "重複");
  await sweep(0);

  const room = await openRoom("new");
  await room.edit(`\n[${path}]`);
  expect(await sweep(1)).toEqual([]);
  await room.edit(`重複\n[${path}]`);
  await sweep(2);
  expect(await sweep(3)).toEqual([]);
  await room.edit(`別\n[${path}]`);
  expect(await drafts()).toBe(0);
  expect((await getPage(db, PROJECT, "new"))?.text).toBe(`別\n[${path}]`);
  await sweep(4);
  expect(await sweep(5)).toEqual([]);

  await deletePage(db, PROJECT, "new");
  await sweep(6);
  expect(await sweep(7)).toHaveLength(1);
});

it("保存できないまま全員が離れたら、使っていないものに戻す。部屋がメモリから消えたあとでも", async () => {
  vi.useFakeTimers();
  const path = addFile();
  const first = await openRoom("new");
  await first.edit(`\n[${path}]`);
  first.evict();
  expect(await drafts()).toBe(1);
  await (await openRoom("new", first.storage)).leave();
  expect(await drafts()).toBe(0);
  await sweep(0);
  expect(await sweep(1)).toHaveLength(1);
});
