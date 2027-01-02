import { isImagePath } from "./image";
import { projectNameError } from "./project";
import { videoAt, videoThumbnail } from "./video";

/**
 * Scrapbox 風記法のパーサー。
 * エディターの装飾に使うため、すべてのノードが元テキスト上の位置を持つ。
 * DOM や CodeMirror に依存しないので、将来サーバー側のリンク抽出でも使える。
 */

interface Range {
  from: number;
  to: number;
}

export interface DecoNode extends Range {
  type: "deco";
  innerFrom: number;
  innerTo: number;
  /** `*` の数。0 なら太字ではない */
  bold: number;
  italic: boolean;
  strike: boolean;
  underline: boolean;
  children: InlineNode[];
}
export interface LinkNode extends Range {
  type: "link";
  title: string;
}
/** 別のプロジェクトへのリンク。title が null なら、プロジェクトの一覧を指す */
export interface ProjectLinkNode extends Range {
  type: "project-link";
  project: string;
  title: string | null;
}
export type AnyLinkNode = LinkNode | ProjectLinkNode;
export interface UrlNode extends Range {
  type: "url";
  href: string;
  labelFrom: number;
  labelTo: number;
}
export interface ImageNode extends Range {
  type: "image";
  src: string;
}
/** YouTube の動画。画像と同じく [URL] と書いたものだけ */
export interface VideoNode extends Range {
  type: "video";
  id: string;
  href: string;
}
export interface CodeNode extends Range {
  type: "code";
}
export type InlineNode =
  | DecoNode
  | AnyLinkNode
  | UrlNode
  | ImageNode
  | VideoNode
  | CodeNode;

const URL_RE = /^https?:\/\/[^\s\]]+/;
const IMAGE_RE = /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|svg|avif)(?:\?\S*)?$/i;
const DECO_RE = /^([*/\-_]+)[ \u3000]+(?=\S)/;

/** `/プロジェクト名` か `/プロジェクト名/ページ名` を読む。プロジェクト名に使えない文字があれば null */
export function parseProjectLink(
  inner: string,
): { project: string; title: string | null } | null {
  const [, project, title] = /^\/([^/]+)(?:\/(.*))?$/.exec(inner.trim()) ?? [];
  if (!project || projectNameError(project.normalize("NFKC"))) return null;
  return { project, title: title?.trim() || null };
}

/** リンクの [ ] の中身 */
export const projectLinkText = (project: string, title: string | null) =>
  title === null ? `/${project}` : `/${project}/${title}`;
const linkText = (link: AnyLinkNode) =>
  link.type === "link" ? link.title : projectLinkText(link.project, link.title);

/** `open` にある `[` と対になる `]` の位置。なければ -1 */
function findClose(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "[") depth++;
    else if (text[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

function parseBracket(text: string, from: number, offset: number): InlineNode | null {
  const close = findClose(text, from);
  if (close < 0) return null;
  const to = close + 1;
  const inner = text.slice(from + 1, close);
  const range = { from: offset + from, to: offset + to };

  const deco = (start: number, end: number, marks: string): DecoNode => ({
    type: "deco",
    ...range,
    innerFrom: offset + start,
    innerTo: offset + end,
    bold: marks.split("*").length - 1,
    italic: marks.includes("/"),
    strike: marks.includes("-"),
    underline: marks.includes("_"),
    children: parseInline(text.slice(start, end), offset + start),
  });

  // [[太字]]
  if (inner.length > 2 && inner.startsWith("[") && findClose(text, from + 1) === close - 1) {
    return deco(from + 2, close - 1, "*");
  }

  // [* 太字] [/ 斜体] [- 打消] [_ 下線] とその組み合わせ
  const marks = DECO_RE.exec(inner);
  if (marks) return deco(from + 1 + marks[0].length, close, marks[1]!);

  if (!inner.trim() || inner.includes("[")) return null;
  if (IMAGE_RE.test(inner) || isImagePath(inner)) return { type: "image", ...range, src: inner };
  const video = videoAt(inner);
  if (video?.url === inner) return { type: "video", ...range, id: video.id, href: video.url };

  // [https://... ラベル] / [ラベル https://...] / [https://...]
  const url = (href: string, start: number, length: number): UrlNode => {
    const labelFrom = offset + from + 1 + start;
    return { type: "url", ...range, href, labelFrom, labelTo: labelFrom + length };
  };
  let m = /^(https?:\/\/\S+)(?:\s+(.*\S))?\s*$/.exec(inner);
  if (m) {
    const label = m[2] ?? m[1]!;
    return url(m[1]!, inner.lastIndexOf(label), label.length);
  }
  m = /^(.*\S)\s+(https?:\/\/\S+)\s*$/.exec(inner);
  if (m) return url(m[2]!, 0, m[1]!.length);

  const other = parseProjectLink(inner);
  if (other) return { type: "project-link", ...range, ...other };
  return { type: "link", ...range, title: inner.trim() };
}

export function parseInline(text: string, offset = 0): InlineNode[] {
  const nodes: InlineNode[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    let node: InlineNode | null = null;
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) node = { type: "code", from: offset + i, to: offset + end + 1 };
    } else if (ch === "[") {
      node = parseBracket(text, i, offset);
    } else if (ch === "h" && text.startsWith("http", i)) {
      const m = URL_RE.exec(text.slice(i));
      if (m) {
        const from = offset + i;
        const to = from + m[0].length;
        node = { type: "url", from, to, href: m[0], labelFrom: from, labelTo: to };
      }
    }
    if (node) {
      nodes.push(node);
      i = node.to - offset;
    } else {
      i++;
    }
  }
  return nodes;
}

export interface LineInfo {
  kind: "title" | "text" | "quote" | "code-start" | "code" | "table-start" | "table";
  /** 行頭の空白文字数(コードブロックと表の中では、ブロック本体のインデントまで) */
  indent: number;
}

export function indentOf(text: string): number {
  return /^[ \t\u3000]*/.exec(text)![0].length;
}

/** 表の1行目の、名前より前の部分 */
export const TABLE_START = /^[ \t\u3000]*table:/;

/** 行の種類を判定する。コードブロックと表は前の行に依存するので、文書全体を順に見る */
export function classifyLines(lines: Iterable<string>): LineInfo[] {
  const result: LineInfo[] = [];
  let codeIndent = -1;
  let tableIndent = -1;
  for (const text of lines) {
    const indent = indentOf(text);
    if (tableIndent >= 0 && indent > tableIndent) {
      // 下に行があって初めて表になる。「table:」だけの行は、ただの文字
      const before = result.at(-1)!;
      if (before.kind === "text") before.kind = "table-start";
      result.push({ kind: "table", indent: tableIndent + 1 });
      continue;
    }
    tableIndent = -1;
    if (result.length === 0) {
      result.push({ kind: "title", indent: 0 });
    } else if (codeIndent >= 0 && indent > codeIndent) {
      result.push({ kind: "code", indent: codeIndent + 1 });
    } else {
      codeIndent = -1;
      const body = text.slice(indent);
      if (/^code:\S/.test(body)) {
        codeIndent = indent;
        result.push({ kind: "code-start", indent });
      } else {
        if (TABLE_START.test(text)) tableIndent = indent;
        result.push({ kind: body.startsWith(">") ? "quote" : "text", indent });
      }
    }
  }
  return result;
}

/** 表の行を、タブで区切ったセルに分ける。位置は行の中のもの */
export function cellsOf(line: string, { indent }: LineInfo): { from: number; to: number }[] {
  let from = indent;
  return line
    .slice(indent)
    .split("\t")
    .map((cell) => {
      const range = { from, to: from + cell.length };
      from = range.to + 1;
      return range;
    });
}

/** 1行目以外の行で働く、行内の記法。表では、セルをまたぐ記法は働かない */
function inlineOf(line: string, info: LineInfo): InlineNode[] {
  if (info.kind === "text" || info.kind === "quote") return parseInline(line);
  if (info.kind !== "table") return [];
  return cellsOf(line, info).flatMap(({ from, to }) => parseInline(line.slice(from, to), from));
}

const isLink = (n: InlineNode): n is AnyLinkNode =>
  n.type === "link" || n.type === "project-link";

/** 1行の中のページリンクを、装飾の中も含めて出現順に返す */
function linksIn(nodes: InlineNode[]): AnyLinkNode[] {
  return nodes.flatMap((n) => {
    if (isLink(n)) return [n];
    return n.type === "deco" ? linksIn(n.children) : [];
  });
}

/** 1行目の中のページリンク。1行目で働く記法はこれだけで、ほかはただの文字になる */
export function titleLinks(line: string): AnyLinkNode[] {
  return parseInline(line).filter(isLink);
}

function linksOf(line: string, info: LineInfo): AnyLinkNode[] {
  if (info.kind === "title") return titleLinks(line);
  return linksIn(inlineOf(line, info));
}

/** 文書内のページリンクを、別のプロジェクトへのものも含めて出現順に返す */
export function findLinks(lines: Iterable<string>): AnyLinkNode[] {
  const all = [...lines];
  const infos = classifyLines(all);
  return all.flatMap((text, i) => linksOf(text, infos[i]!));
}

/** 文書内の、同じプロジェクトへのリンクのタイトルを、出現順・重複なしで返す */
export function extractLinks(lines: Iterable<string>): string[] {
  const titles = findLinks(lines).flatMap((link) => (link.type === "link" ? [link.title] : []));
  return [...new Set(titles)];
}

/** `[タイトル]` と書いてリンクになるか。`[` を含むものや URL などはリンクにできない */
export function isLinkable(title: string): boolean {
  const [node, ...rest] = parseInline(`[${title}]`);
  return node?.type === "link" && node.title === title && !rest.length;
}

/** プロジェクトの外から `[/プロジェクト名/タイトル]` と書いてリンクになるか */
export function isLinkableFrom(project: string, title: string | null): boolean {
  const [node, ...rest] = parseInline(`[${projectLinkText(project, title)}]`);
  return node?.type === "project-link" && node.title === title && !rest.length;
}

/** 装飾の中も含めた、装飾以外のノード */
function leavesIn(nodes: InlineNode[]): Exclude<InlineNode, DecoNode>[] {
  return nodes.flatMap((n) => (n.type === "deco" ? leavesIn(n.children) : [n]));
}

/**
 * 1行の from から to までをリンクにする変更と、その後のカーソルの位置。できないときは null。
 * 範囲が空なら [ ] を入れる。すでにリンクの中なら、何も変えずに後ろへ抜ける。
 */
export function linkEdit(
  line: string,
  from: number,
  to: number,
): { from: number; to: number; insert: string; cursor: number } | null {
  const empty = from === to;
  const indent = indentOf(line);
  // 行頭の空白の前に入れると、箇条書きが崩れる
  from = Math.max(from, indent);
  to = Math.max(to, indent);
  if (empty && line.slice(from - 1, from + 1) === "[]") {
    return { from: from - 1, to: from + 1, insert: "", cursor: from - 1 };
  }
  const selected = line.slice(from, to);
  from += selected.length - selected.trimStart().length;
  const text = selected.trim();
  to = from + text.length;
  if (!empty && !text) return null;

  const linked = (n: InlineNode) => n.type !== "code" && n.type !== "deco";
  // 途中で切ると壊れるもの
  const cut = leavesIn(parseInline(line)).find(
    (n) => (n.from < from && from < n.to) || (n.from < to && to < n.to),
  );
  if (cut) {
    return empty && linked(cut) ? { from: cut.to, to: cut.to, insert: "", cursor: cut.to } : null;
  }
  const after = `${line.slice(0, from)}[${text || "x"}]${line.slice(to)}`;
  const made = leavesIn(parseInline(after)).some((n) => n.from === from && linked(n));
  if (!made) return null;
  return { from, to, insert: `[${text}]`, cursor: from + (empty ? 1 : text.length + 2) };
}

/** 書き換えるリンクなら、[ ] の新しい中身を返す */
export type Rewrite = (link: AnyLinkNode) => string | null;

/**
 * リンクの [ ] の中身を書き換える。
 * 書き換えると記法が崩れる行があるときは、何も変えずに元の文書を返す。
 * keepTitle なら、ページの名前が変わらないように1行目を残す。
 */
export function rewriteLinks(text: string, rewrite: Rewrite, keepTitle = false): string {
  const lines = text.split("\n");
  const infos = classifyLines(lines);
  for (const [i, line] of lines.entries()) {
    if (keepTitle && i === 0) continue;
    const links = linksOf(line, infos[i]!);
    const expected: string[] = [];
    let out = "";
    let pos = 0;
    for (const link of links) {
      const to = rewrite(link);
      expected.push(to ?? linkText(link));
      if (to === null) continue;
      out += `${line.slice(pos, link.from)}[${to}]`;
      pos = link.to;
    }
    if (!pos) continue;
    out += line.slice(pos);
    // タイトルに含まれる ` が、行内の別の ` と対になることがある
    const actual = linksOf(out, infos[i]!).map(linkText);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) return text;
    lines[i] = out;
  }
  return lines.join("\n");
}

/**
 * ページのタイトルは本文の1行目。リンクの [ ] は含めないので、付け外ししても変わらない。
 * 別のプロジェクトへのリンクは、ページ名だけにする(`/` で始まる名前だと、そのページへリンクできない)
 */
export function titleOf(text: string): string {
  const line = text.split("\n", 1)[0]!;
  return plainText(line, titleLinks(line), 0, line.length).trim();
}

/** タイトルの照合用キー。大文字小文字、全角半角、空白の違いを同じものとして扱う */
export function titleKey(title: string): string {
  return title.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, "_");
}

function plainText(text: string, nodes: InlineNode[], from: number, to: number): string {
  let out = "";
  let pos = from;
  for (const n of nodes) {
    out += text.slice(pos, n.from);
    if (n.type === "link") out += n.title;
    else if (n.type === "project-link") out += n.title ?? n.project;
    else if (n.type === "url") out += text.slice(n.labelFrom, n.labelTo);
    else if (n.type === "code") out += text.slice(n.from + 1, n.to - 1);
    else if (n.type === "deco") out += plainText(text, n.children, n.innerFrom, n.innerTo);
    pos = n.to;
  }
  return out + text.slice(pos, to);
}

/** 一覧に出す画像。本文の最初の画像か、動画のサムネイルの URL を返す */
export function imageOf(text: string): string | null {
  const lines = text.split("\n");
  for (const [i, info] of classifyLines(lines).entries()) {
    for (const n of leavesIn(inlineOf(lines[i]!, info))) {
      if (n.type === "image") return n.src;
      if (n.type === "video") return videoThumbnail(n.id, "small");
    }
  }
  return null;
}

/** そのまま書いた YouTube の URL を [ ] で囲み、サムネイルで見えるようにする */
export function bracketVideos(text: string): string {
  const lines = text.split("\n");
  for (const [i, info] of classifyLines(lines).entries()) {
    const line = lines[i]!;
    let out = "";
    let pos = 0;
    for (const n of leavesIn(inlineOf(line, info))) {
      const video = n.type === "url" && n.labelFrom === n.from ? videoAt(n.href) : null;
      if (!video) continue;
      out += `${line.slice(pos, n.from)}[${video.url}]`;
      pos = n.from + video.url.length;
    }
    lines[i] = out + line.slice(pos);
  }
  return lines.join("\n");
}

/** 本文の最初の URL。画像や動画として見せるものは含めない */
export function urlOf(text: string): string | null {
  const lines = text.split("\n");
  for (const [i, info] of classifyLines(lines).entries()) {
    for (const n of leavesIn(inlineOf(lines[i]!, info))) {
      // 文章の中に書いた URL は、後ろの句読点までつながっている
      if (n.type === "url") return n.href.replace(/[、。，．！？」』）】]+$/, "");
    }
  }
  return null;
}

/** 一覧に出す抜粋。2行目以降から記法を取り除いて、先頭の数行をつなげる */
export function excerptOf(text: string, maxLines = 5, maxLength = 160): string {
  const lines: string[] = [];
  const all = text.split("\n");
  const plainOf = (line: string) => plainText(line, parseInline(line), 0, line.length).trim();
  for (const [i, info] of classifyLines(all).entries()) {
    if (i === 0) continue;
    const line = all[i]!;
    let plain: string;
    if (info.kind === "table-start") plain = line.replace(TABLE_START, "").trim();
    else if (info.kind === "table") {
      const cells = cellsOf(line, info).map(({ from, to }) => plainOf(line.slice(from, to)));
      plain = cells.filter(Boolean).join("  ");
    } else plain = plainOf(line);
    if (plain) lines.push(plain);
    if (lines.length === maxLines) break;
  }
  return lines.join("\n").slice(0, maxLength);
}
