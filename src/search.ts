/**
 * 全文検索のための文字列の分割。
 * 日本語は単語の区切りが無いので、1文字ずつずらした2文字の組を語として索引に入れる。
 * 「全文検索」は「全文 文検 検索 索」になり、続けて並ぶ語を探せば元の文字列が見つかる。
 * 最後の1文字も入れておくと、どの文字も必ず何かの語の先頭になり、1文字でも前方一致で探せる。
 */

/** 無料枠の CPU 時間(10ms)と D1 の値の上限(2MB)に収めるため、これより後ろは索引に入れない */
export const MAX_INDEXED_LENGTH = 100_000;

/** 大文字小文字と全角半角の違いを無視し、空白と制御文字で区切る */
const normalize = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();

const SPACE = 0x20;

/**
 * 索引に入れる文字列。長い本文では CPU 時間の大半を占めるので、
 * 文字列をつなげる代わりに文字コードを直接並べる(約3倍速い)
 */
export function toIndex(text: string): string {
  // 合字などは正規化で長くなるので、正規化した後にも切る
  const s = normalize(text.slice(0, MAX_INDEXED_LENGTH)).slice(0, MAX_INDEXED_LENGTH);
  const out = new Uint16Array(s.length * 3);
  let length = 0;
  /** i から始まる1文字を書き、次の文字の位置を返す。絵文字などは2つのコードで1文字 */
  const put = (i: number) => {
    const end = i + (s.codePointAt(i)! > 0xffff ? 2 : 1);
    for (let j = i; j < end; j++) out[length++] = s.charCodeAt(j);
    return end;
  };
  for (let i = 0; i < s.length; ) {
    if (s.charCodeAt(i) === SPACE) {
      i++;
      continue;
    }
    i = put(i);
    if (i < s.length && s.charCodeAt(i) !== SPACE) put(i);
    out[length++] = SPACE;
  }
  return new TextDecoder("utf-16le").decode(out.subarray(0, length));
}

const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;

/** FTS5 の検索式。空白で区切った言葉をすべて含むページを探す。探せる文字が無ければ null */
export function toMatch(projectId: string, query: string): string | null {
  const words = new Set(normalize(query).split(" ").filter(Boolean));
  if (!words.size) return null;
  const phrases = [...words].map((word) => {
    const chars = [...word];
    if (chars.length === 1) return `${quote(word)}*`;
    return quote(chars.slice(1).map((ch, i) => chars[i]! + ch).join(" "));
  });
  return `project_id : ${quote(projectId)} AND {title body} : (${phrases.join(" AND ")})`;
}
