/** ブラウザと Worker の間でやりとりするデータ */

export interface PageCard {
  id: string;
  title: string;
  excerpt: string;
  updatedAt: number;
}

export interface Page {
  id: string;
  title: string;
  text: string;
  /** 保存のたびに 1 増える。0 は未保存 */
  version: number;
  updatedAt: number;
}

export interface Related {
  /** このページがリンクしている、またはこのページにリンクしているページ */
  direct: PageCard[];
  /** 同じリンク先を持つページ(2 hop リンク) */
  hops: { title: string; pages: PageCard[] }[];
}

export interface PageResponse {
  page: Page | null;
  related: Related;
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
}

export type SaveResponse =
  /** related は、リンクかタイトルが変わったときだけ入る */
  | { ok: true; version: number; updatedAt: number; related?: Related }
  /** 別の場所で更新された。page が null なら削除された */
  | { ok: false; reason: "conflict"; page: Page | null }
  /** 同じタイトルの別ページがある */
  | { ok: false; reason: "duplicate" };

export interface User {
  id: string;
  name: string;
}
