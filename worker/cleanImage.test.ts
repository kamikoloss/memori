import { expect, it } from "vitest";
import { cleanImage } from "./cleanImage.ts";

const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const text = (data: Uint8Array | null) => String.fromCharCode(...data!);
const segment = (marker: number, body: string) => {
  const length = body.length + 2;
  return [0xff, marker, length >> 8, length & 255, ...bytes(body)];
};
/** 向きが 6 で、場所の文字も入った Exif */
const EXIF = `Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0GPS-SECRET`;

it("JPEG は、場所などを除き、向きと色の情報だけを残す", () => {
  const image = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56];
  const source = bytes(
    [0xff, 0xd8],
    segment(0xe0, "JFIF\0"),
    segment(0xe1, EXIF),
    segment(0xe1, "http://ns.adobe.com/xap/1.0/\0XMP-SECRET"),
    segment(0xe2, "ICC_PROFILE\0color"),
    segment(0xe2, "MPF\0SECRET"),
    segment(0xed, "IPTC-SECRET"),
    segment(0xfe, "COMMENT-SECRET"),
    segment(0xdb, "table"),
    segment(0xda, "scan"),
    image,
    segment(0xc4, "huffman"),
    segment(0xda, "scan2"),
    image,
    [0xff, 0xd9],
    "MOTION-PHOTO-SECRET",
  );
  const clean = cleanImage("image/jpeg", source);
  expect(text(clean)).not.toContain("SECRET");
  for (const kept of ["JFIF", "ICC_PROFILE", "table", "scan", "huffman", "scan2"]) {
    expect(text(clean)).toContain(kept);
  }
  expect([...clean!.slice(-9)]).toEqual([...image, 0xff, 0xd9]);
  // 向きの値
  const at = text(clean).indexOf("Exif");
  expect([...clean!.slice(at + 16, at + 26)]).toEqual([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]);
  // もう一度通しても同じ
  expect(cleanImage("image/jpeg", clean!)).toEqual(clean);
});

it("PNG と WebP も、絵に要るものだけを残す", () => {
  const chunk = (type: string, body: string) => bytes([0, 0, 0, body.length], type, body, [0, 0, 0, 0]);
  const png = bytes("\x89PNG\r\n\x1a\n", ...["IHDR", "tEXt", "eXIf", "iTXt", "IDAT"].map((t) => [...chunk(t, `${t}-body`)]), [...chunk("IEND", "")], "TAIL");
  const out = text(cleanImage("image/png", png));
  expect(out).toContain("IDAT-body");
  for (const gone of ["tEXt", "eXIf", "iTXt", "TAIL"]) expect(out).not.toContain(gone);

  const riff = (type: string, body: number[]) => [...bytes(type), body.length, 0, 0, 0, ...body, ...(body.length % 2 ? [0] : [])];
  const body = bytes("WEBP", riff("VP8X", [0x1c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), riff("VP8 ", [1, 2, 3]), riff("EXIF", [9, 9]), riff("XMP ", [9]));
  const webp = cleanImage("image/webp", bytes("RIFF", [body.length, 0, 0, 0], [...body]))!;
  expect(text(webp)).not.toMatch(/EXIF|XMP/);
  expect(webp[20]).toBe(0x10);
  expect(webp[4]).toBe(webp.length - 8);
});

it("種類と中身が違うものや、途中で切れたものは公開しない", () => {
  expect(cleanImage("image/jpeg", bytes("<html>"))).toBeNull();
  expect(cleanImage("image/png", bytes("\x89PNG\r\n\x1a\n", [0, 0, 9, 9], "IHDR"))).toBeNull();
});
