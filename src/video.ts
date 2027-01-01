/** YouTube の動画の決まり。本文には URL をそのまま書き、画面ではサムネイルにする */

// 日本語や括弧は URL に含めず、続けて書いてもサムネイルのままにする。再生リストだけの URL は動画ではない
const YOUTUBE_RE =
  /^https?:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\/?\?(?:[\w%.~+=-]+&)*v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])(?:[?&/#][\w\-.~%+=&?#/:@,;]*)?/;
const THUMBNAILS = "https://i.ytimg.com/vi/";

/** text の先頭にある動画の URL。なければ null */
export function videoAt(text: string): { url: string; id: string } | null {
  const m = YOUTUBE_RE.exec(text);
  return m && { url: m[0], id: m[1]! };
}

/**
 * サムネイルの URL。どちらの大きさも、すべての動画にある。
 * small は 320x180。large は 480x360 で、横長の動画では上下に黒い帯が付く
 */
export const videoThumbnail = (id: string, size: "small" | "large") =>
  `${THUMBNAILS}${id}/${size === "small" ? "mqdefault" : "hqdefault"}.jpg`;

export const isVideoThumbnail = (src: string) => src.startsWith(THUMBNAILS);
