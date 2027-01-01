import {
  autocompletion,
  type Completion,
  type CompletionContext,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { extractLinks, titleKey } from "../syntax";
import { lineInfoAt } from "./decorations";

function applyLink(view: EditorView, { label }: Completion, from: number, to: number) {
  const closed = view.state.sliceDoc(to, to + 1) === "]";
  view.dispatch({
    changes: { from, to, insert: closed ? label : `${label}]` },
    selection: { anchor: from + label.length + 1 },
    userEvent: "input.complete",
  });
}

const MAX_OPTIONS = 50;

const linkSource = (getTitles: () => string[]) => (context: CompletionContext) => {
  const { state, pos } = context;
  const line = state.doc.lineAt(pos);
  const { kind } = lineInfoAt(state, line.number);
  if (kind !== "text" && kind !== "quote") return null;

  const match = context.matchBefore(/\[[^[\]]*$/);
  if (!match) return null;
  const query = match.text.slice(1);
  if (/^[*/\-_]+\s/.test(query) || query.startsWith("http")) return null;

  // 入力途中の行は候補に含めない
  const others: string[] = [];
  let n = 0;
  for (const text of state.doc.iterLines()) others.push(++n === line.number ? "" : text);
  const needle = titleKey(query);
  const candidates = new Map<string, string>();
  for (const title of [...extractLinks(others), ...getTitles()]) {
    const key = titleKey(title);
    if (key.includes(needle) && title !== query && !candidates.has(key)) candidates.set(key, title);
  }
  const options = [...candidates.values()]
    .slice(0, MAX_OPTIONS)
    .map((label) => ({ label, apply: applyLink }));
  return options.length ? { from: match.from + 1, options, filter: false } : null;
};

export function linkInput(getTitles: () => string[]): Extension {
  return [
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["[", "`"] } }]),
    closeBrackets(),
    // 新しいタイトルを打って Enter したときに、候補で上書きしない
    autocompletion({ override: [linkSource(getTitles)], selectOnOpen: false, icons: false }),
    keymap.of(closeBracketsKeymap),
  ];
}
