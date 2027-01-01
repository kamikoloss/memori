import { formatMemo, type Memo } from "../src/memo.ts";
import { MAX_TEXT_LENGTH } from "../src/types.ts";
import { findPage, savePage } from "./pages.ts";

const MAX_TRIES = 5;

export type MemoResult =
  /** pageId は本文が変わったページ。すでに入っているメモなら null */
  { ok: true; pageId: string | null } | { ok: false; reason: "toolong" | "busy" };

const isAdded = async (db: D1Database, id: string) =>
  (await db.prepare("SELECT 1 FROM memos WHERE id = ?1").bind(id).first()) !== null;

/** 日付のページの末尾にメモを足す。ページが無ければ作る */
export async function addMemo(db: D1Database, projectId: string, memo: Memo): Promise<MemoResult> {
  for (let i = 0; i < MAX_TRIES; i++) {
    if (await isAdded(db, memo.id)) return { ok: true, pageId: null };
    const page = await findPage(db, projectId, memo.date);
    const pageId = page?.id ?? crypto.randomUUID();
    const baseVersion = page?.version ?? 0;
    // 最後の行が空でも詰めない。そこにカーソルを置いている画面で、続きの入力がメモとつながってしまう
    const text = `${page?.text ?? memo.date}\n${formatMemo(memo)}`;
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
      const body = { text, baseVersion, titleEditing: page !== null };
      const result = await savePage(db, projectId, pageId, body, async () => {}, [record]);
      if (result.ok) return { ok: true, pageId };
    } catch (e) {
      // 同じメモが同時に届いた。次の周で、入っていることを確かめる
      if (!(e instanceof Error && /UNIQUE constraint failed: memos\.id/.test(e.message))) throw e;
    }
  }
  return { ok: false, reason: "busy" };
}
