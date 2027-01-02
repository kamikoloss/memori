/**
 * 画像を画面いっぱいに重ねて見せる。
 * ホーム画面に追加したアプリで、端末の「戻る」を押すとアプリごと終わらずに画像だけが閉じるよう、
 * 開いている間は履歴を1つ増やす
 */
let dialog: HTMLDialogElement | undefined;
/** 開いたときのページの URL。増やした履歴が残っている間だけ入る */
let base: string | undefined;

function show(src: string) {
  const el = document.createElement("dialog");
  el.className = "viewer";
  el.setAttribute("aria-label", "画像");
  const img = document.createElement("img");
  img.src = src;
  img.alt = src;
  img.referrerPolicy = "no-referrer";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "閉じる");
  el.append(img, close);
  // どこを押しても閉じる
  el.addEventListener("click", () => el.close());
  // Esc や、ダイアログを直接閉じる Android の「戻る」でも、ここに来る
  el.addEventListener("close", () => {
    el.remove();
    if (dialog !== el) return;
    dialog = undefined;
    if (base !== undefined) history.back();
  });
  document.body.append(el);
  dialog = el;
  base = location.href;
  el.showModal();
}

export function openImage(src: string) {
  // 閉じた直後は、履歴が戻り終わるのを待つ
  if (base !== undefined) return;
  show(src);
  history.pushState({ image: src }, "");
}

/** 履歴には触らずに閉じる。増やした履歴が残っていたら、開いたときの URL を返す */
export function dismissImage(): string | undefined {
  const from = base;
  base = undefined;
  const el = dialog;
  dialog = undefined;
  el?.close();
  return from;
}

/** 「進む」で、閉じた画像の履歴に来たら、もう一度見せる */
export function restoreImage(): boolean {
  const src: unknown = history.state?.image;
  if (typeof src !== "string") return false;
  show(src);
  return true;
}
