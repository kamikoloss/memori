/** 公開する画像から、撮った場所や日時などの付帯情報を取り除く。絵の部分には手を加えない */

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Exif のうち、写真の向き(1〜8)。無ければ 1 */
function orientationOf(exif: Uint8Array): number {
  const tiff = exif.subarray(6);
  if (tiff.length < 8) return 1;
  const view = viewOf(tiff);
  const little = ascii(tiff, 0, 2) === "II";
  const start = view.getUint32(4, little);
  if (start + 2 > tiff.length) return 1;
  const count = view.getUint16(start, little);
  for (let i = 0, at = start + 2; i < count && at + 12 <= tiff.length; i++, at += 12) {
    if (view.getUint16(at, little) !== 0x0112) continue;
    const value = view.getUint16(at + 8, little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** 向きだけを持つ Exif。無いと、横倒しに表示される写真がある */
const exifWith = (orientation: number) =>
  Uint8Array.of(
    0xff, 0xe1, 0, 34, ...[..."Exif\0\0MM\0*\0\0\0\b"].map((c) => c.charCodeAt(0)),
    0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0,
  );

function cleanJpeg(bytes: Uint8Array): Uint8Array | null {
  const view = viewOf(bytes);
  const parts = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    // 詰め物
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) break;
    const end = at + 2 + view.getUint16(at + 2);
    if (end > bytes.length) return null;
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep =
      marker === 0xe0 ||
      marker === 0xee ||
      (marker === 0xe2 && ascii(bytes, at + 4, 11) === "ICC_PROFILE") ||
      (!isApp && marker !== 0xfe);
    if (keep) parts.push(bytes.subarray(at, end));
    else if (marker === 0xe1 && ascii(bytes, at + 4, 4) === "Exif") {
      const orientation = orientationOf(bytes.subarray(at + 4, end));
      if (orientation !== 1) parts.push(exifWith(orientation));
    }
    at = end;
    if (marker !== 0xda) continue;
    // 絵のデータ。次の印まで進む
    const start = at;
    for (;;) {
      at = bytes.indexOf(0xff, at);
      if (at < 0 || at + 1 >= bytes.length) {
        at = bytes.length;
        break;
      }
      const next = bytes[at + 1]!;
      if (next !== 0 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
      at += next === 0xff ? 1 : 2;
    }
    parts.push(bytes.subarray(start, at));
  }
  // 終わりの印より後ろには、動画や別の写真が付いていることがある
  parts.push(Uint8Array.of(0xff, 0xd9));
  return join(parts);
}

const PNG_CHUNKS = new Set(
  "IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB cICP mDCV cLLI bKGD pHYs acTL fcTL fdAT".split(" "),
);

function cleanPng(bytes: Uint8Array): Uint8Array | null {
  const view = viewOf(bytes);
  const parts = [bytes.subarray(0, 8)];
  for (let at = 8; at + 12 <= bytes.length; ) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return null;
    const type = ascii(bytes, at + 4, 4);
    if (PNG_CHUNKS.has(type)) parts.push(bytes.subarray(at, end));
    if (type === "IEND") return join(parts);
    at = end;
  }
  return null;
}

const WEBP_CHUNKS = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

function cleanWebp(bytes: Uint8Array): Uint8Array | null {
  const view = viewOf(bytes);
  const parts = [bytes.slice(0, 12)];
  const last = Math.min(bytes.length, view.getUint32(4, true) + 8);
  for (let at = 12; at + 8 <= last; ) {
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (at + 8 + size > bytes.length) return null;
    const type = ascii(bytes, at, 4);
    if (WEBP_CHUNKS.has(type)) {
      const chunk = bytes.slice(at, end);
      // Exif と XMP があるという印を消す
      if (type === "VP8X") chunk[8]! &= ~0x0c;
      parts.push(chunk);
    }
    at = end;
  }
  const out = join(parts);
  viewOf(out).setUint32(4, out.length - 8, true);
  return out;
}

/** 形が壊れていて、取り除けたか分からなければ null。GIF と AVIF はそのまま返す */
export function cleanImage(type: string, bytes: Uint8Array): Uint8Array | null {
  try {
    if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 ? cleanJpeg(bytes) : null;
    if (type === "image/png") return ascii(bytes, 1, 3) === "PNG" ? cleanPng(bytes) : null;
    if (type === "image/webp") return ascii(bytes, 8, 4) === "WEBP" ? cleanWebp(bytes) : null;
    return bytes;
  } catch {
    return null;
  }
}
