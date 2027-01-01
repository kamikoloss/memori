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
  onOpenPage: (title: string) => void;
}

export function Editor({ initialText, onChange, onOpenPage }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const initial = useRef(initialText);
  const handlers = useRef({ onChange, onOpenPage });
  useEffect(() => {
    handlers.current = { onChange, onOpenPage };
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
          notation({ openPage: (title) => handlers.current.onOpenPage(title) }),
          // 補完の Enter を改行より優先させるため、この順に並べる
          linkInput(),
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
