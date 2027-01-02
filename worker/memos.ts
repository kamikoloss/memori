import type { R2Bucket } from "void/cloudflare";
import { fetchedTitle, formatMemo, type Memo, sharedPage } from "../src/memo.ts";
import { bracketVideos, imageOf, titleKey, titleOf, urlOf } from "../src/syntax.ts";
import { MAX_TEXT_LENGTH } from "../src/types.ts";
import { deleteSelectedImages, putImage } from "./images.ts";
import { findPage, getPage, savePage } from "./pages.ts";
import { fetchPreview } from "./preview.ts";
import type { OnRelink } from "./relink.ts";

const MAX_TRIES = 5;

export type MemoResult =
  /** pageId は本文が変わったページ。すでに入っているメモなら null */
  { ok: true; pageId: string | null; title: string | null } | { ok: false; reason: "toolong" | "busy" };

const isAdded = async (db: D1Database, id: string) =>
  (await db.prepare("SELECT 1 FROM memos WHERE id = ?1").bind(id).first()) !== null;

interface Target {
  pageId: string;
  baseVersion: number;
  text: string;
}

/** 日記は、日付のページの末尾に足す。ページが無ければ作る */
async function diaryTarget(db: D1Database, projectId: string, memo: Memo): Promise<Target> {
  const page = await findPage(db, projectId, memo.date);
  return {
    pageId: page?.id ?? crypto.randomUUID(),
    baseVersion: page?.version ?? 0,
    // 最後の行が空でも詰めない。そこにカーソルを置いている画面で、続きの入力がメモとつながってしまう
    text: `${page?.text ?? memo.date}\n${formatMemo(memo)}`,
  };
}

const MAX_SAME_TITLES = 1000;

/** id 以外のページと重ならない名前。同じ名前のページがあれば、番号を付ける */
async function freeTitle(db: D1Database, projectId: string, id: string, title: string) {
  const names = Array.from({ length: MAX_SAME_TITLES }, (_, i) =>
    i ? `${title} (${i + 1})` : title,
  );
  const keyOf = (name: string) => titleKey(titleOf(name));
  const { results } = await db
    .prepare(
      `SELECT title_key AS key FROM pages
       WHERE project_id = ?1 AND id <> ?3
         AND title_key IN (SELECT value FROM json_each(?2))`,
    )
    .bind(projectId, JSON.stringify(names.map(keyOf)), id)
    .all<{ key: string }>();
  const taken = new Set(results.map((r) => r.key));
  return names.find((n) => !taken.has(keyOf(n))) ?? `${title} (${id.slice(0, 8)})`;
}

/** 共有は、新しいページにする。同じ名前のページがあっても触らない */
async function shareTarget(db: D1Database, projectId: string, memo: Memo): Promise<Target> {
  const { title, body } = sharedPage(memo.text);
  const name = await freeTitle(db, projectId, memo.id, title);
  // メモの ID をページの ID にする。送り直されたときに、作ったページが分かる
  // YouTube の動画は、ほかの URL の画像と同じように、サムネイルが見えるようにする
  return { pageId: memo.id, baseVersion: 0, text: bracketVideos(body ? `${name}\n${body}` : name) };
}

/** メモを、種類に合ったページに入れる */
export async function addMemo(db: D1Database, projectId: string, memo: Memo): Promise<MemoResult> {
  const share = memo.kind === "share";
  for (let i = 0; i < MAX_TRIES; i++) {
    if (await isAdded(db, memo.id)) {
      const title = share ? ((await getPage(db, projectId, memo.id))?.title ?? null) : memo.date;
      return { ok: true, pageId: null, title };
    }
    const target = share ? shareTarget : diaryTarget;
    const { pageId, baseVersion, text } = await target(db, projectId, memo);
    if (text.length > MAX_TEXT_LENGTH) return { ok: false, reason: "toolong" };
    // 本文と同じトランザクションで残す。本文の保存が競合するときは、こちらも残らない
    const record = db
      .prepare(
        `INSERT INTO memos (id) SELECT ?1
         WHERE ?3 = 0 OR EXISTS (SELECT 1 FROM pages WHERE id = ?2 AND version = ?3)`,
      )
      .bind(memo.id, pageId, baseVersion);
    try {
      // タイトルは変えないので、リンク元の書き換えが残っていても、ここでは進めない
      const body = { text, baseVersion, titleEditing: baseVersion > 0 };
      const result = await savePage(db, projectId, pageId, body, async () => {}, [record]);
      if (result.ok) return { ok: true, pageId, title: titleOf(text) };
    } catch (e) {
      // 同じメモが同時に届いた。次の周で、入っていることを確かめる
      if (!(e instanceof Error && /UNIQUE constraint failed: memos\.id/.test(e.message))) throw e;
    }
  }
  return { ok: false, reason: "busy" };
}

/**
 * 共有で作ったページに、共有された URL のページの画像を1枚と、題名が無ければ題名を入れる。
 * ページを作った直後に1回だけ呼ぶ。取れなくても、ページはそのまま残る。今のタイトルを返す
 */
export async function addPreview(
  db: D1Database,
  bucket: R2Bucket,
  projectId: string,
  memo: Memo,
  self: URL,
  onRelink: OnRelink,
): Promise<string | null> {
  const created = await getPage(db, projectId, memo.id);
  // 画像や動画のサムネイルがすでに出るなら、重ねない
  const url = created && !imageOf(created.text) ? urlOf(created.text) : null;
  if (!created || !url) return created?.title ?? null;

  const preview = await fetchPreview(url, self);
  const title = fetchedTitle(memo.text, preview.title);
  const image =
    preview.image && (await putImage(bucket, projectId, preview.image.type, preview.image.body));
  let page: typeof created | null = created;
  for (let i = 0; (image || title) && i < MAX_TRIES; i++) {
    // 取りに行っている間に、開いて編集されたり、消されたりしているかもしれない
    page = await getPage(db, projectId, memo.id);
    if (!page) break;
    let { text } = page;
    if (title && page.title === created.title) {
      const name = await freeTitle(db, projectId, memo.id, title);
      text = [name, ...text.split("\n").slice(1)].join("\n");
    }
    if (image) {
      // タイトルのすぐ下に置くと、幅いっぱいに見える。URL や文章はその後ろに続く
      const [name, ...rest] = text.split("\n");
      text = [name, `[${image}]`, ...rest].join("\n");
    }
    if (text.length > MAX_TEXT_LENGTH) break;
    const result = await savePage(db, projectId, memo.id, { text, baseVersion: page.version }, onRelink);
    if (result.ok) return titleOf(text);
  }
  if (image) await deleteSelectedImages(bucket, new Set([projectId]), [image]);
  return page?.title ?? null;
}
