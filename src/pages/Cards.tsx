import { useState } from "react";
import { Link } from "../Link";
import { pagePath } from "../router";
import type { PageCard } from "../types";
import { isVideoThumbnail } from "../video";

export function Cards({ project, pages }: { project: string; pages: PageCard[] }) {
  return (
    <ul className="cards">
      {pages.map((p) => (
        <li key={p.id}>
          <Link href={pagePath(project, p.title)} className="card">
            <strong>{p.title}</strong>
            <Preview page={p} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** 画像や動画があれば画像を、なければ抜粋を出す。消された画像なども抜粋にする */
function Preview({ page: { image, excerpt } }: { page: PageCard }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!image || image === broken) return <span>{excerpt}</span>;
  const img = (
    <img
      src={image}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setBroken(image)}
    />
  );
  return isVideoThumbnail(image) ? <span className="video">{img}</span> : img;
}
