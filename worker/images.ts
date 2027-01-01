import { HTTPException } from "hono/http-exception";
import { imageError, imagePath, imageTypeOf, newImageFile } from "../src/image.ts";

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
  const file = newImageFile(type);
  await bucket.put(keyOf(projectId, file), body, { httpMetadata: { contentType: type } });
  return { path: imagePath(projectId, file) };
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

export async function deleteImages(bucket: R2Bucket, projectId: string): Promise<void> {
  for (;;) {
    // 1回に取れるのも消せるのも 1000 件まで
    const { objects, truncated } = await bucket.list({ prefix: keyOf(projectId, "") });
    if (objects.length) await bucket.delete(objects.map((o) => o.key));
    if (!truncated) return;
  }
}
