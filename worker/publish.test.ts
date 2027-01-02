import { beforeEach, expect, it } from "vitest";
import type { R2Bucket } from "void/cloudflare";
import { imagePath } from "../src/image.ts";
import type { PublishMode } from "../src/public.ts";
import { deletePage, getPage, savePage } from "./pages.ts";
import { getPagePublish, getProjectPublish, publish, setPageSelected, setProjectPublish } from "./publish.ts";
import { createDb } from "./testDb.ts";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const THEIRS = "00000000-0000-4000-8000-000000000003";
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
);

function createBucket() {
  const objects = new Map<string, string | Uint8Array>();
  const puts: string[] = [];
  const bucket = {
    list: async () => ({ objects: [...objects.keys()].map((key) => ({ key })), truncated: false }),
    get: async (key: string) => {
      const body = objects.get(key) as Uint8Array | undefined;
      return body ? { size: body.length, arrayBuffer: async () => body.slice().buffer } : null;
    },
    put: async (key: string, body: string | Uint8Array) => {
      puts.push(key);
      objects.set(key, body);
    },
    delete: async (keys: string[]) => keys.forEach((key) => objects.delete(key)),
  };
  return { objects, puts, bucket: bucket as unknown as R2Bucket };
}

let db: D1Database;
let sqlite: ReturnType<typeof createDb>["sqlite"];
let files: ReturnType<typeof createBucket>;
let site: ReturnType<typeof createBucket>;

beforeEach(() => {
  ({ db, sqlite } = createDb());
  const user = sqlite.prepare("INSERT INTO users (id, email, role, created_at) VALUES (?1, ?1, 'member', 0)");
  for (const id of ["me", "other"]) user.run(id);
  const project = sqlite.prepare(
    "INSERT INTO projects (id, name, name_key, user_id, created_at) VALUES (?1, ?2, ?2, ?3, 0)",
  );
  project.run(A, "a", "me");
  project.run(B, "b", "me");
  project.run(THEIRS, "theirs", "other");
  files = createBucket();
  site = createBucket();
});

const env = () => ({ DB: db, FILES: files.bucket, PUBLIC: site.bucket });
async function sync() {
  for (let i = 0; i < 50; i++) if ((await publish(env(), async () => {})) === "done") return;
  throw new Error("終わらない");
}
async function save(id: string, text: string, projectId = A) {
  const baseVersion = (await getPage(db, projectId, id))?.version ?? 0;
  expect((await savePage(db, projectId, id, { text, baseVersion }, async () => {})).ok).toBe(true);
}
const mode = (value: PublishMode, projectId = A) => setProjectPublish(db, projectId, value);
const html = (key: string) => site.objects.get(key) as string;
const pages = () => [...site.objects.keys()].filter((key) => !key.startsWith("assets/")).sort();
const images = () => [...site.objects.keys()].filter((key) => /^assets\/.*png$/.test(key));
const everything = () => [...site.objects].map(([key, body]) => `${key}\n${typeof body === "string" ? body : ""}`).join("\n");
let n = 0;
function addFile(projectId = A, body = PNG) {
  const file = `${(++n).toString(16).padStart(32, "0")}.png`;
  files.objects.set(`${projectId}/${file}`, body);
  return { file, path: imagePath(projectId, file) };
}

it("何も選ばなければ、1つも公開しない", async () => {
  await save("1", "題\n本文");
  await setPageSelected(db, A, "1", true); // 選んであっても、非公開のプロジェクトなら出さない
  await sync();
  expect(site.objects.size).toBe(0);
  expect(await getProjectPublish(db, A)).toEqual({ mode: "private", pages: 0, url: null, live: false });
});

it("選択公開では、選んだページだけを出し、非公開のページのことはどこにも出さない", async () => {
  const secret = addFile();
  const shown = addFile();
  await save("open", `表\n[${shown.path}]\n[秘密の題]と[まだ無い]と[公開2]\n[/b/隠れた題] [/b]`);
  await save("open2", "公開2\n[共通]");
  await save("open3", "公開3\n[共通]");
  await save("nonpublic", `秘密の題\n秘密の本文 [表] [共通]\n[${secret.path}]`);
  await save("nonpublic2", "隠れた題\n別の秘密 [/a/表]", B);
  await mode("selected");
  for (const id of ["open", "open2", "open3"]) await setPageSelected(db, A, id, true);
  await sync();

  expect(pages()).toEqual(["a", "a/公開2", "a/公開3", "a/表"]);
  expect(images()).toEqual([`assets/${shown.file}`]);
  const all = everything();
  for (const word of ["秘密の本文", "別の秘密", secret.file, "nonpublic", A, B]) expect(all).not.toContain(word);
  // 自分で本文に書いた名前だけが、リンクではない文字として残る
  expect(html("a/表")).toContain(">秘密の題とまだ無いと<a");
  expect(html("a/表")).toContain(">隠れた題 b</div>");
  expect(all.match(/秘密の題/g)).toHaveLength(all.match(/秘密の題とまだ無い/g)!.length);
  expect(html("a")).not.toContain("秘密の本文");
  // 公開しているページどうしは、つながる
  expect(html("a/公開2")).toContain("共通</span> でつながるページ");
  expect(html("a/公開2")).toContain('href="/a/%E5%85%AC%E9%96%8B3"');
  expect(await getPagePublish(db, A, "open")).toEqual({
    mode: "selected",
    selected: true,
    live: true,
    url: `https://memori.gloxi.net/a/${encodeURIComponent("表")}`,
  });
  expect(await getPagePublish(db, A, "nonpublic")).toMatchObject({ url: null, live: false });
});

it("公開をやめたもの、消したもの、名前が変わったものは、次の回で消える", async () => {
  const { path, file } = addFile();
  const both = addFile();
  await save("1", `一\n[${path}] [二]\n[${both.path}]`);
  await save("2", `二\n[一]\n[${both.path}]`);
  await save("3", "三");
  await mode("public");
  await sync();
  expect(pages()).toEqual(["a", "a/一", "a/三", "a/二"]);
  expect(html("a/二")).toContain('<a class="cm-page-link"');

  await save("3", "三改");
  await mode("selected");
  await setPageSelected(db, A, "2", true);
  await setPageSelected(db, A, "3", true);
  await sync();
  expect(pages()).toEqual(["a", "a/三改", "a/二"]);
  expect(images()).toEqual([`assets/${both.file}`]);
  // 残ったページからも、リンクと関連ページが消える
  expect(html("a/二")).not.toContain("cm-page-link\"");
  expect(html("a/二")).not.toContain("関連ページ");
  expect(everything()).not.toContain(file);

  files.objects.delete(`${A}/${both.file}`); // 画像だけを消した
  await sync();
  expect(images()).toEqual([]);
  expect(everything()).not.toContain(both.file);

  await deletePage(db, A, "2");
  await sync();
  expect(pages()).toEqual(["a", "a/三改"]);
  await mode("private");
  await sync();
  expect(site.objects.size).toBe(0);
  expect(sqlite.prepare("SELECT count(*) AS n FROM published").get()).toEqual({ n: 0 });
});

it("変わったページだけを作り直す", async () => {
  await save("1", "一\n[二]");
  await save("2", "二\n最初");
  await save("3", "三");
  await mode("public");
  await sync();
  expect(html("assets/style.css")).toContain(".card");
  expect(html("assets/style.css")).toContain(".cm-l-title");
  site.puts.length = 0;
  await sync();
  expect(site.puts).toEqual([]);
  await save("2", "二\n変更後");
  await sync();
  // 二のカードを出している、一と一覧も変わる
  expect(site.puts.sort()).toEqual(["a", "a/一", "a/二"]);
  expect(html("a/一")).toContain("変更後");
});

it("多くても、何回かに分けて最後まで終わる", async () => {
  for (let i = 0; i < 45; i++) await save(`p${i}`, `ページ${i}\n${addFile().path.replace(/.*/, "[$&]")}\n[共通]`);
  await mode("public");
  expect(await publish(env())).toBe("more");
  expect(pages().length).toBeLessThan(22);
  await sync();
  expect(pages()).toHaveLength(46);
  expect(images()).toHaveLength(45);
});

it("ほかの人の画像とページは、書いてあっても出さない", async () => {
  const theirs = addFile(THEIRS);
  await save("x", "他人の題\n他人の本文", THEIRS);
  await mode("public", THEIRS);
  await save("1", `一\n[${theirs.path}]\n[/theirs/他人の題]`);
  await mode("public");
  await sync();
  expect(images()).toEqual([]);
  expect(html("a/一")).not.toContain(theirs.file);
  expect(html("a/一")).toContain(">他人の題</div>");
  // 使えなくなった人のページは引っ込める
  sqlite.exec("UPDATE users SET active = 0 WHERE id = 'other'");
  await sync();
  expect(pages()).toEqual(["a", "a/一"]);
});

it("本文に何を書いても、タグやスクリプトにならない", async () => {
  const bad = `"><script>alert(1)</script><img src=x onerror='x'>`;
  await save(
    "1",
    [
      `題${bad}`,
      bad,
      `[* ${bad}]`,
      `\`${bad}\``,
      `[https://example.com/"onmouseover="x ${bad}]`,
      `[https://example.com/"onerror="x.png]`,
      "[javascript:alert(1)]",
      `[リンク${bad}]`,
      `code:${bad}`,
      ` ${bad}`,
      `table:${bad}`,
      ` ${bad}\t${bad}`,
      `> ${bad}`,
    ].join("\n"),
  );
  await mode("public");
  await sync();
  for (const key of pages()) {
    expect(html(key)).not.toMatch(/<script|<img src=x|"onmouseover|"onerror|href="javascript/);
    expect(html(key)).toContain("default-src 'none'");
  }
});

it("URL にできない名前のページは、ID で置く", async () => {
  await save("11111111-1111-4111-8111-111111111111", "a//b\n[..]");
  await save("22222222-2222-4222-8222-222222222222", "..");
  await mode("public");
  await sync();
  expect(pages()).toEqual(["a", "a/11111111-1111-4111-8111-111111111111", "a/22222222-2222-4222-8222-222222222222"]);
  expect(html("a/11111111-1111-4111-8111-111111111111")).toContain('href="/a/22222222-');
});

it("途中で失敗しても、置いたものを見失わず、やり直せる", async () => {
  const { path } = addFile();
  await save("1", `一\n[${path}]`);
  await mode("public");
  const { put } = site.bucket;
  let left = 2;
  site.bucket.put = (async (...args: Parameters<typeof put>) => {
    const result = await put(...args);
    if (--left === 0) throw new Error("切れた");
    return result;
  }) as typeof put;
  await expect(publish(env())).rejects.toThrow("切れた");
  site.bucket.put = put;
  const known = sqlite.prepare("SELECT key FROM published").all().map((r) => r.key);
  for (const key of site.objects.keys()) expect(known).toContain(key);
  await mode("private");
  await sync();
  expect(site.objects.size).toBe(0);
});

it("同時には1つしか動かず、止まったままなら引き継ぐ", async () => {
  await save("1", "一");
  await mode("public");
  sqlite.prepare("UPDATE publish_lock SET token = 'x', until = ?1").run(Date.now() + 60_000);
  expect(await publish(env(), async () => {})).toBe("busy");
  expect(site.objects.size).toBe(0);
  sqlite.prepare("UPDATE publish_lock SET until = ?1").run(Date.now() - 1);
  expect(await publish(env())).toBe("done");
  expect(pages()).toEqual(["a", "a/一"]);
});
