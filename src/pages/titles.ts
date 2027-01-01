import { api } from "../api";
import { titleKey } from "../syntax";

/** リンク補完の候補。最初に一度だけ取得し、以後は保存した分を手元で足す */
const titles = new Map<string, string>();
let loading: Promise<void> | undefined;

export function loadTitles() {
  loading ??= api.listTitles().then(addTitles, () => {
    // 補完が効かないだけなので、次にページを開いたときに取り直す
    loading = undefined;
  });
}

export function addTitles(added: string[]) {
  for (const title of added) titles.set(titleKey(title), title);
}

export function removeTitle(title: string) {
  titles.delete(titleKey(title));
}

export const getTitles = () => [...titles.values()];
