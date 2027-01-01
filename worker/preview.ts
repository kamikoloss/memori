import { imageError, MAX_IMAGE_MB } from "../src/image.ts";

/** 共有された URL のページから、題名と画像を1枚だけ取り出す */

const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 5;
/** 無料枠の CPU 時間に収めるため、HTML は先頭だけを読む */
const MAX_HTML_BYTES = 256 * 1024;
/** 1枚目が使えないときに、次を試す数 */
const MAX_CANDIDATES = 3;
/** 本文の画像のうち、これより小さいものはアイコンや計測用とみなす */
const MIN_BODY_IMAGE_BYTES = 1024;
const MIN_BODY_IMAGE_SIZE = 100;

export interface Preview {
  title: string | null;
  image: { type: string; body: ArrayBuffer } | null;
}

interface Candidate {
  url: string;
  /** 代表画像ではなく、本文から見つけた */
  inBody: boolean;
}

const INTERNAL = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|arpa)$/;
/** 本番とプレビュー */
const OWN = /(?:^|-)memori\.gloxi\.workers\.dev$/;

/**
 * 読みに行ってよい URL か。転送のたびに確かめる。
 * 手元で動かしているときだけは、テストのために localhost の別のポートも許す
 */
export function isFetchable(url: URL, self: URL): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password || url.host === self.host) return false;
  if (self.hostname === "localhost" && url.hostname === "localhost") return true;
  if (url.port) return false;
  const host = url.hostname.replace(/\.$/, "");
  // 数字だけの書き方なども、URL が普通の IP アドレスの形に直している
  if (host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".")) return false;
  return host !== self.hostname && !INTERNAL.test(host) && !OWN.test(host);
}

/** 読めなければ null */
async function open(
  href: string,
  self: URL,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<{ res: Response; url: URL } | null> {
  let url = new URL(href);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!isFetchable(url, self)) return null;
    const res = await fetch(url.href, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)", ...headers },
      redirect: "manual",
      signal,
    });
    if (res.ok) return { res, url };
    await res.body?.cancel();
    const location = res.headers.get("Location");
    if (res.status < 300 || res.status >= 400 || !location) return null;
    url = new URL(location, url);
  }
  return null;
}

/** limit を超えたら、cut なら先頭だけを返し、そうでなければ null を返す */
async function readBytes(
  res: Response,
  limit: number,
  cut: boolean,
  isEnough: (chunk: Uint8Array) => boolean = () => false,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size > limit || isEnough(value)) {
      await reader.cancel();
      if (size > limit && !cut) return null;
      break;
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.subarray(0, limit);
}

function decodeHtml(bytes: Uint8Array, contentType: string): string {
  const latin1 = new TextDecoder("latin1");
  const charset =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(latin1.decode(bytes.subarray(0, 4096)))?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    // 知らない文字コード
    return new TextDecoder().decode(bytes);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const unescapeHtml = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,6}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : Number.parseInt(hex, 16);
    return code && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name, double, single, bare] of tag.matchAll(
    /\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g,
  )) {
    const key = name!.toLowerCase();
    if (!attributes.has(key)) attributes.set(key, unescapeHtml(double ?? single ?? bare ?? "").trim());
  }
  return attributes;
}

function* tagsOf(html: string, name: string) {
  const tags = new RegExp(`<${name}(?=\\s)(?:[^>"']|"[^"]*"|'[^']*'){0,4000}>`, "gi");
  for (const [tag] of html.matchAll(tags)) yield attributesOf(tag);
}

/** 代表画像を先に、そのあとに本文の画像を並べる */
export function parsePreview(source: string, base: URL): { title: string | null; images: Candidate[] } {
  // 途中で切れたものは、最後まで除く
  const html = source.replace(
    /<!--[\s\S]*?(?:-->|$)|<(script|style|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi,
    "",
  );
  const metas = new Map<string, string>();
  for (const meta of tagsOf(html, "meta")) {
    const name = (meta.get("property") ?? meta.get("name"))?.toLowerCase();
    const content = meta.get("content");
    if (name && content && !metas.has(name)) metas.set(name, content);
  }
  const title = metas.get("og:title") ?? /<title\b[^>]*>([^<]*)/i.exec(html)?.[1];

  const images = new Map<string, Candidate>();
  const add = (src: string | undefined, inBody: boolean) => {
    if (!src || images.size >= MAX_CANDIDATES || !URL.canParse(src, base.href)) return;
    const url = new URL(src, base);
    if (!/^https?:$/.test(url.protocol) || /\.svg$/i.test(url.pathname)) return;
    if (!images.has(url.href)) images.set(url.href, { url: url.href, inBody });
  };
  add(metas.get("og:image:secure_url") ?? metas.get("og:image") ?? metas.get("og:image:url"), false);
  add(metas.get("twitter:image") ?? metas.get("twitter:image:src"), false);

  // ロゴなどを避けるため、記事の範囲が分かればその中から探す
  const start = Math.max(html.search(/<(?:article|main)\b/i), 0);
  for (const img of tagsOf(html.slice(start), "img")) {
    if (images.size >= MAX_CANDIDATES) break;
    const small = ["width", "height"].some((side) => {
      const size = Number.parseInt(img.get(side) ?? "", 10);
      return size < MIN_BODY_IMAGE_SIZE && !img.get(side)!.endsWith("%");
    });
    if (small) continue;
    // あとから読み込む画像は、src に仮のものが入っている
    add(img.get("data-src") ?? img.get("data-original") ?? img.get("src"), true);
  }
  return {
    title: (title && unescapeHtml(title).replace(/\s+/g, " ").trim()) || null,
    images: [...images.values()],
  };
}

/** 相手の言う種類は当てにせず、中身で見分ける */
export function sniffImage(bytes: Uint8Array): string | null {
  const head = String.fromCharCode(...bytes.subarray(0, 32));
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(head)) return "image/gif";
  if (/^RIFF[\s\S]{4}WEBP/.test(head)) return "image/webp";
  if (head.slice(4, 8) === "ftyp" && /avi[fs]/.test(head.slice(8))) return "image/avif";
  return null;
}

async function readImage(res: Response): Promise<Preview["image"]> {
  const limit = MAX_IMAGE_MB * 1024 * 1024;
  const length = Number(res.headers.get("Content-Length"));
  let bytes: Uint8Array<ArrayBuffer> | null = null;
  if (length > limit) await res.body?.cancel();
  // 大きさが分かっていれば、少しずつ読まずにまとめて受け取り、CPU 時間を抑える
  else if (length && !res.headers.has("Content-Encoding")) bytes = new Uint8Array(await res.arrayBuffer());
  else bytes = await readBytes(res, limit, false);
  const type = bytes && sniffImage(bytes);
  if (!bytes || !type || imageError(type, bytes.length)) return null;
  const whole = bytes.length === bytes.buffer.byteLength;
  return { type, body: whole ? bytes.buffer : bytes.slice().buffer };
}

/** 取れなかったものは null にし、例外にはしない */
export async function fetchPreview(href: string, self: URL): Promise<Preview> {
  const preview: Preview = { title: null, image: null };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const page = await open(href, self, { Accept: "text/html,image/*;q=0.9,*/*;q=0.5" }, signal);
    if (!page) return preview;
    const type = page.res.headers.get("Content-Type") ?? "";
    if (/^image\//i.test(type)) {
      preview.image = await readImage(page.res);
      return preview;
    }
    if (!/html/i.test(type)) {
      await page.res.body?.cancel();
      return preview;
    }
    const latin1 = new TextDecoder("latin1");
    let found = false;
    const html = await readBytes(page.res, MAX_HTML_BYTES, true, (chunk) => {
      const text = latin1.decode(chunk);
      found ||= /["']og:image["':]/i.test(text);
      return found && /<\/head|<body/i.test(text);
    });
    const { title, images } = parsePreview(decodeHtml(html!, type), page.url);
    preview.title = title;
    for (const { url, inBody } of images) {
      try {
        const headers = { Accept: "image/avif,image/webp,image/*;q=0.8", Referer: page.url.href };
        const found = await open(url, self, headers, signal);
        const image = found && (await readImage(found.res));
        if (!image || (inBody && image.body.byteLength < MIN_BODY_IMAGE_BYTES)) continue;
        preview.image = image;
        break;
      } catch (e) {
        if (signal.aborted) throw e;
      }
    }
  } catch (e) {
    console.warn("preview failed", e);
  }
  return preview;
}
