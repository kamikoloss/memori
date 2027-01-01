import {
  acceptCompletion,
  startCompletion,
  autocompletion,
  type Completion,
  type CompletionContext,
  closeBrackets,
  closeBracketsKeymap,
  completionStatus,
  moveCompletionSelection,
  selectedCompletion,
} from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import { type Command, type EditorView, keymap } from "@codemirror/view";
import { projectKey } from "../project";
import {
  extractLinks,
  isLinkable,
  isLinkableFrom,
  parseProjectLink,
  projectLinkText,
  titleKey,
} from "../syntax";
import { linksWorkAt } from "./decorations";

/** リンクの候補 */
export interface LinkTargets {
  /** 今のプロジェクトにある、ほかのページのタイトル */
  titles: () => string[];
  /** 使える、ほかのプロジェクトの名前 */
  projects: () => string[];
  titlesOf: (project: string) => Promise<string[]>;
}

function applyLink(view: EditorView, { label }: Completion, from: number, to: number) {
  const closed = view.state.sliceDoc(to, to + 1) === "]";
  view.dispatch({
    changes: { from, to, insert: closed ? label : `${label}]` },
    selection: { anchor: from + label.length + 1 },
    userEvent: "input.complete",
  });
}

const MAX_OPTIONS = 50;

/** プロジェクト名を入れ、続けてページの候補を出す */
function applyProject(view: EditorView, { label }: Completion, from: number, to: number) {
  const insert = `${label}/`;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: "input.complete",
  });
  startCompletion(view);
}

const linkSource = (targets: LinkTargets) => (context: CompletionContext) => {
  const { state, pos } = context;
  const line = state.doc.lineAt(pos);
  if (!linksWorkAt(state, line.number)) return null;

  const match = context.matchBefore(/\[[^[\]]*$/);
  if (!match) return null;
  const query = match.text.slice(1);
  if (/^[*/\-_]+\s/.test(query) || query.startsWith("http")) return null;

  const from = match.from + 1;
  const result = (options: Completion[]) =>
    options.length ? { from, options: options.slice(0, MAX_OPTIONS), filter: false } : null;

  const link = parseProjectLink(query);
  const other =
    link &&
    query.indexOf("/", 1) > 0 &&
    targets.projects().find((name) => projectKey(name) === projectKey(link.project));
  if (other) {
    const needle = titleKey(link.title ?? "");
    return targets.titlesOf(other).then((titles) =>
      result(
        titles
          .filter((title) => titleKey(title).includes(needle) && isLinkableFrom(other, title))
          .map((title) => ({ label: projectLinkText(other, title), apply: applyLink }))
          .filter(({ label }) => label !== query),
      ),
    );
  }
  const projects = query.startsWith("/")
    ? targets.projects().filter((name) => projectKey(name).includes(projectKey(query.slice(1))))
    : [];

  // 入力途中の行は候補に含めない
  const others: string[] = [];
  let n = 0;
  for (const text of state.doc.iterLines()) others.push(++n === line.number ? "" : text);
  const needle = titleKey(query);
  const candidates = new Map<string, string>();
  for (const title of [...extractLinks(others), ...targets.titles()]) {
    const key = titleKey(title);
    if (key.includes(needle) && title !== query && !candidates.has(key) && isLinkable(title)) {
      candidates.set(key, title);
    }
  }
  return result([
    ...projects.map((name) => ({ label: `/${name}`, apply: applyProject })),
    ...[...candidates.values()].map((label) => ({ label, apply: applyLink })),
  ]);
};

export function linkInput(targets: LinkTargets): Extension {
  return [
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["[", "`"] } }]),
    closeBrackets(),
    // 新しいタイトルを打って Enter したときに、候補で上書きしない
    autocompletion({
      override: [linkSource(targets)],
      selectOnOpen: false,
      icons: false,
      // 既定では、候補が出てすぐの Tab が効かず、フォーカスがエディターの外へ出てしまう
      interactionDelay: 0,
    }),
    keymap.of(closeBracketsKeymap),
  ];
}

/** 候補が出ていれば選び、出ていなければ otherwise を行う */
export const tab =
  (otherwise: Command): Command =>
  (view) => {
    if (completionStatus(view.state) !== "active") return otherwise(view);
    return selectedCompletion(view.state)
      ? acceptCompletion(view)
      : moveCompletionSelection(true)(view);
  };
