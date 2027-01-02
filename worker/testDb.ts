import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).sort();

/** 単体テスト用の DB。本番と同じマイグレーションを、until の手前まで流す */
export function createDb(until?: string) {
  const sqlite = new DatabaseSync(":memory:");
  const migrate = (from: string, to?: string) => {
    for (const file of files) {
      if (file >= from && (!to || file < to)) sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
    }
  };
  migrate("", until);

  const prepare = (sql: string, values: SQLInputValue[] = []) => {
    const all = () => sqlite.prepare(sql).all(...values);
    return {
      bind: (...next: SQLInputValue[]) => prepare(sql, next),
      first: async () => all()[0] ?? null,
      all: async () => {
        const results = all();
        const { changes } = sqlite.prepare("SELECT changes() AS changes").get()!;
        return { results, meta: { changes: Number(changes) } };
      },
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
    };
  };
  const db = {
    prepare: (sql: string) => prepare(sql),
    batch: (statements: ReturnType<typeof prepare>[]) => Promise.all(statements.map((s) => s.all())),
  } as unknown as D1Database;
  return { db, sqlite, migrate };
}
