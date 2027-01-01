import { type FormEvent, useEffect, useState } from "react";
import { Link } from "../Link";
import {
  addMemo,
  type Entry,
  flushMemos,
  lastProject,
  rememberProject,
  removeMemo,
  saveDraft,
  takeShared,
  useMemos,
  useSending,
} from "../memos";
import { projectKey } from "../project";
import { MEMO_PATH, pagePath, replacePath } from "../router";
import type { Project } from "../types";

interface Props {
  path: string;
  /** まだ読み込めていなければ null。つながらなくても書けるようにする */
  projects: Project[] | null;
}

/** ホーム画面のアイコンや、ほかのアプリの共有から開く、メモの入力画面 */
export function MemoView({ path, projects }: Props) {
  const [text, setText] = useState(() => takeShared(path));
  const [chosen, setChosen] = useState(lastProject);
  const [failed, setFailed] = useState(false);
  const entries = useMemos();
  const sending = useSending();

  useEffect(() => {
    document.title = "メモを書く - memori";
    // 再読み込みしたときに、共有された内容をもう一度足さないようにする
    saveDraft(text);
    replacePath(MEMO_PATH);
  }, []);

  const names = projects?.map((p) => p.name) ?? (chosen ? [chosen] : []);
  const project =
    names.find((name) => chosen && projectKey(name) === projectKey(chosen)) ?? names[0];

  const edit = (next: string) => {
    setText(next);
    saveDraft(next);
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!project || !text.trim()) return;
    try {
      rememberProject(project);
      addMemo(project, text);
      setFailed(false);
      edit("");
    } catch {
      setFailed(true);
    }
  };

  const takeBack = (entry: Entry) => {
    edit([text.trimEnd(), entry.text].filter(Boolean).join("\n"));
    removeMemo(entry);
  };

  return (
    <main className="memo">
      {projects?.length === 0 && (
        <p>
          メモを入れるプロジェクトがありません。<Link href="/">プロジェクトを作る</Link>
        </p>
      )}
      <form onSubmit={submit}>
        <textarea
          aria-label="メモ"
          placeholder="メモを書く"
          rows={6}
          autoFocus
          value={text}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) submit();
          }}
        />
        <div>
          <select
            aria-label="プロジェクト"
            value={project ?? ""}
            disabled={!names.length}
            onChange={(e) => {
              setChosen(e.target.value);
              rememberProject(e.target.value);
            }}
          >
            {names.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <button type="submit" disabled={!project || !text.trim()}>
            追記する
          </button>
        </div>
        <p>今日の日付のページの最後に、時刻を付けて足します。</p>
        {failed && <p role="alert">端末に保存できませんでした。メモは入力欄に残っています。</p>}
      </form>
      {entries.length > 0 && (
        <ul aria-label="書いたメモ">
          {entries.map((entry) => (
            <li key={entry.id}>
              <span>
                {entry.time} {entry.text}
              </span>
              <small>
                {entry.state === "sent" ? (
                  <Link href={pagePath(entry.project, entry.date)}>
                    {entry.project} / {entry.date}
                  </Link>
                ) : entry.state === "refused" ? (
                  <>
                    追記できませんでした({entry.error})
                    <button type="button" onClick={() => takeBack(entry)}>
                      入力欄に戻す
                    </button>
                  </>
                ) : sending ? (
                  "送っています"
                ) : (
                  <>
                    まだ送れていません(端末に保存済み)
                    <button type="button" onClick={() => void flushMemos()}>
                      送り直す
                    </button>
                  </>
                )}
              </small>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
