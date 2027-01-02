/** アップロードした画像の決まり。本文には `[/api/images/プロジェクトの ID/ファイル名]` と書く */

/** SVG はスクリプトを含められるので受け付けない */
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
};
export const IMAGE_TYPES = Object.keys(EXTENSIONS);
export const MAX_IMAGE_MB = 20;
/** まとめて消すときに、1回の API で送れる枚数。R2 が1回に消せる数に合わせている */
export const MAX_DELETE_IMAGES = 1000;

const FILE = `[0-9a-f]{32}\\.(?:${Object.values(EXTENSIONS).join("|")})`;
const FILE_RE = new RegExp(`^${FILE}$`);
const PATH = `/api/images/[0-9a-f-]{32,36}/${FILE}`;
const PARTS_RE = new RegExp(`^/api/images/([0-9a-f-]{32,36})/(${FILE})$`);
const FILES_RE = new RegExp(FILE, "g");
const NOTATION_RE = new RegExp(`\\[${PATH}\\]`, "g");

/** 受け付けない画像なら、その理由を返す */
export function imageError(type: string, size: number): string | null {
  if (!Object.hasOwn(EXTENSIONS, type)) {
    return "追加できる画像は PNG、JPEG、GIF、WebP、AVIF です";
  }
  if (!size) return "画像が空です";
  return size > MAX_IMAGE_MB * 1024 * 1024 ? `画像は1枚 ${MAX_IMAGE_MB}MB までです` : null;
}

export const newImageFile = (type: string) =>
  `${crypto.randomUUID().replaceAll("-", "")}.${EXTENSIONS[type]}`;

/** ファイル名から画像の種類を返す。正しいファイル名でなければ null */
export function imageTypeOf(file: string): string | null {
  if (!FILE_RE.test(file)) return null;
  return IMAGE_TYPES.find((type) => file.endsWith(`.${EXTENSIONS[type]}`)) ?? null;
}

export const imagePath = (projectId: string, file: string) => `/api/images/${projectId}/${file}`;
/** imagePath の逆。画像の URL でなければ null */
export function parseImagePath(path: string): { projectId: string; file: string } | null {
  const [, projectId, file] = PARTS_RE.exec(path) ?? [];
  return projectId && file ? { projectId, file } : null;
}
export const isImagePath = (text: string) => parseImagePath(text) !== null;

/** 本文に出てくるファイル名。URL がどんな書き方の中にあっても拾う */
export const filesIn = (text: string) => [...new Set(text.match(FILES_RE))];

/** 検索の索引に、画像の URL を入れないために使う */
export const withoutImages = (text: string) => text.replace(NOTATION_RE, " ");
