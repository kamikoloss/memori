import { Link } from "../Link";
import { pagePath } from "../router";
import type { PageCard } from "../types";

export function Cards({ project, pages }: { project: string; pages: PageCard[] }) {
  return (
    <ul className="cards">
      {pages.map((p) => (
        <li key={p.id}>
          <Link href={pagePath(project, p.title)} className="card">
            <strong>{p.title}</strong>
            <span>{p.excerpt}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
