import {
  Annotation,
  type ChangeSpec,
  EditorState,
  type Extension,
  StateField,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { cellsOf, indentOf, TABLE_START } from "../syntax";
import { lineInfoAt } from "./decorations";

interface Range {
  from: number;
  to: number;
}

/** 本文の中の表。位置は本文全体でのもの。行によってセルの数が違うこともある */
export interface Table extends Range {
  indent: number;
  name: Range;
  rows: Range[][];
  columns: number;
}

/** row が -1 なら表の名前 */
export interface CellAt {
  row: number;
  col: number;
}

function findTables(state: EditorState): Table[] {
  const tables: Table[] = [];
  for (let n = 2; n <= state.doc.lines; n++) {
    const info = lineInfoAt(state, n);
    if (info.kind !== "table-start" && info.kind !== "table") continue;
    const line = state.doc.line(n);
    if (info.kind === "table-start") {
      const name = { from: line.from + TABLE_START.exec(line.text)![0].length, to: line.to };
      tables.push({ from: line.from, to: line.to, indent: info.indent, name, rows: [], columns: 0 });
      continue;
    }
    const table = tables.at(-1)!;
    const cells = cellsOf(line.text, info);
    table.rows.push(cells.map(({ from, to }) => ({ from: line.from + from, to: line.from + to })));
    table.columns = Math.max(table.columns, cells.length);
    table.to = line.to;
  }
  return tables;
}

export const tables = StateField.define<Table[]>({
  create: findTables,
  update: (value, tr) => (tr.docChanged ? findTables(tr.state) : value),
});

/** pos を含む表。両端も含む */
export const tableAt = (state: EditorState, pos: number): Table | undefined =>
  state.field(tables, false)?.find(({ from, to }) => from <= pos && pos <= to);

export function cellAt(table: Table, pos: number): CellAt {
  if (pos > table.from && pos <= table.name.to) return { row: -1, col: 0 };
  const row = Math.max(0, table.rows.findLastIndex((cells) => cells[0]!.from <= pos));
  const col = Math.max(0, table.rows[row]!.findLastIndex((cell) => cell.from <= pos));
  return { row, col };
}

/** セルを編集しているエディター。表の中の日本語の変換は、本文のエディターからは見えない */
const cellEditors = new WeakMap<EditorView, EditorView>();

export function setCellEditor(view: EditorView, cell: EditorView | undefined) {
  if (cell) cellEditors.set(view, cell);
  else cellEditors.delete(view);
}

/** 変換中か。この間に本文を変えると、入力が壊れる */
export const isComposing = (view: EditorView) =>
  view.composing || !!cellEditors.get(view)?.composing;

/** 表の中から行った編集。protectTables の対象にしない */
export const tableEdit = Annotation.define<true>();

/**
 * 表の外での編集で、表の前後の行が表とつながって壊れるのを防ぐ。
 * 表との間の改行だけを消そうとしたら、表を選ぶ。もう一度消すと、表ごと消える
 */
export const protectTables: Extension = EditorState.transactionFilter.of((tr) => {
  const event = tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move");
  if (!tr.docChanged || !event || tr.annotation(tableEdit)) return tr;
  const found = tr.startState.field(tables, false);
  if (!found?.length) return tr;
  const { doc } = tr.startState;

  if (!tr.isUserEvent("input.indent") && !tr.isUserEvent("delete.dedent")) {
    let broken: Table | undefined;
    let back = 0;
    const changes: { from: number; to: number; insert: string }[] = [];
    tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      let insert = inserted.toString();
      for (const table of found) {
        if (to < table.from || from > table.to) continue;
        if (from <= table.from && to >= table.to && to > from) continue;
        const original = `${from},${to},${insert}`;
        if (to < table.to && from <= table.from) {
          // 表の上の端
          to = Math.min(to, table.from);
          const last = insert ? insert.at(-1) : from ? doc.sliceString(from - 1, from) : "";
          if (last !== "\n") {
            if (from < to) to--;
            else {
              insert += "\n";
              back = 1;
            }
          }
        } else if (from > table.from && to >= table.to) {
          // 表の下の端
          from = Math.max(from, table.to);
          const first = insert ? insert[0] : to < doc.length ? doc.sliceString(to, to + 1) : "\n";
          if (first !== "\n") {
            if (from < to) from++;
            else insert = `\n${insert}`;
          }
        }
        if (original !== `${from},${to},${insert}`) broken = table;
      }
      if (from < to || insert) changes.push({ from, to, insert });
    });
    if (broken) {
      if (!changes.length) return { selection: { anchor: broken.from, head: broken.to } };
      const set = tr.startState.changes(changes);
      const last = changes.at(-1)!;
      return { changes: set, selection: { anchor: set.mapPos(last.to, 1) - back }, scrollIntoView: true };
    }
  }

  const after = tr.newDoc;
  const gaps: ChangeSpec[] = [];
  for (const { from, to } of found) {
    if (tr.changes.touchesRange(from, to) === "cover") continue;
    const start = after.lineAt(tr.changes.mapPos(from, 1)).text;
    if (!TABLE_START.test(start)) continue;
    const end = tr.changes.mapPos(to, -1);
    if (end >= after.length || after.sliceString(end, end + 1) !== "\n") continue;
    if (indentOf(after.lineAt(end + 1).text) > indentOf(start)) gaps.push({ from: end, insert: "\n" });
  }
  return gaps.length ? [tr, { changes: gaps, sequential: true }] : tr;
});
