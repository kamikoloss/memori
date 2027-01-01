import * as Y from "yjs";

/** 同時編集の文書。本文は "text" という名前の Y.Text に入れる。ブラウザと Worker で使う */
export const textOf = (doc: Y.Doc) => doc.getText("text");

export const normalizeText = (text: string) => text.replace(/\r\n?/g, "\n");

export function docFrom(state?: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, state);
  return doc;
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** 前後の同じ部分を除いた1つの変更。絵文字などのサロゲートペアの途中では切らない */
function changeBetween(a: string, b: string, offset: number): TextChange | null {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  if (start && isHigh(a.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < max - start && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) {
    end++;
  }
  if (end && isLow(a.charCodeAt(a.length - end))) end--;
  return {
    from: offset + start,
    to: offset + a.length - end,
    insert: b.slice(start, b.length - end),
  };
}

/**
 * before を after にする変更。位置はどれも before のもの。
 * リンクの書き換えは離れた行をまとめて変えるので、行数が同じなら行ごとに比べる
 */
export function diffText(before: string, after: string): TextChange[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length !== b.length) return [changeBetween(before, after, 0)].filter((c) => c !== null);
  const changes: TextChange[] = [];
  let offset = 0;
  for (const [i, line] of a.entries()) {
    const change = changeBetween(line, b[i]!, offset);
    if (change) changes.push(change);
    offset += line.length + 1;
  }
  return changes;
}

export function setText(doc: Y.Doc, text: string, origin?: unknown) {
  const target = textOf(doc);
  const changes = diffText(target.toString(), text);
  if (!changes.length) return;
  doc.transact(() => {
    for (const { from, to, insert } of changes.reverse()) {
      if (to > from) target.delete(from, to - from);
      if (insert) target.insert(from, insert);
    }
  }, origin);
}

/** base から text への変更を、base から枝分かれした文書にも適用できる形で返す。base も text になる */
export function updateTo(base: Y.Doc, text: string): Uint8Array {
  const before = Y.encodeStateVector(base);
  setText(base, text);
  return Y.encodeStateAsUpdate(base, before);
}
