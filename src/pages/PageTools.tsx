import { type MouseEvent, type ReactNode, type Ref, useEffect, useRef, useState } from "react";

const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

/** 押しても、本文のフォーカスと選択範囲を失わないようにする。スマホのキーボードも閉じない */
const keepFocus = (e: MouseEvent) => e.preventDefault();

interface Props {
  /** エディターが [ ] ボタンを置く場所 */
  linkSlot: Ref<HTMLSpanElement>;
  disabled: boolean;
  canRemove: boolean;
  onImage: () => void;
  onTable: () => void;
  onRemove: () => void;
  /** 保存の状態やエラー。ボタンの横に出す */
  children: ReactNode;
}

/** ページの画面で、いつも右下に出しておくボタン。キーボードが出ている間は、そのすぐ上に動く */
export function PageTools({
  linkSlot,
  disabled,
  canRemove,
  onImage,
  onTable,
  onRemove,
  children,
}: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const shown = open && canRemove;

  useEffect(() => {
    // iOS のキーボードは画面に重なるだけなので、見えている範囲の下端に合わせる
    const v = window.visualViewport;
    if (!v) return;
    const place = () => {
      bar.current!.style.top = `${v.offsetTop + v.height}px`;
    };
    place();
    v.addEventListener("resize", place);
    v.addEventListener("scroll", place);
    return () => {
      v.removeEventListener("resize", place);
      v.removeEventListener("scroll", place);
    };
  }, []);

  useEffect(() => {
    if (!shown) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [shown]);

  return (
    <div ref={bar} className="page-tools">
      <div className="page-note">{children}</div>
      <div className="page-buttons" role="group" aria-label="ページの操作" onMouseDown={keepFocus}>
        <span ref={linkSlot} />
        <button type="button" aria-label="画像を追加" title="画像を追加" disabled={disabled} onClick={onImage}>
          <Icon>
            <rect x="3" y="4.5" width="18" height="15" rx="2" />
            <circle cx="8.5" cy="9.5" r="1.5" />
            <path d="M3.5 17.5l5-4.5 3.5 3 4-4.5 5 5" />
          </Icon>
        </button>
        <button type="button" aria-label="表を追加" title="表を追加" disabled={disabled} onClick={onTable}>
          <Icon>
            <rect x="3" y="4.5" width="18" height="15" rx="2" />
            <path d="M3 9.5h18M3 14.5h18M12 9.5v10" />
          </Icon>
        </button>
        <div ref={menu} className="page-menu">
          <button
            type="button"
            aria-label="その他の操作"
            title="その他の操作"
            aria-expanded={shown}
            disabled={!canRemove}
            onClick={() => setOpen(!open)}
          >
            <Icon>
              <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth="2.75" />
            </Icon>
          </button>
          {shown && (
            <div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onRemove();
                }}
              >
                ページを削除
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
