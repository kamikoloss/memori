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
          <Card project={project} page={p} />
        </li>
      ))}
    </ul>
  );
}

/** 画像や動画があれば全面に敷いてタイトルを重ね、なければ抜粋を出す。消された画像なども抜粋にする */
function Card({ project, page }: { project: string; page: PageCard | OtherCard }) {
  const [broken, setBroken] = useState<string | null>(null);
  const image = page.image === broken ? null : page.image;
  const other = "project" in page ? page.project : null;
  return (
    <Link href={pagePath(other ?? project, page.title)} className={image ? "card cover" : "card"}>
      <div className="card-title">
        {other !== null && <small>{other}</small>}
        <strong>{page.title}</strong>
      </div>
      {image ? (
        <span className={isVideoThumbnail(image) ? "video" : undefined}>
          <img
            src={image}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setBroken(image)}
          />
        </span>
      ) : (
        <span>{page.excerpt}</span>
      )}
    </Link>
  );
}
