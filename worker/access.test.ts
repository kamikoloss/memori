import { sign } from "hono/jwt";
import type { HonoJsonWebKey } from "hono/utils/jwt/jws";
import { beforeAll, expect, test, vi } from "vitest";
import { AUDIENCE, ISSUER } from "./access.ts";
import app from "./index.ts";

// Worker の外では読み込めない部品を使っている
vi.mock("./rooms.ts", () => ({}));

type Key = HonoJsonWebKey & { kid: string; alg: "RS256" };
let real: Key;
let fake: Key;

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

/** 無い API は、本人確認を通れば DB に触らず 404 になる */
const statusWith = async (token?: string, host = "memori.example") =>
  (
    await app.request(`https://${host}/api/nothing`, {
      headers: token ? { "Cf-Access-Jwt-Assertion": token } : {},
    })
  ).status;

test("Access が署名したトークンだけを通す", async () => {
  expect(await statusWith(await sign(claims(), real, "RS256"))).toBe(404);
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
