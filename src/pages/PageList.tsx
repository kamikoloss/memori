import { useEffect, useState } from "react";
import { api } from "../api";
import { Link } from "../Link";
import { newPagePath, samplePath } from "../router";
import type { PageListResponse } from "../types";
import { Cards } from "./Cards";
import { SearchResults, useSearch } from "./Search";

export function PageList({ project }: { project: string }) {
  const { query, box } = useSearch(project);
  return (
    <main className="wide">
      {box}
      {query ? <SearchResults project={project} query={query} /> : <AllPages project={project} />}
    </main>
  );
}

function AllPages({ project }: { project: string }) {
  const [list, setList] = useState<PageListResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async (cursor?: string | null) => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await api.listPages(project, cursor);
      setList((prev) => ({ ...res, pages: cursor && prev ? [...prev.pages, ...res.pages] : res.pages }));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    document.title = `${project} - memori`;
    void load();
  }, []);

  return (
    <>
      {list && <Cards project={project} pages={list.pages} />}
      {list?.pages.length === 0 && (
        <div className="empty">
          <p>まだページがありません。</p>
          <p>
            <Link href={newPagePath(project)}>最初のページを書く</Link>か、
            <Link href={samplePath(project)}>書き方のサンプル</Link>を開いてみてください。
          </p>
        </div>
      )}
      {failed && (
        <p className="empty">
          読み込めませんでした。
          <button type="button" onClick={() => load(list?.next)}>
            もう一度試す
          </button>
        </p>
      )}
      {!failed && list?.next && (
        <p className="empty">
          <button type="button" disabled={loading} onClick={() => load(list.next)}>
            もっと見る
          </button>
        </p>
      )}
    </>
  );
}
