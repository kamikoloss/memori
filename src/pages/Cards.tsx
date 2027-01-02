import { useState } from "react";
import { Link } from "../Link";
import { projectKey } from "../project";
import { pagePath } from "../router";
import { titleKey } from "../syntax";
import type { OtherCard, PageCard } from "../types";
import { isVideoThumbnail } from "../video";

interface Props {
  project: string;
  /** 別のプロジェクトのページには、プロジェクト名も出す */
  pages: (PageCard | OtherCard)[];
  /** プロジェクト名と同じ名前のページを大きく出す */
  featured?: boolean;
}

export function Cards({ project, pages, featured }: Props) {
  return (
    <ul className="cards">
      {pages.map((p) => (
        <li
          key={p.id}
          className={featured && titleKey(p.title) === projectKey(project) ? "featured" : undefined}
        >
          <Link href={pagePath("project" in p ? p.project : project, p.title)} className="card">
            {"project" in p && <small>{p.project}</small>}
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
