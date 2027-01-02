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

/**
 * ボタンからの操作を、変換中なら確定させてから行う。
 * view は本文のエディター。表のセルで変換中なら、そのセルを確定させる
 */
export function afterComposition(view: EditorView, run: () => void) {
  const { activeElement } = document;
  const editing = activeElement instanceof HTMLElement ? EditorView.findFromDOM(activeElement) : null;
  if (!editing?.compositionStarted) {
    run();
    return;
  }
  // 変換中に本文を書き換えると入力が壊れる。フォーカスを外すと、そこまでの文字で確定する。
  // すぐ戻すので、キーボードは閉じない
  editing.contentDOM.blur();
  editing.focus();
  // CodeMirror が確定した文字を取り込むのを待つ
  setTimeout(() => {
    if (view.dom.isConnected) run();
  }, 60);
}

/** [ ] ボタンを置く要素。表のセルのエディターでも、本文と同じ場所に出す */
export const linkSlot = Facet.define<HTMLElement, HTMLElement>({
  combine: (values) => values[0]!,
});

/** スマホで、入力中だけほかのボタンと並べて出すボタン。表示するかは CSS でも絞る */
const linkButton = ViewPlugin.fromClass(
  class {
    readonly button = document.createElement("button");

    constructor(readonly view: EditorView) {
      const { button } = this;
      button.type = "button";
      button.className = "cm-link-button";
      button.textContent = "[ ]";
      button.ariaLabel = "リンクにする";
      button.hidden = true;
      // 押してもフォーカスと選択範囲を失わないようにする
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => afterComposition(view, () => toggleLink(view));
      view.state.facet(linkSlot).append(button);
    }

    update(u: ViewUpdate) {
      this.button.hidden = !(u.view.hasFocus && canLink(u.state));
    }

    destroy() {
      this.button.remove();
    }
  },
  {
    // カーソルの行がボタンに隠れないようにする
    provide: () =>
      EditorView.scrollMargins.of((view) => {
        const tools = view.state.facet(linkSlot).closest<HTMLElement>(".page-tools");
        // 余白は画面全体の下端から測られるので、キーボードの分も含める
        return tools && { bottom: innerHeight - tools.getBoundingClientRect().top + 8 };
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
