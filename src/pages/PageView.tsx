import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Editor, type EditorHandle } from "../editor/Editor";
import { IMAGE_TYPES } from "../image";
import { navigate, pagePath, projectPath, replacePath, setLeaveGuard } from "../router";
import { extractLinks, titleOf } from "../syntax";
import type { Page, PageResponse, Related } from "../types";
import { Cards } from "./Cards";
import { PageSaver, type SaveStatus } from "./saver";
import { addTitles, getTitles, loadTitles, removeTitle } from "./titles";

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
  /** null なら新しいページ */
  title: string | null;
  /** 新しいページに最初から入れておく内容 */
  initialText?: string;
}

interface Loaded {
  page: Page;
  related: Related;
}

export function PageView({ project, title, initialText = "" }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(() =>
    title === null ? { page: newPage(""), related: NO_RELATED } : null,
  );
  const [failed, setFailed] = useState(false);

  const show = useCallback(({ page, related }: PageResponse, fallbackTitle: string) => {
    setLoaded({ page: page ?? newPage(`${fallbackTitle}\n`), related });
  }, []);

  const load = useCallback(
    async (target: string) => {
      setFailed(false);
      try {
        show(await api.getPage(project, target), target);
      } catch {
        setFailed(true);
      }
    },
    [project, show],
  );

  useEffect(() => {
    loadTitles(project);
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
  const { page } = loaded;
  return (
    <PageEditor
      key={`${page.id}:${page.version}`}
      {...loaded}
      project={project}
      initialText={page.version === 0 && initialText ? initialText : page.text}
      onReload={show}
    />
  );
}

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: "",
  pending: "保存中…",
  untitled: "1行目にタイトルを書くと保存されます",
  duplicate: "同じタイトルのページがあるため保存できません",
  error: "保存できませんでした。自動で再試行します",
  conflict: "",
};

interface EditorProps extends Loaded {
  project: string;
  initialText: string;
  onReload: (res: PageResponse, fallbackTitle: string) => void;
}

function PageEditor({
  project,
  page,
  related: initialRelated,
  initialText,
  onReload,
}: EditorProps) {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [related, setRelated] = useState(initialRelated);
  const [exists, setExists] = useState(page.version > 0);
  const saverRef = useRef<PageSaver>(null);
  const savedTitle = useRef(page.title);
  const editorRef = useRef<EditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const [imageError, setImageError] = useState("");

  useEffect(() => {
    document.title = `${page.title || "新しいページ"} - ${project}`;
    const saver = new PageSaver({
      page,
      save: (id, body) => api.savePage(project, id, body),
      onStatus: setStatus,
      onSaved: (text, result) => {
        const title = titleOf(text);
        setExists(true);
        if (result.related) setRelated(result.related);
        // 変更前のタイトルを補完の候補に残さない
        if (title !== savedTitle.current) removeTitle(project, savedTitle.current);
        addTitles(project, [...extractLinks(text.split("\n")), title]);
        savedTitle.current = title;
        document.title = `${title} - ${project}`;
        replacePath(pagePath(project, title));
      },
    });
    saverRef.current = saver;
    if (initialText !== page.text) saver.change(initialText);

    const removeGuard = setLeaveGuard(async () => {
      if (uploading.current && !confirm("画像をアップロードしています。やめて移動しますか?")) {
        return false;
      }
      await saver.flush();
      return !saver.dirty || confirm("保存できていない変更があります。破棄して移動しますか?");
    });
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (saver.dirty || uploading.current) e.preventDefault();
    };
    const onVisibility = async () => {
      if (document.visibilityState === "hidden") {
        void saver.flush();
        return;
      }
      // 別の端末で更新されていたら、編集を始める前に読み直す
      if (saver.dirty || uploading.current || saver.savedVersion === 0) return;
      const res = await api.getPage(project, savedTitle.current).catch(() => null);
      if (saverRef.current !== saver || saver.dirty || uploading.current) return;
      if (res?.page?.id === page.id && res.page.version > saver.savedVersion) {
        onReload(res, savedTitle.current);
      }
    };
    addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      saver.dispose();
      saverRef.current = null;
      removeGuard();
      removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [project, page, initialText, onReload]);

  const remove = async () => {
    const saver = saverRef.current;
    if (!saver || !confirm(`「${savedTitle.current}」を削除しますか? 元に戻せません。`)) return;
    try {
      await saver.flush();
      await api.deletePage(project, page.id);
    } catch {
      alert("削除できませんでした。");
      return;
    }
    saver.dispose();
    // 削除したページの未保存分は確認せずに捨てる
    setLeaveGuard(async () => true);
    await navigate(projectPath(project));
  };

  const reload = async () => {
    // 相手がタイトルも変えているかもしれないので、競合した内容のタイトルで探す
    const title = saverRef.current?.remote?.title ?? savedTitle.current;
    const res = await api.getPage(project, title).catch(() => null);
    if (res) onReload(res, title);
  };

  return (
    <main>
      {status === "conflict" && (
        <div className="conflict" role="alert">
          <p>このページは別の場所で更新されました。どちらの内容を残しますか?</p>
          <button type="button" onClick={reload}>
            最新の内容を読み込む
          </button>
          <button type="button" onClick={() => saverRef.current?.overwrite()}>
            今の内容で上書きする
          </button>
        </div>
      )}
      <Editor
        ref={editorRef}
        initialText={initialText}
        onChange={(text, titleEditing) => saverRef.current?.change(text, titleEditing)}
        onTitleEditing={(titleEditing) => saverRef.current?.setTitleEditing(titleEditing)}
        onOpenPage={(title, newTab) => {
          if (newTab) window.open(pagePath(project, title), "_blank");
          else void navigate(pagePath(project, title));
        }}
        getTitles={() => getTitles(project)}
        imageHandlers={{
          upload: async (file, signal) => (await api.uploadImage(project, file, signal)).path,
          onUploading: (value) => {
            uploading.current = value;
          },
          onError: setImageError,
        }}
      />
      <footer className="page-footer">
        <div>
          <span role="status">{STATUS_TEXT[status]}</span>
          {imageError && <p role="alert">{imageError}</p>}
        </div>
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
        <button type="button" onClick={() => fileInput.current?.click()}>
          画像を追加
        </button>
        {exists && (
          <button type="button" onClick={remove}>
            ページを削除
          </button>
        )}
      </footer>
      {related.direct.length > 0 && (
        <section aria-label="関連ページ">
          <h2>関連ページ</h2>
          <Cards project={project} pages={related.direct} />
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
