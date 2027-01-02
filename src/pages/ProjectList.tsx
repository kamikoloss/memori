import { type FormEvent, useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { GearIcon } from "../GearIcon";
import { Link } from "../Link";
import { PlusIcon } from "../PlusIcon";
import { normalizeProjectName, projectNameError } from "../project";
import {
  HELP_PATH,
  IMAGES_PATH,
  KEYS_PATH,
  MEMO_PATH,
  navigate,
  projectPath,
  settingsPath,
  USERS_PATH,
} from "../router";
import type { Project } from "../types";

interface Props {
  projects: Project[];
  admin: boolean;
  onCreate: (project: Project) => void;
}

export function ProjectList({ projects, admin, onCreate }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    document.title = "memori";
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const invalid = projectNameError(normalizeProjectName(name));
    setError(invalid ?? "");
    if (invalid) return;
    setCreating(true);
    try {
      const project = await api.createProject(name);
      onCreate(project);
      await navigate(projectPath(project.name));
    } catch (e) {
      setError(e instanceof ApiError && e.status < 500 ? e.message : "作れませんでした");
      setCreating(false);
    }
  };

  return (
    <main>
      {projects.length > 0 ? (
        <ul className="projects" aria-label="プロジェクト">
          {projects.map((p) => (
            <li key={p.name}>
              <Link href={projectPath(p.name)}>{p.name}</Link>
              <Link
                href={settingsPath(p.name)}
                className="settings"
                aria-label={`${p.name} の設定`}
                title="プロジェクトの設定"
              >
                <GearIcon />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>ページは、プロジェクトというまとまりに分けて書きます。最初の1つを作ってください。</p>
      )}
      <form className="form" onSubmit={create}>
        <label htmlFor="project-name">新しいプロジェクト</label>
        <div className="add-box">
          <input
            id="project-name"
            placeholder="名前(URL にも使われます)"
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="submit"
            className="button"
            aria-label="作る"
            title="新しいプロジェクトを作る"
            disabled={creating}
          >
            <PlusIcon />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
      <div className="menu">
        <Link href={MEMO_PATH} className="button">
          メモを書く
        </Link>
        <Link href={HELP_PATH} className="button">
          記法のヘルプ
        </Link>
        <Link href={KEYS_PATH} className="button">
          操作のヘルプ
        </Link>
        <Link href={IMAGES_PATH} className="button">
          画像の管理
        </Link>
        {admin && (
          <Link href={USERS_PATH} className="button">
            ユーザーの管理
          </Link>
        )}
      </div>
    </main>
  );
}
