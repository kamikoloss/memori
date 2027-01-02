import type { R2Bucket } from "void/cloudflare";
import { HTTPException } from "hono/http-exception";
import {
  imageError,
  imagePath,
  imageTypeOf,
  MAX_DELETE_IMAGES,
  newImageFile,
  parseImagePath,
} from "../src/image.ts";
import type { ImageInfo } from "../src/types.ts";

/** プロジェクトの名前は変わるので、変わらない ID でまとめる */
const keyOf = (projectId: string, file: string) => `${projectId}/${file}`;

export async function saveImage(
  bucket: R2Bucket,
  projectId: string,
  request: Request,
): Promise<{ path: string }> {
  const type = request.headers.get("Content-Type") ?? "";
  const check = (size: number) => {
    const message = imageError(type, size);
    if (message) throw new HTTPException(400, { message });
  };
  const body = await request.arrayBuffer();
  check(body.byteLength);
  return { path: await putImage(bucket, projectId, type, body) };
}

/** 種類と大きさは、先に imageError で確かめておく */
export async function putImage(
  bucket: R2Bucket,
  projectId: string,
  type: string,
  body: ArrayBuffer,
): Promise<string> {
  const file = newImageFile(type);
  await bucket.put(keyOf(projectId, file), body, { httpMetadata: { contentType: type } });
  return imagePath(projectId, file);
}

/** 無ければ null を返す */
export async function getImage(
  bucket: R2Bucket,
  projectId: string,
  file: string,
): Promise<Response | null> {
  const type = imageTypeOf(file);
  const image = type && (await bucket.get(keyOf(projectId, file)));
  if (!image) return null;
  return new Response(image.body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(image.size),
      // 中身は変わらないので、本人のブラウザにだけ残す
      "Cache-Control": "private, max-age=31536000, immutable",
      // 画像のふりをした別のものを、ページとして開かせない
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}

/** プロジェクトの画像をすべて、新しい順に返す */
export async function listImages(
  bucket: R2Bucket,
  projectId: string,
): Promise<Omit<ImageInfo, "deletesAt">[]> {
  const prefix = keyOf(projectId, "");
  const images: Omit<ImageInfo, "deletesAt">[] = [];
  let cursor: string | undefined;
  do {
    const res = await bucket.list({ prefix, cursor });
    for (const { key, size, uploaded } of res.objects) {
      const path = imagePath(projectId, key.slice(prefix.length));
      images.push({ path, size, uploadedAt: uploaded.getTime() });
    }
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);
  return images.sort((a, b) => b.uploadedAt - a.uploadedAt);
}

/** 選んだ画像を消す。1枚でも使ってよいプロジェクトのものでなければ、何も消さない */
export async function deleteSelectedImages(
  bucket: R2Bucket,
  projectIds: Set<string>,
  paths: unknown,
): Promise<void> {
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_DELETE_IMAGES) {
    throw new HTTPException(400, { message: "消す画像の指定が不正です" });
  }
  const keys = paths.map((path) => {
    const image = typeof path === "string" ? parseImagePath(path) : null;
    if (!image) throw new HTTPException(400, { message: "消す画像の指定が不正です" });
    if (!projectIds.has(image.projectId)) {
      throw new HTTPException(404, { message: "画像がありません" });
    }
    return keyOf(image.projectId, image.file);
  });
  await bucket.delete(keys);
}

export async function deleteImages(bucket: R2Bucket, projectId: string): Promise<void> {
  for (;;) {
    // 1回に取れるのも消せるのも 1000 件まで
    const { objects, truncated } = await bucket.list({ prefix: keyOf(projectId, "") });
    if (objects.length) await bucket.delete(objects.map((o) => o.key));
    if (!truncated) return;
  }
}
