import type {
  PageListResponse,
  PageResponse,
  SaveRequest,
  SaveResponse,
  SearchResponse,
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

export const api = {
  listPages: (cursor?: string | null) =>
    request<PageListResponse>(`/pages${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
  search: (query: string) => request<SearchResponse>(`/search?q=${encodeURIComponent(query)}`),
  listTitles: () => request<string[]>("/titles"),
  getPage: (title: string) => request<PageResponse>(`/page?title=${encodeURIComponent(title)}`),
  savePage: (id: string, body: SaveRequest) =>
    request<SaveResponse>(`/pages/${id}`, json("PUT", body)),
  deletePage: (id: string) => request<void>(`/pages/${id}`, { method: "DELETE" }),
};
