import { useCallback, useEffect, useState } from "react";
import { api, onSessionExpired } from "./api";
import { Link } from "./Link";
import { PageBox } from "./PageBox";
import { ImageList } from "./pages/ImageList";
import { NotationHelp } from "./pages/NotationHelp";
import { PageList } from "./pages/PageList";
import { PageView } from "./pages/PageView";
import { ProjectList } from "./pages/ProjectList";
import { ProjectSettings } from "./pages/ProjectSettings";
import { projectKey } from "./project";
import {
  HELP_PATH,
  IMAGES_PATH,
  pagePath,
  parsePath,
  projectPath,
  queryOf,
  replacePath,
  settingsPath,
  useLocation,
} from "./router";
import { SAMPLE } from "./sample";
import type { Project } from "./types";

interface ProjectScreenProps {
  path: string;
  project: string;
  /** 名前が変わった、または null なら削除された */
  onChange: (next: Project | null) => void;
}

function ProjectScreen({ path, project, onChange }: ProjectScreenProps) {
  const { title } = parsePath(path);
  const search = path.split("?")[1];
  if (title !== null) return <PageView project={project} title={title} />;
  if (search === "new") return <PageView project={project} title={null} />;
  if (search === "sample") {
    return <PageView project={project} title={null} initialText={SAMPLE} />;
  }
  if (search === "settings") return <ProjectSettings project={project} onChange={onChange} />;
  return <PageList project={project} query={queryOf(path)} />;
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
        {project && <PageBox key={project.name} project={project.name} />}
        {project && (
          <div className="actions">
            <Link href={settingsPath(project.name)}>設定</Link>
          </div>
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
          <ProjectScreen
            key={visit}
            path={path}
            project={project.name}
            onChange={(next) =>
              setProjects(projects.flatMap((p) => (p !== project ? [p] : next ? [next] : [])))
            }
          />
        ) : requested ? (
          <p className="empty">
            プロジェクト「{requested}」は見つかりません。<Link href="/">プロジェクトの一覧</Link>
          </p>
        ) : path === HELP_PATH ? (
          <NotationHelp />
        ) : path === IMAGES_PATH ? (
          <ImageList key={visit} />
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
