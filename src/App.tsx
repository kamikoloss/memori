import { useCallback, useEffect, useState } from "react";
import { api, onSessionExpired } from "./api";
import { Link } from "./Link";
import { PageList } from "./pages/PageList";
import { PageView } from "./pages/PageView";
import { ProjectList } from "./pages/ProjectList";
import { projectKey } from "./project";
import {
  newPagePath,
  pagePath,
  parsePath,
  projectPath,
  replacePath,
  useLocation,
} from "./router";
import { SAMPLE } from "./sample";
import type { Project } from "./types";

function ProjectScreen({ path, project }: { path: string; project: string }) {
  const { title } = parsePath(path);
  const search = path.split("?")[1];
  if (title !== null) return <PageView project={project} title={title} />;
  if (search === "new") return <PageView project={project} title={null} />;
  if (search === "sample") {
    return <PageView project={project} title={null} initialText={SAMPLE} />;
  }
  return <PageList project={project} />;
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

/** プロジェクトができる前の `/p/ページ名` を、最初のプロジェクトのページとして開く */
function upgradePath(projects: Project[]) {
  const { project, title } = parsePath(location.pathname);
  if (project === "p" && title && projects[0]) replacePath(pagePath(projects[0].name, title));
}

export function App() {
  const { path, visit } = useLocation();
  const [expired, setExpired] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const loaded = await api.listProjects();
      upgradePath(loaded);
      setProjects(loaded);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const stop = onSessionExpired(setExpired);
    void load();
    return stop;
  }, [load]);

  const requested = parsePath(path).project;
  const project = projects?.find((p) => requested && projectKey(p.name) === projectKey(requested));

  return (
    <>
      <header>
        <nav>
          <Link href="/" className="logo">
            [memori]
          </Link>
          {project && <Link href={projectPath(project.name)}>{project.name}</Link>}
        </nav>
        {project && (
          <Link href={newPagePath(project.name)} className="button">
            新しいページ
          </Link>
        )}
      </header>
      {expired && <ExpiredNotice />}
      {failed && (
        <p className="empty">
          読み込めませんでした。
          <button type="button" onClick={load}>
            もう一度試す
          </button>
        </p>
      )}
      {projects &&
        (project ? (
          <ProjectScreen key={visit} path={path} project={project.name} />
        ) : requested ? (
          <p className="empty">
            プロジェクト「{requested}」は見つかりません。<Link href="/">プロジェクトの一覧</Link>
          </p>
        ) : (
          <ProjectList
            key={visit}
            projects={projects}
            onCreate={(created) => setProjects([...projects, created])}
          />
        ))}
    </>
  );
}
