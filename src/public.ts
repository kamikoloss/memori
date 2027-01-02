/** 公開の範囲と、公開したページの URL の決まり */

/** private は1ページも出さない。selected は選んだページだけ。public はすべてのページ */
export const PUBLISH_MODES = ["public", "selected", "private"] as const;
export type PublishMode = (typeof PUBLISH_MODES)[number];

/** バケット memori-public につないだドメイン */
export const PUBLIC_ORIGIN = "https://memori.gloxi.net";

/**
 * 公開用のバケットでのキー。URL のパスを復号したものと同じになる。
 * 途中の `//` や `..` は届くまでに書き換えられることがあるので、`/` などを含む名前なら ID を使う
 */
export const publicPageKey = (project: string, title: string, id: string) =>
  `${project}/${/[/\\]|^\.+$/.test(title) ? id : title}`;

/** キーを、`/` で始まる URL のパスにする */
export const publicPath = (key: string) =>
  `/${key.split("/").map(encodeURIComponent).join("/")}`;
export const publicUrl = (key: string) => PUBLIC_ORIGIN + publicPath(key);

/** 編集したページを公開側に反映する間隔(worker/crons/publish.ts) */
export const PUBLISH_MINUTES = 15;
