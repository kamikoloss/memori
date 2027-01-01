import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { imageError } from "../image";
import { indentOf } from "../syntax";
import { measureFile, rememberSize } from "./imageSize";
import { cellAt, isComposing, tableAt } from "./tableState";

/** 一緒に追加された画像。アップロードが終わるまで、本文には何も入れない */
interface Batch {
  pos: number;
  /** ほかの文字がある行には入れず、新しい行に入れる */
  ownLine: boolean;
  controller: AbortController;
}

export interface ImageHandlers {
  /** アップロードして、本文に書くパスを返す */
  upload: (file: File, signal: AbortSignal) => Promise<string>;
  /** アップロード中かどうかが変わった */
  onUploading: (uploading: boolean) => void;
  /** 追加できなかった理由。新しく追加し始めたら空になる */
  onError: (message: string) => void;
}

const start = StateEffect.define<Batch>();
const finish = StateEffect.define<AbortController>();

class UploadingWidget extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-uploading";
    el.textContent = "画像をアップロード中…";
    return el;
  }
}
// カーソルの手前に出す
const uploading = Decoration.widget({ widget: new UploadingWidget(), side: -1 });

export const batches = StateField.define<Batch[]>({
  create: () => [],
  update(value, tr) {
    let next = value;
    // 待つ間にカーソルの位置で打った文字は、画像の後ろに来るようにする
    if (tr.docChanged) next = next.map((b) => ({ ...b, pos: tr.changes.mapPos(b.pos, -1) }));
    for (const e of tr.effects) {
      if (e.is(start)) next = [...next, e.value];
      if (e.is(finish)) next = next.filter((b) => b.controller !== e.value);
    }
    return next;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) =>
      Decoration.set(
        value.map((b) => uploading.range(b.pos)),
        true,
      ),
    ),
});

/** 画像の記法を入れる変更。caret はカーソルを画像の後ろに進めるときの位置 */
export function insertion(
  state: EditorState,
  { pos, ownLine }: Pick<Batch, "pos" | "ownLine">,
  paths: string[],
  focused: boolean,
) {
  const table = tableAt(state, pos);
  if (table) {
    // 表の中では改行できないので、セルの中に並べる
    const cell = cellAt(table, pos);
    const range = cell.row < 0 ? table.rows[0]![0]! : table.rows[cell.row]![cell.col]!;
    const from = Math.min(Math.max(pos, range.from), range.to);
    const insert = paths.map((path) => `[${path}]`).join(" ");
    const caret = state.selection.main.head === from ? from + insert.length : undefined;
    return { changes: { from, insert }, caret };
  }
  const line = state.doc.lineAt(pos);
  const title = line.number === 1;
  const newline = `\n${title ? "" : line.text.slice(0, indentOf(line.text))}`;
  // 1行目はタイトルなので、画像は次の行に入れる
  const from = title ? line.to : pos;
  const before = title || (ownLine && line.text.trim()) ? newline : "";
  const { main } = state.selection;
  const follow = focused && main.empty && main.head === from;
  // 続きを画像の下に書けるよう、次の行に進める
  const after = follow && from === line.to ? newline : "";
  const insert = before + paths.map((path) => `[${path}]`).join(newline) + after;
  return { changes: { from, insert }, caret: follow ? from + insert.length : undefined };
}

/** at を省くと、カーソルの位置に入れる。一度もカーソルを置いていなければ末尾に入れる */
export function addImages(view: EditorView, files: File[], handlers: ImageHandlers, at?: number) {
  const { main } = view.state.selection;
  const untouched = at === undefined && !view.hasFocus && main.empty && main.head === 0;
  const controller = new AbortController();
  const pos = at ?? (untouched ? view.state.doc.length : main.to);

  handlers.onError("");
  const errors = new Set<string>();
  const accepted = files.filter((file) => {
    const error = imageError(file.type, file.size);
    if (error) errors.add(error);
    return !error;
  });
  const report = () => errors.size && handlers.onError([...errors].join("。"));
  if (!accepted.length) {
    report();
    return;
  }

  const done = (paths: string[]) => {
    if (controller.signal.aborted) return;
    // 変換中に本文を変えると IME の入力が壊れるので、確定を待つ
    if (isComposing(view)) {
      setTimeout(done, 200, paths);
      return;
    }
    const batch = view.state.field(batches).find((b) => b.controller === controller)!;
    const { changes, caret } = insertion(view.state, batch, paths, view.hasFocus);
    view.dispatch({
      changes: paths.length ? changes : undefined,
      selection: paths.length && caret !== undefined ? { anchor: caret } : undefined,
      effects: finish.of(controller),
      userEvent: "input.paste",
    });
    handlers.onUploading(view.state.field(batches).length > 0);
    report();
  };
  view.dispatch({ effects: start.of({ pos, ownLine: untouched, controller }) });
  handlers.onUploading(true);
  void Promise.allSettled(
    accepted.map(async (file) => {
      const [path, size] = await Promise.all([
        handlers.upload(file, controller.signal),
        measureFile(file),
      ]);
      if (size) rememberSize(path, size);
      return path;
    }),
  ).then((results) => {
    const paths: string[] = [];
    for (const r of results) {
      if (r.status === "fulfilled") paths.push(r.value);
      else errors.add("画像をアップロードできませんでした。もう一度追加してください");
    }
    done(paths);
  });
}

/** 画面を離れたら、残りのアップロードをやめる */
export function abortUploads(view: EditorView) {
  for (const { controller } of view.state.field(batches)) controller.abort();
}

export const imagesIn = (data: DataTransfer | null) =>
  [...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));

export function images(handlers: ImageHandlers): Extension {
  return [
    batches,
    EditorView.domEventHandlers({
      paste(e, view) {
        const files = imagesIn(e.clipboardData);
        // 表計算ソフトなどは、文字と一緒に見た目の画像も渡してくる
        if (!files.length || e.clipboardData?.getData("text/plain")) return false;
        addImages(view, files, handlers);
        return true;
      },
      drop(e, view) {
        const files = imagesIn(e.dataTransfer);
        if (!files.length) return false;
        e.preventDefault();
        addImages(view, files, handlers, view.posAtCoords({ x: e.clientX, y: e.clientY }, false));
        return true;
      },
    }),
  ];
}
