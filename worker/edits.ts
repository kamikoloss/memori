export interface TextEdit {
  from: string;
  to: string;
}

/** 長い本文をそのまま返さないよう、合わなかった文字列は先頭だけを見せる */
const short = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

/** 上から順に置き換える。置き換える場所が1つに決まらなければ、その理由を返す */
export function applyEdits(
  text: string,
  edits: TextEdit[],
): { ok: true; text: string } | { ok: false; reason: string } {
  let result = text;
  for (const { from, to } of edits) {
    const at = result.indexOf(from);
    if (at < 0) return { ok: false, reason: `「${short(from)}」が本文にありません` };
    // 重なって現れるものも、1つに決まらないとみなす
    if (result.indexOf(from, at + 1) >= 0) {
      return { ok: false, reason: `「${short(from)}」が2か所以上あります。前後も含めてください` };
    }
    result = result.slice(0, at) + to + result.slice(at + from.length);
  }
  return { ok: true, text: result };
}
