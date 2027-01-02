export interface User {
  /** 変わらない。プロジェクトなどの持ち主は、これで表す */
  id: string;
  email: string;
  role: "admin" | "member";
}

/** 使ってよい人だけを返す。Access を通れても、ここに無い人と外した人は使えない */
export const findUser = (db: D1Database, email: string): Promise<User | null> =>
  db
    .prepare("SELECT id, email, role FROM users WHERE email = ?1 AND active = 1")
    .bind(email)
    .first<User>();

/**
 * この人のものかを見る条件。projects.user_id には、前からあるプロジェクトではまだメールアドレスが入っている。
 * ID に書き換えたら、ID だけを見るようにする
 */
export const ownedBy = (param: string) =>
  `IN (SELECT id FROM users WHERE id = ${param} UNION ALL SELECT email FROM users WHERE id = ${param})`;
