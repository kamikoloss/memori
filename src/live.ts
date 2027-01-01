import type { Related } from "./types.ts";

/** 同じページを開いている画面と、そのページの部屋(Worker 側)がやりとりするもの */

export type LiveStatus = "saved" | "untitled" | "duplicate" | "toolong" | "error";

export type ClientMessage =
  /** 通し番号の付いた Yjs の更新。保存されると、その番号が saved で返る */
  | Uint8Array
  /** カーソルがタイトルの行に入った、または離れた */
  | { type: "title"; editing: boolean }
  /** タイトルも打ち終えたものとして、すぐに保存する。終わると flushed が返る */
  | { type: "flush" };

export type ServerMessage =
  /** STATE は hello の次に届く文書の全体。UPDATE はほかの画面での更新 */
  | Uint8Array
  /** epoch が前と違えば、文書が作り直されていて、Yjs の更新をそのまま混ぜられない */
  | { type: "hello"; epoch: string; status: LiveStatus }
  | { type: "saved"; ack: number; version: number; title: string; related?: Related }
  | { type: "status"; status: LiveStatus }
  | { type: "flushed" }
  | { type: "deleted" }
  /** プロジェクトの名前が変わった */
  | { type: "renamed"; project: string };

/** サーバーからの更新の種類 */
export const STATE = 0;
export const UPDATE = 1;

const HEADER = 4;

/** 更新の前に数を1つ(4バイト)付ける。画面からは通し番号、サーバーからは種類 */
export function pack(head: number, body: Uint8Array): Uint8Array {
  const message = new Uint8Array(HEADER + body.length);
  new DataView(message.buffer).setUint32(0, head);
  message.set(body, HEADER);
  return message;
}

export function unpack(message: Uint8Array): { head: number; body: Uint8Array } {
  const head = new DataView(message.buffer, message.byteOffset).getUint32(0);
  return { head, body: message.subarray(HEADER) };
}
