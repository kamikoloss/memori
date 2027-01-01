import {
  acceptCompletion,
  completionStatus,
  moveCompletionSelection,
  selectedCompletion,
} from "@codemirror/autocomplete";
import { moveLineDown, moveLineUp } from "@codemirror/commands";
import { type ChangeSpec, EditorSelection, Prec } from "@codemirror/state";
import { type Command, EditorView, type KeyBinding } from "@codemirror/view";
import { indentOf } from "../syntax";

function selectedLines({ state }: EditorView) {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  return Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i));
}

const indentLines: Command = (view) => {
  const changes: ChangeSpec[] = selectedLines(view)
    .filter((line) => line.number > 1)
    .map((line) => ({ from: line.from, insert: " " }));
  const changeSet = view.state.changes(changes);
  view.dispatch({
    changes: changeSet,
    // 行頭にカーソルがあるときも、挿入した空白の後ろへ進める
    selection: view.state.selection.map(changeSet, 1),
    userEvent: "input.indent",
  });
  return true;
};

const outdentLines: Command = (view) => {
  const changes = selectedLines(view)
    .filter((line) => indentOf(line.text) > 0)
    .map((line) => ({ from: line.from, to: line.from + 1 }));
  if (changes.length) view.dispatch({ changes, userEvent: "delete.dedent" });
  return true;
};

/** 改行してインデントを引き継ぐ。中身のない箇条書きなら、箇条書きをやめる */
const newline: Command = (view) => {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  const line = state.doc.lineAt(from);
  const indent = indentOf(line.text);
  if (empty && indent > 0 && indent === line.length) {
    view.dispatch({ changes: { from: line.from, to: line.to }, userEvent: "delete.dedent" });
    return true;
  }
  const insert = state.lineBreak + line.text.slice(0, Math.min(indent, from - line.from));
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
};

const tab: Command = (view) => {
  if (completionStatus(view.state) === "active") {
    return selectedCompletion(view.state)
      ? acceptCompletion(view)
      : moveCompletionSelection(true)(view);
  }
  return indentLines(view);
};

export const notationKeymap: KeyBinding[] = [
  { key: "Enter", run: newline },
  { key: "Tab", run: tab, shift: outdentLines },
  { key: "Ctrl-ArrowUp", run: moveLineUp, preventDefault: true },
  { key: "Ctrl-ArrowDown", run: moveLineDown, preventDefault: true },
];

/**
 * Windows の Chrome は、Alt を離すとフォーカスをメニューのボタンに移すことがある。
 * Alt+↑↓(CodeMirror の標準で、行の入れ替え)に使った Alt では、移らないようにする
 */
export function keepFocusAfterAlt() {
  let used = false;
  // キーの割り当てが先に処理すると呼ばれないので、最優先にする
  const handlers = EditorView.domEventHandlers({
    keydown(e) {
      if (e.key === "Alt") used &&= e.repeat;
      else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) used = true;
      return false;
    },
    keyup(e) {
      if (e.key !== "Alt" || !used) return false;
      used = false;
      e.preventDefault();
      return true;
    },
  });
  return Prec.highest(handlers);
}
