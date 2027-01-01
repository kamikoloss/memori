import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { notationKeymap } from "./commands";
import { linkInput } from "./completion";
import { notation } from "./decorations";
import { linkShortcut } from "./link";
import "./editor.css";

interface Props {
  /** 最初の内容。以後の変更は反映されないので、差し替えるときは key を変える */
  initialText: string;
  onChange: (text: string, titleEditing: boolean) => void;
  /** 内容は変わらずに、カーソルがタイトルの行に入った、または離れた */
  onTitleEditing: (titleEditing: boolean) => void;
  onOpenPage: (title: string, newTab: boolean) => void;
  /** リンク補完に出す、ほかのページのタイトル */
  getTitles: () => string[];
}

export function Editor({ initialText, onChange, onTitleEditing, onOpenPage, getTitles }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const initial = useRef(initialText);
  const handlers = useRef({ onChange, onTitleEditing, onOpenPage, getTitles });
  useEffect(() => {
    handlers.current = { onChange, onTitleEditing, onOpenPage, getTitles };
  });

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial.current,
        extensions: [
          history(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "本文" }),
          notation({ openPage: (...args) => handlers.current.onOpenPage(...args) }),
          linkShortcut(),
          // 補完の Enter を改行より優先させるため、この順に並べる
          linkInput(() => handlers.current.getTitles()),
          keymap.of([...notationKeymap, ...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((u) => {
            const { doc, selection } = u.state;
            const titleEditing = u.view.hasFocus && selection.main.head <= doc.line(1).to;
            if (u.docChanged) handlers.current.onChange(doc.toString(), titleEditing);
            else if (u.selectionSet || u.focusChanged) {
              handlers.current.onTitleEditing(titleEditing);
            }
          }),
        ],
      }),
    });
    return () => view.destroy();
  }, []);

  return <div ref={host} className="editor" />;
}
