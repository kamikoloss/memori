import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { PlusIcon } from "../PlusIcon";
import type { UserInfo, UserList as Users } from "../types";

const messageOf = (e: unknown, fallback: string) =>
  e instanceof ApiError && e.status < 500 ? e.message : fallback;

/** 使える人を足したり外したりする。管理者だけが開ける */
export function UserList() {
  const [list, setList] = useState<Users | null>(null);
  const [failed, setFailed] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setFailed("");
    try {
      setList(await api.listUsers());
    } catch (e) {
      setFailed(messageOf(e, "読み込めませんでした"));
    }
  }, []);

  useEffect(() => {
    document.title = "ユーザーの管理 - memori";
    void load();
  }, [load]);

  const change = async (action: () => Promise<Users>) => {
    setBusy(true);
    setError("");
    try {
      setList(await action());
      return true;
    } catch (e) {
      setError(messageOf(e, "変更できませんでした"));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await change(() => api.addUser(email))) setEmail("");
  };
  const remove = ({ id, email }: UserInfo) => {
    const question = `${email} を外しますか? すぐに使えなくなります。プロジェクトは残り、戻すとまた使えます。`;
    if (confirm(question)) void change(() => api.removeUser(id));
  };
  const toggleRole = ({ id, email, role }: UserInfo) => {
    const next = role === "admin" ? "member" : "admin";
    if (next === "admin" && !confirm(`${email} を管理者にしますか? ほかの人を足したり外したりできるようになります。`)) return;
    void change(() => api.setRole(id, next));
  };

  if (!list) {
    return (
      <main aria-busy={!failed}>
        {failed && (
          <p className="empty">
            {failed}。
            <button type="button" onClick={load}>
              もう一度試す
            </button>
          </p>
        )}
      </main>
    );
  }

  const removed = list.users.filter((u) => !u.active);
  const pending = list.access === "error" || list.users.some((u) => u.synced === false);
  const row = (user: UserInfo, buttons: React.ReactNode) => (
    <li key={user.id}>
      <span>
        {user.email}
        <small>
          {[
            user.me && "自分",
            user.role === "admin" && "管理者",
            user.synced === false && "Cloudflare に未反映",
          ]
            .filter(Boolean)
            .join("、")}
        </small>
      </span>
      {buttons && <div>{buttons}</div>}
    </li>
  );

  return (
    <main className="users">
      <h1>ユーザーの管理</h1>
      <ul aria-label="使える人">
        {list.users
          .filter((u) => u.active)
          .map((user) =>
            row(
              user,
              !user.me && (
                <>
                  <button type="button" disabled={busy} onClick={() => toggleRole(user)}>
                    {user.role === "admin" ? "管理者をやめる" : "管理者にする"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => remove(user)}>
                    外す
                  </button>
                </>
              ),
            ),
          )}
      </ul>
      <form className="form" onSubmit={add}>
        <label htmlFor="user-email">使える人を追加</label>
        <div className="add-box">
          <input
            id="user-email"
            type="email"
            required
            placeholder="メールアドレス"
            autoComplete="off"
            aria-describedby="user-note"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button type="submit" className="button" aria-label="追加する" title="使える人を追加する" disabled={busy}>
            <PlusIcon />
          </button>
        </div>
        <p id="user-note">
          このメールアドレスでログインできるようになります。案内のメールは送られません。ほかの人のプロジェクトは見えません。
        </p>
        {error && <p role="alert">{error}</p>}
      </form>
      {list.access === "unset" && (
        <section aria-label="Cloudflare との連携">
          <p>
            Cloudflare の API トークンが未登録です。ここで追加した人は、登録して反映するまでログインできません。外した人は、今すぐ使えなくなります。
          </p>
        </section>
      )}
      {pending && (
        <section aria-label="Cloudflare との連携">
          <p>
            {list.access === "error"
              ? "Cloudflare とやりとりできませんでした。追加した人がまだログインできないことがあります。外した人は、もう使えません。"
              : "Cloudflare に反映できていない人がいます。"}
          </p>
          <button type="button" disabled={busy} onClick={() => void change(api.syncUsers)}>
            もう一度反映する
          </button>
        </section>
      )}
      {list.unknown.length > 0 && (
        <section aria-label="Cloudflare だけにいる人">
          <p>
            Cloudflare では許可されていますが、ここに無いので memori は使えません: {list.unknown.join("、")}
          </p>
        </section>
      )}
      {removed.length > 0 && (
        <section>
          <h2>外した人</h2>
          <ul aria-label="外した人">
            {removed.map((user) =>
              row(
                user,
                <button type="button" disabled={busy} onClick={() => void change(() => api.addUser(user.email))}>
                  戻す
                </button>,
              ),
            )}
          </ul>
        </section>
      )}
    </main>
  );
}
