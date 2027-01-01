import { startCompletion } from "@codemirror/autocomplete";
import { type EditorState, type Extension, Facet, Prec } from "@codemirror/state";
import { type Command, EditorView, keymap, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { linkEdit, titleLinks } from "../syntax";
import { cellLine, linksWorkAt } from "./decorations";

/** カーソルのある行に、リンクを書けるか */
function canLink(state: EditorState): boolean {
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  if (to > line.to) return false;
  // タイトルでは、URL を囲んでもリンクにならない
  const selected = state.sliceDoc(from, to).trim();
  const title = line.number === 1 && !state.facet(cellLine);
  if (title && selected && !titleLinks(`[${selected}]`).length) return false;
  return linksWorkAt(state, line.number);
}

/** 選んだ文字をリンクにする。選んでいなければ [ ] を入れ、もう一度呼ぶと ] の後ろへ抜ける */
const toggleLink: Command = (view) => {
  const { state } = view;
  // 何もできないときも、ブラウザのショートカットが動かないように true を返す
  if (!canLink(state)) return true;
  const { from, to, empty } = state.selection.main;
  const line = state.doc.lineAt(from);
  const edit = linkEdit(line.text, from - line.from, to - line.from);
  if (!edit) return true;
  view.dispatch({
    changes: { from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert },
    selection: { anchor: line.from + edit.cursor },
    scrollIntoView: true,
    userEvent: "input",
  });
  if (empty && edit.insert === "[]") startCompletion(view);
  return true;
};

/** [ ] の中で ] を打ったら、もう1つ入れずに後ろへ抜ける */
const skipClosing = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (text !== "]" || from !== to || state.sliceDoc(from, from + 1) !== "]") return false;
  const line = state.doc.lineAt(from).text;
  if (line.split("[").length !== line.split("]").length) return false;
  view.dispatch({ selection: { anchor: from + 1 }, userEvent: "input.type" });
  return true;
});

/** 変換中なら確定させてから toggleLink を行う */
function toggleLinkFromButton(view: EditorView) {
  if (!view.compositionStarted) {
    toggleLink(view);
    return;
  }
  // 変換中に本文を書き換えると入力が壊れる。フォーカスを外すと、そこまでの文字で確定する。
  // すぐ戻すので、キーボードは閉じない
  view.contentDOM.blur();
  view.focus();
  // CodeMirror が確定した文字を取り込むのを待つ
  setTimeout(() => {
    if (view.dom.isConnected) toggleLink(view);
  }, 60);
}

/** 表のセルのエディターで、ボタンを置く要素。中に置くと、下の帯に隠れる */
export const overlayParent = Facet.define<HTMLElement, HTMLElement | undefined>({
  combine: (values) => values[0],
});

/** スマホで、入力中にキーボードのすぐ上へ出すボタン。表示するかは CSS でも絞る */
const linkButton = ViewPlugin.fromClass(
  class {
    readonly button = document.createElement("button");
    private readonly viewport = window.visualViewport;
    private readonly place = () => {
      // iOS のキーボードは画面に重なるだけなので、見えている範囲の下端に合わせる
      const v = this.viewport;
      if (v) this.button.style.top = `${v.offsetTop + v.height}px`;
    };

    constructor(readonly view: EditorView) {
      const { button } = this;
      button.type = "button";
      button.className = "cm-link-button";
      button.textContent = "[ ]";
      button.ariaLabel = "リンクにする";
      button.hidden = true;
      // 押してもフォーカスと選択範囲を失わないようにする
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => toggleLinkFromButton(view);
      (view.state.facet(overlayParent) ?? view.dom).append(button);
      this.viewport?.addEventListener("resize", this.place);
      this.viewport?.addEventListener("scroll", this.place);
      this.place();
    }

    update(u: ViewUpdate) {
      this.button.hidden = !(u.view.hasFocus && canLink(u.state));
    }

    destroy() {
      this.viewport?.removeEventListener("resize", this.place);
      this.viewport?.removeEventListener("scroll", this.place);
      this.button.remove();
    }
  },
  {
    // カーソルの行がボタンに隠れないようにする
    provide: (plugin) =>
      EditorView.scrollMargins.of((view) => {
        const height = view.plugin(plugin)?.button.offsetHeight;
        return height ? { bottom: height + 16 } : null;
      }),
  },
);

export function linkShortcut(): Extension {
  return [
    // 押しっぱなしの自動連打で、付けたり外したりを繰り返さないようにする
    Prec.highest(
      EditorView.domEventHandlers({
        keydown: (e) => e.repeat && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k",
      }),
    ),
    keymap.of([{ key: "Mod-k", run: toggleLink }]),
    skipClosing,
    linkButton,
  ];
}
