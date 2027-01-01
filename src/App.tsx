import { useEffect, useRef, useState } from "react";
import { Editor } from "./editor/Editor";
import { SAMPLE } from "./sample";

// 試作なので保存先はブラウザ内だけ。次の段階で Workers + D1 に置き換える
const STORAGE_KEY = "memori:draft";

export function App() {
  const [initialText, setInitialText] = useState(() => localStorage.getItem(STORAGE_KEY) ?? SAMPLE);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const timer = useRef<number>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const openPage = (title: string) => {
    setNotice(`「${title}」へのリンクです(ページ移動は未実装)`);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(""), 2500);
  };

  const reset = () => {
    if (!confirm("入力した内容を消して、サンプルに戻しますか?")) return;
    localStorage.removeItem(STORAGE_KEY);
    setInitialText(SAMPLE);
    setRevision((n) => n + 1);
  };

  return (
    <>
      <header>
        <span className="logo">[memori]</span>
        <button type="button" onClick={reset}>
          サンプルに戻す
        </button>
      </header>
      <main>
        <Editor
          key={revision}
          initialText={initialText}
          onChange={(text) => localStorage.setItem(STORAGE_KEY, text)}
          onOpenPage={openPage}
        />
      </main>
      <div className="notice" role="status">
        {notice}
      </div>
    </>
  );
}
