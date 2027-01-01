import { type FormEvent, useEffect, useState } from "react";
import { Link } from "../Link";
import {
  addMemo,
  type Entry,
  flushMemos,
  joinMemos,
  lastProject,
  openMemo,
  readDraft,
  rememberProject,
  removeMemo,
  saveDraft,
  useMemos,
  useSending,
} from "../memos";
import { type MemoKind, sharedPage } from "../memo";
import { projectKey } from "../project";
import { MEMO_PATH, pagePath, projectPath, SHARE_MEMO_PATH, updatePath } from "../router";
import { titleOf } from "../syntax";
import type { Project } from "../types";

interface Props {
  path: string;
  /** まだ読み込めていなければ null。つながらなくても書けるようにする */
  projects: Project[] | null;
}

const KINDS: { kind: MemoKind; name: string; path: string; submit: string }[] = [
  { kind: "diary", name: "日記", path: MEMO_PATH, submit: "追記する" },
  { kind: "share", name: "共有", path: SHARE_MEMO_PATH, submit: "ページを作る" },
];

/** ホーム画面のアイコンや、ほかのアプリの共有から開く、メモの入力画面 */
export function MemoView({ path, projects }: Props) {
  const [{ kind, text }, setMemo] = useState(() => openMemo(path));
  const [chosen, setChosen] = useState(lastProject);
  const [failed, setFailed] = useState(false);
  const entries = useMemos();
  const sending = useSending();

  useEffect(() => {
    document.title = "メモを書く - memori";
    // 再読み込みしたときに、共有された内容をもう一度足さないようにする
    saveDraft(kind, text);
    updatePath(current.path);
  }, []);

  const current = KINDS.find((k) => k.kind === kind)!;
  const names = projects?.map((p) => p.name) ?? (chosen ? [chosen] : []);
  const project =
    names.find((name) => chosen && projectKey(name) === projectKey(chosen)) ?? names[0];

  const edit = (next: string) => {
    setMemo({ kind, text: next });
    saveDraft(kind, next);
  };

  /** 書いた内容は、移った先に書きかけがなければ持っていく。あれば混ぜずに、それぞれ残す */
  const change = (next: MemoKind) => {
    if (next === kind) return;
    const draft = readDraft(next);
    const move = !draft.trim() && !!text.trim();
    if (move) {
      saveDraft(next, text);
      saveDraft(kind, "");
    }
    setMemo({ kind: next, text: move ? text : draft });
    updatePath(KINDS.find((k) => k.kind === next)!.path);
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!project || !text.trim()) return;
    try {
      rememberProject(project);
      addMemo(project, kind, text);
      setFailed(false);
      edit("");
    } catch {
      setFailed(true);
    }
  };

  const takeBack = (entry: Entry) => {
    const to = entry.kind ?? "diary";
    const next = joinMemos(to === kind ? text : readDraft(to), entry.text);
    saveDraft(to, next);
    setMemo({ kind: to, text: next });
    updatePath(KINDS.find((k) => k.kind === to)!.path);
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
        <div role="group" aria-label="メモの種類" className="kinds">
          {KINDS.map(({ kind: value, name }) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === kind}
              // スマホのキーボードを閉じない
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => change(value)}
            >
              {name}
              {value !== kind && readDraft(value).trim() && <span>書きかけあり</span>}
            </button>
          ))}
        </div>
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
            {current.submit}
          </button>
        </div>
        <p>
          {kind === "diary"
            ? "今日の日付のページの最後に、時刻を付けて足します。"
            : text.trim()
              ? `「${titleOf(sharedPage(text).title)}」という新しいページを作ります。`
              : "1行目をタイトルにして、新しいページを作ります。"}
        </p>
        {failed && <p role="alert">端末に保存できませんでした。メモは入力欄に残っています。</p>}
      </form>
      {entries.length > 0 && (
        <ul aria-label="書いたメモ">
          {entries.map((entry) => (
            <li key={entry.id}>
              <span>
                {entry.kind === "share" ? entry.text : `${entry.time} ${entry.text}`}
              </span>
              <small>
                {entry.state === "sent" ? (
                  <Link
                    href={
                      entry.title ? pagePath(entry.project, entry.title) : projectPath(entry.project)
                    }
                  >
                    {[entry.project, entry.title].filter(Boolean).join(" / ")}
                  </Link>
                ) : entry.state === "refused" ? (
                  <>
                    保存できませんでした({entry.error})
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
