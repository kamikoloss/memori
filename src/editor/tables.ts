import { defaultKeymap } from "@codemirror/commands";
import {
  Annotation,
  type ChangeSpec,
  EditorSelection,
  EditorState,
  type Extension,
  type StateCommand,
  StateField,
} from "@codemirror/state";
import {
  type Command,
  Decoration,
  type DecorationSet,
  EditorView,
  type KeyBinding,
  keymap,
  placeholder,
  tooltips,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { yUndoManagerKeymap } from "y-codemirror.next";
import { extractLinks, indentOf, type InlineNode, parseInline, TABLE_START } from "../syntax";
import { decoClass } from "../look";
import { diffText } from "../ytext";
import { linkInput, type LinkTargets, tab } from "./completion";
import {
  cellLine,
  ImageWidget,
  type LinkHandlers,
  lineInfoAt,
  linkData,
  linkClickHandlers,
  notation,
  VideoWidget,
} from "./decorations";
import { addImages, batches, type ImageHandlers, imagesIn } from "./images";
import { linkShortcut, linkSlot } from "./link";
import {
  cellAt,
  type CellAt,
  isComposing,
  protectTables,
  setCellEditor,
  type Table,
  tableAt,
  tableEdit,
  tables,
} from "./tableState";

interface Options extends LinkHandlers {
  linkTargets: LinkTargets;
  imageHandlers: ImageHandlers;
}

/** 表の中身。セルの文字が同じなら、画面を作り直さない */
interface Content {
  indent: number;
  name: string;
  rows: string[][];
  columns: number;
}

/** 本文に合わせて変えた印。本文へ書き戻さない */
const fromDocument = Annotation.define<true>();

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

/** 編集していないセルの中身。見え方は、エディターでカーソルのない行と同じにする */
function renderInline(text: string, nodes: InlineNode[], from: number, to: number, view: EditorView) {
  const out = document.createDocumentFragment();
  const span = (className: string, content: string | Node) => {
    const el = document.createElement("span");
    el.className = className;
    el.append(content);
    out.append(el);
    return el;
  };
  let pos = from;
  for (const n of nodes) {
    out.append(text.slice(pos, n.from));
    switch (n.type) {
      case "deco":
        span(decoClass(n), renderInline(text, n.children, n.innerFrom, n.innerTo, view));
        break;
      case "link":
      case "project-link": {
        const el = span("cm-page-link", text.slice(n.from + 1, n.to - 1));
        for (const [name, value] of Object.entries(linkData(n))) el.setAttribute(name, value);
        break;
      }
      case "url":
        span("cm-url-link", text.slice(n.labelFrom, n.labelTo)).dataset.href = n.href;
        break;
      case "image":
        out.append(new ImageWidget(n.src, null).toDOM(view));
        break;
      case "video":
        out.append(new VideoWidget(n.id, n.href, null).toDOM(view));
        break;
      case "code":
        span("cm-inline-code", text.slice(n.from + 1, n.to - 1));
        break;
    }
    pos = n.to;
  }
  out.append(text.slice(pos, to));
  return out;
}

/** 編集中のセル */
interface Active extends CellAt {
  editor: EditorView;
}

/** 1つの表の画面。文字を打てるのは選んだセルだけで、そこに1行のエディターを置く */
class TableView {
  static readonly of = new WeakMap<Element, TableView>();
  /** 画面にある表 */
  static readonly all = new WeakMap<EditorView, Set<TableView>>();

  readonly dom = document.createElement("div");
  private readonly name = document.createElement("div");
  private readonly status = document.createElement("span");
  private readonly body = document.createElement("tbody");
  private readonly removers: HTMLButtonElement[] = [];
  private content: Content = { indent: 0, name: "", rows: [], columns: 0 };
  active: Active | undefined;

  constructor(
    readonly view: EditorView,
    content: Content,
    private readonly options: Options,
  ) {
    const { dom } = this;
    dom.className = "cm-table";
    this.name.className = "cm-table-name";
    this.status.className = "cm-uploading";
    const bar = document.createElement("div");
    bar.className = "cm-table-bar";
    bar.append(
      this.name,
      this.button("＋行", "下に行を追加", () => this.addRow()),
      this.button("－行", "この行を削除", () => this.removeRow()),
      this.button("＋列", "右に列を追加", () => this.addColumn()),
      this.button("－列", "この列を削除", () => this.removeColumn()),
      this.status,
    );
    this.removers.push(...bar.querySelectorAll<HTMLButtonElement>("button:nth-of-type(even)"));
    const scroller = document.createElement("div");
    scroller.className = "cm-table-scroll";
    const table = document.createElement("table");
    table.append(this.body);
    scroller.append(table);
    dom.append(bar, scroller);
    this.listen();
    TableView.of.set(dom, this);
    const all = TableView.all.get(view) ?? new Set();
    TableView.all.set(view, all.add(this));
    this.render(content);
  }

  private button(text: string, label: string, run: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.ariaLabel = label;
    button.title = label;
    // 押しても、セルのフォーカスを失わないようにする
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = () => {
      if (!this.active?.editor.composing) run();
    };
    return button;
  }

  private listen() {
    const { dom, view } = this;
    const links = linkClickHandlers(this.options);
    dom.addEventListener("mousedown", (e) => {
      if (links.mousedown(e) || e.button !== 0 || view.state.readOnly) return;
      const at = this.find(e.target as Element);
      if (!at || this.isActive(at)) return;
      e.preventDefault();
      this.open(at, e);
    });
    dom.addEventListener("click", links.click);
    // 画像は、セルのエディターではなくここで受け取る
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    dom.addEventListener("dragover", (e) => files(e) && e.preventDefault());
    dom.addEventListener(
      "drop",
      (e) => {
        if (!files(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const at = this.find(e.target as Element);
        const images = imagesIn(e.dataTransfer);
        if (!images.length || view.state.readOnly) return;
        addImages(view, images, this.options.imageHandlers, this.range(at ?? { row: 0, col: 0 }).to);
      },
      true,
    );
  }

  /** 要素のあるセル */
  private find(target: Element): CellAt | null {
    if (this.name.contains(target)) return { row: -1, col: 0 };
    const cell = target.closest("td");
    return cell && { row: (cell.parentNode as HTMLTableRowElement).rowIndex, col: cell.cellIndex };
  }

  private isActive({ row, col }: CellAt) {
    return this.active?.row === row && this.active.col === col;
  }

  /** 本文の中での、今の位置 */
  get table(): Table {
    return tableAt(this.view.state, this.view.posAtDOM(this.dom))!;
  }

  private range({ row, col }: CellAt) {
    const { name, rows } = this.table;
    return row < 0 ? name : (rows[row]![col] ?? rows[row]!.at(-1)!);
  }

  private box({ row, col }: CellAt): HTMLElement {
    return row < 0 ? this.name : (this.body.rows[row]!.cells[col]!.firstChild as HTMLElement);
  }

  private textAt({ row, col }: CellAt) {
    return row < 0 ? this.content.name : (this.content.rows[row]?.[col] ?? "");
  }

  private show(at: CellAt) {
    const text = this.textAt(at);
    const nodes = at.row < 0 ? [] : parseInline(text);
    this.box(at).replaceChildren(renderInline(text, nodes, 0, text.length, this.view));
  }

  /** 本文に合わせて画面を変える。編集中のセルは、要素を動かさずに残す(動かすとフォーカスや変換が切れる) */
  render(content: Content) {
    const before = this.content;
    this.content = content;
    this.dom.style.setProperty("--indent", String(content.indent));
    const { body, active } = this;
    const { main } = this.view.state.selection;
    const count = content.rows.length;
    const addCell = (row: HTMLTableRowElement, at = -1) =>
      row.insertCell(at).append(document.createElement("div"));
    const addRow = (at = -1) => {
      const row = body.insertRow(at);
      for (let i = 0; i < (body.rows[0]?.cells.length ?? 0); i++) addCell(row);
    };

    // ほかの画面の編集で、編集中のセルの前に行や列が増減していたら、ずらす
    const table = active && tableAt(this.view.state, main.head);
    const moved = table && cellAt(table, main.head);
    let shifted = false;
    if (active && moved && active.row >= 0 && moved.row >= 0) {
      shifted = moved.row !== active.row || moved.col !== active.col;
      for (; active.row < moved.row; active.row++) addRow(0);
      for (; active.row > moved.row; active.row--) body.deleteRow(0);
      for (; active.col < moved.col; active.col++) for (const row of body.rows) addCell(row, 0);
      for (; active.col > moved.col; active.col--) for (const row of body.rows) row.deleteCell(0);
    }
    while (body.rows.length < count) addRow();
    while (body.rows.length > count) body.deleteRow(-1);
    for (const row of body.rows) {
      while (row.cells.length < content.columns) addCell(row);
      while (row.cells.length > content.columns) row.deleteCell(-1);
    }

    const same = !shifted && before.rows.length === count && before.columns === content.columns;
    for (let row = -1; row < count; row++) {
      for (let col = 0; col < (row < 0 ? 1 : content.columns); col++) {
        const at = { row, col };
        if (this.isActive(at)) continue;
        const old = row < 0 ? before.name : same ? before.rows[row]![col] : undefined;
        if (old !== this.textAt(at)) this.show(at);
      }
    }
    if (shifted) active!.editor.dispatch({});
    if (active) this.syncEditor(active, table);
  }

  /** ほかの画面の編集や、元に戻す操作を、編集中のセルに入れる */
  private syncEditor(active: Active, table: Table | undefined) {
    const { editor } = active;
    const changes = diffText(editor.state.doc.toString(), this.textAt(active));
    if (!changes.length) return;
    const from =
      active.row < 0 ? table?.name.from : table?.rows[active.row]?.[active.col]?.from;
    const { anchor, head } = this.view.state.selection.main;
    const length = this.textAt(active).length;
    const selection =
      from === undefined || editor.composing
        ? undefined
        : { anchor: clamp(anchor - from, 0, length), head: clamp(head - from, 0, length) };
    editor.dispatch({ changes, selection, annotations: fromDocument.of(true) });
  }

  /** 表の外から変わりうる表示 */
  update() {
    const { state } = this.view;
    const { table } = this;
    const { from, to } = state.selection.main;
    this.dom.classList.toggle("cm-table-selected", from <= table.from && table.to <= to);
    const uploading = state.field(batches).some((b) => table.from <= b.pos && b.pos <= table.to);
    this.status.textContent = uploading ? "画像をアップロード中…" : "";
    if (state.readOnly) this.close();
  }

  private edit(changes: ChangeSpec, selection?: EditorSelection | { anchor: number; head?: number }) {
    this.view.dispatch({
      changes,
      selection,
      annotations: tableEdit.of(true),
      userEvent: "input",
    });
  }

  /** セルを編集できるようにする。at は、カーソルを置く位置か、押した場所 */
  open(cell: CellAt, at: "start" | "end" | number | MouseEvent = "end") {
    const { view } = this;
    if (view.state.readOnly) return;
    if (this.isActive(cell)) {
      const { editor } = this.active!;
      if (at instanceof MouseEvent) return;
      const pos = at === "start" ? 0 : at === "end" ? editor.state.doc.length : at;
      editor.dispatch({ selection: { anchor: clamp(pos, 0, editor.state.doc.length) } });
      editor.focus();
      return;
    }
    if (cell.row >= 0) {
      // ほかの行よりセルが少ない行では、足りない分を先に作る
      const cells = this.table.rows[cell.row]!;
      const missing = cell.col + 1 - cells.length;
      if (missing > 0) this.edit({ from: cells.at(-1)!.to, insert: "\t".repeat(missing) });
    }
    const previous = this.active;
    const text = this.textAt(cell);
    const editor = this.createEditor(cell, text);
    this.active = { ...cell, editor };
    this.box(cell).replaceChildren(editor.dom);
    this.dom.classList.add("cm-table-active");
    setCellEditor(view, editor);
    for (const button of this.removers) button.disabled = cell.row < 0;
    if (typeof at === "object") {
      // 押した位置にカーソルを置き、そのままドラッグで選べるようにする
      const { clientX, clientY, detail, button, buttons } = at;
      const init = { clientX, clientY, detail, button, buttons, bubbles: true, cancelable: true };
      editor.focus();
      const pos = editor.posAtCoords({ x: clientX, y: clientY }, false);
      editor.dispatch({ selection: { anchor: pos } });
      editor.contentDOM.dispatchEvent(new MouseEvent("mousedown", init));
    } else {
      const pos = at === "start" ? 0 : at === "end" ? text.length : clamp(at, 0, text.length);
      editor.dispatch({ selection: { anchor: pos } });
      editor.focus();
    }
    // 先に新しいセルへフォーカスを移すので、スマホのキーボードは閉じない
    if (previous) {
      this.show(previous);
      previous.editor.destroy();
    }
    this.box(cell).scrollIntoView({ block: "nearest", inline: "nearest" });
    this.syncSelection(editor);
  }

  /** 編集を終える。編集した内容は、打つたびに本文へ入っている */
  close() {
    const { active } = this;
    if (!active) return;
    this.active = undefined;
    setCellEditor(this.view, undefined);
    this.dom.classList.remove("cm-table-active");
    this.show(active);
    active.editor.destroy();
  }

  destroy() {
    this.active?.editor.destroy();
    if (this.active) setCellEditor(this.view, undefined);
    this.active = undefined;
    TableView.all.get(this.view)?.delete(this);
  }

  /** 本文のカーソルも同じ位置に置く。元に戻す操作や、画像を追加する位置に使う */
  private syncSelection(editor: EditorView) {
    if (this.active?.editor !== editor) return;
    const { from } = this.range(this.active);
    const { anchor, head } = editor.state.selection.main;
    this.view.dispatch({ selection: { anchor: from + anchor, head: from + head } });
  }

  private createEditor(cell: CellAt, doc: string): EditorView {
    const { view, options } = this;
    const named = cell.row < 0;
    const editor = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [
          cellLine.of({ kind: named ? "table-start" : "text", indent: 0 }),
          linkSlot.of(view.state.facet(linkSlot)),
          tooltips({ parent: view.dom }),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of((own): Record<string, string> => {
            // 行や列が増減すると、編集中に位置が変わることがある
            const { row, col } = this.active?.editor === own ? this.active : cell;
            return { "aria-label": named ? "表の名前" : `${row + 1}行目 ${col + 1}列目` };
          }),
          named ? placeholder("表の名前") : [],
          oneLine,
          notation(options),
          linkShortcut(),
          linkInput({
            ...options.linkTargets,
            titles: () => [
              ...extractLinks(view.state.doc.iterLines()),
              ...options.linkTargets.titles(),
            ],
          }),
          EditorView.domEventHandlers({
            paste: (e) => this.paste(e),
            blur: () => {
              // ボタンや候補を押したときは、すぐにフォーカスが戻る。ウィンドウを切り替えただけなら、そのまま待つ
              setTimeout(() => {
                if (this.active?.editor !== editor || editor.hasFocus) return;
                if (document.hasFocus() || document.activeElement !== editor.contentDOM) this.close();
              }, 100);
            },
          }),
          keymap.of([...this.keys(), ...defaultKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.transactions.some((tr) => tr.annotation(fromDocument))) return;
            if (u.docChanged) this.write(u);
            else if (u.selectionSet) this.syncSelection(editor);
          }),
        ],
      }),
    });
    return editor;
  }

  /** セルでの編集を、そのまま本文に入れる */
  private write(u: ViewUpdate) {
    const { active } = this;
    if (active?.editor !== u.view) return;
    const { from } = this.range(active);
    const changes: ChangeSpec[] = [];
    u.changes.iterChanges((a, b, _a, _b, insert) => {
      changes.push({ from: from + a, to: from + b, insert });
    });
    const { anchor, head } = u.state.selection.main;
    this.edit(changes, { anchor: from + anchor, head: from + head });
  }

  private keys(): KeyBinding[] {
    const at = () => this.active!;
    /** 編集中のセルから見て、上下の端の行か */
    const atEdge = (editor: EditorView, forward: boolean) => {
      const { head, empty } = editor.state.selection.main;
      if (!empty) return false;
      const here = editor.coordsAtPos(head);
      const edge = editor.coordsAtPos(forward ? editor.state.doc.length : 0);
      return !here || !edge || Math.abs(here.top - edge.top) < (here.bottom - here.top) / 2;
    };
    const vertical =
      (forward: boolean): Command =>
      (editor) => {
        if (!atEdge(editor, forward)) return false;
        const { row, col } = at();
        const next = row + (forward ? 1 : -1);
        const head = editor.state.selection.main.head;
        if (next >= this.content.rows.length) this.leave(true);
        else if (next < -1 || (next < 0 && !this.content.name)) this.leave(false);
        else this.open({ row: next, col: next < 0 ? 0 : col }, head);
        return true;
      };
    const horizontal =
      (forward: boolean): Command =>
      (editor) => {
        const { head, empty } = editor.state.selection.main;
        if (!empty || head !== (forward ? editor.state.doc.length : 0)) return false;
        if (!this.step(forward, forward ? "start" : "end")) this.leave(forward);
        return true;
      };
    const run = (action: () => void): Command => () => {
      action();
      return true;
    };
    return [
      { key: "Enter", run: run(() => this.enter()) },
      {
        key: "Tab",
        run: tab(
          run(() => {
            if (!this.step(true, "end")) this.addRow(0);
          }),
        ),
        shift: run(() => void this.step(false, "end")),
      },
      { key: "ArrowUp", run: vertical(false) },
      { key: "ArrowDown", run: vertical(true) },
      { key: "ArrowLeft", run: horizontal(false) },
      { key: "ArrowRight", run: horizontal(true) },
      { key: "Mod-Enter", run: run(() => this.addRow()) },
      { key: "Shift-Mod-k", run: run(() => at().row >= 0 && this.removeRow()) },
      ...["Ctrl", "Alt"].flatMap((mod) => [
        { key: `${mod}-ArrowUp`, run: run(() => this.moveRow(-1)), preventDefault: true },
        { key: `${mod}-ArrowDown`, run: run(() => this.moveRow(1)), preventDefault: true },
      ]),
      // 元に戻す履歴は、本文のエディターが持つ
      ...yUndoManagerKeymap.map(({ run: command, ...key }) => ({
        ...key,
        run: run(() => {
          if (isComposing(this.view)) return;
          command?.(this.view);
          focusSelection(this.view);
        }),
      })),
    ];
  }

  /** 次か前のセルへ。表の端なら false */
  private step(forward: boolean, at: "start" | "end"): boolean {
    let { row, col } = this.active!;
    const { rows, columns } = this.content;
    if (row < 0) [row, col] = forward ? [0, 0] : [-1, -1];
    else {
      col += forward ? 1 : -1;
      if (col < 0) [row, col] = [row - 1, columns - 1];
      else if (col === columns) [row, col] = [row + 1, 0];
    }
    if (row < 0 || row >= rows.length) return false;
    this.open({ row, col }, at);
    return true;
  }

  /** 下のセルへ。最後の行なら行を足し、その行が空なら、箇条書きと同じように表を終わる */
  private enter() {
    const { row, col } = this.active!;
    const { rows } = this.content;
    if (row + 1 < rows.length) this.open({ row: row + 1, col });
    else if (rows.length > 1 && rows[row]!.every((text) => !text)) {
      this.leave(true, () => this.deleteRow(row));
    } else this.addRow();
  }

  /** 表の上か下の行へ出る。下に行がなければ作る */
  private leave(forward: boolean, before?: () => void) {
    const { view } = this;
    // すぐ上がタイトルなら、表にとどまる
    if (!forward && view.state.doc.lineAt(this.table.from).number === 2) return;
    this.close();
    before?.();
    const { from, to } = this.table;
    view.focus();
    if (forward && to === view.state.doc.length) this.edit({ from: to, insert: "\n" }, { anchor: to + 1 });
    else view.dispatch({ selection: { anchor: forward ? to + 1 : from - 1 }, scrollIntoView: true });
  }

  private addRow(col = this.active?.col ?? 0) {
    const row = this.active ? this.active.row : -1;
    const { rows, columns, indent } = this.table;
    const last = row < 0 ? rows.length - 1 : row;
    const insert = `\n${" ".repeat(indent + 1)}${"\t".repeat(columns - 1)}`;
    this.edit({ from: rows[last]!.at(-1)!.to, insert });
    this.open({ row: last + 1, col });
  }

  private addColumn() {
    const { rows, columns } = this.table;
    const { row, col } = this.active ?? { row: -1, col: 0 };
    const last = row < 0 ? columns - 1 : col;
    this.edit(
      rows.map((cells) => ({
        from: (cells[last] ?? cells.at(-1)!).to,
        insert: "\t".repeat(Math.max(1, last + 2 - cells.length)),
      })),
    );
    this.open({ row: Math.max(0, row), col: last + 1 });
  }

  private deleteRow(row: number) {
    const { rows } = this.table;
    const cells = rows[row]!;
    const line = this.view.state.doc.lineAt(cells[0]!.from);
    this.edit(
      row > 0 ? { from: line.from - 1, to: line.to } : { from: line.from, to: line.to + 1 },
    );
  }

  private removeRow() {
    const { row, col } = this.active!;
    const { rows } = this.table;
    if (rows.length === 1) {
      this.remove();
      return;
    }
    this.deleteRow(row);
    this.open({ row: Math.min(row, rows.length - 2), col });
  }

  private removeColumn() {
    const { row, col } = this.active!;
    const { rows, columns } = this.table;
    if (columns === 1) {
      this.remove();
      return;
    }
    this.edit(
      rows.flatMap((cells) => {
        const cell = cells[col];
        if (!cell) return [];
        if (col > 0) return { from: cell.from - 1, to: cell.to };
        return { from: cell.from, to: cells[1]?.from ?? cell.to };
      }),
    );
    this.open({ row, col: Math.min(col, columns - 2) });
  }

  /** 表ごと消して、その場所に空の行を残す */
  private remove() {
    const { view } = this;
    const { from, to } = this.table;
    this.close();
    view.focus();
    this.edit({ from, to }, { anchor: from });
  }

  private moveRow(by: 1 | -1) {
    const { row, col, editor } = this.active!;
    if (row < 0 || row + by < 0 || row + by >= this.content.rows.length) return;
    const { rows } = this.table;
    const { doc } = this.view.state;
    const own = doc.lineAt(rows[row]![0]!.from);
    const other = doc.lineAt(rows[row + by]![0]!.from);
    const { head } = editor.state.selection.main;
    // 編集中の行は動かさず、隣の行を反対側へ移す
    this.edit(
      by > 0
        ? [{ from: own.from, insert: `${other.text}\n` }, { from: own.to, to: other.to }]
        : [{ from: other.from, to: own.from }, { from: own.to, insert: `\n${other.text}` }],
    );
    this.open({ row: row + by, col }, head);
  }

  /** 表計算ソフトなどからの、タブと改行で区切った文字は、ここから右下のセルに入れる */
  private paste(e: ClipboardEvent): boolean {
    const { view } = this;
    const { row, col, editor } = this.active!;
    const text = e.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n") ?? "";
    if (!text) {
      const images = imagesIn(e.clipboardData);
      if (!images.length) return false;
      addImages(view, images, this.options.imageHandlers);
      return true;
    }
    const pasted = text.replace(/\n$/, "").split("\n").map((line) => line.split("\t"));
    if (row < 0 || (pasted.length === 1 && pasted[0]!.length === 1)) return false;

    const { rows, indent } = this.table;
    const values = rows.map((cells) => cells.map(({ from, to }) => view.state.sliceDoc(from, to)));
    const { from, to } = editor.state.selection.main;
    const first = values[row]![col]!;
    for (const [i, line] of pasted.entries()) {
      const target = (values[row + i] ??= []);
      for (const [j, value] of line.entries()) {
        while (target.length < col + j) target.push("");
        // 1つ目のセルでは、選んでいる文字だけを置き換える
        target[col + j] = i || j ? value : first.slice(0, from) + value + first.slice(to);
      }
    }
    const columns = Math.max(...values.map((cells) => cells.length));
    const prefix = " ".repeat(indent + 1);
    const body = values.map(
      (cells) => prefix + [...cells, ...Array(columns - cells.length).fill("")].join("\t"),
    );
    const start = view.state.doc.lineAt(rows[0]![0]!.from).from;
    const changes = diffText(view.state.sliceDoc(start, this.table.to), body.join("\n"));
    this.edit(changes.map((c) => ({ ...c, from: start + c.from, to: start + c.to })));
    const end = { row: row + pasted.length - 1, col: col + pasted.at(-1)!.length - 1 };
    this.open(end);
    return true;
  }
}

/** セルには改行とタブを入れられないので、空白に変える */
const oneLine = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) return tr;
  let bad = false;
  const changes: ChangeSpec[] = [];
  tr.changes.iterChanges((from, to, _from, _to, inserted) => {
    const text = inserted.toString();
    bad ||= /[\n\t]/.test(text);
    changes.push({ from, to, insert: text.replace(/[\n\t]/g, " ") });
  });
  return bad ? { changes, selection: tr.selection, userEvent: "input.paste" } : tr;
});

class TableWidget extends WidgetType {
  private readonly key: string;
  constructor(
    readonly content: Content,
    readonly options: Options,
  ) {
    super();
    this.key = JSON.stringify(content);
  }
  override eq(other: TableWidget) {
    return other.key === this.key;
  }
  override toDOM(view: EditorView) {
    return new TableView(view, this.content, this.options).dom;
  }
  override updateDOM(dom: HTMLElement) {
    TableView.of.get(dom)!.render(this.content);
    return true;
  }
  override destroy(dom: HTMLElement) {
    TableView.of.get(dom)?.destroy();
  }
  override get estimatedHeight() {
    return 52 + 38 * this.content.rows.length;
  }
  /** 表の中の操作は、すべて TableView が受け取る */
  override ignoreEvent() {
    return true;
  }
}

function buildWidgets(state: EditorState, options: Options): DecorationSet {
  return Decoration.set(
    state.field(tables).map(({ from, to, indent, name, rows, columns }) => {
      const content: Content = {
        indent,
        name: state.sliceDoc(name.from, name.to),
        rows: rows.map((cells) => cells.map((cell) => state.sliceDoc(cell.from, cell.to))),
        columns,
      };
      const widget = new TableWidget(content, options);
      return Decoration.replace({ widget, block: true }).range(from, to);
    }),
  );
}

const viewOf = (view: EditorView, table: Table) =>
  [...(TableView.all.get(view) ?? [])].find(
    (t) => t.dom.isConnected && t.table.from === table.from,
  );

/** カーソルが表の中にあれば、そのセルを編集できるようにする。なければ本文にフォーカスを戻す */
function focusSelection(view: EditorView, retries = 3) {
  const { head, empty } = view.state.selection.main;
  const table = empty && tableAt(view.state, head);
  if (!table) {
    view.focus();
    return;
  }
  const shown = viewOf(view, table);
  if (shown) {
    const at = cellAt(table, head);
    const { from } = at.row < 0 ? table.name : table.rows[at.row]![at.col]!;
    shown.open(at, Math.max(0, head - from));
  } else if (retries) {
    // 画面の外にある表は、まだ作られていない
    view.dispatch({ effects: EditorView.scrollIntoView(head) });
    requestAnimationFrame(() => view.dom.isConnected && focusSelection(view, retries - 1));
  }
}

/** 本文のカーソルが表に入ったら、セルの編集に切り替える */
const follower = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {}
    update(u: ViewUpdate) {
      queueMicrotask(() => {
        for (const table of TableView.all.get(u.view) ?? []) {
          if (table.dom.isConnected) table.update();
        }
      });
      if (!u.selectionSet && !u.docChanged && !u.focusChanged) return;
      const entered = () => {
        const { main } = u.view.state.selection;
        return u.view.hasFocus && !u.view.composing && main.empty && tableAt(u.view.state, main.head);
      };
      if (entered()) queueMicrotask(() => entered() && focusSelection(u.view));
    }
  },
);

/** 上下の矢印で表に入る。横の位置が近いセルを選ぶ */
const enterVertically =
  (forward: boolean): Command =>
  (view) => {
    const { main } = view.state.selection;
    if (!main.empty) return false;
    const { doc } = view.state;
    const line = doc.lineAt(main.head);
    // タイトルからは入らない
    if (line.number === 1) return false;
    const next = forward ? line.to + 1 : line.from - 1;
    const table = next >= 0 && next <= doc.length && tableAt(view.state, next);
    if (!table) return false;
    const moved = view.moveVertically(main, forward).head;
    // 折り返した行の途中では、行の中で動く
    if (line.from <= moved && moved <= line.to && moved !== (forward ? line.to : line.from)) return false;
    const shown = viewOf(view, table);
    if (!shown) return false;
    const x = view.coordsAtPos(main.head)?.left ?? 0;
    const row = forward ? 0 : table.rows.length - 1;
    const cells = [...shown.dom.querySelectorAll("tr")[row]!.cells];
    const col = cells.findIndex((cell) => x < cell.getBoundingClientRect().right);
    shown.open({ row, col: col < 0 ? cells.length - 1 : col }, forward ? "start" : "end");
    return true;
  };

/** 表が本文の最後にあるとき、その下を押したら、続きを書く行を作る */
const clickBelow = EditorView.domEventHandlers({
  mousedown(e, view) {
    const { doc } = view.state;
    const table = tableAt(view.state, doc.length);
    const dom = table && viewOf(view, table)?.dom;
    if (e.button !== 0 || view.state.readOnly || !dom) return false;
    if (e.clientY <= dom.getBoundingClientRect().bottom) return false;
    e.preventDefault();
    view.focus();
    view.dispatch({
      changes: { from: doc.length, insert: "\n" },
      selection: { anchor: doc.length + 1 },
      userEvent: "input",
    });
    return true;
  },
});

export function tableEditing(options: Options): Extension {
  const widgets = StateField.define<DecorationSet>({
    create: (state) => buildWidgets(state, options),
    update: (value, tr) => (tr.docChanged ? buildWidgets(tr.state, options) : value),
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => view.state.field(field)),
    ],
  });
  return [
    tables,
    widgets,
    protectTables,
    follower,
    clickBelow,
    keymap.of([
      { key: "ArrowUp", run: enterVertically(false) },
      { key: "ArrowDown", run: enterVertically(true) },
    ]),
  ];
}

const emptyRows = (indent: number) =>
  Array(3).fill(`\n${" ".repeat(indent + 1)}\t\t`).join("");

/** 3行3列の空の表を入れて、最初のセルを編集できるようにする */
export function insertTable(view: EditorView) {
  const { state } = view;
  const { doc } = state;
  const { main } = state.selection;
  const untouched = !view.hasFocus && main.empty && main.head === 0;
  const inside = tableAt(state, main.head);
  const line = doc.lineAt(untouched ? doc.length : (inside?.to ?? main.head));
  const indent = line.number === 1 ? 0 : inside ? inside.indent : indentOf(line.text);
  // 空の行なら、その行を表にする
  const replace = !inside && line.number > 1 && !line.text.trim();
  const from = replace ? line.from : line.to;
  const start = replace ? "" : "\n";
  const next = line.to < doc.length ? doc.lineAt(line.to + 1).text : "";
  const insert = `${start}${" ".repeat(indent)}table:${emptyRows(indent)}`;
  // すぐ下が字下げした行だと、表の行になってしまう
  const gap = indentOf(next) > indent ? "\n" : "";
  view.dispatch({
    changes: { from, to: line.to, insert: insert + gap },
    selection: { anchor: from + insert.indexOf("table:") + "table:".length + indent + 2 },
    annotations: tableEdit.of(true),
    userEvent: "input",
    scrollIntoView: true,
  });
  focusSelection(view);
}

/** 「table:名前」と打って Enter したら、表にする */
export const startTable: Command = (view) => {
  const { state } = view;
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  if (!main.empty || main.head !== line.to || line.number === 1) return false;
  if (lineInfoAt(state, line.number).kind !== "text" || !TABLE_START.test(line.text)) return false;
  const indent = indentOf(line.text);
  view.dispatch({
    changes: { from: line.to, insert: emptyRows(indent) },
    selection: { anchor: line.to + indent + 2 },
    annotations: tableEdit.of(true),
    userEvent: "input",
  });
  focusSelection(view);
  return true;
};

/** 選んだ行を、上下の行と入れ替える。隣が表なら、表ごと飛び越える */
export const moveLines =
  (by: 1 | -1): StateCommand =>
  ({ state, dispatch }) => {
    const { doc } = state;
    const { main } = state.selection;
    const block = { from: doc.lineAt(main.from).from, to: doc.lineAt(main.to).to };
    if (state.readOnly || (by > 0 ? block.to === doc.length : block.from === 0)) return true;
    const edge = by > 0 ? block.to + 1 : block.from - 1;
    const table = tableAt(state, edge);
    const other = table ?? doc.lineAt(edge);
    // 1行目のタイトルとは入れ替えない
    if (by < 0 ? other.from === 0 : block.from === 0) return true;
    const text = state.sliceDoc(other.from, other.to);
    const own = state.sliceDoc(block.from, block.to);
    let changes: ChangeSpec;
    if (table) {
      // 表は動かさず、選んだ行を反対側へ移す
      changes =
        by > 0
          ? [{ from: block.from, to: table.from }, { from: table.to, insert: `\n${own}` }]
          : [{ from: table.from, insert: `${own}\n` }, { from: table.to, to: block.to }];
    } else {
      changes =
        by > 0
          ? [{ from: block.from, insert: `${text}\n` }, { from: block.to, to: other.to }]
          : [{ from: other.from, to: block.from }, { from: block.to, insert: `\n${text}` }];
    }
    const offset = by * (text.length + 1);
    dispatch(
      state.update({
        changes,
        selection: EditorSelection.single(main.anchor + offset, main.head + offset),
        scrollIntoView: true,
        userEvent: "move.line",
      }),
    );
    return true;
  };
