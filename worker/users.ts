import type { Role } from "../src/types.ts";

export interface User {
  /** 変わらない。プロジェクトなどの持ち主は、これで表す */
  id: string;
  email: string;
  role: Role;
}

export interface UserRow extends User {
  active: number;
}

/** 使ってよい人だけを返す。Access を通れても、ここに無い人と外した人は使えない */
export const findUser = (db: D1Database, email: string): Promise<User | null> =>
  db
    .prepare("SELECT id, email, role FROM users WHERE email = ?1 AND active = 1")
    .bind(email)
    .first<User>();

/** 外した人も含む */
export async function listUsers(db: D1Database): Promise<UserRow[]> {
  const { results } = await db
    .prepare("SELECT id, email, role, active FROM users ORDER BY created_at, id")
    .all<UserRow>();
  return results;
}

/** 前に外した人なら、同じ ID のまま戻す。すでに使える人なら false を返す */
export async function addUser(db: D1Database, email: string): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO users (id, email, role, created_at) VALUES (?1, ?2, 'member', ?3)
       ON CONFLICT (email) DO UPDATE SET active = 1, role = 'member' WHERE active = 0`,
    )
    .bind(crypto.randomUUID(), email, Date.now())
    .run();
  return meta.changes > 0;
}

/**
 * 管理者は自分自身を変えられないので、操作した管理者が必ず残る。
 * 2人が同時に相手を外しても片方だけが通るよう、操作する人がまだ管理者かどうかも同じ文で見る
 */
const BY_ADMIN = `id = ?1 AND active = 1 AND id <> ?2
  AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND role = 'admin' AND active = 1)`;

/** 変えられなければ false を返す */
export async function setRole(db: D1Database, by: string, id: string, role: Role) {
  const { meta } = await db
    .prepare(`UPDATE users SET role = ?3 WHERE ${BY_ADMIN}`)
    .bind(id, by, role)
    .run();
  return meta.changes > 0;
}

/** プロジェクトは残す。変えられなければ false を返す */
export async function removeUser(db: D1Database, by: string, id: string) {
  const { meta } = await db
    .prepare(`UPDATE users SET active = 0, role = 'member' WHERE ${BY_ADMIN}`)
    .bind(id, by)
    .run();
  return meta.changes > 0;
}
