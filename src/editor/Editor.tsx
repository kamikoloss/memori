import { defaultKeymap } from "@codemirror/commands";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { type Ref, type RefObject, useEffect, useImperativeHandle, useRef } from "react";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import type { Text } from "yjs";
import type { PageSession } from "../pages/session";
import { diffText } from "../ytext";
import { keepFocusAfterAlt, notationKeymap } from "./commands";
import { linkInput, type LinkTargets } from "./completion";
import { type LinkTarget, notation } from "./decorations";
import { abortUploads, addImages, type ImageHandlers, images } from "./images";
import { afterComposition, linkShortcut, linkSlot as linkSlotFacet } from "./link";
import { insertTable, tableEditing } from "./tables";
import { separateTitle } from "./title";
import "./editor.css";

export interface EditorHandle {
  addImages: (files: File[]) => void;
  insertTable: () => void;
}

interface Props {
  ref?: Ref<EditorHandle>;
  /** 編集する本文。差し替えるときは key を変える */
  session: PageSession;
  /** スマホの [ ] ボタンを置く場所 */
  linkSlot: RefObject<HTMLElement | null>;
  readOnly: boolean;
  /** カーソルがタイトルの行に入った、または離れた */
  onTitleEditing: (titleEditing: boolean) => void;
  onOpenPage: (target: LinkTarget, newTab: boolean) => void;
  linkTargets: LinkTargets;
  imageHandlers: ImageHandlers;
}

const editable = (readOnly: boolean) => [
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
];

export function Editor({
  ref,
  session,
  linkSlot,
  readOnly,
  onTitleEditing,
  onOpenPage,
  linkTargets,
  imageHandlers,
}: Props) {
  const viewRef = useRef<EditorView>(null);
  const host = useRef<HTMLDivElement>(null);
  const editableRef = useRef(new Compartment());
  const handlers = useRef({ onTitleEditing, onOpenPage, linkTargets, imageHandlers });
  useEffect(() => {
    handlers.current = { onTitleEditing, onOpenPage, linkTargets, imageHandlers };
  });
  const latestImageHandlers = useRef<ImageHandlers>({
    upload: (...args) => handlers.current.imageHandlers.upload(...args),
    onUploading: (uploading) => handlers.current.imageHandlers.onUploading(uploading),
    onError: (message) => handlers.current.imageHandlers.onError(message),
  });
  const latestTargets = useRef<LinkTargets>({
    titles: () => handlers.current.linkTargets.titles(),
    projects: () => handlers.current.linkTargets.projects(),
    titlesOf: (project) => handlers.current.linkTargets.titlesOf(project),
  });
  useImperativeHandle(ref, () => ({
    addImages: (files) => {
      if (viewRef.current) addImages(viewRef.current, files, latestImageHandlers.current);
    },
    insertTable: () => {
      const view = viewRef.current;
      if (view) afterComposition(view, () => insertTable(view));
    },
  }));

  useEffect(() => {
    const collab = new Compartment();
    // 元に戻す操作の対象は、この画面での編集だけになる
    const bind = (text: Text) => yCollab(text, null);
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: session.text.toString(),
        extensions: [
          collab.of(bind(session.text)),
          editableRef.current.of(editable(false)),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "本文" }),
          notation({ openPage: (...args) => handlers.current.onOpenPage(...args) }),
          linkSlotFacet.of(linkSlot.current!),
          linkShortcut(),
          keepFocusAfterAlt(),
          images(latestImageHandlers.current),
          // 補完の Enter を改行より優先させるため、この順に並べる
          linkInput(latestTargets.current),
          tableEditing({
            openPage: (...args) => handlers.current.onOpenPage(...args),
            linkTargets: latestTargets.current,
            imageHandlers: latestImageHandlers.current,
          }),
          keymap.of([...notationKeymap, ...yUndoManagerKeymap]),
          // 表を守る処理より先に働くよう、後ろに並べる
          separateTitle(defaultKeymap),
          EditorView.updateListener.of((u) => {
            const { doc, selection } = u.state;
            if (!u.docChanged && !u.selectionSet && !u.focusChanged) return;
            const titleEditing = u.view.hasFocus && selection.main.head <= doc.line(1).to;
            handlers.current.onTitleEditing(titleEditing);
          }),
        ],
      }),
    });
    viewRef.current = view;
    session.onText = (text) => {
      // 違うところだけを変えて、カーソルの位置を保つ。一度外さないと、古い本文につながったままになる
      const changes = diffText(view.state.doc.toString(), text.toString());
      view.dispatch({ changes, effects: collab.reconfigure([]) });
      view.dispatch({ effects: collab.reconfigure(bind(text)) });
    };
    return () => {
      session.onText = undefined;
      abortUploads(view);
      viewRef.current = null;
      view.destroy();
    };
  }, [session, linkSlot]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: editableRef.current.reconfigure(editable(readOnly)) });
  }, [readOnly, session]);

  return <div ref={host} className="editor" />;
}
