import { useCallback, useEffect, useState } from "react";
import { ApiError, api, onSessionExpired } from "./api";
import { Link } from "./Link";
import { LogoIcon } from "./LogoIcon";
import { PageBox } from "./PageBox";
import { ImageList } from "./pages/ImageList";
import { KeysHelp } from "./pages/KeysHelp";
import { MemoView } from "./pages/MemoView";
import { NotationHelp } from "./pages/NotationHelp";
import { PageList } from "./pages/PageList";
import { PageView } from "./pages/PageView";
import { ProjectList } from "./pages/ProjectList";
import { ProjectSettings } from "./pages/ProjectSettings";
import { UserList } from "./pages/UserList";
import { flushMemos } from "./memos";
import { projectKey } from "./project";
import {
  currentLocation,
  HELP_PATH,
  KEYS_PATH,
  IMAGES_PATH,
  isMemoPath,
  memoLoginPath,
  pagePath,
  parsePath,
  projectPath,
  queryOf,
  replacePath,
  settingsPath,
  useLocation,
  USERS_PATH,
} from "./router";
import { SAMPLE } from "./sample";
import type { Project } from "./types";

interface ProjectScreenProps {
  path: string;
  project: string;
  projects: string[];
  /** 名前が変わった、または null なら削除された */
  onChange: (next: Project | null) => void;
}

function ProjectScreen({ path, project, projects, onChange }: ProjectScreenProps) {
  const { title } = parsePath(path);
  const search = path.split("?")[1];
  if (title !== null) return <PageView project={project} projects={projects} title={title} />;
  if (search === "new") return <PageView project={project} projects={projects} title={null} />;
  if (search === "sample") {
    return <PageView project={project} projects={projects} title={null} initialText={SAMPLE} />;
  }
  if (search === "settings") return <ProjectSettings project={project} onChange={onChange} />;
  return <PageList project={project} query={queryOf(path)} />;
}

function GearIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.2 5.3L10.5 2.6L13.5 2.6L13.8 5.3L15.5 6.0L17.6 4.3L19.7 6.4L18.0 8.6L18.7 10.2L21.4 10.5L21.4 13.5L18.7 13.8L18.0 15.4L19.7 17.6L17.6 19.7L15.5 18.0L13.8 18.7L13.5 21.4L10.5 21.4L10.2 18.7L8.6 18.0L6.4 19.7L4.3 17.6L6.0 15.4L5.3 13.8L2.6 13.5L2.6 10.5L5.3 10.2L6.0 8.5L4.3 6.4L6.4 4.3L8.5 6.0z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** 書きかけの内容を消さないよう、画面はそのままで、別のタブでログインし直してもらう */
/** memoPath は、メモの入力画面を開いているときだけ渡す */
function ExpiredNotice({ memoPath }: { memoPath: string | null }) {
  return memoPath ? (
    // メモは端末に残るので、同じ画面でログインしてよい
    <div className="expired" role="alert">
      <span>ログインの期限が切れました。メモは消えません。</span>
      <a href={memoLoginPath(memoPath)} className="button">
        ログインし直す
      </a>
    </div>
  ) : (
    <div className="expired" role="alert">
      <span>ログインの期限が切れました。</span>
      <a href="/" target="_blank" className="button">
        別のタブでログインし直す
      </a>
    </div>
  );
}

/** プロジェクトができる前の `/p/ページ名` を、最初のプロジェクトのページとして開く */
function upgradePath(projects: Project[]) {
  const { project, title } = parsePath(location.pathname);
  if (project === "p" && title && projects[0]) replacePath(pagePath(projects[0].name, title));
}

export function App() {
  const { path, visit } = useLocation();
  const [expired, setExpired] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [failed, setFailed] = useState("");

  /** プロジェクトの一覧を最後に取得したときの visit */
  const [loadedAt, setLoadedAt] = useState(-1);

  const load = useCallback(async () => {
    setFailed("");
    const { visit } = currentLocation();
    try {
      const [loaded, me] = await Promise.all([
        api.listProjects(),
        // 管理者かどうかが分からなくても、ほかの画面は使える
        api.getMe().catch(() => null),
      ]);
      setAdmin(me?.role === "admin");
      upgradePath(loaded);
      setProjects(loaded);
      void flushMemos();
      setLoadedAt(visit);
    } catch (e) {
      // 403 は、ログインはできたが、使える人ではない
      setFailed(e instanceof ApiError && e.status === 403 ? e.message : "読み込めませんでした");
    }
  }, []);

  useEffect(() => {
    const stop = onSessionExpired(setExpired);
    void load();
    return stop;
  }, [load]);

  const memo = isMemoPath(path);
  useEffect(() => {
    if (!memo || !failed) return;
    // つながらないまま開いたときは、つながったら続きを読み込む
    addEventListener("online", load);
    return () => removeEventListener("online", load);
  }, [memo, failed, load]);

  const requested = parsePath(path).project;
  const project = projects?.find((p) => requested && projectKey(p.name) === projectKey(requested));

  // 一覧を取得したあとに、ほかの画面で作ったか、名前を変えたプロジェクトかもしれないので、取り直して確かめる
  const unsure = projects !== null && requested !== null && !project && loadedAt !== visit;
  useEffect(() => {
    if (unsure) void load();
  }, [unsure, visit, load]);

  // 左上のアイコンは1つ上に戻る。一覧を取得し終わるまでは、URL のプロジェクトがあるものとして扱う
  const inside = project?.name ?? (projects === null || unsure ? requested : null);
  const up = inside !== null && path !== projectPath(inside) ? projectPath(inside) : "/";
  const upLabel = up === "/" ? "プロジェクトの一覧" : "プロジェクトのトップ";

  return (
    <>
      <header>
        <nav>
          <Link href={up} className="logo" aria-label={upLabel} title={upLabel}>
            <LogoIcon />
          </Link>
          {project && <Link href={projectPath(project.name)}>{project.name}</Link>}
        </nav>
        {project && <PageBox key={project.name} project={project.name} />}
        {project && (
          <Link
            href={settingsPath(project.name)}
            className="settings"
            aria-label="設定"
            title="プロジェクトの設定"
          >
            <GearIcon />
          </Link>
        )}
      </header>
      {expired && <ExpiredNotice memoPath={memo ? path : null} />}
      {memo && <MemoView key={visit} path={path} projects={projects} />}
      {failed && !memo && (
        <p className="empty">
          {failed}。
          <button type="button" onClick={load}>
            もう一度試す
          </button>
        </p>
      )}
      {projects &&
        !memo &&
        (project ? (
          <ProjectScreen
            key={visit}
            path={path}
            project={project.name}
            projects={projects.map((p) => p.name)}
            onChange={(next) =>
              setProjects(projects.flatMap((p) => (p !== project ? [p] : next ? [next] : [])))
            }
          />
        ) : unsure ? (
          <main className="wide" aria-busy="true" />
        ) : requested ? (
          <p className="empty">
            プロジェクト「{requested}」は見つかりません。<Link href="/">プロジェクトの一覧</Link>
          </p>
        ) : path === HELP_PATH ? (
          <NotationHelp />
        ) : path === KEYS_PATH ? (
          <KeysHelp />
        ) : path === IMAGES_PATH ? (
          <ImageList key={visit} />
        ) : path === USERS_PATH ? (
          <UserList key={visit} />
        ) : (
          <ProjectList
            key={visit}
            projects={projects}
            admin={admin}
            onCreate={(created) => setProjects([...projects, created])}
          />
        ))}
    </>
  );
}
