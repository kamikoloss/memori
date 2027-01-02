import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ClientMessage, ServerMessage } from "../src/live.ts";
import { PageSession, type SessionStatus, type Socket } from "../src/pages/session.ts";
import { titleOf } from "../src/syntax.ts";
import type { Page, SaveRequest, SaveResponse } from "../src/types.ts";
import { PageRoom, type Peer, type RoomRecord } from "./room.ts";

// 画面側(PageSession)と部屋(PageRoom)を、通信の代わりにキューでつないで一緒に試す

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = (ms = 3000) => vi.advanceTimersByTimeAsync(ms);

class Connection implements Peer, Socket {
  readonly id = crypto.randomUUID();
  state: unknown = { projectId: "p", titleEditing: false };
  open = true;
  private handlers = { message: (_: ServerMessage) => {}, close: () => {} };
  constructor(private readonly world: World) {}

  on(type: "message" | "close", handler: (...args: never[]) => void) {
    Object.assign(this.handlers, { [type]: handler });
  }
  /** Peer としてはサーバーから画面へ、Socket としては画面からサーバーへ送る */
  readonly toClient = async (message: ServerMessage) => {
    setTimeout(() => this.open && this.handlers.message(message), 10);
  };
  setState(state: unknown) {
    this.state = state;
  }
  send(message: never): Promise<void> {
    return this.toClient(message);
  }
  drop() {
    if (!this.open) return;
    this.open = false;
    this.world.connections.delete(this);
    this.handlers.close();
    void this.world.room?.leave(this);
  }
  close() {
    this.drop();
  }
}

/** DB と部屋。1つのページだけを持つ */
class World {
  page: Page | null = null;
  record: RoomRecord | null = null;
  room: PageRoom | null = null;
  online = true;
  failing = false;
  duplicate = "";
  saves: SaveRequest[] = [];
  connections = new Set<Connection>();

  constructor(text?: string) {
    if (text !== undefined) this.write(text);
  }

  /** 部屋を通さずに DB を書き換える */
  write(text: string, linksSettled = true) {
    const version = (this.page?.version ?? 0) + 1;
    this.page = { id: "x", title: titleOf(text), text, version, updatedAt: 0, linksSettled };
  }

  async save(body: SaveRequest): Promise<SaveResponse> {
    if (this.failing) throw new Error("DB に届かない");
    this.saves.push(body);
    const { page } = this;
    if (page?.text !== body.text) {
      if ((page?.version ?? 0) !== body.baseVersion) return { ok: false, reason: "conflict", page };
      if (titleOf(body.text) === this.duplicate) return { ok: false, reason: "duplicate" };
      this.write(body.text, !body.titleEditing);
    } else if (!body.titleEditing) page.linksSettled = true;
    return { ok: true, version: this.page!.version, updatedAt: 0 };
  }

  private opening: Promise<PageRoom | null> = Promise.resolve(null);
  enter(isNew: boolean) {
    this.opening = this.opening.then(() => this.create(isNew));
    return this.opening;
  }

  private async create(isNew: boolean) {
    if (this.room && !this.room.closed) return this.room;
    this.room = await PageRoom.open(
      {
        store: {
          get: async () => this.record,
          put: async (record) => void (this.record = record),
          clear: async () => void (this.record = null),
          hold: async () => {},
        },
        find: async () => this.page && { ...this.page },
        save: (body) => this.save(body),
        peers: () => [...this.connections],
      },
      isNew,
    );
    return this.room;
  }

  connect(isNew: () => boolean): Socket {
    // void/ws の connect() のように、切れてもつなぎ直して、同じものとして見せる
    const handlers: { message?: (m: ServerMessage) => void; close?: () => void } = {};
    let connection: Connection | undefined;
    let closed = false;
    const attempt = async () => {
      if (closed) return;
      if (!this.online) {
        handlers.close?.();
        setTimeout(attempt, 1000);
        return;
      }
      const mine = (connection = new Connection(this));
      mine.on("message", ((m: ServerMessage) => handlers.message?.(m)) as never);
      mine.on("close", () => {
        if (closed) return;
        handlers.close?.();
        setTimeout(attempt, 1000);
      });
      this.connections.add(mine);
      const room = await this.enter(isNew());
      if (room) await room.join(mine);
      else await mine.toClient({ type: "deleted" });
    };
    setTimeout(attempt, 10);
    return {
      on: (type, handler) => void Object.assign(handlers, { [type]: handler }),
      send: (message: ClientMessage) => {
        const mine = connection;
        setTimeout(async () => {
          if (mine?.open) await (await this.enter(false))?.receive(mine, message);
        }, 10);
      },
      close: () => {
        closed = true;
        connection?.drop();
      },
    };
  }

  setOnline(online: boolean) {
    this.online = online;
    if (!online) for (const connection of [...this.connections]) connection.drop();
  }

  /** 部屋がメモリから消える。つながっている画面はそのまま */
  hibernate() {
    // 消えた部屋のタイマーは、本番では動かない
    this.room?.["close"]();
    this.room = null;
  }
}

const sessions: (() => void)[] = [];
afterEach(() => {
  for (const stop of sessions.splice(0)) stop();
});

function open(world: World, page = world.page ?? { version: 0, text: "" }) {
  const events: string[] = [];
  let status: SessionStatus = "saved";
  const session = new PageSession({
    page: { ...page },
    connect: (isNew) => world.connect(isNew),
    onStatus: (next) => (status = next),
    onSaved: () => {},
    onDeleted: () => events.push("deleted"),
    onRenamed: () => {},
    onUnreachable: () => events.push("unreachable"),
  });
  sessions.push(session.start());
  return {
    session,
    events,
    get status() {
      return status;
    },
    get text() {
      return session.text.toString();
    },
    insert: (at: number, text: string) => session.text.insert(at, text),
    append: (text: string) => session.text.insert(session.text.length, text),
  };
}

it("編集がほかの画面にすぐ届き、1回にまとめて保存される", async () => {
  const world = new World("題\n");
  const [a, b] = [open(world), open(world)];
  await settle();
  a.append("あ");
  a.append("い");
  await settle(200);
  expect(b.text).toBe("題\nあい");
  expect(a.status).toBe("pending");
  expect(world.saves).toHaveLength(0);
  await settle();
  expect(world.page).toMatchObject({ text: "題\nあい", version: 2 });
  expect(world.saves).toHaveLength(1);
  expect(a.status).toBe("saved");
  expect(a.session.dirty).toBe(false);
});

it("同時に編集しても、どちらの変更も残る", async () => {
  const world = new World("題\n真ん中\n");
  const [a, b] = [open(world), open(world)];
  await settle();
  a.insert(2, "上\n");
  b.append("下");
  await settle();
  expect(a.text).toBe("題\n上\n真ん中\n下");
  expect(b.text).toBe(a.text);
  expect(world.page!.text).toBe(a.text);
});

it("つながる前に書いた分も、DB が先に進んでいても失われない", async () => {
  const world = new World("題\n本文\n");
  const old = world.page!;
  world.write("題\n新しい本文\n");
  const a = open(world, old);
  a.append("手元");
  await settle();
  expect(a.text).toBe("題\n新しい本文\n手元");
  expect(world.page!.text).toBe(a.text);
});

it("切れている間の両方の編集が、戻ったときに混ざる", async () => {
  const world = new World("題\n本文\n");
  const [a, b] = [open(world), open(world)];
  await settle();
  world.setOnline(false);
  a.append("Aの追記\n");
  b.insert(2, "Bの追記\n");
  await settle();
  expect(a.status).toBe("offline");
  expect(a.session.dirty).toBe(true);
  world.setOnline(true);
  await settle(5000);
  expect(a.text).toBe("題\nBの追記\n本文\nAの追記\n");
  expect(b.text).toBe(a.text);
  expect(world.page!.text).toBe(a.text);
  expect([a.status, b.status]).toEqual(["saved", "saved"]);
});

it("部屋がメモリから消えても、続きから編集できる", async () => {
  const world = new World("題\n");
  const [a, b] = [open(world), open(world)];
  await settle();
  a.append("1");
  await settle();
  world.hibernate();
  a.append("2");
  await settle();
  world.hibernate();
  b.append("3");
  await settle();
  expect([a.text, b.text, world.page!.text]).toEqual(Array(3).fill("題\n123"));
});

it("部屋が消えている間に DB が変わったら、開いている画面にも届く", async () => {
  const world = new World("題\n[旧] と [旧]\n終");
  const a = open(world);
  await settle();
  world.hibernate();
  world.write("題\n[新] と [新]\n終");
  a.append("わり");
  await settle();
  expect(a.text).toBe("題\n[新] と [新]\n終わり");
  expect(world.page!.text).toBe(a.text);
});

it("DB への保存の前や途中で止まっても、変更が消えたり二重になったりしない", async () => {
  for (const wrote of [false, true]) {
    const world = new World("題\n");
    const a = open(world);
    await settle();
    const record = { ...world.record! };
    a.append("追記");
    await settle();
    // 保存する前の目印のまま止まった
    world.setOnline(false);
    await settle(0);
    world.hibernate();
    world.record = { ...world.record!, clean: false, version: record.version };
    if (!wrote) world.page = { ...world.page!, text: "題\n", version: 1 };
    world.setOnline(true);
    await settle(5000);
    expect(a.text).toBe("題\n追記");
    expect(world.page!.text).toBe("題\n追記");
  }
});

it("止まっている間に DB も変わっていたら、文書を作り直して混ぜる", async () => {
  const world = new World("題\n本文\n");
  const [a, b] = [open(world), open(world)];
  await settle();
  world.failing = true;
  a.append("手元");
  await settle(2000);
  expect(a.status).toBe("error");
  world.hibernate();
  world.write("題\n本文(別)\n");
  world.failing = false;
  b.insert(2, "先頭\n");
  await settle(10_000);
  expect(a.text).toBe("題\n先頭\n本文(別)\n手元");
  expect(b.text).toBe(a.text);
  expect(world.page!.text).toBe(a.text);
  expect(a.session.dirty || b.session.dirty).toBe(false);
});

it("編集中にリンクが書き換わっても、両方残る", async () => {
  const world = new World("題\n[旧]\n");
  const a = open(world);
  await settle();
  a.append("続き");
  world.write("題\n[新しい名前]\n");
  world.room!.refresh();
  await settle();
  expect(a.text).toBe("題\n[新しい名前]\n続き");
  expect(world.page!.text).toBe(a.text);
});

it("末尾で入力中にメモが足されても、入力中の行に割り込まない", async () => {
  for (let i = 0; i < 20; i++) {
    const world = new World("題\n本文");
    const a = open(world);
    await settle();
    a.append("の続き");
    world.write("題\n本文\n06:40 メモ");
    world.room!.refresh();
    await settle();
    expect(a.text).toBe("題\n本文の続き\n06:40 メモ");
    expect(world.page!.text).toBe(a.text);
  }
});

it("新しいページは、書き始めるまで作らず、書いたら保存する", async () => {
  const world = new World();
  const a = open(world, { version: 0, text: "題\n" });
  await settle();
  expect(world.connections.size).toBe(0);
  a.append("本文");
  await settle();
  expect(world.page).toMatchObject({ text: "題\n本文", version: 1 });
  expect(a.text).toBe("題\n本文");
});

it("保存できない内容は知らせ、直したら保存する", async () => {
  const world = new World();
  world.duplicate = "重複";
  const a = open(world);
  a.append("\n本文");
  await settle();
  expect(a.status).toBe("untitled");
  world.hibernate();
  a.insert(0, "重複");
  await settle();
  expect(a.status).toBe("duplicate");
  expect(a.session.dirty).toBe(true);
  a.insert(2, "しない");
  await settle();
  expect(a.status).toBe("saved");
  expect(world.page!.text).toBe("重複しない\n本文");
});

it("保存できない変更は、全員が離れたら捨てる", async () => {
  const world = new World("題\n本文");
  const a = open(world);
  await settle();
  a.session.edit("\n本文");
  await settle();
  a.session.stop();
  await settle();
  const b = open(world);
  await settle();
  expect(b.text).toBe("題\n本文");
  expect(b.status).toBe("saved");
});

it("保存に失敗したら再試行する", async () => {
  const world = new World("題\n");
  const a = open(world);
  await settle();
  world.failing = true;
  a.append("追記");
  await settle();
  expect(a.status).toBe("error");
  world.failing = false;
  await settle(5000);
  expect(a.status).toBe("saved");
  expect(world.page!.text).toBe("題\n追記");
});

it("flush は、タイトルを打っている途中でも、リンクの書き換えまで終わらせる", async () => {
  const world = new World("題\n");
  const a = open(world);
  await settle();
  a.session.setTitleEditing(true);
  a.insert(1, "名");
  await settle();
  expect(world.saves.map((s) => s.titleEditing)).toEqual([true]);
  a.insert(2, "前");
  const done = a.session.flush();
  await settle(100);
  await done;
  expect(world.page).toMatchObject({ text: "題名前\n", linksSettled: true });
  expect(a.session.dirty).toBe(false);
});

it("どれかの画面がタイトルを打っている間は、リンクの書き換えを待つ", async () => {
  const world = new World("題\n");
  const [a, b] = [open(world), open(world)];
  await settle();
  a.session.setTitleEditing(true);
  a.insert(1, "名");
  await settle();
  b.append("本文");
  await settle();
  expect(world.page!.linksSettled).toBe(false);
  a.session.stop();
  await settle();
  expect(world.page!.linksSettled).toBe(true);
});

it("書き換えが残っていれば、開いたときに続きをする", async () => {
  const world = new World();
  world.write("題\n", false);
  open(world);
  await settle();
  expect(world.page!.linksSettled).toBe(true);
});

it("ページが消されたら、開いている画面に知らせ、作り直さない", async () => {
  const world = new World("題\n");
  const a = open(world);
  await settle();
  world.page = null;
  a.append("追記");
  await settle();
  expect(a.events).toContain("deleted");
  expect(world.page).toBeNull();
  expect(world.record).toBeNull();
});

it("でたらめに編集、切断、休止、書き換えを繰り返しても、最後は同じ内容になる", async () => {
  let seed = 1;
  const random = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  for (let round = 0; round < 40; round++) {
    const world = new World("題\nあいう\n😀えお\n");
    const clients = [open(world), open(world), open(world)];
    await settle(random(2) ? 3000 : 0);
    const marks: string[] = [];
    for (let step = 0; step < 25; step++) {
      const client = clients[random(3)]!;
      const mark = `<${step}>`;
      switch (random(8)) {
        case 0:
          world.setOnline(!world.online);
          break;
        case 1:
          // 休止するのは、未保存のものが無いときだけ
          if (world.record?.clean && !clients.some((c) => c.session.dirty)) world.hibernate();
          break;
        case 2:
          world.write(`${world.page!.text}DB${mark}\n`);
          marks.push(`DB${mark}`);
          world.room?.refresh();
          break;
        default: {
          // 絵文字の途中には挿入しない
          const at = client.text.indexOf("\n", random(client.text.length));
          client.insert(at < 0 ? client.text.length : at, mark);
          marks.push(mark);
        }
      }
      await settle(random(3) * 400);
    }
    world.setOnline(true);
    await settle(20_000);
    for (const client of clients) {
      expect(client.text).toBe(world.page!.text);
      expect(client.status).toBe("saved");
    }
    for (const mark of marks) {
      expect(world.page!.text.split(mark).length - 1, `${round} ${mark}`).toBe(1);
    }
    for (const stop of sessions.splice(0)) stop();
  }
});
