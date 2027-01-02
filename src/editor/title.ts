import { type ChangeSpec, EditorState, type Extension, type Transaction } from "@codemirror/state";
import { type Command, EditorView, type KeyBinding, keymap } from "@codemirror/view";

/*
 * 1行目のタイトルと、2行目からの本文を、別々の入力欄のように扱う。
 * 行き来できるのは、押したときだけ。タイトルでは Enter でも改行しない
 */

/** 選択範囲を、タイトルか本文のどちらかに収める */
function confineSelection(tr: Transaction, byKey: boolean) {
  const { doc, selection } = tr.startState;
  const end = doc.line(1).to;
  const { anchor, head } = tr.newSelection.main;
  const crossing = anchor <= end !== head <= end;
  const all = Math.min(anchor, head) === 0 && Math.max(anchor, head) === doc.length;
  // すべて選ぶ操作では、今いるほうだけを選ぶ
  const inTitle = (byKey || (crossing && all) ? selection.main.head : anchor) <= end;
  const clamp = (pos: number) => (inTitle ? Math.min(pos, end) : Math.max(pos, end + 1));
  if (clamp(anchor) === anchor && clamp(head) === head) return tr;
  return [
    tr,
    {
      selection: { anchor: clamp(anchor), head: clamp(head) },
      // 本文の先頭まで動いたら、上のタイトルも見えるようにする
      effects: byKey && !inTitle ? EditorView.scrollIntoView(0) : [],
    },
  ];
}

/** タイトルに改行だけを入れようとしたか。貼り付けた文章の改行は、そのまま本文にする */
function breaksTitle(tr: Transaction) {
  if (!tr.isUserEvent("input")) return false;
  const end = tr.startState.doc.line(1).to;
  let found = false;
  tr.changes.iterChanges((from, _to, _from, _to2, inserted) => {
    found ||= from <= end && inserted.lines > 1 && !inserted.toString().trim();
  });
  return found;
}

/** タイトルと本文の間の改行を消さない。行の入れ替えでは、何もしない */
function keepBreak(tr: Transaction) {
  const end = tr.startState.doc.line(1).to;
  if (!tr.changes.touchesRange(end, end + 1)) return tr;
  const { head } = tr.startState.selection.main;
  const changes: ChangeSpec[] = [];
  let joined = false;
  tr.changes.iterChanges((from, to, _from, _to, inserted) => {
    if (from > end || to <= end || (inserted.lines > 1 && !tr.isUserEvent("move"))) {
      changes.push({ from, to, insert: inserted });
      return;
    }
    joined = true;
    const inTitle = head <= end;
    // 本文の1行目を消すときは、上の改行の代わりに、下の改行を消す
    if (!inTitle && tr.isUserEvent("delete.line") && to < tr.startState.doc.length) to++;
    changes.push(
      { from, to: end, insert: inTitle ? inserted : "" },
      { from: end + 1, to, insert: inTitle ? "" : inserted },
    );
  });
  if (!joined) return tr;
  if (tr.isUserEvent("move")) return [];
  const set = tr.startState.changes(changes);
  return { changes: set, selection: { anchor: set.mapPos(head, 1) }, scrollIntoView: true };
}

/** タイトルの下を押したとき、本文の行がまだ無ければ作る */
const startBody = EditorView.domEventHandlers({
  mousedown(e, view) {
    const { doc, readOnly } = view.state;
    const title = view.contentDOM.firstElementChild;
    if (e.button !== 0 || readOnly || view.composing || !title || doc.lines > 1 || !doc.length) {
      return false;
    }
    if (e.clientY <= title.getBoundingClientRect().bottom) return false;
    e.preventDefault();
    view.focus();
    view.dispatch({
      changes: { from: doc.length, insert: "\n" },
      selection: { anchor: doc.length + 1 },
    });
    return true;
  },
});

/** keys は、カーソルを動かすものも含む、標準のキーの割り当て */
export function separateTitle(keys: readonly KeyBinding[]): Extension {
  // スマホのタップも "select" として届くので、キーで動いたときだけを見分ける
  let byKey = false;
  const wrap =
    (command: Command | undefined): Command | undefined =>
    command &&
    ((view) => {
      byKey = true;
      try {
        return command(view);
      } finally {
        byKey = false;
      }
    });
  return [
    keymap.of(keys.map((key) => ({ ...key, run: wrap(key.run), shift: wrap(key.shift) }))),
    EditorState.transactionFilter.of((tr) => {
      if (tr.docChanged && breaksTitle(tr)) return [];
      if (tr.startState.doc.lines === 1) return tr;
      if (!tr.docChanged) return tr.isUserEvent("select") ? confineSelection(tr, byKey) : tr;
      const edit = tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move");
      return edit ? keepBreak(tr) : tr;
    }),
    startBody,
  ];
}
