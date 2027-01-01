/** ホーム画面や共有から書くメモの決まり。日付のページの末尾に、時刻を付けて足す */

export interface Memo {
  /** 送り直しても二重に入らないようにするための ID */
  id: string;
  /** 書いた端末での日付。ページの名前になる */
  date: string;
  time: string;
  text: string;
}

const two = (n: number) => String(n).padStart(2, "0");

export const memoDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const memoTime = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/** 本文に足す形。2行目からは1つ字下げして、どこまでが1つのメモか分かるようにする */
export function formatMemo({ time, text }: Pick<Memo, "time" | "text">): string {
  const body = text.replace(/\r\n?/g, "\n").trim();
  // 空行は箇条書きの空の項目になるので省く。コードの中では意味があるので残す
  const hasCode = /^\s*code:\S/m.test(body);
  const lines = body.split("\n").filter((line) => hasCode || line.trim());
  // 行の先頭でだけ働く記法は、時刻の後ろに置くと効かなくなる
  const first = /^(code:\S|table:|>)/.test(body) ? time : `${time} ${lines.shift() ?? ""}`;
  return [first, ...lines.map((line) => ` ${line}`)].join("\n");
}

/** 共有された題名、文章、URL を、1つのメモにまとめる。同じ内容は重ねない */
export function sharedText(parts: (string | null)[]): string {
  const lines: string[] = [];
  for (const part of parts) {
    const text = part?.trim();
    if (text && !lines.some((line) => line.includes(text))) {
      // 文章の中に題名が入っていることが多い
      const rest = lines.filter((line) => !text.includes(line));
      lines.splice(0, lines.length, ...rest, text);
    }
  }
  return lines.join("\n");
}
