import { useEffect, useState } from "react";
import { api } from "../api";
import { projectPath, replacePath } from "../router";
import type { SearchResponse } from "../types";
import { Cards } from "./Cards";

const DELAY = 300;

const queryInUrl = () => new URLSearchParams(location.search).get("q")?.trim() ?? "";

/** 検索欄の状態。結果を開いてから戻っても続きから見られるよう、言葉は URL にも残す */
export function useSearch(project: string) {
  const [input, setInput] = useState(queryInUrl);
  const [query, setQuery] = useState(queryInUrl);
  const [composing, setComposing] = useState(false);

  useEffect(() => {
    const next = input.trim();
    if (composing || next === query) return;
    const apply = () => {
      setQuery(next);
      replacePath(`${projectPath(project)}${next ? `?q=${encodeURIComponent(next)}` : ""}`);
    };
    const timer = setTimeout(apply, next ? DELAY : 0);
    return () => clearTimeout(timer);
  }, [input, query, composing, project]);

  const box = (
    <input
      type="search"
      className="search"
      aria-label="ページを検索"
      placeholder="検索"
      maxLength={100}
      value={input}
      onChange={(e) => setInput(e.target.value)}
      // 日本語の変換中は、確定するまで探さない
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={() => setComposing(false)}
    />
  );
  return { query, box };
}

export function SearchResults({ project, query }: { project: string; query: string }) {
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stopped = false;
    setFailed(false);
    const run = async () => {
      try {
        let res: SearchResponse;
        do {
          res = await api.search(project, query);
          if (stopped) return;
          setResult(res);
        } while (res.indexing);
      } catch {
        if (!stopped) setFailed(true);
      }
    };
    void run();
    return () => {
      stopped = true;
    };
  }, [project, query, attempt]);

  return (
    <>
      {result && <Cards project={project} pages={result.pages} />}
      {failed ? (
        <p className="empty">
          検索できませんでした。
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            もう一度試す
          </button>
        </p>
      ) : (
        <p className="empty" role="status">
          {result?.indexing
            ? "検索の準備をしています…"
            : result?.more
              ? "ほかにも見つかりました。言葉を足すと絞り込めます。"
              : result?.pages.length === 0 && "見つかりませんでした。"}
        </p>
      )}
    </>
  );
}
