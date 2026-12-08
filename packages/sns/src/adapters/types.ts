import type { FetchedEngagement, FetchedPost, Platform, TruncateReason, Window } from "../types.js";

export type SearchQuery = {
  /** 本文の検索語 */
  text?: string;
  /** この URL を含む投稿 */
  url?: string;
  /** このドメインへのリンクを含む投稿 */
  domain?: string;
  lang?: string;
  /** ISO 8601 */
  since: string;
  until?: string;
  limit: number;
};

/** note は使えるが制限があるときの説明（ログイン無しの Bluesky など） */
export type Availability = { ok: true; note?: string } | { ok: false; reason: string };

/** 検索の結果。取れた期間と打ち切った理由も返す（観測していないことと 0 件を分けるため。§9） */
export type SearchResult = { posts: FetchedPost[]; effective: Window; truncated: TruncateReason | null };

/** truncated: 上限に当たって取り切れなかった反応がある */
export type Expansion = { posts: FetchedPost[]; engagements: FetchedEngagement[]; truncated: boolean };

/**
 * ID で確かめた結果。missing は「見つからない・非公開・停止」と確かめられたもの（要求そのものの失敗は例外になる）。
 * unknown は、要求は通ったがその ID についての答えが分からなかったもの（消さずに次回へ）
 */
export type LookupResult = { found: FetchedPost[]; missing: string[]; unknown?: string[] };

/** サービスごとの違いをここで吸収する。収集・保守はこのインターフェースだけを見る */
export interface Adapter {
  platform: Platform;
  /** 認証情報や設定がそろっているか。そろっていなければ理由を返し、そのサービスを飛ばす */
  available(): Availability;
  /** 実際に投げる検索条件を人が読める形で返す（データセットに記録する） */
  describe(q: SearchQuery): string;
  search(q: SearchQuery): Promise<SearchResult>;
  /** 投稿を起点に、リポスト・引用・返信を広げる */
  expand(post: FetchedPost, limit: number): Promise<Expansion>;
  /** 1 回の lookup にまとめられる件数（Bluesky の getPosts は 25 件） */
  lookupBatchSize: number;
  /** ID で確かめる。ids は lookupBatchSize 件まで */
  lookup(ids: string[]): Promise<LookupResult>;
}
