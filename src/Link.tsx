import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { navigate } from "./router";

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

/** アプリ内のリンク。Ctrl クリックなどはブラウザに任せる */
export function Link({ href, ...props }: Props) {
  const onClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void navigate(href);
  };
  return <a href={href} onClick={onClick} {...props} />;
}
