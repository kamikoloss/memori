import { sign } from "hono/jwt";
import type { HonoJsonWebKey } from "hono/utils/jwt/jws";
import { beforeAll, expect, test, vi } from "vitest";
import { AUDIENCE, ISSUER, MCP_AUDIENCE } from "./access.ts";
import app from "./index.ts";
import { createDb } from "./testDb.ts";

// Worker の外では読み込めない部品を使っている
vi.mock("./rooms.ts", () => ({}));

type Key = HonoJsonWebKey & { kid: string; alg: "RS256" };
let real: Key;
let fake: Key;
/** ユーザーの表ができる前から、プロジェクトがある DB */
const { db, sqlite, migrate } = createDb("0012");

async function createKey(kid: string) {
  const { privateKey, publicKey } = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as { privateKey: CryptoKey; publicKey: CryptoKey };
  const jwk = async (key: CryptoKey) =>
    ({ ...(await crypto.subtle.exportKey("jwk", key)), kid, alg: "RS256" }) as Key;
  return { secret: await jwk(privateKey), open: await jwk(publicKey) };
}

beforeAll(async () => {
  const addProject = sqlite.prepare(
    "INSERT INTO projects (id, name, name_key, user_id, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  addProject.run("p2", "新しい", "新しい", "me@example.com", 2);
  addProject.run("p1", "古い", "古い", "me@example.com", 1);
  addProject.run("p3", "他人", "他人", "other@example.com", 3);
  migrate("0012");
  const key = await createKey("a");
  real = key.secret;
  fake = (await createKey("a")).secret;
  vi.stubGlobal("fetch", async (url: string) => {
    expect(url).toBe(`${ISSUER}/cdn-cgi/access/certs`);
    return Response.json({ keys: [key.open] });
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const claims = () => ({
  iss: ISSUER,
  aud: [AUDIENCE],
  email: "Me@example.com",
  exp: Math.floor(Date.now() / 1000) + 60,
});

const request = async (path: string, token?: string, host = "memori.example", init?: RequestInit) =>
  app.request(
    `https://${host}/api${path}`,
    { ...init, headers: { ...init?.headers, ...(token && { "Cf-Access-Jwt-Assertion": token }) } },
    { DB: db },
  );

/** 無い API は、本人確認を通れば 404 になる */
const statusWith = async (token?: string, host?: string) =>
  (await request("/nothing", token, host)).status;

const tokenOf = (email: string) => sign({ ...claims(), email }, real, "RS256");

test("Access が署名したトークンだけを通す", async () => {
  expect(await statusWith(await sign(claims(), real, "RS256"))).toBe(404);
  expect(await statusWith(await sign({ ...claims(), aud: [MCP_AUDIENCE] }, real, "RS256"))).toBe(404);
  expect(await statusWith(await sign(claims(), fake, "RS256"))).toBe(401);
  expect(await statusWith()).toBe(401);
  expect(await statusWith("a.b.c")).toBe(401);
});

test.each([
  ["別のアプリ向け", { aud: ["other"] }],
  ["別の発行元", { iss: "https://other.cloudflareaccess.com" }],
  ["期限切れ", { exp: 1 }],
  ["メールアドレスなし", { email: undefined }],
])("%sのトークンは断る", async (_, override) => {
  expect(await statusWith(await sign({ ...claims(), ...override }, real, "RS256"))).toBe(401);
});

test("手元だけは、トークンなしで使える", async () => {
  expect(await statusWith(undefined, "localhost")).toBe(404);
  expect(await statusWith(undefined, "localhost.example.com")).toBe(401);
});

test("前からプロジェクトがある人に ID を発行し、最初の人を管理者にする", async () => {
  const users = sqlite
    .prepare("SELECT id, email, role, active FROM users WHERE email LIKE '%@example.com' ORDER BY email")
    .all();
  expect(users).toMatchObject([
    { email: "me@example.com", role: "admin", active: 1 },
    { email: "other@example.com", role: "member", active: 1 },
  ]);
  const owners = sqlite.prepare("SELECT user_id FROM projects WHERE id <> 'p3' GROUP BY user_id").all();
  expect(owners).toEqual([{ user_id: users[0]!.id }]);
  expect(users[1]!.id).not.toBe(users[0]!.id);
});

test("ID ができる前のプロジェクトも、できた後のプロジェクトも使える", async () => {
  const token = await tokenOf("me@example.com");
  const res = await request("/projects", token, undefined, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "追加" }),
  });
  expect(res.status).toBe(201);
  const list = await request("/projects", token);
  expect(await list.json()).toEqual([{ name: "古い" }, { name: "新しい" }, { name: "追加" }]);
  expect((await request("/projects/古い/pages", token)).status).toBe(200);
  expect((await request("/projects/他人/pages", token)).status).toBe(404);
});

test("Access を通れても、ユーザーに無い人と外した人は使えない", async () => {
  expect(await statusWith(await tokenOf("stranger@example.com"))).toBe(403);
  const token = await tokenOf("other@example.com");
  expect(await statusWith(token)).toBe(404);
  sqlite.exec("UPDATE users SET active = 0 WHERE email = 'other@example.com'");
  expect(await statusWith(token)).toBe(403);
});
