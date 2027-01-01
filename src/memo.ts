import { isLinkable } from "./syntax.ts";

/**
 * ホーム画面や共有から書くメモの決まり。
 * 日記は、日付のページの末尾に時刻を付けて足す。共有は、1件ごとに新しいページを作る
 */
export type MemoKind = "diary" | "share";

export interface Memo {
  /** 送り直しても二重に入らないようにするための ID */
  id: string;
  /** 種類を分ける前に書いて、端末に残っているメモには無い。日記として扱う */
  kind?: MemoKind;
  /** 書いた端末での日付。ページの名前になる */
  date: string;
  time: string;
  text: string;
}

const two = (n: number) => String(n).padStart(2, "0");

export const memoDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const memoTime = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/** 本文に足す形。2行目からは1つ字下げして、どこまでが1つのメモか分かるようにする */
export function formatMemo({ time, text }: Pick<Memo, "time" | "text">): string {
  const body = text.replace(/\r\n?/g, "\n").trim();
  // 空行は箇条書きの空の項目になるので省く。コードの中では意味があるので残す
  const hasCode = /^\s*code:\S/m.test(body);
  const lines = body.split("\n").filter((line) => hasCode || line.trim());
  // 行の先頭でだけ働く記法は、時刻の後ろに置くと効かなくなる
  const first = /^(code:\S|table:|>)/.test(body) ? time : `${time} ${lines.shift() ?? ""}`;
  return [first, ...lines.map((line) => ` ${line}`)].join("\n");
}

/** 共有のメモを入れた、または日記を足したページ。送り直す前に消されていれば null */
export interface MemoResponse {
  title: string | null;
}

const URL_ONLY = /^https?:\/\/\S+$/;
const URLS = /https?:\/\/[^\s\]]+/g;
/** 同じ名前のページがあるときに番号を付けても、タイトルの上限に収まる長さ */
const MAX_TITLE = 150;

const wideBrackets = (text: string) => text.replaceAll("[", "［").replaceAll("]", "］");

/** タイトルの無い URL だけのページに付ける名前。URL のままだと [ ] でリンクできない */
function urlTitle(href: string): string {
  const short = href.replace(/^https?:\/\/(www\.)?/, "").replace(/#.*$/, "").replace(/\/$/, "");
  let text = short;
  try {
    text = decodeURI(short);
  } catch {
    // 正しくない % があれば、そのまま使う
  }
  return wideBrackets(text.replace(/\s+/g, " ").trim()) || href;
}

/**
 * 共有のメモから作るページ。1行目をタイトルにする。
 * タイトルに使えない部分があるときは、元の1行目を本文に残す
 */
export function sharedPage(text: string): { title: string; body: string } {
  const all = text.replace(/\r\n?/g, "\n").trim();
  const [line = "", ...lines] = all.split("\n");
  const first = line.trim();
  // 「題名 URL」の形で送るアプリが多い
  const [, name, url] = /^(.*\S)\s+(https?:\/\/[^\s\]]+)$/.exec(first) ?? [];
  let title = first;
  let body = lines.join("\n");
  if (URL_ONLY.test(first)) {
    title = urlTitle(first);
    body = all;
  } else if (name && !name.match(URLS)) {
    title = name;
    body = [url, ...lines].join("\n");
  } else if (first.match(URLS)) {
    title = first.replace(URLS, "").replace(/\s+/g, " ").trim() || urlTitle(first.match(URLS)![0]);
    body = all;
  }
  if (title.length > MAX_TITLE) {
    title = `${title.slice(0, MAX_TITLE).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
    body = all;
  }
  return { title, body };
}

/** 共有された題名が、タイトルの中の記法として働いたり、リンクできない名前になったりしないようにする */
function plainTitle(line: string): string {
  if (URL_ONLY.test(line)) return line;
  const plain = line.replace(/https?:\/\/\S+|[[\]]/g, (m) => (m.length > 1 ? m : wideBrackets(m)));
  return isLinkable(sharedPage(plain).title) ? plain : plain.replace(/^[*/\-_\s]+(?=\S)/, "");
}

/**
 * URL だけが共有されて、ページに仮の名前が付いているときに、取ってきた題名から付ける名前。
 * 題名が書かれているときや、使える題名がないときは null
 */
export function fetchedTitle(text: string, fetched: string | null): string | null {
  if (!URL_ONLY.test(text.trim().split(/\r?\n/, 1)[0]!.trim())) return null;
  const line = fetched && shareText(fetched, null, null);
  return line && !URL_ONLY.test(line) ? sharedPage(line).title : null;
}

/** 共有された内容を、1行目がタイトルになる形にする */
export function shareText(title: string | null, text: string | null, url: string | null): string {
  const name = title?.replace(/\s+/g, " ").trim() ?? "";
  let body = sharedText([text, url]);
  if (name && !URL_ONLY.test(name)) {
    // 文章が題名から始まっていれば重ねない
    const rest = body.startsWith(name) ? body.slice(name.length) : body;
    if (!rest || /^\s/.test(rest)) body = rest.trimStart();
    body = `${name}\n${body}`.trimEnd();
  } else {
    body = sharedText([name, body]);
  }
  const [first = "", ...lines] = body.split("\n");
  return [plainTitle(first), ...lines].join("\n");
}

/** 共有された文章と URL をまとめる。同じ内容は重ねない */
function sharedText(parts: (string | null)[]): string {
  const lines: string[] = [];
  for (const part of parts) {
    const text = part?.trim();
    if (text && !lines.some((line) => line.includes(text))) {
      // 文章の中に題名が入っていることが多い
      const rest = lines.filter((line) => !text.includes(line));
      lines.splice(0, lines.length, ...rest, text);
    }
  }
  return lines.join("\n");
}
