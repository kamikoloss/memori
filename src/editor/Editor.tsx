import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { notationKeymap } from "./commands";
import { linkInput } from "./completion";
import { notation } from "./decorations";
import "./editor.css";

interface Props {
  /** 最初の内容。以後の変更は反映されないので、差し替えるときは key を変える */
  initialText: string;
  onChange: (text: string) => void;
  onOpenPage: (title: string, newTab: boolean) => void;
  /** リンク補完に出す、ほかのページのタイトル */
  getTitles: () => string[];
}

export function Editor({ initialText, onChange, onOpenPage, getTitles }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const initial = useRef(initialText);
  const handlers = useRef({ onChange, onOpenPage, getTitles });
  useEffect(() => {
    handlers.current = { onChange, onOpenPage, getTitles };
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
          // 補完の Enter を改行より優先させるため、この順に並べる
          linkInput(() => handlers.current.getTitles()),
          keymap.of([...notationKeymap, ...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) handlers.current.onChange(u.state.doc.toString());
          }),
        ],
      }),
    });
    return () => view.destroy();
  }, []);

  return <div ref={host} className="editor" />;
}
