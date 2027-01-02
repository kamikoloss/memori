import type { R2Bucket } from "void/cloudflare";
import { filesIn, imagePath, MAX_DELETE_IMAGES, parseImagePath } from "../src/image.ts";
import type { ImageInfo } from "../src/types.ts";

/** どのページからも使われていないファイルを見つけて、毎日の確認で消す */

const DAY = 24 * 60 * 60 * 1000;
/** 消す直前に、もう一度確かめるまでの時間。入力が止まってから保存されるまでの時間より、十分に長くする */
const RECHECK_MS = 60_000;

const nextSweep = (now: number) => (Math.floor(now / DAY) + 1) * DAY;
const fileOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * files のうち、使われているもの。誰のどのプロジェクトのページでも、本文のどこにどんな書き方で
 * URL があっても、使っているとみなす。記法としては解釈しない
 */
async function findUsed(db: D1Database, files: string[]): Promise<Set<string>> {
  if (!files.length) return new Set();
  const { results } = await db
    .prepare(
      `SELECT DISTINCT f.value AS file
       FROM (SELECT text FROM pages WHERE instr(text, '/api/images/')
             UNION ALL SELECT files FROM draft_files) AS t
       CROSS JOIN json_each(?1) AS f
       WHERE instr(t.text, f.value)`,
    )
    .bind(JSON.stringify(files))
    .all<{ file: string }>();
  return new Set(results.map((r) => r.file));
}

/** text が使っているファイルの、使われていないという記録を消す。text の保存と同じトランザクションで実行する */
export function keepFiles(db: D1Database, text: string): D1PreparedStatement[] {
  const files = filesIn(text);
  if (!files.length) return [];
  return [
    db
      .prepare("DELETE FROM unused_files WHERE file IN (SELECT value FROM json_each(?1))")
      .bind(JSON.stringify(files)),
  ];
}

/** まだ pages に保存できていない本文が使っているファイルを残す */
export const holdDraft = (db: D1Database, pageId: string, text: string) =>
  db.batch([
    db
      .prepare(
        `INSERT INTO draft_files (page_id, files) VALUES (?1, ?2)
         ON CONFLICT (page_id) DO UPDATE SET files = excluded.files`,
      )
      .bind(pageId, filesIn(text).join("\n")),
    ...keepFiles(db, text),
  ]);

export const releaseDraft = (db: D1Database, pageId: string) =>
  db.prepare("DELETE FROM draft_files WHERE page_id = ?1").bind(pageId).run();

/** 使われていない画像に、自動で消える時刻を付ける */
export async function withDeletesAt(
  db: D1Database,
  images: Omit<ImageInfo, "deletesAt">[],
  now = Date.now(),
): Promise<ImageInfo[]> {
  if (!images.length) return [];
  const files = images.map(({ path }) => fileOf(path));
  const used = await findUsed(db, files);
  const { results } = await db
    .prepare(
      "SELECT file, since FROM unused_files WHERE file IN (SELECT value FROM json_each(?1))",
    )
    .bind(JSON.stringify(files))
    .all<{ file: string; since: number }>();
  const since = new Map(results.map((r) => [r.file, r.since]));
  const next = nextSweep(now);
  return images.map((image) => {
    const file = fileOf(image.path);
    if (used.has(file)) return { ...image, deletesAt: null };
    return { ...image, deletesAt: Math.max((since.get(file) ?? next) + DAY, next) };
  });
}

/**
 * 使われていないファイルを記録し、記録してから1日以上たったものを消す。消したファイルのキーを返す。
 * 途中で失敗したら、そこから先は何も消さず、次の日にやり直す
 */
export async function sweepUnusedFiles(
  db: D1Database,
  bucket: R2Bucket,
  now: number,
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, RECHECK_MS)),
): Promise<string[]> {
  /** ファイル名 → R2 のキー。知らない形のキーには触らない */
  const keys = new Map<string, string>();
  let cursor: string | undefined;
  do {
    const res = await bucket.list({ cursor });
    for (const { key } of res.objects) {
      if (parseImagePath(imagePath(...splitKey(key)))) keys.set(fileOf(key), key);
    }
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);

  const used = await findUsed(db, [...keys.keys()]);
  const unused = JSON.stringify([...keys.keys()].filter((file) => !used.has(file)));
  await db.batch([
    db
      .prepare("DELETE FROM unused_files WHERE file NOT IN (SELECT value FROM json_each(?1))")
      .bind(unused),
    db
      .prepare(
        "INSERT OR IGNORE INTO unused_files (file, since) SELECT value, ?2 FROM json_each(?1)",
      )
      .bind(unused, now),
  ]);

  const findDue = async () => {
    const { results } = await db
      .prepare("SELECT file FROM unused_files WHERE since <= ?1")
      .bind(now - DAY)
      .all<{ file: string }>();
    return results.map((r) => r.file);
  };
  if (!(await findDue()).length) return [];
  // 今まさに貼られて、まだ保存されていないかもしれない。保存されれば、記録が消えるか、使われていると分かる
  await wait();
  const due = await findDue();
  const again = await findUsed(db, due);
  const targets = due.filter((file) => !again.has(file)).map((file) => keys.get(file)!);
  // 記録は、次の確認のときに消える
  for (let i = 0; i < targets.length; i += MAX_DELETE_IMAGES) {
    await bucket.delete(targets.slice(i, i + MAX_DELETE_IMAGES));
  }
  return targets;
}

function splitKey(key: string): [projectId: string, file: string] {
  const at = key.indexOf("/");
  return [key.slice(0, Math.max(at, 0)), key.slice(at + 1)];
}
