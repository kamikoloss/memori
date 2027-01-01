import { formatMemo, type Memo, sharedPage } from "../src/memo.ts";
import { titleKey, titleOf } from "../src/syntax.ts";
import { MAX_TEXT_LENGTH } from "../src/types.ts";
import { findPage, getPage, savePage } from "./pages.ts";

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

/** 共有は、新しいページにする。同じ名前のページがあれば触らずに、番号を付けた名前にする */
async function shareTarget(db: D1Database, projectId: string, memo: Memo): Promise<Target> {
  const { title, body } = sharedPage(memo.text);
  const names = Array.from({ length: MAX_SAME_TITLES }, (_, i) =>
    i ? `${title} (${i + 1})` : title,
  );
  const keyOf = (name: string) => titleKey(titleOf(name));
  const { results } = await db
    .prepare(
      `SELECT title_key AS key FROM pages
       WHERE project_id = ?1 AND title_key IN (SELECT value FROM json_each(?2))`,
    )
    .bind(projectId, JSON.stringify(names.map(keyOf)))
    .all<{ key: string }>();
  const taken = new Set(results.map((r) => r.key));
  const name = names.find((n) => !taken.has(keyOf(n))) ?? `${title} (${memo.id.slice(0, 8)})`;
  // メモの ID をページの ID にする。送り直されたときに、作ったページが分かる
  return { pageId: memo.id, baseVersion: 0, text: body ? `${name}\n${body}` : name };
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
