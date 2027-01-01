import { useEffect, useState } from "react";
import { onSessionExpired } from "./api";
import { Link } from "./Link";
import { PageList } from "./pages/PageList";
import { PageView } from "./pages/PageView";
import { titleFromPath, useLocation } from "./router";
import { SAMPLE } from "./sample";

function Screen({ path }: { path: string }) {
  const title = titleFromPath(path);
  if (title !== null) return <PageView title={title} />;
  if (path === "/new") return <PageView title={null} />;
  if (path === "/new?sample") return <PageView title={null} initialText={SAMPLE} />;
  return <PageList />;
}

/** 書きかけの内容を消さないよう、画面はそのままで、別のタブでログインし直してもらう */
function ExpiredNotice() {
  return (
    <div className="expired" role="alert">
      <span>ログインの期限が切れました。</span>
      <a href="/" target="_blank" className="button">
        別のタブでログインし直す
      </a>
    </div>
  );
}

export function App() {
  const { path, visit } = useLocation();
  const [expired, setExpired] = useState(false);

  useEffect(() => onSessionExpired(setExpired), []);

  return (
    <>
      <header>
        <Link href="/" className="logo">
          [memori]
        </Link>
        <Link href="/new" className="button">
          新しいページ
        </Link>
      </header>
      {expired && <ExpiredNotice />}
      <Screen key={visit} path={path} />
    </>
  );
}
