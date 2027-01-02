import editorCss from "../src/editor/editor.css?raw";
import { decoClass, isJapanese } from "../src/look.ts";
import appCss from "../src/style.css?raw";
import {
  type AnyLinkNode,
  cellsOf,
  classifyLines,
  type InlineNode,
  type LineInfo,
  parseInline,
  projectLinkText,
  TABLE_START,
  titleKey,
  titleLinks,
  titleOf,
} from "../src/syntax.ts";
import { isVideoThumbnail, videoThumbnail } from "../src/video.ts";

/**
 * 公開するページの HTML。見た目はエディターでカーソルのない行とそろえ、CSS も同じものを使う。
 * スクリプトは入れない。本文から来た文字は、必ず escape を通す
 */

export const CSS_KEY = "assets/style.css";

export const PUBLIC_CSS = `${appCss}
${editorCss}
.editor .cm-content { min-height: 0; padding: 0; }
.editor .cm-line { white-space: break-spaces; overflow-wrap: anywhere; }
.editor h1.cm-line { margin-top: 0; }
.page { padding-bottom: 32px; }
.cm-page-link { text-decoration: none; }
.editor a:hover { opacity: 0.7; }
.cm-table-name, .cm-table td { cursor: auto; }
`;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

export interface PublicCard {
  href: string;
  title: string;
  excerpt: string;
  image: string | null;
  /** 別のプロジェクトのページのときだけ入る */
  project?: string;
}

export interface Resolver {
  /** 公開しているページかプロジェクトの URL。公開していなければ、あるかどうかに関係なく null */
  link(node: AnyLinkNode): string | null;
  /** 公開側での画像の URL。見せられない画像なら null */
  image(src: string): string | null;
}

export interface PublicPage {
  project: string;
  projectHref: string;
  text: string;
  excerpt: string;
  direct: PublicCard[];
  others: PublicCard[];
  hops: { title: string; pages: PublicCard[] }[];
}

// 外から取り込むものは、本文に書いた画像だけ
const CSP =
  "default-src 'none'; img-src http: https:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const layout = (title: string, description: string, header: string, main: string) => `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escape(title)}</title>
<meta property="og:title" content="${escape(title)}">
<meta name="description" content="${escape(description)}">
<link rel="stylesheet" href="/${CSS_KEY}">
</head>
<body>
<div id="root">
<header><nav>${header}</nav></header>
${main}
</div>
</body>
</html>
`;

const outside = 'target="_blank" rel="noopener noreferrer"';
const img = (src: string, attributes: string) =>
  `<img src="${escape(src)}" ${attributes} decoding="async" referrerpolicy="no-referrer">`;

/** hero なら、先頭の画像と動画を幅いっぱいに広げる */
function renderInline(
  text: string,
  nodes: InlineNode[],
  from: number,
  to: number,
  resolver: Resolver,
  heroAt = -1,
): string {
  let out = "";
  let pos = from;
  for (const n of nodes) {
    out += escape(text.slice(pos, n.from));
    pos = n.to;
    const hero = n.from === heroAt ? " cm-hero" : "";
    switch (n.type) {
      case "deco":
        out += `<span class="${decoClass(n)}">${renderInline(text, n.children, n.innerFrom, n.innerTo, resolver)}</span>`;
        break;
      case "link":
      case "project-link": {
        const href = resolver.link(n);
        // 公開していないプロジェクトの名前も出さない
        if (!href) out += escape(n.title ?? (n.type === "project-link" ? n.project : ""));
        else {
          const label = n.type === "link" ? n.title : projectLinkText(n.project, n.title);
          out += `<a class="cm-page-link" href="${escape(href)}">${escape(label)}</a>`;
        }
        break;
      }
      case "url":
        out += `<a class="cm-url-link" href="${escape(n.href)}" ${outside}>${escape(text.slice(n.labelFrom, n.labelTo))}</a>`;
        break;
      case "image": {
        const src = resolver.image(n.src);
        out += src
          ? `<a href="${escape(src)}">${img(src, `class="cm-image${hero}" alt="画像"`)}</a>`
          : '<span class="cm-syntax">(表示できない画像)</span>';
        break;
      }
      case "video":
        out += `<a class="cm-video video${hero}" href="${escape(n.href)}" ${outside}>${img(videoThumbnail(n.id, "large"), 'alt="動画"')}</a>`;
        break;
      case "code":
        out += `<span class="cm-inline-code">${escape(text.slice(n.from + 1, n.to - 1))}</span>`;
        break;
    }
  }
  return out + escape(text.slice(pos, to));
}

const inline = (text: string, from: number, to: number, resolver: Resolver, heroAt = -1) =>
  renderInline(text, parseInline(text.slice(from, to), from), from, to, resolver, heroAt);

function renderTable(lines: string[], infos: LineInfo[], at: number, end: number, resolver: Resolver) {
  const name = lines[at]!.replace(TABLE_START, "").trim();
  const rows = lines.slice(at + 1, end).map((line, i) =>
    cellsOf(line, infos[at + 1 + i]!).map(({ from, to }) => inline(line, from, to, resolver)),
  );
  const columns = Math.max(...rows.map((row) => row.length));
  const body = rows
    .map((row) => {
      const cells = Array.from({ length: columns }, (_, i) => `<td><div>${row[i] ?? ""}</div></td>`);
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("");
  const bar = name && `<div class="cm-table-bar"><div class="cm-table-name">${escape(name)}</div></div>`;
  return `<div class="cm-table" style="--indent:${infos[at]!.indent}">${bar}<div class="cm-table-scroll"><table><tbody>${body}</tbody></table></div></div>`;
}

/** 1行目で働く記法はリンクだけ。タイトル全体が自分へのリンクなら、ただの文字にする */
function renderTitle(line: string, resolver: Resolver): string {
  const own = titleKey(titleOf(line));
  return renderInline(line, titleLinks(line), 0, line.length, {
    ...resolver,
    link: (n) => (n.type === "link" && titleKey(n.title) === own ? null : resolver.link(n)),
  });
}

function renderBody(text: string, resolver: Resolver): string {
  const lines = text.split("\n");
  const infos = classifyLines(lines);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const { kind, indent } = infos[i]!;
    if (kind === "title") {
      out.push(`<h1 class="cm-line cm-l-title">${renderTitle(line, resolver)}</h1>`);
      continue;
    }
    if (kind === "table-start") {
      let end = i + 1;
      while (infos[end]?.kind === "table") end++;
      out.push(renderTable(lines, infos, i, end, resolver));
      i = end - 1;
      continue;
    }
    let content = "";
    for (let c = 0; c < indent; c++) {
      const wide = line[c] === "\u3000" ? " cm-indent-wide" : "";
      const bullet = c === indent - 1 && kind !== "code" ? " cm-bullet" : "";
      content += `<span class="cm-indent${wide}${bullet}">${line[c]}</span>`;
    }
    if (kind === "text" || kind === "quote") {
      const heroAt = i === 1 && kind === "text" && !indent ? 0 : -1;
      content += inline(line, indent + (kind === "quote" ? 1 : 0), line.length, resolver, heroAt);
    } else {
      content += escape(line.slice(indent));
    }
    const justify = (kind === "text" || kind === "quote") && isJapanese(line) ? " cm-justify" : "";
    out.push(`<div class="cm-line cm-l-${kind}${justify}" style="--indent:${indent}">${content || "<br>"}</div>`);
  }
  return out.join("\n");
}

function renderCard({ href, title, excerpt, image, project }: PublicCard, featured = false): string {
  const small = project === undefined ? "" : `<small>${escape(project)}</small>`;
  const body = image
    ? `<span${isVideoThumbnail(image) ? ' class="video"' : ""}>${img(image, 'alt="" loading="lazy"')}</span>`
    : `<span>${escape(excerpt)}</span>`;
  return `<li${featured ? ' class="featured"' : ""}><a class="card${image ? " cover" : ""}" href="${escape(href)}"><div class="card-title">${small}<strong>${escape(title)}</strong></div>${body}</a></li>`;
}

const renderCards = (pages: PublicCard[]) =>
  `<ul class="cards">${pages.map((page) => renderCard(page)).join("\n")}</ul>`;
const section = (heading: string, pages: PublicCard[]) =>
  pages.length ? `<section><h2>${heading}</h2>${renderCards(pages)}</section>` : "";

const projectLink = (name: string, href: string) => `<a href="${escape(href)}">${escape(name)}</a>`;

export function renderPage(page: PublicPage, resolver: Resolver): string {
  const main = `<main class="page">
<div class="editor"><div class="cm-scroller"><div class="cm-content">
${renderBody(page.text, resolver)}
</div></div></div>
${section("関連ページ", page.direct)}
${section("ほかのプロジェクトの関連ページ", page.others)}
${page.hops.map(({ title, pages }) => section(`<span class="hop">${escape(title)}</span> でつながるページ`, pages)).join("\n")}
</main>`;
  const header = projectLink(page.project, page.projectHref);
  return layout(`${titleOf(page.text)} - ${page.project}`, page.excerpt, header, main);
}

/** 公開しているページの一覧。featured のページは、大きく先頭に出す */
export function renderIndex(project: string, href: string, featured: PublicCard[], pages: PublicCard[]): string {
  const cards = [...featured.map((page) => renderCard(page, true)), ...pages.map((page) => renderCard(page))];
  const main = `<main class="wide"><ul class="cards">${cards.join("\n")}</ul></main>`;
  return layout(project, "", projectLink(project, href), main);
}
