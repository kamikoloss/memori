import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { MAX_DELETE_IMAGES } from "../image";
import { Link } from "../Link";
import { projectPath } from "../router";
import type { ImageInfo, ProjectImages } from "../types";
import { openImage } from "../viewer";

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const formatDate = (time: number) => new Date(time).toLocaleDateString("ja-JP");
const formatTime = (time: number) =>
  new Date(time).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const totalSize = (images: ImageInfo[]) => images.reduce((sum, { size }) => sum + size, 0);

/** すべてのプロジェクトの画像を見て、まとめて消す。本文の記法は書き換えない */
export function ImageList() {
  const [list, setList] = useState<ProjectImages[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setList(await api.listImages());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    document.title = "画像の管理 - memori";
    void load();
  }, [load]);

  const toggle = (images: ImageInfo[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const { path } of images) {
        if (on) next.add(path);
        else next.delete(path);
      }
      return next;
    });

  const all = list?.flatMap(({ images }) => images) ?? [];
  const chosen = all.filter(({ path }) => selected.has(path));

  const remove = async () => {
    const question = `${chosen.length} 枚の画像を削除しますか? 元に戻せません。使っているページでは表示されなくなります。`;
    if (!confirm(question)) return;
    setDeleting(true);
    setError("");
    try {
      for (let i = 0; i < chosen.length; i += MAX_DELETE_IMAGES) {
        const paths = chosen.slice(i, i + MAX_DELETE_IMAGES).map(({ path }) => path);
        await api.deleteImages(paths);
        const gone = new Set(paths);
        setList((prev) =>
          (prev ?? [])
            .map((p) => ({ ...p, images: p.images.filter(({ path }) => !gone.has(path)) }))
            .filter(({ images }) => images.length),
        );
      }
      setSelected(new Set());
    } catch (e) {
      setError(e instanceof ApiError && e.status < 500 ? e.message : "削除できませんでした");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <main className="images" aria-busy={!list && !failed}>
      <h1>画像の管理</h1>
      {failed && (
        <p className="empty">
          読み込めませんでした。
          <button type="button" onClick={load}>
            もう一度試す
          </button>
        </p>
      )}
      {all.some(({ deletesAt }) => deletesAt !== null) && (
        <p className="note">
          赤枠は、どのページにも使われていない画像です。使われないままなら、書いてある時刻に自動で消えます。
        </p>
      )}
      {list?.length === 0 && <p className="empty">画像はまだありません。</p>}
      {list?.map(({ project, images }) => (
        <section key={project} aria-label={project}>
          <h2>
            <Link href={projectPath(project)} className="hop">
              {project}
            </Link>{" "}
            {images.length} 枚、{formatSize(totalSize(images))}
            <label>
              <input
                type="checkbox"
                disabled={deleting}
                checked={images.every(({ path }) => selected.has(path))}
                onChange={(e) => toggle(images, e.target.checked)}
              />
              すべて選ぶ
            </label>
          </h2>
          <ul className="cards">
            {images.map((image) => (
              <li key={image.path}>
                <label className={image.deletesAt === null ? "thumb" : "thumb unused"}>
                  <img src={image.path} alt="" loading="lazy" decoding="async" />
                  <span>
                    <input
                      type="checkbox"
                      aria-label={`${formatDate(image.uploadedAt)} の画像を選ぶ`}
                      disabled={deleting}
                      checked={selected.has(image.path)}
                      onChange={(e) => toggle([image], e.target.checked)}
                    />
                    {formatDate(image.uploadedAt)}
                    <a
                      href={image.path}
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
                        e.preventDefault();
                        openImage(image.path);
                      }}
                    >
                      {formatSize(image.size)}
                    </a>
                  </span>
                  {image.deletesAt !== null && <small>{formatTime(image.deletesAt)} に削除</small>}
                </label>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {all.length > 0 && (
        <footer className="page-footer">
          <button type="button" disabled={deleting || !chosen.length} onClick={remove}>
            {deleting ? "削除中…" : "削除する"}
          </button>
          {chosen.length > 0 && (
            <button type="button" disabled={deleting} onClick={() => setSelected(new Set())}>
              選択をやめる
            </button>
          )}
          <div>
            <span role="status">
              {chosen.length
                ? `${chosen.length} 枚を選択中(${formatSize(totalSize(chosen))})`
                : `全部で ${all.length} 枚、${formatSize(totalSize(all))}`}
            </span>
            {error && <p role="alert">{error}</p>}
          </div>
        </footer>
      )}
    </main>
  );
}
