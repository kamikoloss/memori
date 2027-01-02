import * as Y from "yjs";
import {
  type ClientMessage,
  type LiveStatus,
  pack,
  type ServerMessage,
  STATE,
  UPDATE,
  unpack,
} from "../src/live.ts";
import { titleOf } from "../src/syntax.ts";
import {
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  type Page,
  type SaveRequest,
  type SaveResponse,
} from "../src/types.ts";
import { docFrom, normalizeText, setText, textOf, updateTo } from "../src/ytext.ts";

/** 部屋が、休止や再起動をまたいで覚えておくもの */
export interface RoomRecord {
  state: Uint8Array;
  epoch: string;
  /** state の元になった、DB の version */
  version: number;
  /** state が DB にも保存できている */
  clean: boolean;
}

export interface Peer {
  readonly id: string;
  readonly state: unknown;
  send(message: ServerMessage): Promise<void>;
  close(code?: number, reason?: string): void;
  setState(state: unknown): void;
}

export interface PeerState {
  /** この項目ができる前からつながっている画面には無い */
  userId?: string;
  projectId: string;
  titleEditing: boolean;
}

interface Options {
  store: {
    get(): Promise<RoomRecord | null>;
    put(record: RoomRecord): Promise<void>;
    clear(): Promise<void>;
    /** DB に保存できていない本文が使っているファイルを、消されないようにする。put で clean になるか、clear で終わる */
    hold(text: string): Promise<void>;
  };
  find(): Promise<Page | null>;
  save(body: SaveRequest): Promise<SaveResponse>;
  peers(): Peer[];
  delay?: number;
  retryDelay?: number;
}

/** 文書が作り直されたので、つなぎ直してもらう */
const CLOSE_RESET = 4001;

const stateOf = (peer: Peer) => peer.state as PeerState | undefined;

function problemOf(text: string): LiveStatus | null {
  const title = titleOf(text);
  if (!title) return "untitled";
  return title.length > MAX_TITLE_LENGTH || text.length > MAX_TEXT_LENGTH ? "toolong" : null;
}

/**
 * 1つのページを開いている画面の集まり。更新はすぐにほかの画面へ配り、入力が落ち着いたら DB に保存する。
 * 正しい内容は DB にあり、ここに無い変更(リンクの書き換えなど)が DB に入ったら取り込む
 */
export class PageRoom {
  closed = false;
  private doc = new Y.Doc();
  private epoch = crypto.randomUUID() as string;
  private version = 0;
  private title = "";
  /** DB の version と同じ内容。分からなければ null */
  private base: Uint8Array | null = null;
  private linksSettled = true;
  private changed = false;
  private stale = false;
  private status: LiveStatus = "saved";
  /** 画面ごとに、受け取ったがまだ保存していない最後の番号 */
  private readonly received = new Map<string, number>();
  /** 文書を作り直したときに切った画面。遅れて届く、前の文書への更新は受け取らない */
  private readonly kicked = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;

  private constructor(private readonly options: Options) {}

  /** ページが無ければ null。まだ保存していない新しいページなら isNew を付ける */
  static async open(options: Options, isNew: boolean): Promise<PageRoom | null> {
    const [record, page] = await Promise.all([options.store.get(), options.find()]);
    if (!page && !(record ? record.version === 0 : isNew)) {
      if (record) await options.store.clear();
      return null;
    }
    const room = new PageRoom(options);
    if (record) {
      room.doc = docFrom(record.state);
      room.epoch = record.epoch;
      room.version = record.version;
      room.base = record.clean ? record.state : null;
      room.changed = !record.clean;
      if (page) await room.pull(page);
    } else if (page) {
      await room.seed(page);
    }
    room.linksSettled = page?.linksSettled ?? true;
    room.title = page?.title ?? "";
    if (room.changed || !room.linksSettled) room.schedule(0);
    return room;
  }

  private get text() {
    return textOf(this.doc).toString();
  }

  async join(peer: Peer) {
    await peer.send({ type: "hello", epoch: this.epoch, status: this.status });
    await peer.send(pack(STATE, Y.encodeStateAsUpdate(this.doc)));
  }

  async receive(peer: Peer, message: ClientMessage) {
    if (this.kicked.has(peer.id)) return;
    if (message instanceof Uint8Array) {
      const { head, body: update } = unpack(message);
      Y.applyUpdate(this.doc, update);
      this.received.set(peer.id, head);
      this.changed = true;
      this.schedule(this.options.delay ?? 1000);
      await this.broadcast(pack(UPDATE, update), peer);
    } else if (message.type === "title") {
      this.setTitleEditing(peer, message.editing);
      // 未保存の内容があれば、その保存のときに一緒に書き換わる
      if (!message.editing && !this.linksSettled && !this.changed) await this.start();
    } else {
      this.setTitleEditing(peer, false);
      await this.start();
      await peer.send({ type: "flushed" });
    }
  }

  async leave(peer: Peer) {
    this.received.delete(peer.id);
    this.setTitleEditing(peer, false);
    await this.start();
    if (this.closed || this.options.peers().some((p) => p.id !== peer.id)) return;
    // 保存できない内容のまま全員が離れたら、その変更は捨てる
    if (this.status !== "saved" && this.status !== "error") {
      this.close();
      await this.options.store.clear();
    }
  }

  /** DB が変わったので取り込む。保存どうしが互いを待たないよう、終わるのは待たない */
  refresh() {
    this.stale = true;
    void this.start();
  }

  async remove() {
    this.close();
    await this.options.store.clear();
    for (const peer of this.options.peers()) {
      await peer.send({ type: "deleted" });
      peer.close(1000, "deleted");
    }
  }

  private close() {
    this.closed = true;
    clearTimeout(this.timer);
  }

  private setTitleEditing(peer: Peer, titleEditing: boolean) {
    const state = stateOf(peer);
    if (state && state.titleEditing !== titleEditing) peer.setState({ ...state, titleEditing });
  }

  private async broadcast(message: ServerMessage, except?: Peer) {
    for (const peer of this.options.peers()) {
      // 切れかけの相手に送れなくても、ほかの相手には届ける
      if (peer.id !== except?.id) await peer.send(message).catch(() => {});
    }
  }

  private async setStatus(status: LiveStatus) {
    if (status === this.status) return;
    this.status = status;
    await this.broadcast({ type: "status", status });
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (!this.closed) this.timer = setTimeout(() => void this.start(), ms);
  }

  private start(): Promise<void> {
    clearTimeout(this.timer);
    this.running ??= this.run()
      .catch(async (e) => {
        console.error(e);
        this.changed = true;
        this.schedule(this.options.retryDelay ?? 5000);
        await this.options.store.hold(this.text).catch(console.error);
        await this.setStatus("error");
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async run() {
    while (!this.closed) {
      if (this.stale) {
        this.stale = false;
        const page = await this.options.find();
        if (page) await this.pull(page);
        else if (this.version > 0) await this.remove();
        continue;
      }
      const titleEditing = this.options.peers().some((p) => stateOf(p)?.titleEditing);
      if (!this.changed && (this.linksSettled || titleEditing)) return;
      if (await this.save(titleEditing)) return;
    }
  }

  /** 続けても進まなければ true を返す */
  private async save(titleEditing: boolean): Promise<boolean> {
    const { text } = this;
    const state = Y.encodeStateAsUpdate(this.doc);
    const received = new Map(this.received);
    if (this.changed) {
      this.changed = false;
      // DB より先に残す。逆だと、間で止まったときに同じ変更を二重に取り込んでしまう
      await this.persist(state, false);
    }
    const problem = problemOf(text);
    if (problem) {
      this.changed = true;
      await this.options.store.hold(text);
      await this.setStatus(problem);
      return true;
    }
    const result = await this.options.save({ text, baseVersion: this.version, titleEditing });
    if (this.closed) return true;
    if (!result.ok) {
      this.changed = true;
      if (result.reason === "duplicate") {
        // 入力途中のタイトルが偶然重なっただけかもしれないので、次の入力でまた試す
        if (this.text !== text) return false;
        await this.options.store.hold(text);
        await this.setStatus("duplicate");
        return true;
      }
      if (result.page) await this.pull(result.page);
      else await this.remove();
      return false;
    }

    const title = titleOf(text);
    if (!titleEditing) this.linksSettled = !result.more;
    else if (this.version === 0 || title !== this.title) this.linksSettled = false;
    this.title = title;
    this.version = result.version;
    this.base = state;
    await this.persist(state, true);
    await this.setStatus("saved");
    for (const peer of this.options.peers()) {
      const message: ServerMessage = {
        type: "saved",
        ack: received.get(peer.id) ?? 0,
        version: result.version,
        title,
        related: result.related,
      };
      await peer.send(message).catch(() => {});
    }
    return false;
  }

  private persist(state: Uint8Array, clean: boolean) {
    const { epoch, version } = this;
    return this.options.store.put({ state, epoch, version, clean });
  }

  /** DB の内容を取り込む。まだ保存していない変更は残す */
  private async pull(page: Page) {
    if (page.version === this.version) return;
    const text = normalizeText(page.text);
    if (text === this.text) {
      this.base = Y.encodeStateAsUpdate(this.doc);
    } else if (this.base) {
      const base = docFrom(this.base);
      // 同じ場所に入った文字は、番号の小さいほうが前になる。末尾で入力中の行に、足されたメモが割り込まないようにする
      base.clientID = 0xfff00000 + Math.floor(Math.random() * 0x100000);
      const update = updateTo(base, text);
      this.base = Y.encodeStateAsUpdate(base);
      Y.applyUpdate(this.doc, update);
      await this.broadcast(pack(UPDATE, update));
    } else {
      await this.reset(page);
      return;
    }
    this.version = page.version;
    this.linksSettled = page.linksSettled;
    this.changed = true;
  }

  /** 文書を作り直す。画面に残っている未保存の変更は、つなぎ直したときに画面側が混ぜる */
  private async reset(page: Page) {
    await this.seed(page);
    for (const peer of this.options.peers()) {
      this.kicked.add(peer.id);
      peer.close(CLOSE_RESET, "reset");
    }
  }

  private async seed(page: Page) {
    this.doc = new Y.Doc();
    setText(this.doc, normalizeText(page.text));
    this.epoch = crypto.randomUUID();
    this.version = page.version;
    this.linksSettled = page.linksSettled;
    this.base = Y.encodeStateAsUpdate(this.doc);
    this.changed = false;
    this.received.clear();
    await this.persist(this.base, true);
  }
}
