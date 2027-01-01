import { useSyncExternalStore } from "react";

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
  history.pushState(null, "", path);
  show(path);
  scrollTo(0, 0);
}

/** 画面はそのままで URL だけ変える */
export function replacePath(path: string) {
  history.replaceState(null, "", path);
  current.path = path;
}

export function setLeaveGuard(fn: () => Promise<boolean>) {
  guard = fn;
  return () => {
    if (guard === fn) guard = undefined;
  };
}

addEventListener("popstate", async () => {
  const from = current.path;
  const to = location.pathname + location.search;
  if (guard && !(await guard())) {
    history.pushState(null, "", from);
    return;
  }
  show(to);
});

export function useLocation(): Location {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

export const pagePath = (title: string) => `/p/${encodeURIComponent(title)}`;

export function titleFromPath(path: string): string | null {
  const m = /^\/p\/([^?]+)/.exec(path);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!).trim() || null;
  } catch {
    return null;
  }
}
