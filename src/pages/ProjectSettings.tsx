import { type FormEvent, useEffect, useState } from "react";
import { ApiError, api, publishAll } from "../api";
import { normalizeProjectName, projectNameError } from "../project";
import { PUBLISH_MINUTES, type PublishMode } from "../public";
import { navigate, projectPath } from "../router";
import type { Project, ProjectPublish } from "../types";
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

  useEffect(() => {
    document.title = `設定 - ${project}`;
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
      // 公開側の URL も変わるので、作り直しておく
      void publishAll();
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
      <PublishForm project={project} />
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
          すべてのページと画像が消えます。
        </p>
        {deleteError && <p role="alert">{deleteError}</p>}
      </form>
    </main>
  );
}

const MODES: { mode: PublishMode; name: string; note: string }[] = [
  {
    mode: "public",
    name: "公開",
    note: "すべてのページを、だれでも読めます。これから書くページも公開されます。",
  },
  {
    mode: "selected",
    name: "選択公開",
    note: "選んだページだけを、だれでも読めます。ページの右下の「…」から選べます。",
  },
  { mode: "private", name: "非公開", note: "どのページも公開しません。" },
];

/** 変えるとすぐに公開側へ反映する */
function PublishForm({ project }: { project: string }) {
  const [state, setState] = useState<ProjectPublish | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.getProjectPublish(project).then(setState, () => setError("公開の設定を読み込めませんでした"));
  }, [project]);

  const change = async (mode: PublishMode) => {
    if (mode === state?.mode) return;
    if (mode === "public" && !confirm(`「${project}」のすべてのページを、だれでも読めるようにしますか?`)) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setState(await api.setProjectPublish(project, mode));
      setMessage("反映しています…");
      const done = await publishAll();
      setState(await api.getProjectPublish(project));
      setMessage(done ? "" : `${PUBLISH_MINUTES}分ほどで反映されます。`);
    } catch (e) {
      setMessage("");
      setError(messageOf(e, "変更できませんでした"));
    }
    setBusy(false);
  };

  return (
    <section className="form" aria-labelledby="publish-label">
      <label id="publish-label">公開の範囲</label>
      <div className="kinds" role="group" aria-labelledby="publish-label">
        {MODES.map(({ mode, name }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={state?.mode === mode}
            disabled={busy || !state}
            onClick={() => change(mode)}
          >
            {name}
          </button>
        ))}
      </div>
      {state && (
        <p>
          {MODES.find(({ mode }) => mode === state.mode)!.note}
          {state.mode !== "private" && `公開したあとの編集は、${PUBLISH_MINUTES}分ごとに反映されます。`}
        </p>
      )}
      {state?.url && (
        <p>
          {state.pages} ページを公開中: {state.live ? <a href={state.url}>{decodeURI(state.url)}</a> : decodeURI(state.url)}
        </p>
      )}
      <p role="status">{message}</p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
