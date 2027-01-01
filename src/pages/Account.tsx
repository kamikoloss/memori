import { useEffect, useState } from "react";
import { api } from "../api";
import { addPasskey, authErrorMessage } from "../auth";
import type { User } from "../types";

export function Account({ user }: { user: User }) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    document.title = "アカウント - memori";
  }, []);

  const add = async () => {
    setMessage("");
    try {
      await addPasskey();
      setMessage("パスキーを追加しました。");
    } catch (e) {
      setMessage(authErrorMessage(e));
    }
  };
  const logout = async () => {
    try {
      await api.logout();
    } catch {
      setMessage("ログアウトできませんでした。");
      return;
    }
    // 手元に残った候補などをまとめて消すため、読み込み直す
    location.assign("/");
  };

  return (
    <main className="account">
      <h1>{user.name}</h1>
      <p>
        パスキーを失うとログインできなくなります。ほかの端末やパスワード管理アプリにも追加しておくと安心です。
      </p>
      <p>
        <button type="button" onClick={add}>
          パスキーを追加
        </button>
      </p>
      <p role="status">{message}</p>
      <p>
        <button type="button" onClick={logout}>
          ログアウト
        </button>
      </p>
    </main>
  );
}
