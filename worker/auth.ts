import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { titleKey } from "../src/syntax.ts";
import type { User } from "../src/types.ts";

export type AppEnv = { Bindings: Env; Variables: { user: User } };

const COOKIE = "session";
const DAY = 24 * 60 * 60 * 1000;
const SESSION_LIFETIME = 90 * DAY;
const CHALLENGE_LIFETIME = 5 * 60 * 1000;
const MAX_NAME_LENGTH = 30;

const fail = (status: 400 | 401 | 409, message: string) => new HTTPException(status, { message });
const randomToken = () =>
  isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(32)));

async function hash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return isoBase64URL.fromBuffer(new Uint8Array(digest));
}

/** パスキーは、登録したときのホスト名でしか使えない */
function relyingParty(c: Context) {
  const { hostname, origin } = new URL(c.req.url);
  return { rpID: hostname, origin };
}

// ---- セッション ----

function writeCookie(c: Context, token: string) {
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_LIFETIME / 1000,
  });
}

async function startSession(c: Context<AppEnv>, userId: string) {
  const token = randomToken();
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(now),
    c.env.DB
      .prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)")
      .bind(await hash(token), userId, now + SESSION_LIFETIME),
  ]);
  writeCookie(c, token);
}

async function currentUser(c: Context<AppEnv>): Promise<User | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const tokenHash = await hash(token);
  const now = Date.now();
  const row = await c.env.DB
    .prepare(
      `SELECT u.id, u.name, s.expires_at AS expiresAt
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?1 AND s.expires_at > ?2`,
    )
    .bind(tokenHash, now)
    .first<User & { expiresAt: number }>();
  if (!row) return null;
  // 使い続けている間は期限を延ばす。書き込みを減らすため、半分を切ってから
  if (row.expiresAt - now < SESSION_LIFETIME / 2) {
    await c.env.DB
      .prepare("UPDATE sessions SET expires_at = ?1 WHERE token_hash = ?2")
      .bind(now + SESSION_LIFETIME, tokenHash)
      .run();
    writeCookie(c, token);
  }
  return { id: row.id, name: row.name };
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const user = await currentUser(c);
  if (!user) throw fail(401, "ログインが必要です");
  c.set("user", user);
  await next();
});

// ---- チャレンジ ----

interface Challenge {
  purpose: "register" | "add" | "login";
  userId: string | null;
  userName: string | null;
}

async function saveChallenge(db: D1Database, challenge: string, data: Challenge) {
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM challenges WHERE expires_at < ?1").bind(now),
    db
      .prepare(
        `INSERT INTO challenges (challenge, purpose, user_id, user_name, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      )
      .bind(challenge, data.purpose, data.userId, data.userName, now + CHALLENGE_LIFETIME),
  ]);
}

/** 応答に含まれるチャレンジを取り出して消す。同じ応答は二度使えない */
async function takeChallenge(db: D1Database, clientDataJSON: string) {
  let challenge: unknown;
  try {
    challenge = JSON.parse(isoBase64URL.toUTF8String(clientDataJSON)).challenge;
  } catch {}
  if (typeof challenge !== "string") throw fail(400, "応答の形式が不正です");
  const row = await db
    .prepare(
      `DELETE FROM challenges WHERE challenge = ?1 AND expires_at > ?2
       RETURNING challenge, purpose, user_id AS userId, user_name AS userName`,
    )
    .bind(challenge, Date.now())
    .first<Challenge & { challenge: string }>();
  if (!row) throw fail(400, "時間切れです。もう一度やり直してください");
  return row;
}

async function readResponse<T extends { id: string; response: { clientDataJSON: string } }>(
  c: Context,
): Promise<T> {
  const body = (await c.req.json().catch(() => null)) as T | null;
  if (typeof body?.id !== "string" || typeof body.response?.clientDataJSON !== "string") {
    throw fail(400, "応答の形式が不正です");
  }
  return body;
}

/** 検証ライブラリは不正な入力で例外を投げるので、失敗としてまとめる */
async function verified<T extends { verified: boolean }>(run: () => Promise<T>): Promise<T> {
  const result = await run().catch((e: unknown) => {
    console.warn("passkey verification failed", e);
    return null;
  });
  if (!result?.verified) throw fail(400, "パスキーを確認できませんでした");
  return result;
}

// ---- API ----

export const auth = new Hono<AppEnv>();

auth.get("/me", async (c) => c.json(await currentUser(c)));

auth.post("/register/options", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || [...name].length > MAX_NAME_LENGTH || /\p{Cc}/u.test(name)) {
    throw fail(400, `名前は1〜${MAX_NAME_LENGTH}文字で入力してください`);
  }
  const taken = await c.env.DB
    .prepare("SELECT 1 FROM users WHERE name_key = ?1")
    .bind(titleKey(name))
    .first();
  if (taken) throw fail(409, "その名前は既に使われています");
  return c.json(
    await registrationOptions(c, { purpose: "register", userId: crypto.randomUUID(), userName: name }),
  );
});

/** ログイン中の人に、別の端末のパスキーを追加する */
auth.post("/passkeys/options", requireUser, async (c) => {
  const { id, name } = c.get("user");
  return c.json(await registrationOptions(c, { purpose: "add", userId: id, userName: name }));
});

async function registrationOptions(
  c: Context<AppEnv>,
  data: Challenge & { userId: string; userName: string },
) {
  const { results } = await c.env.DB
    .prepare("SELECT id FROM passkeys WHERE user_id = ?1")
    .bind(data.userId)
    .all<{ id: string }>();
  const options = await generateRegistrationOptions({
    rpName: "memori",
    rpID: relyingParty(c).rpID,
    userID: new TextEncoder().encode(data.userId),
    userName: data.userName,
    excludeCredentials: results,
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(c.env.DB, options.challenge, data);
  return options;
}

auth.post("/register/verify", async (c) => {
  const response = await readResponse<RegistrationResponseJSON>(c);
  const { challenge, purpose, userId, userName } = await takeChallenge(
    c.env.DB,
    response.response.clientDataJSON,
  );
  if (purpose === "login" || !userId || !userName) throw fail(400, "応答の形式が不正です");
  if (purpose === "add" && (await currentUser(c))?.id !== userId) {
    throw fail(401, "ログインが必要です");
  }

  const { rpID, origin } = relyingParty(c);
  const { registrationInfo } = await verified(() =>
    verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
    }),
  );
  const { credential } = registrationInfo!;
  const now = Date.now();
  const db = c.env.DB;
  const statements = [
    db
      .prepare(
        `INSERT INTO passkeys (id, user_id, public_key, counter, transports, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
      )
      .bind(
        credential.id,
        userId,
        isoBase64URL.fromBuffer(credential.publicKey),
        credential.counter,
        JSON.stringify(credential.transports ?? []),
        now,
      ),
  ];
  if (purpose === "register") {
    statements.unshift(
      db
        .prepare("INSERT INTO users (id, name, name_key, created_at) VALUES (?1, ?2, ?3, ?4)")
        .bind(userId, userName, titleKey(userName), now),
    );
  }
  try {
    await db.batch(statements);
  } catch (e) {
    if (e instanceof Error && e.message.includes("UNIQUE constraint failed: users.name_key")) {
      throw fail(409, "その名前は既に使われています");
    }
    throw e;
  }
  if (purpose === "register") await startSession(c, userId);
  return c.json<User>({ id: userId, name: userName });
});

auth.post("/login/options", async (c) => {
  const options = await generateAuthenticationOptions({
    rpID: relyingParty(c).rpID,
    userVerification: "required",
  });
  await saveChallenge(c.env.DB, options.challenge, {
    purpose: "login",
    userId: null,
    userName: null,
  });
  return c.json(options);
});

auth.post("/login/verify", async (c) => {
  const response = await readResponse<AuthenticationResponseJSON>(c);
  const { challenge, purpose } = await takeChallenge(c.env.DB, response.response.clientDataJSON);
  if (purpose !== "login") throw fail(400, "応答の形式が不正です");
  const passkey = await c.env.DB
    .prepare(
      `SELECT p.public_key AS publicKey, p.counter, u.id, u.name
       FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.id = ?1`,
    )
    .bind(response.id)
    .first<User & { publicKey: string; counter: number }>();
  if (!passkey) throw fail(400, "このパスキーは登録されていません");

  const { rpID, origin } = relyingParty(c);
  const { authenticationInfo } = await verified(() =>
    verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: response.id,
        publicKey: isoBase64URL.toBuffer(passkey.publicKey),
        counter: passkey.counter,
      },
    }),
  );
  if (authenticationInfo.newCounter !== passkey.counter) {
    await c.env.DB
      .prepare("UPDATE passkeys SET counter = ?1 WHERE id = ?2")
      .bind(authenticationInfo.newCounter, response.id)
      .run();
  }
  await startSession(c, passkey.id);
  return c.json<User>({ id: passkey.id, name: passkey.name });
});

auth.post("/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) {
    await c.env.DB
      .prepare("DELETE FROM sessions WHERE token_hash = ?1")
      .bind(await hash(token))
      .run();
    deleteCookie(c, COOKIE, { path: "/" });
  }
  return c.body(null, 204);
});
