import type { DecoNode } from "./syntax";

/** 記法の見た目のうち、エディターと公開用の HTML(worker/publicHtml.ts)で共通のもの */

export const decoClass = (n: DecoNode) =>
  [
    n.bold && `cm-bold cm-bold-${Math.min(n.bold, 4)}`,
    n.italic && "cm-italic",
    n.strike && "cm-strike",
    n.underline && "cm-underline",
  ]
    .filter(Boolean)
    .join(" ");

/** 両端をそろえるのは日本語の行だけ。英語だけの行は、単語の間が空きすぎる */
export const isJapanese = (line: string) =>
  /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(line);
