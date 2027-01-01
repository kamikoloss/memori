import { useEffect, useState } from "react";
import { api } from "../api";
import { Link } from "../Link";
import type { PageListResponse } from "../types";
import { Cards } from "./Cards";

export function PageList() {
  const [list, setList] = useState<PageListResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async (cursor?: string | null) => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await api.listPages(cursor);
      setList((prev) => ({ ...res, pages: cursor && prev ? [...prev.pages, ...res.pages] : res.pages }));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    document.title = "memori";
    void load();
  }, []);

  return (
    <main className="wide">
      {list && <Cards pages={list.pages} />}
      {list?.pages.length === 0 && (
        <div className="empty">
          <p>まだページがありません。</p>
          <p>
            <Link href="/new">最初のページを書く</Link>か、
            <Link href="/new?sample">書き方のサンプル</Link>を開いてみてください。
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
    </main>
  );
}
