import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { ApiError, api } from "./api";
import type { User } from "./types";

export async function register(name: string): Promise<User> {
  const optionsJSON = await api.registerOptions(name);
  return api.registerVerify(await startRegistration({ optionsJSON }));
}

export async function addPasskey(): Promise<void> {
  const optionsJSON = await api.addPasskeyOptions();
  await api.registerVerify(await startRegistration({ optionsJSON }));
}

export async function login(): Promise<User> {
  const optionsJSON = await api.loginOptions();
  return api.loginVerify(await startAuthentication({ optionsJSON }));
}

/** 画面に出すエラー文。ブラウザが返す英語のエラーを言い換える */
export function authErrorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (!window.PublicKeyCredential) return "このブラウザはパスキーに対応していません。";
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError" || name === "AbortError") {
    return "キャンセルされたか、時間切れになりました。";
  }
  if (name === "InvalidStateError") return "この端末のパスキーは既に登録されています。";
  return "うまくいきませんでした。通信状態を確認して、もう一度試してください。";
}
