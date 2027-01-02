const MAX_NAME_LENGTH = 40;
/** プロジェクト名は URL の先頭に入るので、ほかの用途の URL と重なるものは使えない */
const RESERVED = new Set(["api", "assets", "cdn-cgi", "mcp", "p"]);

export const normalizeProjectName = (name: string) => name.normalize("NFKC").trim();
export const projectKey = (name: string) => normalizeProjectName(name).toLowerCase();

// 英字、かな、漢字の順。大文字と小文字は区別せず、数字は大きさで比べる
const { compare } = new Intl.Collator("ja", { numeric: true });
/** 画面などに並べるときの順番(名前順) */
export const sortProjects = <T extends { name: string }>(projects: readonly T[]): T[] =>
  [...projects].sort((a, b) => compare(a.name, b.name));

/** 使えない名前なら、その理由を返す */
export function projectNameError(name: string): string | null {
  if (!name) return "プロジェクト名を入れてください";
  if (name.length > MAX_NAME_LENGTH) return `プロジェクト名は${MAX_NAME_LENGTH}文字までです`;
  if (!/^[\p{L}\p{M}\p{N}_-]+$/u.test(name)) {
    return "プロジェクト名に使えるのは、文字、数字、- と _ だけです";
  }
  return RESERVED.has(projectKey(name)) ? "この名前は使えません" : null;
}
