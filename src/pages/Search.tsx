import { useEffect, useState } from "react";
import { api } from "../api";
import type { SearchResponse } from "../types";
import { Cards } from "./Cards";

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
