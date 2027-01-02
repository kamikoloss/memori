import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  classifyLines,
  type AnyLinkNode,
  type InlineNode,
  type LineInfo,
  parseInline,
  titleKey,
  titleLinks,
  titleOf,
} from "../syntax";
import { videoThumbnail } from "../video";
import { openImage } from "../viewer";
import { imageSize, rememberSize } from "./imageSize";

const refresh = StateEffect.define<null>();

/** 表のセルや名前だけを編集する、1行のエディターでの行の種類。ふつうのエディターでは undefined */
export const cellLine = Facet.define<LineInfo, LineInfo | undefined>({
  combine: (values) => values[0],
});

const lineInfos = StateField.define<LineInfo[]>({
  create(state) {
    const cell = state.facet(cellLine);
    return cell ? [cell] : classifyLines(state.doc.iterLines());
  },
  update: (value, tr) =>
    tr.docChanged && !tr.state.facet(cellLine) ? classifyLines(tr.newDoc.iterLines()) : value,
});

export function lineInfoAt(state: EditorState, lineNumber: number): LineInfo {
  return state.field(lineInfos)[lineNumber - 1]!;
}

/** ページへのリンクが働く行か */
export function linksWorkAt(state: EditorState, lineNumber: number): boolean {
  const { kind } = lineInfoAt(state, lineNumber);
  return kind === "title" || kind === "text" || kind === "quote";
}

type CaretSide = "before" | "after" | null;

/** 画像と動画。元のカーソルは細くて端に重なるので、すぐ前か後ろにあるときは太い線を出す */
abstract class MediaWidget extends WidgetType {
  constructor(
    readonly href: string,
    readonly caret: CaretSide,
    /** タイトルのすぐ下にあるので、幅いっぱいに広げる */
    readonly hero = false,
  ) {
    super();
  }
  protected abstract create(view: EditorView): HTMLElement;

  override eq(other: MediaWidget) {
    return (
      other.href === this.href && other.caret === this.caret && other.hero === this.hero
    );
  }
  override toDOM(view: EditorView) {
    const el = this.create(view);
    // クリックしたら、画像は画面に重ねて、動画は URL のリンクと同じように開く
    el.dataset.href = this.href;
    this.showState(el);
    return el;
  }
  // カーソルが動くたびに画像を読み込み直さないよう、要素はそのまま使う
  override updateDOM(el: HTMLElement) {
    if (el.dataset.href !== this.href) return false;
    this.showState(el);
    return true;
  }
  private showState(el: HTMLElement) {
    el.classList.toggle("cm-hero", this.hero);
    el.classList.toggle("cm-caret-before", this.caret === "before");
    el.classList.toggle("cm-caret-after", this.caret === "after");
  }
  override ignoreEvent() {
    return false;
  }
}

export class ImageWidget extends MediaWidget {
  protected create(view: EditorView) {
    const img = document.createElement("img");
    img.className = "cm-image";
    img.src = this.href;
    img.alt = this.href;
    img.referrerPolicy = "no-referrer";
    const size = imageSize(this.href);
    if (size) {
      img.classList.add("cm-image-sized");
      img.style.setProperty("--width", String(size.width));
      img.style.setProperty("--height", String(size.height));
    } else {
      img.classList.add("cm-image-loading");
    }
    // 行の高さが変わることがあるので測り直す
    img.onload = () => {
      rememberSize(this.href, img);
      img.classList.remove("cm-image-loading");
      view.requestMeasure();
    };
    img.onerror = () => {
      img.classList.remove("cm-image-loading", "cm-image-sized");
      view.requestMeasure();
    };
    return img;
  }
}

/** 大きさは CSS で決まっているので、読み込みの前後や失敗したときも行の高さが変わらない */
export class VideoWidget extends MediaWidget {
  constructor(
    readonly id: string,
    href: string,
    caret: CaretSide,
    hero = false,
  ) {
    super(href, caret, hero);
  }
  protected create() {
    const box = document.createElement("span");
    box.className = "cm-video video";
    const img = document.createElement("img");
    img.src = videoThumbnail(this.id, "large");
    img.alt = this.href;
    img.referrerPolicy = "no-referrer";
    box.append(img);
    return box;
  }
}

const hidden = Decoration.replace({});
const inlineCode = Decoration.mark({ class: "cm-inline-code" });
const syntaxMark = Decoration.mark({ class: "cm-syntax" });
// 隣り合う空白が1つの span にまとめられないよう、偶奇で属性を変える
const indentMarks = (cls: string) =>
  [0, 1].map((n) => Decoration.mark({ class: cls, attributes: { "data-n": String(n) } }));
const narrowMarks = {
  indent: indentMarks("cm-indent"),
  bullet: Decoration.mark({ class: "cm-indent cm-bullet" }),
};
/** 全角空白のインデント */
const wideMarks = {
  indent: indentMarks("cm-indent cm-indent-wide"),
  bullet: Decoration.mark({ class: "cm-indent cm-indent-wide cm-bullet" }),
};

type DecoNode = Extract<InlineNode, { type: "deco" }>;

export const decoClass = (n: DecoNode) =>
  [
    n.bold && `cm-bold cm-bold-${Math.min(n.bold, 4)}`,
    n.italic && "cm-italic",
    n.strike && "cm-strike",
    n.underline && "cm-underline",
  ]
    .filter(Boolean)
    .join(" ");

/** リンクの要素に付ける属性。title が空なら、プロジェクトの一覧を指す */
export const linkData = (n: AnyLinkNode): Record<string, string> =>
  n.type === "link"
    ? { "data-page": n.title }
    : { "data-page": n.title ?? "", "data-project": n.project };

/** head はカーソルの位置。フォーカスがなければ -1。heroAt にある画像と動画は、幅いっぱいに広げる */
function decorateInline(
  nodes: InlineNode[],
  raw: boolean,
  head: number,
  out: Range<Decoration>[],
  heroAt = -1,
) {
  const syntax = (from: number, to: number) => {
    if (from < to) out.push((raw ? syntaxMark : hidden).range(from, to));
  };
  for (const n of nodes) {
    switch (n.type) {
      case "deco": {
        syntax(n.from, n.innerFrom);
        out.push(Decoration.mark({ class: decoClass(n) }).range(n.innerFrom, n.innerTo));
        decorateInline(n.children, raw, head, out);
        syntax(n.innerTo, n.to);
        break;
      }
      case "link":
      case "project-link": {
        // 編集中の行ではクリックをカーソル移動に使うので、data 属性を付けない
        const attributes = raw ? undefined : linkData(n);
        syntax(n.from, n.from + 1);
        out.push(
          Decoration.mark({ class: "cm-page-link", attributes }).range(n.from + 1, n.to - 1),
        );
        syntax(n.to - 1, n.to);
        break;
      }
      case "url": {
        const attributes = raw ? undefined : { "data-href": n.href };
        syntax(n.from, n.labelFrom);
        out.push(
          Decoration.mark({ class: "cm-url-link", attributes }).range(n.labelFrom, n.labelTo),
        );
        syntax(n.labelTo, n.to);
        break;
      }
      case "image":
      case "video": {
        // URL の文字に変わると行の高さが大きく変わるので、カーソルのある行でも画像のまま見せる。
        // 記法を手で打っている途中だけは、そのまま見せる
        if (n.from < head && head < n.to) syntax(n.from, n.to);
        else {
          const caret = head === n.from ? "before" : head === n.to ? "after" : null;
          const hero = n.from === heroAt;
          const widget =
            n.type === "image"
              ? new ImageWidget(n.src, caret, hero)
              : new VideoWidget(n.id, n.href, caret, hero);
          out.push(Decoration.replace({ widget }).range(n.from, n.to));
        }
        break;
      }
      case "code":
        syntax(n.from, n.from + 1);
        out.push(inlineCode.range(n.from + 1, n.to - 1));
        syntax(n.to - 1, n.to);
        break;
    }
  }
}

/** タイトルの行で働く記法はリンクだけ。タイトル全体が自分へのリンクなら、ただの文字として見せる */
function decorateTitle(text: string, raw: boolean, out: Range<Decoration>[]) {
  const own = titleKey(titleOf(text));
  for (const link of titleLinks(text)) {
    if (link.type === "project-link" || titleKey(link.title) !== own) {
      decorateInline([link], raw, -1, out);
      continue;
    }
    const bracket = raw ? syntaxMark : hidden;
    out.push(bracket.range(link.from, link.from + 1), bracket.range(link.to - 1, link.to));
  }
}

/** 両端をそろえるのは日本語の行だけ。英語だけの行は、単語の間が空きすぎる */
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

function buildDecorations(view: EditorView, head: number): DecorationSet {
  const { state } = view;
  // 記法をそのまま表示する行
  const activeLine = head < 0 ? 0 : state.doc.lineAt(head).number;
  const out: Range<Decoration>[] = [];
  let lastLine = 0;
  // 空のページでは visibleRanges も空になる
  const ranges = state.doc.length ? view.visibleRanges : [{ from: 0, to: 0 }];
  for (const { from, to } of ranges) {
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      if (line.number <= lastLine) continue;
      lastLine = line.number;

      const { kind, indent } = lineInfoAt(state, line.number);
      // 表は、まとめて tables.ts が見せる
      if (!state.facet(cellLine) && (kind === "table-start" || kind === "table")) continue;
      const raw = line.number === activeLine;
      const justify = (kind === "text" || kind === "quote") && JAPANESE.test(line.text);
      out.push(
        Decoration.line({
          class: `cm-l-${kind}${raw ? " cm-l-active" : ""}${justify ? " cm-justify" : ""}`,
          attributes: { style: `--indent:${indent}` },
        }).range(line.from),
      );
      for (let i = 0; i < indent; i++) {
        const bullet = i === indent - 1 && kind !== "code";
        const marks = line.text[i] === "\u3000" ? wideMarks : narrowMarks;
        const mark = bullet ? marks.bullet : marks.indent[i % 2]!;
        out.push(mark.range(line.from + i, line.from + i + 1));
      }
      if (kind === "title") decorateTitle(line.text, raw, out);
      if (kind === "text" || kind === "quote") {
        const bodyFrom = line.from + indent;
        if (kind === "quote" && !raw) out.push(hidden.range(bodyFrom, bodyFrom + 1));
        const heroAt = line.number === 2 && kind === "text" && !indent ? line.from : -1;
        decorateInline(parseInline(line.text.slice(indent), bodyFrom), raw, head, out, heroAt);
      }
    }
  }
  return Decoration.set(out, true);
}

const decorationPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    pointerDown = false;
    /** 表示の切り替えに使うカーソルの位置。フォーカスがなければ -1 */
    head = -1;
    private readonly onPointerUp = () => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      this.view.dispatch({ effects: refresh.of(null) });
    };

    constructor(readonly view: EditorView) {
      this.decorations = buildDecorations(view, -1);
      const doc = view.dom.ownerDocument;
      doc.addEventListener("mouseup", this.onPointerUp);
      doc.addEventListener("dragend", this.onPointerUp);
    }

    update(u: ViewUpdate) {
      // 変換中に DOM を組み替えると IME の入力が壊れるため、位置だけ追従させる。
      // 確定時に compositionend が refresh を送る。
      if (this.head >= 0) this.head = u.changes.mapPos(this.head);
      if (u.view.composing) {
        this.decorations = this.decorations.map(u.changes);
        return;
      }
      const refreshed = u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)));
      if (!(u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged || refreshed)) {
        return;
      }
      // ボタンを押している間に行の表示が切り替わると、文字がずれて意図しない
      // 範囲選択になる。離すまで切り替えを待つ。
      if (!this.pointerDown) {
        this.head = u.view.hasFocus ? u.state.selection.main.head : -1;
      }
      this.decorations = buildDecorations(u.view, this.head);
    }

    destroy() {
      const doc = this.view.dom.ownerDocument;
      doc.removeEventListener("mouseup", this.onPointerUp);
      doc.removeEventListener("dragend", this.onPointerUp);
    }
  },
  {
    decorations: (p) => p.decorations,
    // 画像と動画は1文字のように扱う。カーソルは飛び越え、Backspace でまとめて消える
    provide: (plugin) =>
      EditorView.atomicRanges.of(
        (view) =>
          view.plugin(plugin)?.decorations.update({
            filter: (_from, _to, value) => value.spec.widget !== undefined,
          }) ?? Decoration.none,
      ),
    eventObservers: {
      mousedown(e) {
        if (e.button === 0) this.pointerDown = true;
      },
      // 変換中は表示を組み直さないので、太い線は CSS で隠す
      compositionstart(_e, view) {
        view.dom.toggleAttribute("data-composing", true);
      },
      compositionend(_e, view) {
        // CodeMirror が確定文字列を取り込んだ後に組み直す
        setTimeout(() => {
          if (!view.dom.isConnected || view.composing) return;
          view.dispatch({ effects: refresh.of(null) });
          view.dom.removeAttribute("data-composing");
        }, 0);
      },
    },
  },
);

export interface LinkTarget {
  /** 別のプロジェクトへのリンクのときだけ入る */
  project?: string;
  /** null なら、プロジェクトの一覧 */
  title: string | null;
}

export interface LinkHandlers {
  openPage: (target: LinkTarget, newTab: boolean) => void;
}

export function linkClickHandlers({ openPage }: LinkHandlers) {
  const find = (e: MouseEvent) =>
    e.button === 0 && !e.shiftKey && e.target instanceof Element
      ? e.target.closest<HTMLElement>("[data-page], [data-href]")
      : null;
  return {
    // カーソルが移ると行が編集表示に変わってしまうので、mousedown の時点で止める
    mousedown: (e: MouseEvent) => {
      if (!find(e)) return false;
      e.preventDefault();
      return true;
    },
    click: (e: MouseEvent) => {
      const el = find(e);
      if (!el) return false;
      const { page, project, href } = el.dataset;
      const newTab = e.ctrlKey || e.metaKey;
      if (page !== undefined) openPage({ project, title: page || null }, newTab);
      else if (href && el.matches(".cm-image") && !newTab) openImage(href);
      else if (href) window.open(href, "_blank", "noopener,noreferrer");
      return true;
    },
  };
}

export function notation(handlers: LinkHandlers): Extension {
  return [lineInfos, decorationPlugin, EditorView.domEventHandlers(linkClickHandlers(handlers))];
}
