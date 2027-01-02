import { createHash } from "node:crypto";
import type { R2Bucket } from "void/cloudflare";
import { imageTypeOf, parseImagePath } from "../src/image.ts";
import { projectKey } from "../src/project.ts";
import { publicPageKey, publicPath, type PublishMode, publicUrl } from "../src/public.ts";
import { titleKey } from "../src/syntax.ts";
import type { PagePublish, ProjectPublish } from "../src/types.ts";
import { isVideoThumbnail } from "../src/video.ts";
import { cleanImage } from "./cleanImage.ts";
import {
  CSS_KEY,
  PUBLIC_CSS,
  type PublicCard,
  type Resolver,
  renderIndex,
  renderPage,
} from "./publicHtml.ts";

/**
 * 公開するページを HTML にして、誰でも読めるバケットに置く。
 * 公開するページのことだけを読み込み、そこから作るので、公開していないページの中身は混ざらない
 */

/** HTML の作り方を変えたら増やす。すべてのページが作り直される */
const PAGE_VERSION = 1;
/** 画像の付帯情報の取り除き方を変えたら増やす */
const IMAGE_VERSION = "1";
/** 形が壊れていて公開できない画像の印。バケットには置かない */
const BROKEN = `broken${IMAGE_VERSION}`;

// 1回の量。無料枠の CPU 時間(10ms)に収める。残りは、次の回に続きをする
const MAX_PAGES = 8;
const MAX_CHARS = 60_000;
const MAX_INDEXES = 2;
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
/** 関連ページの欄ごとに出す数 */
const MAX_CARDS = 50;

/** 書き出しが途中で止まったとみなすまでの時間 */
const LOCK_MS = 5 * 60 * 1000;
const TRIES = 8;

const PAGE_CACHE = "public, max-age=300";
/** 消した画像が残り続けないよう、長くしない */
const ASSET_CACHE = "public, max-age=3600";

/** 公開するページの条件。外した人のページは出さない */
const IS_PUBLIC = `(pr.publish = 'public' OR (pr.publish = 'selected' AND p.selected = 1))
  AND EXISTS (SELECT 1 FROM users u WHERE u.id = pr.user_id AND u.active = 1)`;
const PUBLIC_PAGES = `pages p JOIN projects pr ON pr.id = p.project_id WHERE ${IS_PUBLIC}`;

interface Buckets {
  DB: D1Database;
  FILES: R2Bucket;
  PUBLIC: R2Bucket;
}

interface ProjectRow {
  id: string;
  name: string;
  nameKey: string;
  userId: string;
}
interface PageRow {
  id: string;
  projectId: string;
  title: string;
  titleKey: string;
  excerpt: string;
  image: string | null;
  version: number;
  size: number;
}
/** project が空なら、同じプロジェクトへのリンク */
interface Link {
  pageId: string;
  project: string;
  key: string;
  title: string;
}
interface Published {
  hash: string;
  /** ページが使っている画像の、memori-files でのキー */
  files: string[];
}

interface Site {
  page: PageRow;
  project: ProjectRow;
  key: string;
  card: PublicCard;
  cardHash: string;
}

const hashOf = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 16);
const assetKey = (file: string) => `assets/${file.slice(file.indexOf("/") + 1)}`;
const isAsset = (key: string) => key.startsWith("assets/");

/** 公開しているページと、そのつながり。公開していないページのことは何も持たない */
class Snapshot {
  readonly projects: Map<string, ProjectRow>;
  private readonly projectsByKey: Map<string, ProjectRow>;
  /** 一覧に出す順 */
  readonly sites: Site[] = [];
  private readonly byId = new Map<string, Site>();
  private readonly byTitle = new Map<string, Site>();
  readonly byProject = new Map<string, Site[]>();
  private readonly outgoing = new Map<string, Link[]>();
  private readonly incoming = new Map<string, Site[]>();
  private readonly groupHashes = new Map<string, string>();

  constructor(
    projects: ProjectRow[],
    pages: PageRow[],
    links: Link[],
    private readonly available: (file: string) => boolean,
  ) {
    this.projects = new Map(projects.map((p) => [p.id, p]));
    this.projectsByKey = new Map(projects.map((p) => [p.nameKey, p]));
    for (const page of pages) {
      const project = this.projects.get(page.projectId)!;
      const key = publicPageKey(project.name, page.title, page.id);
      const card: PublicCard = {
        href: publicPath(key),
        title: page.title,
        excerpt: page.excerpt,
        image: page.image && this.imageUrl(page.image, project),
      };
      const site = { page, project, key, card, cardHash: hashOf(card) };
      this.sites.push(site);
      this.byId.set(page.id, site);
      this.byTitle.set(`${project.id}/${page.titleKey}`, site);
      const list = this.byProject.get(project.id);
      if (list) list.push(site);
      else this.byProject.set(project.id, [site]);
    }
    for (const link of links) {
      const from = this.byId.get(link.pageId);
      if (!from) continue;
      // [/自分のプロジェクト/ページ名] は、ふつうのリンクと同じに扱う
      const own = !link.project || link.project === from.project.nameKey;
      const row = own ? { ...link, project: "" } : link;
      const list = this.outgoing.get(link.pageId);
      if (list) list.push(row);
      else this.outgoing.set(link.pageId, [row]);
      const target = own ? from.project : this.projectFor(from.project, link.project);
      if (!target) continue;
      const to = `${target.id}/${link.key}`;
      const sources = this.incoming.get(to);
      if (!sources) this.incoming.set(to, [from]);
      else if (!sources.includes(from)) sources.push(from);
    }
    // 編集のたびに順番が変わると、つながるページをすべて作り直すことになるので、名前で並べる
    for (const list of this.incoming.values()) {
      list.sort((a, b) => (a.page.titleKey < b.page.titleKey ? -1 : a.page.titleKey > b.page.titleKey ? 1 : 0));
    }
  }

  /** 名前で指したプロジェクト。ほかの人のものは、無いものとして扱う */
  private projectFor(from: ProjectRow, name: string): ProjectRow | null {
    const target = this.projectsByKey.get(name);
    return target?.userId === from.userId ? target : null;
  }

  /** 本文にある画像のうち、置いてよいものの memori-files でのキー。持ち主が違えば、本人にも見えていない */
  fileOf(src: string, project: ProjectRow): string | null {
    const image = parseImagePath(src);
    if (!image || this.projects.get(image.projectId)?.userId !== project.userId) return null;
    return `${image.projectId}/${image.file}`;
  }

  private imageUrl(src: string, project: ProjectRow): string | null {
    if (isVideoThumbnail(src) || /^https?:\/\//.test(src)) return src;
    const file = this.fileOf(src, project);
    return file && this.available(file) ? publicPath(assetKey(file)) : null;
  }

  private target(link: Link, from: Site): Site | null {
    const project = link.project ? this.projectFor(from.project, link.project) : from.project;
    return (project && this.byTitle.get(`${project.id}/${link.key}`)) ?? null;
  }

  private sourcesOf(project: ProjectRow, key: string): Site[] {
    return this.incoming.get(`${project.id}/${key}`) ?? [];
  }

  private groupHash(project: ProjectRow, key: string): string {
    const id = `${project.id}/${key}`;
    let hash = this.groupHashes.get(id);
    if (hash === undefined) {
      hash = hashOf(this.sourcesOf(project, key).map((site) => site.cardHash));
      this.groupHashes.set(id, hash);
    }
    return hash;
  }

  /** 前半は本文から、後半はつながるページから決まる。files は、本文の中の画像 */
  hash(site: Site, files: string[]): string {
    const { page, project } = site;
    const around = (this.outgoing.get(page.id) ?? []).map((link) => [
      link.project,
      link.key,
      this.target(link, site)?.cardHash ?? null,
      // プロジェクトの一覧へのリンク
      link.project && !link.key ? this.hasIndex(site, link.project) : null,
      link.project ? null : this.groupHash(project, link.key),
    ]);
    const missing = files.filter((file) => !this.available(file));
    const own = hashOf([PAGE_VERSION, project.name, page.title, page.version, missing]);
    return `${own}.${hashOf([around, this.groupHash(project, page.titleKey)])}`;
  }

  private hasIndex(from: Site, name: string): boolean {
    const project = this.projectFor(from.project, name);
    return project !== null && this.byProject.has(project.id);
  }

  render(site: Site, text: string): { html: string; files: string[] } {
    const { page, project } = site;
    const files = new Set<string>();
    const resolver: Resolver = {
      link: (node) => {
        const name = node.type === "link" ? "" : projectKey(node.project);
        if (node.title === null) {
          return this.hasIndex(site, name) ? publicPath(this.projectsByKey.get(name)!.name) : null;
        }
        const link = { pageId: page.id, project: name, key: titleKey(node.title), title: node.title };
        return this.target(link, site)?.card.href ?? null;
      },
      image: (src) => {
        const file = this.fileOf(src, project);
        if (file) files.add(file);
        return this.imageUrl(src, project);
      },
    };

    const direct = new Map<string, Site>();
    const others = new Map<string, Site>();
    const add = (other: Site | null) => {
      if (other && other !== site) (other.project === project ? direct : others).set(other.page.id, other);
    };
    const links = this.outgoing.get(page.id) ?? [];
    for (const link of links) add(this.target(link, site));
    for (const source of this.sourcesOf(project, page.titleKey)) add(source);
    const cards = (sites: Iterable<Site>) => [...sites].slice(0, MAX_CARDS);
    const hops = links
      .filter((link) => !link.project && link.key !== page.titleKey)
      .map(({ key, title }) => ({
        title,
        pages: cards(
          this.sourcesOf(project, key).filter(
            (s) => s !== site && s.project === project && s.page.titleKey !== key,
          ),
        ).map((s) => s.card),
      }))
      .filter(({ pages }) => pages.length);

    const html = renderPage(
      {
        project: project.name,
        projectHref: publicPath(project.name),
        text,
        excerpt: page.excerpt,
        direct: cards(direct.values()).map((s) => s.card),
        others: cards(others.values()).map((s) => ({ ...s.card, project: s.project.name })),
        hops,
      },
      resolver,
    );
    return { html, files: [...files] };
  }
}

async function load(db: D1Database) {
  const [projects, pages, links, projectLinks, published] = await db.batch<any>([
    db.prepare("SELECT id, name, name_key AS nameKey, user_id AS userId FROM projects"),
    db.prepare(
      `SELECT p.id, p.project_id AS projectId, p.title, p.title_key AS titleKey, p.excerpt, p.image,
         p.version, length(p.text) AS size
       FROM ${PUBLIC_PAGES} ORDER BY p.updated_at DESC, p.id DESC`,
    ),
    db.prepare(
      `SELECT page_id AS pageId, '' AS project, target_key AS key, target_title AS title FROM links
       WHERE page_id IN (SELECT p.id FROM ${PUBLIC_PAGES})`,
    ),
    db.prepare(
      `SELECT page_id AS pageId, project_key AS project, target_key AS key, target_title AS title
       FROM project_links WHERE page_id IN (SELECT p.id FROM ${PUBLIC_PAGES})`,
    ),
    db.prepare("SELECT key, hash, files FROM published"),
  ]);
  return {
    projects: projects!.results as ProjectRow[],
    pages: pages!.results as PageRow[],
    links: [...links!.results, ...projectLinks!.results] as Link[],
    rows: new Map<string, Published>(
      published!.results.map((r) => [r.key, { hash: r.hash, files: JSON.parse(r.files) }]),
    ),
  };
}

async function listKeys(bucket: R2Bucket): Promise<Set<string>> {
  const keys = new Set<string>();
  let cursor: string | undefined;
  do {
    const res = await bucket.list({ cursor });
    for (const { key } of res.objects) keys.add(key);
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);
  return keys;
}

/** 1回分だけ書き出す。残りがあれば true を返す */
async function step({ DB, FILES, PUBLIC }: Buckets): Promise<boolean> {
  const { projects, pages, links, rows } = await load(DB);
  if (!pages.length && !rows.size) return false;

  const write = async (entries: [key: string, row: Published][]) => {
    if (!entries.length) return;
    const list = entries.map(([key, { hash, files }]) => ({ key, hash, files: JSON.stringify(files) }));
    await DB.prepare(
      `INSERT INTO published (key, hash, files)
       SELECT value ->> 'key', value ->> 'hash', value ->> 'files' FROM json_each(?1) WHERE true
       ON CONFLICT (key) DO UPDATE SET hash = excluded.hash, files = excluded.files`,
    )
      .bind(JSON.stringify(list))
      .run();
    for (const [key, row] of entries) rows.set(key, row);
  };
  const remove = async (keys: string[]) => {
    for (let i = 0; i < keys.length; i += 1000) {
      const some = keys.slice(i, i + 1000);
      await PUBLIC.delete(some);
      await DB.prepare("DELETE FROM published WHERE key IN (SELECT value FROM json_each(?1))")
        .bind(JSON.stringify(some))
        .run();
      for (const key of some) rows.delete(key);
    }
  };
  /** 先に行を作ってから置く。途中で止まっても、何を置いたかが分かる */
  const put = async (items: { key: string; hash: string; body: string; type: string; cache: string }[]) => {
    await write(items.map(({ key }) => [key, { hash: "", files: rows.get(key)?.files ?? [] }]));
    await Promise.all(
      items.map(({ key, body, type, cache }) =>
        PUBLIC.put(key, body, {
          httpMetadata: { contentType: `${type}; charset=utf-8`, cacheControl: cache },
        }),
      ),
    );
    await write(items.map(({ key, hash }) => [key, { hash, files: rows.get(key)!.files }]));
  };

  const sources = await listKeys(FILES);
  const available = (file: string) => sources.has(file) && rows.get(assetKey(file))?.hash !== BROKEN;
  const snapshot = new Snapshot(projects, pages, links, available);

  // 公開をやめたもの、消したもの、名前が変わったものを、何よりも先に消す
  const wanted = new Set(snapshot.sites.map((site) => site.key));
  for (const id of snapshot.byProject.keys()) wanted.add(snapshot.projects.get(id)!.name);
  if (pages.length) wanted.add(CSS_KEY);
  const isImage = (key: string) => isAsset(key) && key !== CSS_KEY;
  const gone = (file: string) => !sources.has(file);
  const removeUnused = async () => {
    const used = new Set<string>();
    for (const [key, { files }] of rows) {
      if (isAsset(key)) continue;
      for (const file of files) if (!gone(file)) used.add(assetKey(file));
    }
    await remove([...rows.keys()].filter((key) => isImage(key) && !used.has(key)));
  };
  await remove([...rows.keys()].filter((key) => !isImage(key) && !wanted.has(key)));
  await removeUnused();
  if (!pages.length) return false;

  const cssHash = hashOf(PUBLIC_CSS);
  if (rows.get(CSS_KEY)?.hash !== cssHash) {
    await put([{ key: CSS_KEY, hash: cssHash, body: PUBLIC_CSS, type: "text/css", cache: ASSET_CACHE }]);
  }

  // 本文が変わったものを、つながるページだけが変わったものより先にする
  const urgent: Site[] = [];
  const later: Site[] = [];
  for (const site of snapshot.sites) {
    const row = rows.get(site.key);
    const hash = snapshot.hash(site, row?.files ?? []);
    if (row?.hash === hash) continue;
    (row?.hash.split(".")[0] === hash.split(".")[0] ? later : urgent).push(site);
  }
  const stale = [...urgent, ...later];
  const batch: Site[] = [];
  let chars = 0;
  for (const site of stale) {
    chars += site.page.size;
    if (batch.length && (batch.length >= MAX_PAGES || chars > MAX_CHARS)) break;
    batch.push(site);
  }
  let more = stale.length > batch.length;

  if (batch.length) {
    // 読み込んだあとに公開をやめたものや、変わったものは、次の回に回す
    const { results } = await DB.prepare(
      `SELECT p.id, p.version, p.text FROM ${PUBLIC_PAGES} AND p.id IN (SELECT value FROM json_each(?1))`,
    )
      .bind(JSON.stringify(batch.map((site) => site.page.id)))
      .all<{ id: string; version: number; text: string }>();
    const texts = new Map(results.map((r) => [r.id, r]));
    const rendered = batch.flatMap((site) => {
      const row = texts.get(site.page.id);
      if (row?.version !== site.page.version) {
        more = true;
        return [];
      }
      return [{ site, ...snapshot.render(site, row.text) }];
    });
    await write(rendered.map(({ site, files }) => [site.key, { hash: "", files }]));

    let images = 0;
    let bytes = 0;
    for (const file of new Set(rendered.flatMap((r) => r.files))) {
      const key = assetKey(file);
      if (gone(file) || [IMAGE_VERSION, BROKEN].includes(rows.get(key)?.hash ?? "")) continue;
      if (images >= MAX_IMAGES || bytes > MAX_IMAGE_BYTES) break;
      images++;
      bytes += await copyImage(FILES, file, async (type, body) => {
        await write([[key, { hash: "", files: [] }]]);
        if (body) {
          await PUBLIC.put(key, body, { httpMetadata: { contentType: type, cacheControl: ASSET_CACHE } });
        }
        await write([[key, { hash: body ? IMAGE_VERSION : BROKEN, files: [] }]]);
      });
    }
    // 画像がそろっていないページは、次の回に置く
    const ready = rendered.filter(({ files }) =>
      files.every((file) => gone(file) || rows.get(assetKey(file))?.hash === IMAGE_VERSION),
    );
    if (ready.length < rendered.length) more = true;
    await put(
      ready.map(({ site, html, files }) => ({
        key: site.key,
        hash: snapshot.hash(site, files),
        body: html,
        type: "text/html",
        cache: PAGE_CACHE,
      })),
    );
    await removeUnused();
  }

  const indexes = [...snapshot.byProject].flatMap(([id, sites]) => {
    const { name, nameKey } = snapshot.projects.get(id)!;
    const hash = hashOf([PAGE_VERSION, name, sites.map((site) => site.cardHash)]);
    if (rows.get(name)?.hash === hash) return [];
    const featured = sites.filter((site) => site.page.titleKey === nameKey).map((site) => site.card);
    const rest = sites.filter((site) => site.page.titleKey !== nameKey).map((site) => site.card);
    return [{ key: name, hash, name, featured, rest }];
  });
  if (indexes.length > MAX_INDEXES) more = true;
  await put(
    indexes.slice(0, MAX_INDEXES).map(({ key, hash, name, featured, rest }) => ({
      key,
      hash,
      body: renderIndex(name, publicPath(name), featured, rest),
      type: "text/html",
      cache: PAGE_CACHE,
    })),
  );
  return more;
}

/** 大きさを返す。取り除けない画像なら、save に null を渡す */
async function copyImage(
  files: R2Bucket,
  file: string,
  save: (type: string, body: Uint8Array | null) => Promise<void>,
): Promise<number> {
  const type = imageTypeOf(file.slice(file.indexOf("/") + 1));
  const object = type && (await files.get(file));
  if (!type || !object) return 0;
  const body = cleanImage(type, new Uint8Array(await object.arrayBuffer()));
  await save(type, body);
  return object.size;
}

/** busy は、ほかの書き出しが動いていた */
export type PublishResult = "done" | "more" | "busy";

/** 変わったところを書き出す。同時には1つしか動かさない。古い内容を読んだ方が、後から上書きするのを防ぐ */
export async function publish(
  env: Buckets,
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, 1000)),
): Promise<PublishResult> {
  const token = crypto.randomUUID();
  for (let i = 0; ; i++) {
    const now = Date.now();
    const { meta } = await env.DB.prepare(
      "UPDATE publish_lock SET token = ?1, until = ?2 WHERE until < ?3",
    )
      .bind(token, now + LOCK_MS, now)
      .run();
    if (meta.changes) break;
    if (i === TRIES) return "busy";
    await wait();
  }
  try {
    return (await step(env)) ? "more" : "done";
  } finally {
    await env.DB.prepare("UPDATE publish_lock SET until = 0 WHERE token = ?1").bind(token).run();
  }
}

/** 失敗しても、次の回でやり直す */
export const publishSafely = (env: Buckets): Promise<PublishResult> =>
  publish(env).catch((e) => {
    console.error(e);
    return "busy" as const;
  });

export async function getProjectPublish(db: D1Database, projectId: string): Promise<ProjectPublish> {
  const [project, count] = await db.batch<any>([
    db.prepare(
      `SELECT publish AS mode, name,
         EXISTS (SELECT 1 FROM published WHERE key = projects.name AND hash <> '') AS live
       FROM projects WHERE id = ?1`,
    ).bind(projectId),
    db.prepare(`SELECT count(*) AS pages FROM ${PUBLIC_PAGES} AND pr.id = ?1`).bind(projectId),
  ]);
  const { mode, name, live } = project!.results[0] as { mode: PublishMode; name: string; live: number };
  const { pages } = count!.results[0] as { pages: number };
  return { mode, pages, url: pages ? publicUrl(name) : null, live: live === 1 };
}

export const setProjectPublish = (db: D1Database, projectId: string, mode: PublishMode) =>
  db.prepare("UPDATE projects SET publish = ?1 WHERE id = ?2").bind(mode, projectId).run();

/** ページがなければ null */
export async function getPagePublish(
  db: D1Database,
  projectId: string,
  id: string,
): Promise<PagePublish | null> {
  const row = await db
    .prepare(
      `SELECT p.id, p.title, p.selected, pr.name, pr.publish AS mode, (${IS_PUBLIC}) AS public
       FROM pages p JOIN projects pr ON pr.id = p.project_id WHERE p.id = ?1 AND pr.id = ?2`,
    )
    .bind(id, projectId)
    .first<{ id: string; title: string; selected: number; name: string; mode: PublishMode; public: number }>();
  if (!row) return null;
  const key = publicPageKey(row.name, row.title, row.id);
  const live = await db.prepare("SELECT 1 FROM published WHERE key = ?1 AND hash <> ''").bind(key).first();
  return {
    mode: row.mode,
    selected: row.selected === 1,
    url: row.public ? publicUrl(key) : null,
    live: live !== null,
  };
}

/** selected のプロジェクトで公開するページに入れるか外す。本文は変わらないので、更新した時刻は変えない */
export const setPageSelected = (db: D1Database, projectId: string, id: string, selected: boolean) =>
  db
    .prepare("UPDATE pages SET selected = ?1 WHERE id = ?2 AND project_id = ?3")
    .bind(selected ? 1 : 0, id, projectId)
    .run();
