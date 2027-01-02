import { useSyncExternalStore } from "react";
import { dismissImage, restoreImage } from "./viewer";

interface Location {
  path: string;
  /** 画面を切り替えるたびに増える。同じ画面のまま URL だけ変えたときは増えない */
  visit: number;
}

let current: Location = { path: location.pathname + location.search, visit: 0 };
const listeners = new Set<() => void>();
/** 画面を離れてよいかを、表示中の画面に確かめる */
let guard: (() => Promise<boolean>) | undefined;

function show(path: string) {
  guard = undefined;
  current = { path, visit: current.visit + 1 };
  for (const listener of listeners) listener();
}

export async function navigate(path: string) {
  if (guard && !(await guard())) return;
  // 画像を開いている間に移るときは、画像の分の履歴を置き換える
  if (dismissImage() === undefined) history.pushState(null, "", path);
  else history.replaceState(null, "", path);
  show(path);
  scrollTo(0, 0);
}

/** 画面はそのままで URL だけ変える */
export function replacePath(path: string) {
  history.replaceState(null, "", path);
  current.path = path;
}

/** 履歴を増やさずに URL を変え、表示中の画面にも伝える */
export function updatePath(path: string) {
  replacePath(path);
  current = { ...current };
  for (const listener of listeners) listener();
}

export function setLeaveGuard(fn: () => Promise<boolean>) {
  guard = fn;
  return () => {
    if (guard === fn) guard = undefined;
  };
}

addEventListener("popstate", async () => {
  const from = current.path;
  // 画像を閉じただけなら、画面はそのまま。開いている間にページの名前が変わっていれば、URL を合わせる
  if (dismissImage() === location.href) {
    history.replaceState(null, "", from);
    return;
  }
  const to = location.pathname + location.search;
  if (to === from && restoreImage()) return;
  if (guard && !(await guard())) {
    history.pushState(null, "", from);
    return;
  }
  show(to);
});

export const currentLocation = () => current;

export function useLocation(): Location {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

/** プロジェクト名と重ならないよう、`/` のクエリにする */
export const HELP_PATH = "/?help";
export const KEYS_PATH = "/?keys";
export const IMAGES_PATH = "/?images";
export const USERS_PATH = "/?users";
export const MEMO_PATH = "/?memo";
export const SHARE_KIND = "share";
/** 共有のメモを書く画面。再読み込みしても同じ種類で開く */
export const SHARE_MEMO_PATH = `${MEMO_PATH}&kind=${SHARE_KIND}`;
/** sw.js はこの URL に手を出さないので、期限が切れていれば Access のログイン画面になる */
export const memoLoginPath = (path: string) => `${path}&login`;
/** 共有から開いたときは、題名と文章も付いてくる(public/manifest.webmanifest の share_target) */
export const MEMO_PARAMS = ["memo-title", "memo", "memo-url"];
export const isMemoPath = (path: string) => {
  const params = new URLSearchParams(path.split("?")[1]);
  return path.startsWith("/?") && MEMO_PARAMS.some((name) => params.has(name));
};
export const projectPath = (project: string) => `/${encodeURIComponent(project)}`;
export const newPagePath = (project: string) => `${projectPath(project)}?new`;
export const samplePath = (project: string) => `${projectPath(project)}?sample`;
export const settingsPath = (project: string) => `${projectPath(project)}?settings`;
export const searchPath = (project: string, query: string) =>
  `${projectPath(project)}${query ? `?q=${encodeURIComponent(query)}` : ""}`;
export const pagePath = (project: string, title: string) =>
  `${projectPath(project)}/${encodeURIComponent(title)}`;

/** 一覧の画面で探している言葉 */
export const queryOf = (path: string) =>
  new URLSearchParams(path.split("?")[1]).get("q")?.trim() ?? "";

/** `/プロジェクト名/ページ名` を読む。無い部分は null */
export function parsePath(path: string): { project: string | null; title: string | null } {
  const [, project, title] = /^\/([^/?]*)(?:\/([^?]+))?/.exec(path) ?? [];
  const decode = (s = "") => {
    try {
      return decodeURIComponent(s).trim() || null;
    } catch {
      return null;
    }
  };
  return { project: decode(project), title: decode(title) };
}
