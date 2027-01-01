import { type FormEvent, useState } from "react";
import { authErrorMessage, login, register } from "../auth";
import type { User } from "../types";

export function SignIn({ onSignIn }: { onSignIn: (user: User) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (action: () => Promise<User>) => {
    setBusy(true);
    setError("");
    try {
      onSignIn(await action());
    } catch (e) {
      setError(authErrorMessage(e));
      setBusy(false);
    }
  };
  const onRegister = (e: FormEvent) => {
    e.preventDefault();
    void run(() => register(name));
  };

  return (
    <main className="sign-in">
      <h1>[memori]</h1>
      <p>リンクでつながるノート。書いたページは自分だけが見られます。</p>
      <form onSubmit={onRegister}>
        <label htmlFor="name">はじめて使う</label>
        <div className="row">
          <input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="名前"
            maxLength={30}
            autoComplete="username"
            required
          />
          <button type="submit" className="primary" disabled={busy}>
            登録する
          </button>
        </div>
        <p className="hint">
          パスワードは使いません。指紋や顔、端末のロック解除でログインします(パスキー)。
        </p>
      </form>
      <div>
        <p className="label">登録したことがある</p>
        <button type="button" disabled={busy} onClick={() => run(login)}>
          ログインする
        </button>
      </div>
      <p role="alert" className="error">
        {error}
      </p>
    </main>
  );
}
