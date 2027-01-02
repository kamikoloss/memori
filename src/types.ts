/** ブラウザと Worker の間でやりとりするデータ */

import type { PublishMode } from "./public";

export const MAX_TITLE_LENGTH = 200;
export const MAX_TEXT_LENGTH = 500_000;

export type Role = "admin" | "member";

/** 開いている本人 */
export interface Me {
  role: Role;
}

/** ok は読めた。unset は API トークンが無い。error は Cloudflare とやりとりできなかった */
export type AccessState = "ok" | "unset" | "error";

export interface UserInfo {
  id: string;
  email: string;
  role: Role;
  /** false は外した人 */
  active: boolean;
  /** 開いている本人 */
  me: boolean;
  /** Cloudflare Access の許可と合っているか。分からなければ null */
  synced: boolean | null;
}

export interface UserList {
  access: AccessState;
  users: UserInfo[];
  /** Cloudflare Access だけで許可されているメールアドレス */
  unknown: string[];
}

export interface Project {
  name: string;
}

export interface RenameResponse extends Project {
  /** リンク元の書き換えが残っている。同じ名前をもう一度送ると続きをする */
  more: boolean;
}

interface PublishState {
  /** プロジェクトの公開の範囲 */
  mode: PublishMode;
  /** 公開側の URL。公開していなければ null */
  url: string | null;
  /** もう書き出してあり、url で読める */
  live: boolean;
}

export interface ProjectPublish extends PublishState {
  /** 公開しているページの数 */
  pages: number;
}

export interface PagePublish extends PublishState {
  /** mode が selected のときに公開するページか */
  selected: boolean;
}

/** 公開側への書き出しの残りがあるか。later は、次の15分ごとの回で反映する */
export interface PublishProgress {
  state: "done" | "more" | "later";
}

export interface ImageInfo {
  /** 画像の URL。消すときの指定にも使う */
  path: string;
  size: number;
  uploadedAt: number;
  /** どのページからも使われていないので、自動で消える時刻。使われていれば null */
  deletesAt: number | null;
}

export interface ProjectImages {
  project: string;
  /** 新しい順 */
  images: ImageInfo[];
}

export interface PageCard {
  id: string;
  title: string;
  excerpt: string;
  /** 本文の最初の画像の URL */
  image: string | null;
  updatedAt: number;
}

export interface Page {
  id: string;
  title: string;
  text: string;
  /** 保存のたびに 1 増える。0 は未保存 */
  version: number;
  updatedAt: number;
  /** false なら、タイトル変更に伴うリンク元の書き換えが残っている */
  linksSettled: boolean;
}

export interface Related {
  /** このページがリンクしている、またはこのページにリンクしているページ */
  direct: PageCard[];
  /** 同じリンク先を持つページ(2 hop リンク) */
  hops: { title: string; pages: PageCard[] }[];
}

/** 別のプロジェクトにあるページ */
export interface OtherCard extends PageCard {
  project: string;
}

export interface PageResponse {
  page: Page | null;
  related: Related;
  /** 別のプロジェクトにある、このページがリンクしている、またはこのページにリンクしているページ */
  others: OtherCard[];
}

export interface PageListResponse {
  pages: PageCard[];
  /** 続きがあるときだけ入る */
  next: string | null;
}

export interface SearchResponse {
  pages: PageCard[];
  /** 多すぎて返しきれなかった */
  more: boolean;
  /** まだ索引に入っていないページがある。もう一度探すと続きが入る */
  indexing: boolean;
}

export interface SaveRequest {
  text: string;
  /** 編集の元にした version。新規作成は 0 */
  baseVersion: number;
  /** タイトルを入力している途中。リンク元の書き換えは、false で保存するまで待つ */
  titleEditing?: boolean;
}

export type SaveResponse =
  /**
   * related は、リンクかタイトルが変わったときだけ入る。
   * more は、リンク元の書き換えが残っていて、もう一度同じ内容を送ると続きをすることを示す
   */
  | { ok: true; version: number; updatedAt: number; related?: Related; more?: boolean }
  /** 別の場所で更新された。page が null なら削除された */
  | { ok: false; reason: "conflict"; page: Page | null }
  /** 同じタイトルの別ページがある */
  | { ok: false; reason: "duplicate" };
