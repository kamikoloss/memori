import { useEffect, useState } from "react";
import { api, onSessionExpired } from "./api";
import { authErrorMessage, login } from "./auth";
import { Link } from "./Link";
import { Account } from "./pages/Account";
import { PageList } from "./pages/PageList";
import { PageView } from "./pages/PageView";
import { SignIn } from "./pages/SignIn";
import { titleFromPath, useLocation } from "./router";
import { SAMPLE } from "./sample";
import type { User } from "./types";

function Screen({ path, user }: { path: string; user: User }) {
  const title = titleFromPath(path);
  if (title !== null) return <PageView title={title} />;
  if (path === "/new") return <PageView title={null} />;
  if (path === "/new?sample") return <PageView title={null} initialText={SAMPLE} />;
  if (path === "/account") return <Account user={user} />;
  return <PageList />;
}

/** 書きかけの内容を消さないよう、画面はそのままでログインし直してもらう */
function ExpiredNotice({ user, onDone }: { user: User; onDone: () => void }) {
  const [error, setError] = useState("");
  const retry = async () => {
    try {
      const next = await login();
      if (next.id === user.id) onDone();
      else location.assign("/");
    } catch (e) {
      setError(authErrorMessage(e));
    }
  };
  return (
    <div className="expired" role="alert">
      <span>ログインの期限が切れました。{error}</span>
      <button type="button" onClick={retry}>
        ログインし直す
      </button>
    </div>
  );
}

export function App() {
  const { path, visit } = useLocation();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    api.me().then(setUser, () => setFailed(true));
    return onSessionExpired(() => setExpired(true));
  }, []);

  if (failed) {
    return (
      <p className="empty">
        読み込めませんでした。
        <button type="button" onClick={() => location.reload()}>
          もう一度試す
        </button>
      </p>
    );
  }
  if (user === undefined) return null;
  if (user === null) return <SignIn onSignIn={setUser} />;
  return (
    <>
      <header>
        <Link href="/" className="logo">
          [memori]
        </Link>
        <nav>
          <Link href="/account">{user.name}</Link>
          <Link href="/new" className="button">
            新しいページ
          </Link>
        </nav>
      </header>
      {expired && <ExpiredNotice user={user} onDone={() => setExpired(false)} />}
      <Screen key={visit} path={path} user={user} />
    </>
  );
}
