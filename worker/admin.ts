import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { UserList } from "../src/types.ts";
import { type AppEnv, requireAdmin } from "./access.ts";
import { readPolicy } from "./policy.ts";
import { kickUser } from "./rooms.ts";
import { addUser, listUsers, removeUser, setRole } from "./users.ts";

const MAX_EMAIL_LENGTH = 254;

function parseEmail(body: unknown): string {
  const { email: input } = (body ?? {}) as Record<string, unknown>;
  const email = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (email.length > MAX_EMAIL_LENGTH || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]+$/.test(email)) {
    throw new HTTPException(400, { message: "メールアドレスの形になっていません" });
  }
  return email;
}

const notChanged = () => new HTTPException(409, { message: "自分自身や、もういない人は変えられません" });

async function userList(env: AppEnv["Bindings"], me: string, write: boolean): Promise<UserList> {
  const users = await listUsers(env.DB);
  const { state, emails } = await readPolicy(env.ACCESS_API_TOKEN, users, write);
  const known = new Set(users.map((u) => u.email));
  return {
    access: state,
    users: users.map(({ id, email, role, active }) => ({
      id,
      email,
      role,
      active: active === 1,
      me: id === me,
      synced: state === "ok" ? emails.has(email) === (active === 1) : null,
    })),
    unknown: [...emails].filter((email) => !known.has(email)),
  };
}

/** 使える人の管理。どれも変えた後の一覧を返す。先に DB を変え、続けて Access のポリシーを合わせる */
export const admin = new Hono<AppEnv>();
admin.use(requireAdmin);
admin.get("/", async (c) => c.json(await userList(c.env, c.get("userId"), false)));
admin.post("/", async (c) => {
  const email = parseEmail(await c.req.json().catch(() => null));
  if (!(await addUser(c.env.DB, email))) {
    throw new HTTPException(409, { message: "すでに追加されています" });
  }
  return c.json(await userList(c.env, c.get("userId"), true), 201);
});
/** Access に反映できていない分をやり直す */
admin.post("/sync", async (c) => c.json(await userList(c.env, c.get("userId"), true)));
admin.patch("/:id", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { role?: unknown } | null;
  const role = body?.role;
  if (role !== "admin" && role !== "member") {
    throw new HTTPException(400, { message: "役割が不正です" });
  }
  if (!(await setRole(c.env.DB, c.get("userId"), c.req.param("id"), role))) throw notChanged();
  return c.json(await userList(c.env, c.get("userId"), false));
});
admin.delete("/:id", async (c) => {
  const id = c.req.param("id");
  if (!(await removeUser(c.env.DB, c.get("userId"), id))) throw notChanged();
  // 開いたままの画面からも、編集できないようにする
  await kickUser(c.env.DB, id);
  return c.json(await userList(c.env, c.get("userId"), true));
});
