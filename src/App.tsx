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

export function App() {
  const { path, visit } = useLocation();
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
      <Screen key={visit} path={path} />
    </>
  );
}
