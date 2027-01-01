import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { decode, verifyWithJwks } from "hono/jwt";
import { parse } from "hono/utils/cookie";
import type { HonoJsonWebKey } from "hono/utils/jwt/jws";
import type { CloudEnv } from "void";

/** userId は、Cloudflare Access でログインした人のメールアドレス */
export type AppEnv = { Bindings: CloudEnv["Bindings"]; Variables: { userId: string } };

// どちらも秘密ではない。Access アプリを作り直したら AUDIENCE も変わる
export const ISSUER = "https://gloxinia.cloudflareaccess.com";
export const AUDIENCE = "fa8c68a4d6543dd0de85e062e0c27d0f96b1a46906ed73fb3a65efafc07fe9b4";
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
      verification: { iss: ISSUER, aud: AUDIENCE },
    });
    return typeof email === "string" && email ? email.toLowerCase() : null;
  } catch (e) {
    console.warn("access token verification failed", e);
    return null;
  }
}

/**
 * 手元では Access を通らないので、決まった人として扱う。テストは dev_user で人を切り替える。
 * 公開先のホスト名が localhost になることはないので、本番でここを通ることはない
 */
function localUser(request: Request): string | null {
  if (new URL(request.url).hostname !== "localhost") return null;
  return parse(request.headers.get("Cookie") ?? "").dev_user ?? "dev@localhost";
}

/** Access の設定が外れても誰でも読み書きできる状態にならないよう、トークンを必ず確かめる */
export const userOf = async (request: Request): Promise<string | null> =>
  localUser(request) ?? (await accessUser(request.headers.get("Cf-Access-Jwt-Assertion")));

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const userId = await userOf(c.req.raw);
  if (!userId) throw new HTTPException(401, { message: "ログインが必要です" });
  c.set("userId", userId);
  await next();
});
