import { type FormEvent, useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { normalizeProjectName, projectNameError } from "../project";
import { navigate, projectPath } from "../router";
import type { Project } from "../types";
import { forgetTitles } from "./titles";

interface Props {
  project: string;
  /** 名前が変わった、または null なら削除された */
  onChange: (next: Project | null) => void;
}

const messageOf = (e: unknown, fallback: string) =>
  e instanceof ApiError && e.status < 500 ? e.message : fallback;

export function ProjectSettings({ project, onChange }: Props) {
  const [name, setName] = useState(project);
  const [renameError, setRenameError] = useState("");
  const [typed, setTyped] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pageCount, setPageCount] = useState<number | null>(null);

  useEffect(() => {
    document.title = `設定 - ${project}`;
    // 件数が分からなくても、変更と削除はできる
    api.getProject(project).then((info) => setPageCount(info.pageCount), () => {});
  }, [project]);

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    const invalid = projectNameError(normalizeProjectName(name));
    setRenameError(invalid ?? "");
    if (invalid) return;
    setBusy(true);
    try {
      let renamed = await api.renameProject(project, name);
      forgetTitles(project);
      forgetTitles(renamed.name);
      try {
        while (renamed.more) renamed = await api.renameProject(renamed.name, renamed.name);
      } catch {
        // 名前は変わっている。リンク元の書き換えの残りは、次に開いたときに Worker が続ける
      }
      onChange({ name: renamed.name });
      await navigate(projectPath(renamed.name));
    } catch (e) {
      setRenameError(messageOf(e, "変更できませんでした"));
      setBusy(false);
    }
  };

  const remove = async (e: FormEvent) => {
    e.preventDefault();
    setDeleteError("");
    setBusy(true);
    try {
      await api.deleteProject(project);
      forgetTitles(project);
      onChange(null);
      await navigate("/");
    } catch (e) {
      setDeleteError(messageOf(e, "削除できませんでした"));
      setBusy(false);
    }
  };

  return (
    <main>
      <form className="form" onSubmit={rename}>
        <label htmlFor="project-name">プロジェクト名</label>
        <div>
          <input
            id="project-name"
            aria-describedby="rename-note"
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" disabled={busy || normalizeProjectName(name) === project}>
            変更する
          </button>
        </div>
        <p id="rename-note">URL も変わります。前の名前の URL は開けなくなります。自分のページにあるこのプロジェクトへのリンクは、新しい名前に書き換わります。</p>
        {renameError && <p role="alert">{renameError}</p>}
      </form>
      <form className="form" onSubmit={remove}>
        <label htmlFor="confirm-name">プロジェクトを削除</label>
        <div>
          <input
            id="confirm-name"
            aria-describedby="delete-note"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <button type="submit" disabled={busy || normalizeProjectName(typed) !== project}>
            削除する
          </button>
        </div>
        <p id="delete-note">
          確認のため「{project}」と入力してください。
          <br />
          {pageCount ? `中にある ${pageCount} 件のページと、画像も` : "中にあるページと画像も"}
          すべて消えます。元に戻せません。
        </p>
        {deleteError && <p role="alert">{deleteError}</p>}
      </form>
    </main>
  );
}
