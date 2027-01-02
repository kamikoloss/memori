import type { CloudEnv } from "void";
import type { DurableObjectStorage } from "void/cloudflare";
import { defineRoom, type RoomController } from "void/ws";
import type { ClientMessage, ServerMessage } from "../../../../../src/live.ts";
import { authenticate } from "../../../../access.ts";
import { getPage, savePage } from "../../../../pages.ts";
import { findProject } from "../../../../projects.ts";
import { PageRoom, type Peer, type PeerState } from "../../../../room.ts";
import { notifyRelinked } from "../../../../rooms.ts";
import { roomStore } from "../../../../store.ts";

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

interface Context {
  id: string;
  env: CloudEnv["Bindings"];
  storage: DurableObjectStorage;
  room: RoomController<ServerMessage>;
}

/** 同じ isolate に複数の部屋が入りうるので、部屋ごとの storage を鍵にする */
const rooms = new WeakMap<DurableObjectStorage, Promise<PageRoom | null>>();

/** 使えなくなった人の画面を切る。つなぎ直そうとしても、onBeforeConnect が断る */
async function closeRemoved({ env, room }: Pick<Context, "env" | "room">) {
  const peers = [...room.getConnections()] as Peer[];
  const { results } = await env.DB.prepare(
    "SELECT id FROM users WHERE active = 0 AND id IN (SELECT value FROM json_each(?1))",
  )
    .bind(JSON.stringify(peers.map((peer) => (peer.state as PeerState).userId ?? "")))
    .all<{ id: string }>();
  const removed = new Set(results.map((r) => r.id));
  for (const peer of peers) {
    if (removed.has((peer.state as PeerState).userId ?? "")) peer.close(4003, "removed");
  }
}

function openRoom(ctx: Context, projectId: string, isNew: boolean): Promise<PageRoom | null> {
  const { id, env, storage, room: controller } = ctx;
  const create = () =>
    PageRoom.open(
      {
        store: roomStore(storage, env.DB, id),
        find: () => getPage(env.DB, projectId, id),
        save: async (body) => {
          const result = await savePage(env.DB, projectId, id, body, notifyRelinked(env.DB));
          // 保存はできているので、ここで失敗しても保存の失敗にはしない
          await closeRemoved(ctx).catch(console.error);
          return result;
        },
        peers: () => [...controller.getConnections()],
      },
      isNew,
    );
  const previous = rooms.get(storage) ?? Promise.resolve(null);
  const next = previous.catch(() => null).then((room) => (room && !room.closed ? room : create()));
  rooms.set(storage, next);
  return next;
}

const projectOf = (peer: Peer) => (peer.state as PeerState).projectId;

const clientMessage = (value: unknown): ClientMessage | null => {
  if (value instanceof Uint8Array) return value.length > 4 ? value : null;
  const { type, editing } = (value ?? {}) as { type?: unknown; editing?: unknown };
  if (type === "title" && typeof editing === "boolean") return { type, editing };
  return type === "flush" ? { type } : null;
};

const schema = <T>(parse: (value: unknown) => T | null) => ({
  "~standard": {
    version: 1 as const,
    vendor: "memori",
    validate: (value: unknown) => {
      const parsed = parse(value);
      return parsed === null ? { issues: [{ message: "形式が不正です" }] } : { value: parsed };
    },
    types: undefined as { input: T; output: T } | undefined,
  },
});

/** 1つのページを同時に編集する部屋。中身は worker/room.ts */
export default defineRoom({
  name: "page-room",
  // プロジェクト名が変わっても、同じ部屋につながるようにする
  key: ({ params }) => params.id ?? "",
  messages: { client: schema(clientMessage), server: schema((value) => value as ServerMessage) },

  async onBeforeConnect(ctx) {
    const { id = "", project = "" } = ctx.params;
    const { host } = new URL(ctx.request.url);
    // WebSocket には CORS が効かないので、ほかのサイトからの接続を自分で断る
    const origin = ctx.request.headers.get("Origin");
    if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) {
      return new Response("Forbidden", { status: 403 });
    }
    const user = await authenticate(ctx.request, ctx.env.DB);
    if (user === 401) return new Response("Unauthorized", { status: 401 });
    if (user === 403) return new Response("Forbidden", { status: 403 });
    const projectId = UUID_RE.test(id) ? await findProject(ctx.env.DB, user.id, project) : null;
    if (!projectId) return new Response("Not Found", { status: 404 });
    const page = await ctx.env.DB.prepare("SELECT project_id AS projectId FROM pages WHERE id = ?1")
      .bind(id)
      .first<{ projectId: string }>();
    // まだ保存していないページは DB に無いので、先に開いている画面と比べる
    const others = [...ctx.room.getConnections()].filter((c) => c.id !== ctx.connection.id);
    const owners = [...(page ? [page.projectId] : []), ...others.map(projectOf)];
    if (owners.some((owner) => owner !== projectId)) return new Response("Not Found", { status: 404 });
    ctx.connection.setState({ userId: user.id, projectId, titleEditing: false } satisfies PeerState);
  },

  async onConnect(ctx) {
    const isNew = new URL(ctx.request.url).searchParams.has("new");
    const room = await openRoom(ctx, projectOf(ctx.connection), isNew);
    if (room) await room.join(ctx.connection);
    else {
      await ctx.connection.send({ type: "deleted" });
      ctx.connection.close(1000, "deleted");
    }
  },

  async onMessage(ctx, message) {
    const room = await openRoom(ctx, projectOf(ctx.connection), false);
    await room?.receive(ctx.connection, message);
  },

  async onClose(ctx) {
    const room = await openRoom(ctx, projectOf(ctx.connection), false);
    await room?.leave(ctx.connection);
  },

  actions: {
    async refresh(ctx) {
      const [peer] = ctx.room.getConnections();
      // 誰も開いていなければ、次に開いたときに DB と比べる
      if (peer) (await openRoom(ctx as Context, projectOf(peer as Peer), false))?.refresh();
    },
    async settle(ctx, projectId: string) {
      (await openRoom(ctx as Context, projectId, false))?.refresh();
    },
    async remove(ctx) {
      const room = await rooms.get(ctx.storage);
      if (room && !room.closed) return room.remove();
      const { id, env, storage } = ctx as Context;
      await roomStore(storage, env.DB, id).clear();
      for (const peer of ctx.room.getConnections()) {
        await peer.send({ type: "deleted" });
        peer.close(1000, "deleted");
      }
    },
    async kick(ctx) {
      await closeRemoved(ctx as Context);
    },
    async rename(ctx, project: string) {
      await ctx.room.broadcast({ type: "renamed", project });
    },
  },
});
