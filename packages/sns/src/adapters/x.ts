// X（API v2）のアダプタ。有料のため既定で無効（sns.yaml の platforms.x.enabled と X_BEARER_TOKEN の両方が要る）。
// - 検索は「投稿の日時が直近 7 日」のものだけ（search/recent）。求めた期間と取れる期間の重なりで検索し、外れた部分は coverageGap に残る
// - 1 回の実行で使う要求の数を budget.max_requests_per_run までに抑える。使い切ったら BudgetError（その回は skipped、次回にやり直す）
// - lookup は 1 回 100 件。返らなかった ID（削除・非公開・停止）を missing とする
// 規約：X Developer Agreement・Developer Policy（削除への対応は 24 時間以内。sns:maintain が毎回 lookup する）

import type { SnsConfig } from "../config.js";
import { BudgetError, getJson, PermanentError } from "../http.js";
import type { FetchedEngagement, FetchedPost, PostRef, TruncateReason } from "../types.js";
import type { Adapter, Expansion, SearchQuery } from "./types.js";

export const X_LOOKUP_MAX = 100;
/** lookup の部分エラーのうち、投稿が消えた・見られない（非公開・停止）ことを示すもの */
const GONE_ERRORS = ["/problems/resource-not-found", "/problems/not-authorized-for-resource"];
const DAY = 24 * 60 * 60 * 1000;
/** search/recent が受け付ける範囲：開始は 7 日前より後、終わりは今より少し前 */
const RECENT_WINDOW_MS = 7 * DAY - 60_000;
const END_MARGIN_MS = 30_000;

type XUser = { id: string; username: string; name?: string };
export type XTweet = {
  id: string;
  text: string;
  author_id: string;
  created_at?: string;
  lang?: string;
  conversation_id?: string;
  public_metrics?: { retweet_count?: number; reply_count?: number; like_count?: number; quote_count?: number; impression_count?: number };
  referenced_tweets?: { type: "replied_to" | "quoted" | "retweeted"; id: string }[];
  entities?: { urls?: { expanded_url?: string; url?: string }[] };
};
export type XPage = { data?: XTweet[]; includes?: { users?: XUser[]; tweets?: XTweet[] }; meta?: { next_token?: string; result_count?: number } };

const TWEET_FIELDS = "created_at,lang,public_metrics,referenced_tweets,author_id,entities,conversation_id";
const EXPANSIONS = "author_id,referenced_tweets.id,referenced_tweets.id.author_id";

/** 1 件を共通の形に直す。投稿者のハンドルと、参照先の投稿者は includes から引く */
export function toXPost(t: XTweet, includes: XPage["includes"] = {}): FetchedPost {
  const users = new Map((includes.users ?? []).map((u) => [u.id, u]));
  const tweets = new Map((includes.tweets ?? []).map((x) => [x.id, x]));
  const author = users.get(t.author_id);
  const refs: PostRef[] = [];
  for (const r of t.referenced_tweets ?? []) {
    if (r.type === "retweeted") continue; // リツイートは検索から外している（反応として持つ）
    refs.push({ type: r.type === "replied_to" ? "reply" : "quote", targetId: r.id, targetAuthorId: tweets.get(r.id)?.author_id ?? null });
  }
  const m = t.public_metrics ?? {};
  const handle = author?.username ?? t.author_id;
  return {
    platform: "x",
    kind: "post",
    id: t.id,
    url: `https://x.com/${handle}/status/${t.id}`,
    authorId: t.author_id,
    authorHandle: handle,
    authorName: author?.name || null,
    text: t.text ?? "",
    createdAt: t.created_at ?? "",
    lang: t.lang && t.lang !== "und" ? t.lang : null,
    metrics: { reposts: m.retweet_count ?? 0, likes: m.like_count ?? 0, replies: m.reply_count ?? 0, quotes: m.quote_count ?? 0, views: m.impression_count ?? null },
    refs,
    links: [...new Set((t.entities?.urls ?? []).map((u) => u.expanded_url ?? u.url).filter((u): u is string => Boolean(u)))],
  };
}

const quote = (s: string) => `"${s.replace(/"/g, "")}"`;

/** 検索の条件を X の検索式にする。リツイートは投稿を作らないので外す（展開で反応として取る） */
export function xQuery(q: SearchQuery): string {
  const parts: string[] = [];
  if (q.url) parts.push(`url:${quote(q.url)}`);
  else if (q.domain) parts.push(`url:${quote(q.domain)}`);
  if (q.text) parts.push(q.text.includes(" ") ? `(${q.text})` : q.text);
  if (!parts.length) throw new PermanentError("X の検索式を作れません（語・URL・ドメインのどれも無い）");
  if (q.lang) parts.push(`lang:${q.lang}`);
  parts.push("-is:retweet");
  return parts.join(" ");
}

/** 求めた期間と、search/recent で取れる期間の重なり */
export function xWindow(q: Pick<SearchQuery, "since" | "until">, now: Date): { since: string; until: string } {
  const earliest = now.getTime() - RECENT_WINDOW_MS;
  const latest = now.getTime() - END_MARGIN_MS;
  const since = Math.max(new Date(q.since).getTime(), earliest);
  const until = Math.min(q.until ? new Date(q.until).getTime() : latest, latest);
  if (!(since < until)) throw new PermanentError(`X の検索で取れるのは直近 7 日の投稿だけです（求めた期間 ${q.since.slice(0, 10)}〜${(q.until ?? "").slice(0, 10)}）`);
  return { since: new Date(since).toISOString(), until: new Date(until).toISOString() };
}

export function xAdapter(
  cfg: SnsConfig["platforms"]["x"],
  env: Record<string, string | undefined> = process.env,
  opts: { now?: () => Date } = {},
): Adapter {
  const token = env.X_BEARER_TOKEN;
  const now = opts.now ?? (() => new Date());
  const max = cfg.budget?.max_requests_per_run ?? 50;
  let used = 0;

  // 再試行も含め、実際に送る要求ごとに数える
  async function call<T>(pathAndQuery: string): Promise<T> {
    return getJson<T>(`${cfg.api}${pathAndQuery}`, { headers: { authorization: `Bearer ${token}` } }, 3, () => {
      if (used >= max) throw new BudgetError(`X の要求の上限（max_requests_per_run=${max}）に達しました`);
      used++;
    });
  }

  async function searchPages(query: string, win: { since: string; until: string }, limit: number) {
    const posts: FetchedPost[] = [];
    let next: string | undefined;
    let truncated: TruncateReason | null = null;
    while (true) {
      const p = new URLSearchParams({
        query,
        start_time: win.since,
        end_time: win.until,
        max_results: String(Math.max(10, Math.min(100, limit - posts.length))),
        "tweet.fields": TWEET_FIELDS,
        expansions: EXPANSIONS,
        "user.fields": "username,name",
      });
      if (next) p.set("next_token", next);
      const page = await call<XPage>(`/tweets/search/recent?${p}`);
      posts.push(...(page.data ?? []).map((t) => toXPost(t, page.includes)));
      next = page.meta?.next_token;
      // 空のページでも次がある限りたどる（取り切らずに止めると、残りを「該当なし」と取り違える）
      if (!next) break;
      if (posts.length >= limit) {
        truncated = "limit";
        break;
      }
    }
    return { posts: posts.slice(0, limit), truncated: posts.length > limit ? ("limit" as const) : truncated };
  }

  return {
    platform: "x",
    lookupBatchSize: X_LOOKUP_MAX,

    available() {
      if (!cfg.enabled) return { ok: false, reason: "sns.yaml で無効にしています（有料。README の「X を使う」）" };
      if (!token) return { ok: false, reason: "X_BEARER_TOKEN が未設定です" };
      return { ok: true, note: `1 回の実行で要求 ${max} 回まで・検索は直近 7 日` };
    },

    describe(q) {
      return `search/recent?query=${xQuery(q)}&start_time=${q.since}${q.until ? `&end_time=${q.until}` : ""}`;
    },

    async search(q) {
      const win = xWindow(q, now());
      const { posts, truncated } = await searchPages(xQuery(q), win, q.limit);
      const effective =
        truncated && posts.length
          ? { since: new Date(Math.max(Math.min(...posts.map((p) => Date.parse(p.createdAt)).filter(Number.isFinite)), Date.parse(win.since))).toISOString(), until: win.until }
          : win;
      return { posts, truncated, effective };
    },

    async expand(post, limit): Promise<Expansion> {
      const posts: FetchedPost[] = [];
      const engagements: FetchedEngagement[] = [];
      let truncated = false;

      // リツイートした人（反応として持つ）
      const rt = await call<{ data?: XUser[]; meta?: { next_token?: string } }>(`/tweets/${post.id}/retweeted_by?max_results=100&user.fields=username`);
      for (const u of (rt.data ?? []).slice(0, limit)) {
        engagements.push({ platform: "x", type: "repost", actorId: u.id, actorHandle: u.username, targetId: post.id, targetAuthorId: post.authorId, createdAt: null });
      }
      if (rt.meta?.next_token || (rt.data ?? []).length > limit) truncated = true;

      // 引用
      const qt = await call<XPage>(`/tweets/${post.id}/quote_tweets?max_results=100&tweet.fields=${TWEET_FIELDS}&expansions=${EXPANSIONS}&user.fields=username,name`);
      posts.push(...(qt.data ?? []).slice(0, limit).map((t) => toXPost(t, qt.includes)));
      if (qt.meta?.next_token || (qt.data ?? []).length > limit) truncated = true;

      // 直接の返信（検索と同じく直近 7 日だけ）。会話 ID は根の投稿の ID なので、起点が返信のときに使えない
      try {
        const win = xWindow({ since: post.createdAt || new Date(0).toISOString() }, now());
        const r = await searchPages(`in_reply_to_tweet_id:${post.id}`, win, limit);
        posts.push(...r.posts);
        if (r.truncated) truncated = true;
      } catch (e) {
        if (!(e instanceof PermanentError)) throw e; // 7 日より古い投稿の返信は取れない（失敗ではない）
      }
      return { posts, engagements, truncated };
    },

    // 返らなかった ID（削除・非公開・停止）を missing とする。要求そのものの失敗は例外になり、何も消さない
    async lookup(ids) {
      if (ids.length > X_LOOKUP_MAX) throw new Error(`X の lookup は ${X_LOOKUP_MAX} 件まで（${ids.length} 件）`);
      if (!ids.length) return { found: [], missing: [] };
      const p = new URLSearchParams({ ids: ids.join(","), "tweet.fields": TWEET_FIELDS, expansions: EXPANSIONS, "user.fields": "username,name" });
      const page = await call<XPage & { errors?: { resource_id?: string; value?: string; type?: string }[] }>(`/tweets?${p}`);
      const found = (page.data ?? []).map((t) => toXPost(t, page.includes));
      const got = new Set(found.map((x) => x.id));
      // 消えた・見られないと答えがあった ID だけを missing にする。答えの無い ID・ほかのエラーは unknown（消さない）
      const gone = new Set(
        (page.errors ?? [])
          .filter((e) => GONE_ERRORS.some((g) => e.type?.endsWith(g)))
          .map((e) => e.resource_id ?? e.value)
          .filter((id): id is string => Boolean(id)),
      );
      const rest = ids.filter((id) => !got.has(id));
      return { found, missing: rest.filter((id) => gone.has(id)), unknown: rest.filter((id) => !gone.has(id)) };
    },
  };
}
