import type { SnsConfig } from "../config.js";
import { getJson } from "../http.js";
import type { FetchedEngagement, FetchedPost, PostRef, TruncateReason } from "../types.js";
import type { Adapter, Expansion, SearchQuery } from "./types.js";

type BskyAuthor = { did: string; handle: string; displayName?: string };

type BskyRecord = {
  text?: string;
  createdAt?: string;
  langs?: string[];
  reply?: { parent?: { uri?: string } };
  embed?: {
    $type?: string;
    /** app.bsky.embed.record は { uri }、app.bsky.embed.recordWithMedia は { record: { uri } } */
    record?: { uri?: string; record?: { uri?: string } };
    external?: { uri?: string };
  };
  facets?: { features?: { $type?: string; uri?: string }[] }[];
};

export type BskyPostView = {
  uri: string;
  author: BskyAuthor;
  record: BskyRecord;
  indexedAt?: string;
  replyCount?: number;
  repostCount?: number;
  likeCount?: number;
  quoteCount?: number;
};

type BskyThread = { post?: BskyPostView; replies?: BskyThread[] };

/** app.bsky.feed.getPosts が 1 回に受け付ける件数の上限 */
export const BSKY_GET_POSTS_MAX = 25;

/** at://did:plc:xxx/app.bsky.feed.post/rkey → did:plc:xxx */
export function didOfUri(uri: string): string | null {
  return uri.match(/^at:\/\/([^/]+)\//)?.[1] ?? null;
}

export function toBlueskyPost(v: BskyPostView): FetchedPost {
  const r = v.record ?? {};
  const refs: PostRef[] = [];
  const parent = r.reply?.parent?.uri;
  if (parent) refs.push({ type: "reply", targetId: parent, targetAuthorId: didOfUri(parent) });
  const quoted = r.embed?.record?.uri ?? r.embed?.record?.record?.uri;
  if (quoted && r.embed?.$type?.startsWith("app.bsky.embed.record")) {
    refs.push({ type: "quote", targetId: quoted, targetAuthorId: didOfUri(quoted) });
  }
  const links = new Set<string>();
  for (const facet of r.facets ?? []) {
    for (const f of facet.features ?? []) {
      if (f.$type === "app.bsky.richtext.facet#link" && f.uri) links.add(f.uri);
    }
  }
  if (r.embed?.external?.uri) links.add(r.embed.external.uri);

  return {
    platform: "bluesky",
    kind: "post",
    id: v.uri,
    url: `https://bsky.app/profile/${v.author.handle}/post/${v.uri.split("/").pop() ?? ""}`,
    authorId: v.author.did,
    authorHandle: v.author.handle,
    authorName: v.author.displayName || null,
    text: r.text ?? "",
    createdAt: r.createdAt ?? v.indexedAt ?? "",
    lang: r.langs?.[0] ?? null,
    metrics: {
      reposts: v.repostCount ?? 0,
      likes: v.likeCount ?? 0,
      replies: v.replyCount ?? 0,
      quotes: v.quoteCount ?? 0,
      views: null,
    },
    refs,
    links: [...links],
  };
}

const nowIso = () => new Date().toISOString();

/**
 * 実際に取れた期間。新しい順に取って途中で打ち切ったときは、いちばん古い投稿より前は見ていない
 * （その日より前の「0 件」は観測していないだけ。§9）
 */
export function effectiveWindow(q: { since: string; until?: string }, posts: FetchedPost[], truncated: TruncateReason | null) {
  const until = q.until ?? nowIso();
  if (!truncated || !posts.length) return { since: q.since, until };
  const oldest = posts.map((p) => new Date(p.createdAt).getTime()).filter(Number.isFinite).sort((a, b) => a - b)[0];
  return { since: oldest === undefined ? until : new Date(Math.max(oldest, new Date(q.since).getTime())).toISOString(), until };
}

/** 公開 API で、あるアカウントの最近の投稿を取る（ログイン不要）。検索の代わりに広がりの起点にする */
export async function fetchAuthorFeed(
  publicApi: string,
  handle: string,
  since: string,
  limit: number,
): Promise<{ posts: FetchedPost[]; truncated: TruncateReason | null }> {
  const out: FetchedPost[] = [];
  const sinceMs = new Date(since).getTime();
  let cursor: string | undefined;
  let truncated: TruncateReason | null = null;
  while (true) {
    const p = new URLSearchParams({ actor: handle, limit: "100", filter: "posts_no_replies" });
    if (cursor) p.set("cursor", cursor);
    const res = await getJson<{ feed: { post: BskyPostView; reason?: unknown }[]; cursor?: string }>(
      `${publicApi}/xrpc/app.bsky.feed.getAuthorFeed?${p}`,
    );
    let reachedOld = false;
    for (const item of res.feed) {
      if (item.reason) continue; // リポストは本人の投稿ではないので除く
      const post = toBlueskyPost(item.post);
      if (new Date(post.createdAt).getTime() < sinceMs) {
        reachedOld = true;
        continue;
      }
      out.push(post);
    }
    if (reachedOld || !res.cursor || !res.feed.length) break;
    if (out.length >= limit) {
      truncated = "limit";
      break;
    }
    cursor = res.cursor;
  }
  if (out.length > limit) truncated = "limit";
  return { posts: out.slice(0, limit), truncated };
}

/**
 * アカウント起点の収集用アダプタ。検索の代わりに公開 API で投稿を取る。展開と lookup は通常の Bluesky と同じ
 */
export function blueskyAccountAdapter(cfg: SnsConfig["platforms"]["bluesky"], handle: string): Adapter {
  const base = blueskyAdapter(cfg, {});
  return {
    ...base,
    available: () => (cfg.enabled ? { ok: true } : { ok: false, reason: "sns.yaml で無効にしています" }),
    describe: (q) => `getAuthorFeed?actor=${handle}&since=${q.since}`,
    async search(q) {
      const { posts, truncated } = await fetchAuthorFeed(cfg.public_api, handle, q.since, q.limit);
      return { posts, truncated, effective: effectiveWindow(q, posts, truncated) };
    },
  };
}

export function blueskyAdapter(cfg: SnsConfig["platforms"]["bluesky"], env: Record<string, string | undefined> = process.env): Adapter {
  let accessJwt: string | null = null;
  // ログインできないときは、認証なしで検索できる AppView（api.bsky.app）に投げる。
  // ただし認証なしで取れるのは最初の 1 ページ（最大 100 件）だけで、cursor を付けると 403 になる（2026-10-24 確認）
  const loggedIn = Boolean(env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD);

  async function login(): Promise<string> {
    if (accessJwt) return accessJwt;
    const res = await fetch(`${cfg.service}/xrpc/com.atproto.server.createSession`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`Bluesky にログインできませんでした（HTTP ${res.status}）。BLUESKY_HANDLE / BLUESKY_APP_PASSWORD を確かめてください`);
    }
    accessJwt = ((await res.json()) as { accessJwt: string }).accessJwt;
    return accessJwt;
  }

  function params(q: SearchQuery): URLSearchParams {
    // searchPosts は q が必須。URL・ドメインだけで絞りたいときは、それを q にも入れる
    const p = new URLSearchParams({ q: q.text || q.domain || q.url || "", sort: "latest", since: q.since });
    if (q.until) p.set("until", q.until);
    if (q.lang) p.set("lang", q.lang);
    if (q.url) p.set("url", q.url);
    if (q.domain) p.set("domain", q.domain);
    return p;
  }

  return {
    platform: "bluesky",
    lookupBatchSize: BSKY_GET_POSTS_MAX,

    available() {
      if (!cfg.enabled) return { ok: false, reason: "sns.yaml で無効にしています" };
      if (!loggedIn && !cfg.search_api) {
        return { ok: false, reason: "BLUESKY_HANDLE / BLUESKY_APP_PASSWORD が未設定です（投稿の検索にログインが必要）" };
      }
      return loggedIn ? { ok: true } : { ok: true, note: "ログイン無し: 検索は 1 回 100 件まで" };
    },

    describe(q) {
      return `searchPosts?${params(q).toString()}`;
    },

    async search(q) {
      const base = loggedIn ? cfg.service : cfg.search_api!;
      const headers: Record<string, string> = loggedIn ? { authorization: `Bearer ${await login()}` } : {};
      const posts: FetchedPost[] = [];
      let cursor: string | undefined;
      let truncated: TruncateReason | null = null;
      while (true) {
        const p = params(q);
        p.set("limit", String(Math.min(100, q.limit - posts.length)));
        if (cursor) p.set("cursor", cursor);
        const res = await getJson<{ posts: BskyPostView[]; cursor?: string }>(`${base}/xrpc/app.bsky.feed.searchPosts?${p}`, { headers });
        posts.push(...res.posts.map(toBlueskyPost));
        if (!res.cursor || res.posts.length === 0) break;
        if (posts.length >= q.limit) {
          truncated = "limit";
          break;
        }
        if (!loggedIn) {
          truncated = "page_limit";
          break;
        }
        cursor = res.cursor;
      }
      // Bluesky の検索に期間の制限は無い。打ち切ったときだけ、取れた期間を縮める
      return { posts, truncated, effective: effectiveWindow(q, posts, truncated) };
    },

    // 展開は公開 API（public.api.bsky.app）で行う。ログイン無しで取れる
    async expand(post, limit): Promise<Expansion> {
      const api = `${cfg.public_api}/xrpc`;
      const uri = encodeURIComponent(post.id);
      const posts: FetchedPost[] = [];
      const engagements: FetchedEngagement[] = [];
      let truncated = false;

      // リポストした人。リポストは投稿を作らないので反応として持つ
      let cursor: string | undefined;
      do {
        const res = await getJson<{ repostedBy: BskyAuthor[]; cursor?: string }>(
          `${api}/app.bsky.feed.getRepostedBy?uri=${uri}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        for (const a of res.repostedBy) {
          engagements.push({
            platform: "bluesky",
            type: "repost",
            actorId: a.did,
            actorHandle: a.handle,
            targetId: post.id,
            targetAuthorId: post.authorId,
            createdAt: null,
          });
        }
        cursor = res.repostedBy.length ? res.cursor : undefined;
      } while (cursor && engagements.length < limit);
      if (cursor || engagements.length > limit) truncated = true;
      engagements.splice(limit);

      const quoteLimit = Math.min(100, limit);
      const quotes = await getJson<{ posts: BskyPostView[]; cursor?: string }>(`${api}/app.bsky.feed.getQuotes?uri=${uri}&limit=${quoteLimit}`);
      posts.push(...quotes.posts.map(toBlueskyPost));
      if (quotes.cursor && quotes.posts.length >= quoteLimit) truncated = true;

      // 返信はスレッドを深さ 6 までたどる。削除・ブロック済みの返信は post を持たないので飛ばす
      const thread = await getJson<{ thread: BskyThread }>(`${api}/app.bsky.feed.getPostThread?uri=${uri}&depth=6`);
      const walk = (t: BskyThread | undefined) => {
        for (const reply of t?.replies ?? []) {
          if (!reply.post) continue;
          if (posts.length >= limit * 2) {
            truncated = true;
            return;
          }
          posts.push(toBlueskyPost(reply.post));
          walk(reply);
        }
      };
      walk(thread.thread);
      return { posts, engagements, truncated };
    },

    // getPosts は見つからない・削除済み・見られない投稿を返さない（エラーにはならない）。返らなかったものを missing とする
    async lookup(ids) {
      if (ids.length > BSKY_GET_POSTS_MAX) throw new Error(`getPosts は ${BSKY_GET_POSTS_MAX} 件まで（${ids.length} 件）`);
      if (!ids.length) return { found: [], missing: [] };
      const p = new URLSearchParams();
      for (const id of ids) p.append("uris", id);
      const res = await getJson<{ posts: BskyPostView[] }>(`${cfg.public_api}/xrpc/app.bsky.feed.getPosts?${p}`);
      const found = res.posts.map(toBlueskyPost);
      const got = new Set(found.map((x) => x.id));
      return { found, missing: ids.filter((id) => !got.has(id)) };
    },
  };
}
