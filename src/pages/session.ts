import * as Y from "yjs";
import { type ClientMessage, type LiveStatus, pack, type ServerMessage, STATE, unpack } from "../live";
import type { Page } from "../types";
import { docFrom, setText, textOf, updateTo } from "../ytext";

/** offline は、つながっていないが編集は続けられる状態 */
export type SessionStatus = LiveStatus | "pending" | "offline";

/** void/ws の connect() が返すもののうち、ここで使う部分 */
export interface Socket {
  send(message: ClientMessage): void;
  close(): void;
  on(type: "message", handler: (message: ServerMessage) => void): unknown;
  on(type: "close", handler: () => void): unknown;
}

interface Options {
  page: Pick<Page, "version" | "text">;
  connect: (isNew: () => boolean) => Socket;
  onStatus: (status: SessionStatus) => void;
  onSaved: (saved: Extract<ServerMessage, { type: "saved" }>) => void;
  onDeleted: () => void;
  /** プロジェクトの名前が変わった */
  onRenamed: (project: string) => void;
  /** つながった。切れてつなぎ直したときも呼ぶ */
  onReady?: () => void;
  /** つながらないまま切れた。ログインの期限切れかもしれない */
  onUnreachable: () => void;
  /** 更新をまとめて送る間隔 */
  delay?: number;
  /** 切れてから offline と知らせるまでの時間。すぐつながり直すときに表示をちらつかせない */
  offlineDelay?: number;
  flushTimeout?: number;
}

/** サーバーから届いた更新に付ける印 */
const REMOTE = Symbol("remote");

/**
 * 開いているページを、ほかの画面と同じ内容に保つ。
 * 手元の編集はすぐ画面に出し、つながっていなくても続けられる。つながったときに、ほかの画面の編集と混ぜる
 */
export class PageSession {
  /** 編集中の本文。文書が作り直されると入れ替わり、onText で知らせる */
  text: Y.Text;
  onText: ((text: Y.Text) => void) | undefined;
  private doc: Y.Doc;
  /** サーバーにあると分かっている内容。文書が作り直されたとき、手元だけの変更を取り出すために使う */
  private base: Y.Doc;
  private epoch: string | null = null;
  private helloEpoch = "";
  /** 一度でも DB にあったか。無ければ、最初の編集までつながない */
  private stored: boolean;
  private socket: Socket | undefined;
  private ready = false;
  private queue: Uint8Array[] = [];
  /** 送ったが、まだ保存されていない更新 */
  private sent: { n: number; update: Uint8Array }[] = [];
  private n = 0;
  private titleEditing = false;
  private serverStatus: LiveStatus = "saved";
  private offline = false;
  private status: SessionStatus = "saved";
  private ended = true;
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private offlineTimer: ReturnType<typeof setTimeout> | undefined;
  private flushed: (() => void)[] = [];

  constructor(private readonly options: Options) {
    const { text, version } = options.page;
    this.stored = version > 0;
    this.doc = new Y.Doc();
    setText(this.doc, text);
    this.base = this.stored ? docFrom(Y.encodeStateAsUpdate(this.doc)) : new Y.Doc();
    this.text = textOf(this.doc);
    this.watch();
  }

  /** まだ保存されていない変更がある */
  get dirty() {
    return this.queue.length > 0 || this.sent.length > 0;
  }

  /** 保存されているページならつなぐ。返り値で終える */
  start(): () => void {
    this.ended = false;
    if (this.stored || this.dirty) this.open();
    return () => this.stop();
  }

  edit(text: string) {
    setText(this.doc, text);
  }

  setTitleEditing(titleEditing: boolean) {
    if (titleEditing === this.titleEditing) return;
    this.titleEditing = titleEditing;
    this.sendQueue();
    if (this.ready) this.socket?.send({ type: "title", editing: titleEditing });
  }

  /** 待っている変更をすぐに保存し、終わるまで待つ。つながらなければ、あきらめて戻る */
  async flush(): Promise<void> {
    this.titleEditing = false;
    if (!this.socket || this.offline || (!this.ready && !this.dirty)) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.options.flushTimeout ?? 5000);
      this.flushed.push(() => {
        clearTimeout(timer);
        resolve();
      });
      this.requestFlush();
    });
  }

  stop() {
    this.ended = true;
    this.ready = false;
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    this.clearOffline();
    this.socket?.close();
    this.socket = undefined;
  }

  private watch() {
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      this.queue.push(update);
      this.sendTimer ??= setTimeout(() => this.sendQueue(), this.options.delay ?? 50);
      if (!this.socket && !this.ended) this.open();
      this.updateStatus();
    });
  }

  private open() {
    if (this.socket) return;
    const socket = this.options.connect(() => !this.stored);
    this.socket = socket;
    const current = <T extends unknown[]>(handler: (...args: T) => void) => (...args: T) => {
      if (this.socket === socket) handler(...args);
    };
    socket.on("message", current((message) => this.receive(message)));
    socket.on("close", current(() => {
      if (!this.ready) this.options.onUnreachable();
      this.ready = false;
      this.waitOffline();
    }));
    this.waitOffline();
  }

  private waitOffline() {
    this.offlineTimer ??= setTimeout(() => {
      this.offline = true;
      this.updateStatus();
    }, this.options.offlineDelay ?? 2000);
  }

  private clearOffline() {
    this.offline = false;
    clearTimeout(this.offlineTimer);
    this.offlineTimer = undefined;
  }

  private receive(message: ServerMessage) {
    if (message instanceof Uint8Array) {
      const { head, body } = unpack(message);
      if (head === STATE) this.sync(body);
      else if (this.ready) {
        Y.applyUpdate(this.base, body);
        Y.applyUpdate(this.doc, body, REMOTE);
      }
      return;
    }
    switch (message.type) {
      case "hello":
        this.helloEpoch = message.epoch;
        this.serverStatus = message.status;
        break;
      case "saved":
        this.stored = true;
        while (this.sent[0] && this.sent[0].n <= message.ack) {
          Y.applyUpdate(this.base, this.sent.shift()!.update);
        }
        this.options.onSaved(message);
        this.updateStatus();
        break;
      case "status":
        this.serverStatus = message.status;
        this.updateStatus();
        break;
      case "flushed":
        for (const resolve of this.flushed.splice(0)) resolve();
        break;
      case "deleted":
        this.stop();
        this.options.onDeleted();
        break;
      case "renamed":
        this.options.onRenamed(message.project);
    }
  }

  /** つながった。サーバーの内容を取り込み、サーバーに無い手元の変更を送る */
  private sync(state: Uint8Array) {
    const pending = this.dirty;
    this.queue = [];
    this.sent = [];
    if (this.epoch === this.helloEpoch) {
      Y.applyUpdate(this.base, state);
      Y.applyUpdate(this.doc, state, REMOTE);
      if (pending) {
        this.queue.push(Y.encodeStateAsUpdate(this.doc, Y.encodeStateVectorFromUpdate(state)));
      }
    } else {
      this.epoch = this.helloEpoch;
      const server = docFrom(state);
      if (pending) {
        Y.applyUpdate(this.doc, updateTo(this.base, textOf(server).toString()), REMOTE);
      }
      const merged = pending ? this.text.toString() : null;
      this.base = docFrom(state);
      this.doc.destroy();
      this.doc = server;
      this.text = textOf(server);
      this.watch();
      if (merged !== null) setText(server, merged);
      this.onText?.(this.text);
    }
    this.ready = true;
    this.options.onReady?.();
    this.clearOffline();
    this.sendQueue();
    if (this.titleEditing) this.socket?.send({ type: "title", editing: true });
    if (this.flushed.length) this.requestFlush();
    this.updateStatus();
  }

  private sendQueue() {
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    if (!this.ready || !this.queue.length) return;
    const update = Y.mergeUpdates(this.queue.splice(0));
    this.sent.push({ n: ++this.n, update });
    this.socket?.send(pack(this.n, update));
  }

  private requestFlush() {
    this.sendQueue();
    if (this.ready) this.socket?.send({ type: "flush" });
  }

  private updateStatus() {
    let status: SessionStatus = this.serverStatus;
    if (this.offline) status = "offline";
    else if (status === "saved" && this.dirty) status = "pending";
    if (status === this.status) return;
    this.status = status;
    this.options.onStatus(status);
  }
}
