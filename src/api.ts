import type { Memo, MemoResponse } from "./memo";
import type {
  PageListResponse,
  PageResponse,
  Me,
  Project,
  ProjectImages,
  SaveRequest,
  SaveResponse,
  SearchResponse,
  OtherCard,
  RenameResponse,
  Role,
  UserList,
} from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let expiredListener: ((expired: boolean) => void) | undefined;

/** API を通さずに、ログインが続いていると分かった */
export const sessionAlive = () => expiredListener?.(false);

/** Access のログインが切れているかどうかを、API の応答のたびに伝える */
export function onSessionExpired(listener: (expired: boolean) => void) {
  expiredListener = listener;
  return () => {
    expiredListener = undefined;
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  // これがあると、Access はログイン画面に転送せず 401 を返す
  headers.set("X-Requested-With", "XMLHttpRequest");
  const res = await fetch(`/api${path}`, { ...init, headers });
  expiredListener?.(res.status === 401);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, body?.error ?? `エラー (${res.status})`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const inProject = (project: string, path: string) =>
  `/projects/${encodeURIComponent(project)}${path}`;

export const api = {
  getMe: () => request<Me>("/me"),
  listUsers: () => request<UserList>("/users"),
  addUser: (email: string) => request<UserList>("/users", json("POST", { email })),
  syncUsers: () => request<UserList>("/users/sync", { method: "POST" }),
  setRole: (id: string, role: Role) => request<UserList>(`/users/${id}`, json("PATCH", { role })),
  removeUser: (id: string) => request<UserList>(`/users/${id}`, { method: "DELETE" }),

  listProjects: () => request<Project[]>("/projects"),
  createProject: (name: string) => request<Project>("/projects", json("POST", { name })),
  /** プロジェクトが無ければ 404 の ApiError を投げる */
  checkProject: (project: string) => request<void>(inProject(project, "")),
  renameProject: (project: string, name: string) =>
    request<RenameResponse>(inProject(project, ""), json("PATCH", { name })),
  deleteProject: (project: string) => request<void>(inProject(project, ""), { method: "DELETE" }),

  listImages: () => request<ProjectImages[]>("/images"),
  deleteImages: (paths: string[]) => request<void>("/images/delete", json("POST", { paths })),

  listPages: (project: string, cursor?: string | null) =>
    request<PageListResponse>(
      inProject(project, `/pages${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
    ),
  search: (project: string, query: string) =>
    request<SearchResponse>(inProject(project, `/search?q=${encodeURIComponent(query)}`)),
  listTitles: (project: string) => request<string[]>(inProject(project, "/titles")),
  getPage: (project: string, title: string) =>
    request<PageResponse>(inProject(project, `/page?title=${encodeURIComponent(title)}`)),
  listOthers: (project: string, id: string) =>
    request<OtherCard[]>(inProject(project, `/pages/${id}/others`)),
  savePage: (project: string, id: string, body: SaveRequest) =>
    request<SaveResponse>(inProject(project, `/pages/${id}`), json("PUT", body)),
  addMemo: (project: string, { id, kind, date, time, text }: Memo) =>
    request<MemoResponse>(
      inProject(project, "/memos"),
      json("POST", { id, kind, date, time, text }),
    ),
  deletePage: (project: string, id: string) =>
    request<void>(inProject(project, `/pages/${id}`), { method: "DELETE" }),
  uploadImage: (project: string, file: File, signal: AbortSignal) =>
    request<{ path: string }>(inProject(project, "/images"), {
      method: "POST",
      headers: { "Content-Type": file.type },
      body: file,
      signal,
    }),
};
