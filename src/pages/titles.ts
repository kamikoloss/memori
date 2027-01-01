import { api } from "../api";
import { titleKey } from "../syntax";

interface Candidates {
  titles: Map<string, string>;
  loading?: Promise<void>;
}

/** プロジェクトごとのリンク補完の候補。最初に一度だけ取得し、以後は保存した分を手元で足す */
const projects = new Map<string, Candidates>();

function candidates(project: string): Candidates {
  let found = projects.get(project);
  if (!found) projects.set(project, (found = { titles: new Map() }));
  return found;
}

export function loadTitles(project: string): Promise<void> {
  const target = candidates(project);
  return (target.loading ??= api.listTitles(project).then(
    (titles) => addTitles(project, titles),
    () => {
      // 補完が効かないだけなので、次にページを開いたときに取り直す
      target.loading = undefined;
    },
  ));
}

export function addTitles(project: string, added: string[]) {
  const { titles } = candidates(project);
  for (const title of added) titles.set(titleKey(title), title);
}

export function removeTitle(project: string, title: string) {
  candidates(project).titles.delete(titleKey(title));
}

/** 名前の変更や削除のあと、同じ名前で作られた別のプロジェクトに候補を残さない */
export function forgetTitles(project: string) {
  projects.delete(project);
}

export const getTitles = (project: string) => [...candidates(project).titles.values()];

/** まだ取得していなければ、待ってから返す */
export async function fetchTitles(project: string): Promise<string[]> {
  await loadTitles(project);
  return getTitles(project);
}
