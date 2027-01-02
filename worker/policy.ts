import type { AccessState } from "../src/types.ts";
import type { UserRow } from "./users.ts";

// どれも秘密ではない。ポリシーを作り直したら POLICY も変わる
const ACCOUNT = "52f65fc6f9ab66877d0566e48c6e8b5d";
const POLICY = "63189fd8-2adb-4d29-b15e-9db5eb7223f0";
export const POLICY_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/access/policies/${POLICY}`;

type Rule = Record<string, unknown>;
interface Policy extends Record<string, unknown> {
  include: Rule[];
}

/** 読んだ内容のうち、書き込むときには送らないもの。ほかの設定は、知らないものもそのまま送り返す */
const READ_ONLY = ["id", "uid", "created_at", "updated_at", "reusable", "app_count"];

const emailOf = (rule: Rule): string | null => {
  const { email } = (rule.email ?? {}) as { email?: unknown };
  return typeof email === "string" ? email.toLowerCase() : null;
};

async function call(token: string, init?: { method: string; body: string }): Promise<Policy> {
  const res = await fetch(POLICY_URL, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => null)) as {
    success?: boolean;
    errors?: { code: number }[];
    result?: Policy;
  } | null;
  if (!res.ok || !body?.success || !Array.isArray(body.result?.include)) {
    // メールアドレスが入っているかもしれないので、番号だけを残す
    const codes = body?.errors?.map((e) => e.code).join() ?? "";
    throw new Error(`Access のポリシーを扱えません (${res.status} ${codes})`);
  }
  return body.result;
}

const includeFor = (include: Rule[], users: UserRow[]): Rule[] => {
  const active = new Map(users.map((u) => [u.email, u.active === 1]));
  const kept = include.filter((rule) => active.get(emailOf(rule) ?? "") !== false);
  const present = new Set(kept.map(emailOf));
  const missing = users.filter((u) => u.active && !present.has(u.email));
  return [...kept, ...missing.map(({ email }) => ({ email: { email } }))];
};

/**
 * Access のポリシーで許可しているメールアドレスを読む。write なら、先に DB に合わせる。
 * 正しいのは DB で、ポリシーはその写し。書けなくても DB は戻さず、画面に違いを出して後からやり直せるようにする。
 * DB に無いメールアドレスと、メールアドレス以外の条件には触らない
 */
export async function readPolicy(
  token: string | undefined,
  users: UserRow[],
  write: boolean,
): Promise<{ state: AccessState; emails: Set<string> }> {
  if (!token) return { state: "unset", emails: new Set() };
  try {
    let policy = await call(token);
    const include = includeFor(policy.include, users);
    if (write && JSON.stringify(include) !== JSON.stringify(policy.include)) {
      const next: Record<string, unknown> = { ...policy, include };
      for (const key of READ_ONLY) delete next[key];
      policy = await call(token, { method: "PUT", body: JSON.stringify(next) });
    }
    return { state: "ok", emails: new Set(policy.include.map(emailOf).filter((e) => e !== null)) };
  } catch (e) {
    console.error(e);
    return { state: "error", emails: new Set() };
  }
}
