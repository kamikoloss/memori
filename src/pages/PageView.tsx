import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, sessionAlive } from "../api";
import { Editor, type EditorHandle } from "../editor/Editor";
import { IMAGE_TYPES } from "../image";
import { navigate, pagePath, projectPath, replacePath, setLeaveGuard } from "../router";
import { extractLinks, titleOf } from "../syntax";
import type { OtherCard, Page, Related } from "../types";
import { Cards } from "./Cards";
import { connectPage } from "./connect";
import { PageSession, type SessionStatus } from "./session";
import { addTitles, fetchTitles, getTitles, loadTitles, removeTitle } from "./titles";

const NO_RELATED: Related = { direct: [], hops: [] };

const newPage = (text: string): Page => ({
  id: crypto.randomUUID(),
  title: titleOf(text),
  text,
  version: 0,
  updatedAt: 0,
  linksSettled: true,
});

interface Props {
  project: string;
  /** 使えるプロジェクトの名前。今のプロジェクトも含む */
  projects: string[];
  /** null なら新しいページ */
  title: string | null;
  /** 新しいページに最初から入れておく内容 */
  initialText?: string;
}

interface Loaded {
  page: Page;
  related: Related;
  others: OtherCard[];
}

export function PageView({ project, projects, title, initialText = "" }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(() =>
    title === null ? { page: newPage(""), related: NO_RELATED, others: [] } : null,
  );
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (target: string) => {
      setFailed(false);
      try {
        const { page, related, others } = await api.getPage(project, target);
        setLoaded({ page: page ?? newPage(`${target}\n`), related, others });
      } catch {
        setFailed(true);
      }
    },
    [project],
  );

  useEffect(() => {
    void loadTitles(project);
    if (title !== null) void load(title);
  }, [project, title, load]);

  if (failed) {
    return (
      <main>
        <p className="empty">
          読み込めませんでした。
          <button type="button" onClick={() => title !== null && load(title)}>
            もう一度試す
          </button>
        </p>
      </main>
    );
  }
  if (!loaded) return <main aria-busy="true" />;
  return (
    <PageEditor
      key={loaded.page.id}
      {...loaded}
      project={project}
      projects={projects}
      initialText={initialText}
    />
  );
}

const STATUS_TEXT: Record<SessionStatus, string> = {
  saved: "",
  pending: "保存中…",
  offline: "接続が切れています。編集は続けられ、つながると保存されます",
  untitled: "1行目にタイトルを書くと保存されます",
  duplicate: "同じタイトルのページがあるため保存できません",
  toolong: "タイトルか本文が長すぎるため保存できません",
  error: "保存できませんでした。自動で再試行します",
};

const ENDED_TEXT = {
  page: "このページは削除されました。",
  project: "プロジェクトの名前が変わったか、削除されました。",
};

interface EditorProps extends Loaded {
  project: string;
  projects: string[];
  initialText: string;
}

function PageEditor({
  project,
  projects,
  page,
  related: initialRelated,
  others: initialOthers,
  initialText,
}: EditorProps) {
  const [status, setStatus] = useState<SessionStatus>("saved");
  const [ended, setEnded] = useState<keyof typeof ENDED_TEXT | null>(null);
  const [related, setRelated] = useState(initialRelated);
  const [others, setOthers] = useState(initialOthers);
  const othersRequest = useRef(0);
  const [exists, setExists] = useState(page.version > 0);
  const savedTitle = useRef(page.title);
  const removing = useRef(false);
  const editorRef = useRef<EditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const [imageError, setImageError] = useState("");

  const [session] = useState(() => {
    const created: PageSession = new PageSession({
      page,
      connect: (isNew) => connectPage(project, page.id, isNew),
      onStatus: setStatus,
      onSaved: ({ title, related }) => {
        setExists(true);
        if (related) {
          setRelated(related);
          // 見てよい範囲が人によって違うので、部屋からは届かない
          const request = ++othersRequest.current;
          api.listOthers(project, page.id).then(
            (next) => request === othersRequest.current && setOthers(next),
            () => {},
          );
        }
        // 変更前のタイトルを補完の候補に残さない
        if (title !== savedTitle.current) removeTitle(project, savedTitle.current);
        addTitles(project, [...extractLinks(created.text.toString().split("\n")), title]);
        savedTitle.current = title;
        document.title = `${title} - ${project}`;
        replacePath(pagePath(project, title));
      },
      onDeleted: () => {
        if (!removing.current) setEnded("page");
      },
      onRenamed: async (name) => {
        await created.flush();
        if (!created.dirty) location.replace(pagePath(name, savedTitle.current));
      },
      onReady: sessionAlive,
      onUnreachable: () => {
        // WebSocket では理由が分からないので、ログインの期限とプロジェクトの有無を API で確かめる
        api.getProject(project).catch((e) => {
          if (!(e instanceof ApiError && e.status === 404)) return;
          created.stop();
          setEnded("project");
        });
      },
    });
    return created;
  });

  useEffect(() => {
    document.title = `${page.title || "新しいページ"} - ${project}`;
    const stop = session.start();
    if (initialText && page.version === 0) session.edit(initialText);

    const removeGuard = setLeaveGuard(async () => {
      if (uploading.current && !confirm("画像をアップロードしています。やめて移動しますか?")) {
        return false;
      }
      await session.flush();
      return !session.dirty || confirm("保存できていない変更があります。破棄して移動しますか?");
    });
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (session.dirty || uploading.current) e.preventDefault();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void session.flush();
    };
    addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      removeGuard();
      removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [project, page, initialText, session]);

  const remove = async () => {
    if (!confirm(`「${savedTitle.current}」を削除しますか? 元に戻せません。`)) return;
    removing.current = true;
    try {
      await session.flush();
      await api.deletePage(project, page.id);
    } catch {
      removing.current = false;
      alert("削除できませんでした。");
      return;
    }
    // 削除したページの未保存分は確認せずに捨てる
    setLeaveGuard(async () => true);
    await navigate(projectPath(project));
  };

  return (
    <main>
      {ended && (
        <div className="ended" role="alert">
          {ENDED_TEXT[ended]}書きかけの内容は、ここからコピーできます。
        </div>
      )}
      <Editor
        ref={editorRef}
        session={session}
        readOnly={ended !== null}
        onTitleEditing={(titleEditing) => session.setTitleEditing(titleEditing)}
        onOpenPage={({ project: target = project, title }, newTab) => {
          const path = title === null ? projectPath(target) : pagePath(target, title);
          if (newTab) window.open(path, "_blank");
          else void navigate(path);
        }}
        linkTargets={{
          titles: () => getTitles(project).filter((title) => title !== savedTitle.current),
          projects: () => projects.filter((name) => name !== project),
          titlesOf: fetchTitles,
        }}
        imageHandlers={{
          upload: async (file, signal) => (await api.uploadImage(project, file, signal)).path,
          onUploading: (value) => {
            uploading.current = value;
          },
          onError: setImageError,
        }}
      />
      <footer className="page-footer">
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          multiple
          hidden
          aria-label="追加する画像"
          onChange={(e) => {
            editorRef.current?.addImages([...(e.target.files ?? [])]);
            // 同じ画像をもう一度選べるようにする
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={ended !== null}
          onClick={() => fileInput.current?.click()}
        >
          画像を追加
        </button>
        <button
          type="button"
          disabled={ended !== null}
          onClick={() => editorRef.current?.insertTable()}
        >
          表を追加
        </button>
        {exists && !ended && (
          <button type="button" onClick={remove}>
            ページを削除
          </button>
        )}
        <div>
          <span role="status">{ended ? "" : STATUS_TEXT[status]}</span>
          {imageError && <p role="alert">{imageError}</p>}
        </div>
      </footer>
      {related.direct.length > 0 && (
        <section aria-label="関連ページ">
          <h2>関連ページ</h2>
          <Cards project={project} pages={related.direct} />
        </section>
      )}
      {others.length > 0 && (
        <section aria-label="ほかのプロジェクトの関連ページ">
          <h2>ほかのプロジェクトの関連ページ</h2>
          <Cards project={project} pages={others} />
        </section>
      )}
      {related.hops.map((hop) => (
        <section key={hop.title} aria-label={`「${hop.title}」でつながるページ`}>
          <h2>
            <span className="hop">{hop.title}</span> でつながるページ
          </h2>
          <Cards project={project} pages={hop.pages} />
        </section>
      ))}
    </main>
  );
}
