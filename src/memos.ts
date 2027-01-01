import { useSyncExternalStore } from "react";
import { ApiError, api } from "./api";
import { type Memo, type MemoKind, memoDate, memoTime, shareText } from "./memo";
import { MEMO_PARAMS, SHARE_KIND } from "./router";

/**
 * 書いたメモは、まず端末に残してから送る。通信の失敗やログインの期限切れでは消えない。
 * 送り直してもサーバーが ID で見分けるので、二重には入らない
 */
export interface Entry extends Memo {
  project: string;
  /** 送る順番。同じ分に書いたものも、書いた順に入れる */
  at: number;
  /** sent は、この画面を開いている間だけ残る */
  state: "waiting" | "sent" | "refused";
  /** 入ったページ。送れたあとに決まる */
  title?: string | null;
  /** 送り直しても入らない理由 */
  error?: string;
}

const PREFIX = "memo:";
// 日記は、種類を分ける前の書きかけも引き継ぐ
const DRAFT: Record<MemoKind, string> = { diary: "memo-draft", share: "memo-draft-share" };
const PROJECT = "memo-project";

// 1つずつ別のキーにして、2つの画面で同時に書いても上書きし合わないようにする
const keyOf = (entry: Entry) => PREFIX + entry.id;

function readAll(): Entry[] {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(PREFIX))
    .flatMap((key) => {
      try {
        return [JSON.parse(localStorage.getItem(key)!) as Entry];
      } catch {
        return [];
      }
    });
}

const sent: Entry[] = [];
let entries: Entry[] = [];
let sending = false;
const listeners = new Set<() => void>();

function update() {
  const done = new Set(sent.map((entry) => entry.id));
  entries = [...readAll().filter((entry) => !done.has(entry.id)), ...sent].sort((a, b) => b.at - a.at);
  for (const listener of listeners) listener();
}
addEventListener("storage", update);
update();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** 新しい順 */
export const useMemos = () => useSyncExternalStore(subscribe, () => entries);
export const useSending = () => useSyncExternalStore(subscribe, () => sending);

/** 端末に残せなければ例外になる。そのときは、書いた内容を画面から消さないこと */
export function addMemo(project: string, kind: MemoKind, text: string) {
  const now = new Date();
  const entry: Entry = {
    id: crypto.randomUUID(),
    kind,
    project,
    date: memoDate(now),
    time: memoTime(now),
    text,
    at: now.getTime(),
    state: "waiting",
  };
  localStorage.setItem(keyOf(entry), JSON.stringify(entry));
  update();
  void flushMemos();
}

export function removeMemo(entry: Entry) {
  localStorage.removeItem(keyOf(entry));
  update();
}

/** 送れていないメモを、書いた順に送る */
export async function flushMemos() {
  if (sending) return;
  sending = true;
  try {
    for (;;) {
      update();
      const entry = entries.findLast((e) => e.state === "waiting");
      if (!entry) return;
      try {
        const { title } = await api.addMemo(entry.project, entry);
        sent.push({ ...entry, title, state: "sent" });
        localStorage.removeItem(keyOf(entry));
      } catch (e) {
        // プロジェクトが無くなったなど、送り直しても入らないもの。ほかは、次の機会に送り直す
        if (!(e instanceof ApiError && (e.status === 400 || e.status === 404))) return;
        const refused: Entry = { ...entry, state: "refused", error: e.message };
        localStorage.setItem(keyOf(entry), JSON.stringify(refused));
      }
    }
  } finally {
    sending = false;
    update();
  }
}

addEventListener("online", () => void flushMemos());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && entries.some((e) => e.state === "waiting")) {
    void flushMemos();
  }
});

export const readDraft = (kind: MemoKind) => localStorage.getItem(DRAFT[kind]) ?? "";
export function saveDraft(kind: MemoKind, text: string) {
  try {
    localStorage.setItem(DRAFT[kind], text);
  } catch {
    // 画面には残っているので、続けて書ける
  }
}

export const lastProject = () => localStorage.getItem(PROJECT);
export const rememberProject = (project: string) => localStorage.setItem(PROJECT, project);

export const joinMemos = (...texts: string[]) =>
  texts
    .map((text) => text.trimEnd())
    .filter(Boolean)
    .join("\n");

/**
 * 開いた URL に合う種類と、入力欄に入れておく内容。共有された内容は、共有の書きかけの後ろに足す。
 * 共有かどうかは中身で見分けるので、インストール済みのマニフェストが古くても働く
 */
export function openMemo(path: string): { kind: MemoKind; text: string } {
  const params = new URLSearchParams(path.split("?")[1]);
  const [title = null, text = null, url = null] = MEMO_PARAMS.map((name) => params.get(name));
  const shared = shareText(title, text, url);
  if (shared) return { kind: "share", text: joinMemos(readDraft("share"), shared) };
  const kind = params.get("kind") === SHARE_KIND ? "share" : "diary";
  return { kind, text: readDraft(kind) };
}
