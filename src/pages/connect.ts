import { connect, type WebSocketLike } from "void/ws";

/** ページの部屋につなぐ。切れたら自動でつなぎ直す */
export const connectPage = (project: string, id: string, isNew: () => boolean) =>
  connect("/api/live/[project]/[id]", {
    params: { project, id },
    // スリープのあとなど、つながって見えるのに届かない状態に気づけるようにする
    heartbeat: 30_000,
    createWebSocket: (url, protocols) =>
      new WebSocket(isNew() ? `${url}?new` : url, protocols) as WebSocketLike,
  });
