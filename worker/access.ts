import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { decode, verifyWithJwks } from "hono/jwt";
import { parse } from "hono/utils/cookie";
import type { HonoJsonWebKey } from "hono/utils/jwt/jws";
import type { CloudEnv } from "void";
import type { Role } from "../src/types.ts";
import { findUser, type User } from "./users.ts";

export type AppEnv = {
  Bindings: CloudEnv["Bindings"] & {
    /** Access のポリシーを書き換えるための API トークン。Worker のシークレットに置く。無くても、ほかの機能は動く */
    ACCESS_API_TOKEN?: string;
  };
  /** userId は users の id */
  Variables: { userId: string; role: Role };
};

// どちらも秘密ではない。Access アプリを作り直したら AUDIENCE も変わる
export const ISSUER = "https://gloxinia.cloudflareaccess.com";
export const AUDIENCE = "fa8c68a4d6543dd0de85e062e0c27d0f96b1a46906ed73fb3a65efafc07fe9b4";
/** `/mcp` だけを対象にする Access アプリ「memori - MCP」。どちらのトークンがどの URL に届くかは、Access が決める */
export const MCP_AUDIENCE = "7e92f1cac51f515c200dcf6c57eab0b658544df2a0aab064c7036b1211e7f564";
const KEYS_LIFETIME = 60 * 60 * 1000;

let cache: { keys: HonoJsonWebKey[]; fetchedAt: number } | undefined;

/** Access の公開鍵。定期的に入れ替わるので、知らない鍵で署名されていたら取り直す */
async function publicKeys(kid: unknown): Promise<HonoJsonWebKey[]> {
  const fresh = cache && Date.now() - cache.fetchedAt < KEYS_LIFETIME;
  if (cache && fresh && cache.keys.some((key) => key.kid === kid)) return cache.keys;
  const res = await fetch(`${ISSUER}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access の公開鍵を取得できません (${res.status})`);
  const { keys } = (await res.json()) as { keys: HonoJsonWebKey[] };
  cache = { keys, fetchedAt: Date.now() };
  return keys;
}

async function accessUser(token: string | null): Promise<string | null> {
  if (!token) return null;
  let kid: unknown;
  try {
    kid = (decode(token).header as { kid?: unknown }).kid;
  } catch {
    return null;
  }
  const keys = await publicKeys(kid);
  try {
    const { email } = await verifyWithJwks(token, {
      keys,
      allowedAlgorithms: ["RS256"],
      verification: { iss: ISSUER, aud: [AUDIENCE, MCP_AUDIENCE] },
    });
    return typeof email === "string" && email ? email.toLowerCase() : null;
  } catch (e) {
    console.warn("access token verification failed", e);
    return null;
  }
}

const LOCAL_ADMIN = "dev@localhost";

/**
 * 手元では Access を通らないので、決まった人として扱う。テストは dev_user で人を切り替える。
 * 公開先のホスト名が localhost になることはないので、本番でここを通ることはない
 */
async function localUser(request: Request, db: D1Database): Promise<string | null> {
  if (new URL(request.url).hostname !== "localhost") return null;
  const email = parse(request.headers.get("Cookie") ?? "").dev_user ?? LOCAL_ADMIN;
  if (!(await findUser(db, email))) {
    await db
      .prepare(
        `INSERT INTO users (id, email, role, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (email) DO NOTHING`,
      )
      .bind(crypto.randomUUID(), email, email === LOCAL_ADMIN ? "admin" : "member", Date.now())
      .run();
  }
  return email;
}

/**
 * 使ってよい人か確かめる。Access の設定が外れても誰でも読み書きできる状態にならないよう、トークンを必ず見る。
 * Access のログインは外した後も残るので、DB も毎回見る。ログインしていなければ 401、使えない人なら 403 を返す
 */
export async function authenticate(request: Request, db: D1Database): Promise<User | 401 | 403> {
  const email =
    (await localUser(request, db)) ??
    (await accessUser(request.headers.get("Cf-Access-Jwt-Assertion")));
  if (!email) return 401;
  return (await findUser(db, email)) ?? 403;
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const user = await authenticate(c.req.raw, c.env.DB);
  if (user === 401) throw new HTTPException(401, { message: "ログインが必要です" });
  if (user === 403) throw new HTTPException(403, { message: "このアカウントでは使えません" });
  c.set("userId", user.id);
  c.set("role", user.role);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get("role") !== "admin") throw new HTTPException(403, { message: "管理者だけが使えます" });
  await next();
});
