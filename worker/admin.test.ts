import { beforeEach, expect, test, vi } from "vitest";
import type { UserList } from "../src/types.ts";
import app from "./index.ts";
import { POLICY_URL } from "./policy.ts";
import { createDb } from "./testDb.ts";

// Worker の外では読み込めない部品を使っている
vi.mock("./rooms.ts", () => ({ kickUser: vi.fn() }));

const ME = "dev@localhost";
const TOKEN = "secret-token";
const rule = (email: string) => ({ email: { email } });
const group = { group: { id: "g" } };

let db: D1Database;
let sqlite: ReturnType<typeof createDb>["sqlite"];
let policy: Record<string, unknown> & { include: unknown[] };
let puts: Record<string, unknown>[];
let down: boolean;
let logs: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  ({ db, sqlite } = createDb());
  policy = {
    id: "policy",
    name: "memori",
    decision: "allow",
    include: [rule("Dev@localhost"), group],
    exclude: [],
    require: [{ geo: { country_code: "JP" } }],
    session_duration: "24h",
    reusable: true,
    created_at: "2027-01-01T00:00:00Z",
  };
  puts = [];
  down = false;
  logs = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe(POLICY_URL);
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
    if (down) {
      return Response.json({ success: false, errors: [{ code: 10000, message: ME }] }, { status: 403 });
    }
    if (init.method === "PUT") {
      const body = JSON.parse(init.body as string);
      puts.push(body);
      policy = { ...policy, ...body };
    }
    return Response.json({ success: true, result: policy });
  });
  await call("GET", "/me");
});

const call = (method: string, path: string, body?: unknown, user = ME, token: string | undefined = TOKEN) =>
  app.request(
    `http://localhost/api${path}`,
    {
      method,
      headers: {
        Cookie: `dev_user=${user}`,
        Origin: "http://localhost",
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { DB: db, ACCESS_API_TOKEN: token || undefined },
  );
const list = async (res: Response | Promise<Response>) => (await (await res).json()) as UserList;
const find = ({ users }: UserList, email: string) => users.find((u) => u.email === email)!;

test("管理者でない人には、読むことも変えることもさせない", async () => {
  const email = "member@example.com";
  expect(await (await call("GET", "/me", undefined, email)).json()).toEqual({ role: "member" });
  const { id } = find(await list(call("GET", "/users")), email);
  for (const [method, path, body] of [
    ["GET", "/users"],
    ["POST", "/users", { email: "x@example.com" }],
    ["POST", "/users/sync"],
    ["PATCH", `/users/${id}`, { role: "admin" }],
    ["DELETE", `/users/${id}`],
  ] as const) {
    expect((await call(method, path, body, email)).status).toBe(403);
  }
  expect(puts).toEqual([]);
  expect(find(await list(call("GET", "/users")), email)).toMatchObject({ role: "member", active: true });
});

test("追加すると、ほかの設定を保ったままポリシーに足す", async () => {
  const res = await call("POST", "/users", { email: " New@Example.com " });
  expect(res.status).toBe(201);
  expect(find(await list(res), "new@example.com")).toMatchObject({ role: "member", active: true, synced: true });
  expect(puts).toEqual([
    {
      name: "memori",
      decision: "allow",
      include: [rule("Dev@localhost"), group, rule("new@example.com")],
      exclude: [],
      require: [{ geo: { country_code: "JP" } }],
      session_duration: "24h",
    },
  ]);
  expect((await call("POST", "/users", { email: "new@example.com" })).status).toBe(409);
  for (const email of ["", "x", "a@b", "a@b.com,c@d.com", 1]) {
    expect((await call("POST", "/users", { email })).status).toBe(400);
  }
});

test("外すとすぐに使えなくなり、戻すと同じ ID で前のプロジェクトを使える", async () => {
  const email = "friend@example.com";
  const { id } = find(await list(call("POST", "/users", { email })), email);
  await call("POST", "/projects", { name: "友達の" }, email);
  await call("PATCH", `/users/${id}`, { role: "admin" });

  const removed = await list(call("DELETE", `/users/${id}`));
  expect(find(removed, email)).toMatchObject({ active: false, role: "member", synced: true });
  expect(policy.include).toEqual([rule("Dev@localhost"), group]);
  expect((await call("GET", "/projects", undefined, email)).status).toBe(403);

  expect(find(await list(call("POST", "/users", { email })), email)).toMatchObject({ id, role: "member" });
  expect(await (await call("GET", "/projects", undefined, email)).json()).toEqual([{ name: "友達の" }]);
});

test("自分自身は変えられず、2人の管理者が互いを外しても片方は残る", async () => {
  const other = "other@example.com";
  const added = await list(call("POST", "/users", { email: other }));
  const [me, them] = [find(added, ME).id, find(added, other).id];
  expect((await call("DELETE", `/users/${me}`)).status).toBe(409);
  expect((await call("PATCH", `/users/${me}`, { role: "member" })).status).toBe(409);
  await call("PATCH", `/users/${them}`, { role: "admin" });
  const statuses = await Promise.all([
    call("DELETE", `/users/${them}`),
    call("DELETE", `/users/${me}`, undefined, other),
  ]);
  expect(statuses.map((r) => r.status)).toContain(200);
  const admins = sqlite.prepare("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1").get();
  expect(admins).toEqual({ n: 1 });
});

test("Cloudflare に反映できなくても DB は変わり、後からやり直せる", async () => {
  const gone = "gone@example.com";
  const { id } = find(await list(call("POST", "/users", { email: gone })), gone);
  down = true;
  const late = "late@example.com";
  const failed = await list(call("POST", "/users", { email: late }));
  expect(failed.access).toBe("error");
  expect(find(failed, late)).toMatchObject({ active: true, synced: null });
  await call("DELETE", `/users/${id}`);
  expect((await call("GET", "/projects", undefined, gone)).status).toBe(403);
  // ログにメールアドレスやトークンを残さない
  expect(logs.mock.calls.flat().map(String).join()).not.toMatch(new RegExp(`@|${TOKEN}`));

  down = false;
  const before = await list(call("GET", "/users"));
  expect([find(before, late).synced, find(before, gone).synced]).toEqual([false, false]);
  const after = await list(call("POST", "/users/sync"));
  expect(after.users.every((u) => u.synced)).toBe(true);
  expect(policy.include).toEqual([rule("Dev@localhost"), group, rule(late)]);
});

test("DB に無いメールアドレスは、知らせるだけで消さない", async () => {
  policy.include.push(rule("manual@example.com"));
  const { unknown } = await list(call("POST", "/users/sync"));
  expect(unknown).toEqual(["manual@example.com"]);
  expect(puts).toEqual([]);
});

test("トークンが無い間は Cloudflare を呼ばず、DB だけを変える", async () => {
  const res = await list(call("POST", "/users", { email: "a@example.com" }, ME, ""));
  expect(res.access).toBe("unset");
  expect(find(res, "a@example.com")).toMatchObject({ active: true, synced: null });
  expect(puts).toEqual([]);
});
