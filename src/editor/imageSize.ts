/** 画像の元の大きさ。読み込む前から行の高さを確保して、下の行が動かないようにする */
const sizes = new Map<string, { width: number; height: number }>();

export const imageSize = (src: string) => sizes.get(src);

export function rememberSize(src: string, { naturalWidth, naturalHeight }: HTMLImageElement) {
  // 大きさを持たない SVG は 0 になる
  if (naturalWidth && naturalHeight) {
    sizes.set(src, { width: naturalWidth, height: naturalHeight });
  }
}

/** アップロードする画像の大きさを、手元のファイルから測る。測れなければ undefined */
export function measureFile(file: File): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (result?: HTMLImageElement) => {
      URL.revokeObjectURL(url);
      resolve(result);
    };
    img.onload = () => done(img);
    img.onerror = () => done();
    img.src = url;
  });
}
