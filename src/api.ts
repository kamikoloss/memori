import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import type {
  PageListResponse,
  PageResponse,
  SaveRequest,
  SaveResponse,
  SearchResponse,
  User,
} from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let expiredListener: (() => void) | undefined;

/** ログインの期限が切れたことを API が返したときに呼ぶ */
export function onSessionExpired(listener: () => void) {
  expiredListener = listener;
  return () => {
    expiredListener = undefined;
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  if (!res.ok) {
    if (res.status === 401) expiredListener?.();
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

  me: () => request<User | null>("/auth/me"),
  registerOptions: (name: string) =>
    request<PublicKeyCredentialCreationOptionsJSON>(
      "/auth/register/options",
      json("POST", { name }),
    ),
  addPasskeyOptions: () =>
    request<PublicKeyCredentialCreationOptionsJSON>("/auth/passkeys/options", json("POST", {})),
  registerVerify: (body: RegistrationResponseJSON) =>
    request<User>("/auth/register/verify", json("POST", body)),
  loginOptions: () =>
    request<PublicKeyCredentialRequestOptionsJSON>("/auth/login/options", json("POST", {})),
  loginVerify: (body: AuthenticationResponseJSON) =>
    request<User>("/auth/login/verify", json("POST", body)),
  logout: () => request<void>("/auth/logout", json("POST", {})),
};
