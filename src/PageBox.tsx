import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "./Link";
import {
  navigate,
  newPagePath,
  pagePath,
  parsePath,
  queryOf,
  searchPath,
  updatePath,
  useLocation,
} from "./router";

const DELAY = 300;

const currentPath = () => location.pathname + location.search;

/** 一覧(検索結果を含む)を見ているか。ページや設定の画面なら false */
function onList() {
  const path = currentPath();
  const search = path.split("?")[1];
  return parsePath(path).title === null && (!search || new URLSearchParams(search).has("q"));
}

/**
 * ヘッダーの入力欄。入力した言葉でページを探し、同じ言葉をタイトルにして新しいページも書ける。
 * 結果を開いてから戻っても続きから見られるよう、言葉は URL に残す
 */
export function PageBox({ project }: { project: string }) {
  const { path, visit } = useLocation();
  const [input, setInput] = useState(() => queryOf(path));
  const [composing, setComposing] = useState(false);
  /** この入力欄から開こうとしている検索結果の URL */
  const opening = useRef<string | null>(null);
  const text = input.trim();

  useEffect(() => {
    // 自分で開いた検索結果なら、その間に打たれた続きを消さない
    if (opening.current !== path) setInput(queryOf(path));
    opening.current = null;
  }, [visit]);

  const search = () => {
    if (text === queryOf(currentPath())) return;
    const next = searchPath(project, text);
    if (onList()) {
      updatePath(next);
    } else {
      opening.current = next;
      void navigate(next);
    }
  };

  useEffect(() => {
    // 日本語の変換中は、確定するまで探さない
    if (composing) return;
    const timer = setTimeout(search, text ? DELAY : 0);
    return () => clearTimeout(timer);
  }, [text, composing, project]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    search();
  };

  return (
    <form className="page-box" role="search" onSubmit={onSubmit}>
      <input
        type="search"
        aria-label="ページを検索、または新しいページのタイトル"
        placeholder="検索または新規作成"
        autoComplete="off"
        maxLength={100}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      {/* 同じタイトルのページがすでにあれば、そのページが開く */}
      <Link
        href={text ? pagePath(project, text) : newPagePath(project)}
        className="button"
        aria-label="新しいページ"
        title={text ? `「${text}」のページを書く` : "新しいページを書く"}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      </Link>
    </form>
  );
}
