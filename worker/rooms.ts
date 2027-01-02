import { getRoom } from "void/ws/server";
import type { OnRelink, RenamedPage } from "./relink.ts";

/** 1回のリクエストで知らせる部屋の数。Cloudflare の、1リクエストあたりの呼び出し数の上限より小さくする */
const MAX_ROOMS = 800;

// 部屋はページ ID だけで決まる。プロジェクト名は変わるので使わない
const roomOf = (id: string) => getRoom("/api/live/[project]/[id]", { params: { project: "-", id } });

/** 知らせられなくても、部屋は次の保存のときに DB との違いに気づくので、失敗は記録だけする */
async function callRooms(
  ids: string[],
  call: (room: ReturnType<typeof roomOf>, index: number) => Promise<void>,
) {
  const results = await Promise.allSettled(
    ids.slice(0, MAX_ROOMS).map((id, i) => call(roomOf(id), i)),
  );
  for (const result of results) {
    if (result.status === "rejected") console.error("room call failed", result.reason);
  }
}

/** 渡したページのうち、部屋に内容が残っているもの */
async function withRooms(db: D1Database, ids: string[]): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT page_id AS id FROM page_rooms WHERE page_id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(ids))
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

export async function listRooms(db: D1Database, projectId: string): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT r.page_id AS id FROM page_rooms r JOIN pages p ON p.id = r.page_id
       WHERE p.project_id = ?1`,
    )
    .bind(projectId)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

/** DB の本文を、部屋を通さずに書き換えたことを知らせる */
export const refreshRooms = async (db: D1Database, ids: string[]) =>
  callRooms(await withRooms(db, ids), (room) => room.actions.refresh());

/** リンクの書き換えで名前も変わったページの部屋を、誰も開いていなくても動かし、リンク元の書き換えを続ける */
const settleRooms = (pages: RenamedPage[]) =>
  callRooms(
    pages.map(({ id }) => id),
    (room, i) => room.actions.settle(pages[i]!.projectId),
  );

/** リンク元を書き換えたことを知らせる */
export const notifyRelinked =
  (db: D1Database): OnRelink =>
  async (ids, renamed) => {
    await refreshRooms(db, ids);
    await settleRooms(renamed);
  };

/** ページを消したことを知らせ、部屋に残っている内容も消す */
export const removeRooms = (ids: string[]) => callRooms(ids, (room) => room.actions.remove());

/** 外した人の画面を切る。知らせきれなくても、次に保存したときに切れる */
export async function kickUser(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(
      `SELECT r.page_id AS id FROM page_rooms r JOIN pages p ON p.id = r.page_id
       JOIN projects pr ON pr.id = p.project_id
       WHERE pr.user_id = ?1 ORDER BY p.updated_at DESC`,
    )
    .bind(userId)
    .all<{ id: string }>();
  await callRooms(
    results.map((r) => r.id),
    (room) => room.actions.kick(),
  );
}

export const renameRooms = (ids: string[], project: string) =>
  callRooms(ids, (room) => room.actions.rename(project));
