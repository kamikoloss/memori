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
export interface TagNode extends Range {
  type: "tag";
  title: string;
}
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
export interface CodeNode extends Range {
  type: "code";
}
export type InlineNode = DecoNode | LinkNode | TagNode | UrlNode | ImageNode | CodeNode;

const URL_RE = /^https?:\/\/[^\s\]]+/;
const IMAGE_RE = /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|svg|avif)(?:\?\S*)?$/i;
const TAG_RE = /^#[^\s#[\]`]+/;
const DECO_RE = /^([*/\-_]+)[ \u3000]+(?=\S)/;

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
  if (IMAGE_RE.test(inner)) return { type: "image", ...range, src: inner };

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
    } else if (ch === "#" && (i === 0 || /\s/.test(text[i - 1]!))) {
      const m = TAG_RE.exec(text.slice(i));
      if (m) {
        node = { type: "tag", from: offset + i, to: offset + i + m[0].length, title: m[0].slice(1) };
      }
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
  kind: "title" | "text" | "quote" | "code-start" | "code";
  /** 行頭の空白文字数(コードブロック内では、ブロック本体のインデントまで) */
  indent: number;
}

export function indentOf(text: string): number {
  return /^[ \t\u3000]*/.exec(text)![0].length;
}

/** 行の種類を判定する。コードブロックは前の行に依存するので、文書全体を順に見る */
export function classifyLines(lines: Iterable<string>): LineInfo[] {
  const result: LineInfo[] = [];
  let codeIndent = -1;
  for (const text of lines) {
    const indent = indentOf(text);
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
        result.push({ kind: body.startsWith(">") ? "quote" : "text", indent });
      }
    }
  }
  return result;
}

/** 文書内のページリンクとタグのタイトルを、出現順・重複なしで返す */
export function extractLinks(lines: Iterable<string>): string[] {
  const all = [...lines];
  const infos = classifyLines(all);
  const titles = new Set<string>();
  const visit = (nodes: InlineNode[]) => {
    for (const n of nodes) {
      if (n.type === "link" || n.type === "tag") titles.add(n.title);
      else if (n.type === "deco") visit(n.children);
    }
  };
  all.forEach((text, i) => {
    const { kind } = infos[i]!;
    if (kind === "text" || kind === "quote") visit(parseInline(text));
  });
  return [...titles];
}

/** ページのタイトルは本文の1行目 */
export function titleOf(text: string): string {
  return text.split("\n", 1)[0]!.trim();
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
    if (n.type === "link" || n.type === "tag") out += n.type === "tag" ? `#${n.title}` : n.title;
    else if (n.type === "url") out += text.slice(n.labelFrom, n.labelTo);
    else if (n.type === "code") out += text.slice(n.from + 1, n.to - 1);
    else if (n.type === "deco") out += plainText(text, n.children, n.innerFrom, n.innerTo);
    pos = n.to;
  }
  return out + text.slice(pos, to);
}

/** 一覧に出す抜粋。2行目以降から記法を取り除いて、先頭の数行をつなげる */
export function excerptOf(text: string, maxLines = 5, maxLength = 160): string {
  const lines: string[] = [];
  for (const line of text.split("\n").slice(1)) {
    const plain = plainText(line, parseInline(line), 0, line.length).trim();
    if (plain) lines.push(plain);
    if (lines.length === maxLines) break;
  }
  return lines.join("\n").slice(0, maxLength);
}
