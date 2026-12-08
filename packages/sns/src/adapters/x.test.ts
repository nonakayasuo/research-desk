import { afterEach, describe, expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { BudgetError, errorKind, PermanentError } from "../http.js";
import { toXPost, X_LOOKUP_MAX, xAdapter, xQuery, xWindow, type XPage } from "./x.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const NOW = new Date("2026-12-08T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const cfg = (over: Record<string, unknown> = {}) => parseConfig({ platforms: { x: { enabled: true, ...over } } }).platforms.x;
const env = { X_BEARER_TOKEN: "test-token" };

function stubFetch(handler: (url: URL) => unknown) {
  const calls: { url: URL; auth: string | null }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    calls.push({ url: u, auth: new Headers(init?.headers).get("authorization") });
    return new Response(JSON.stringify(handler(u)), { status: 200 });
  }) as typeof fetch;
  return calls;
}

const tweet = (id: string, over: Record<string, unknown> = {}) => ({ id, text: `本文 ${id}`, author_id: "u1", created_at: "2026-12-07T00:00:00.000Z", lang: "ja", ...over });
const includes = { users: [{ id: "u1", username: "someone_test", name: "Someone" }], tweets: [{ id: "t0", text: "元", author_id: "u2" }] };

describe("toXPost", () => {
  test("返信・引用・URL・指標を共通の形にし、リツイートの参照は持たない", () => {
    const p = toXPost(
      tweet("t1", {
        referenced_tweets: [
          { type: "replied_to", id: "t0" },
          { type: "quoted", id: "t9" },
          { type: "retweeted", id: "t8" },
        ],
        public_metrics: { retweet_count: 2, reply_count: 1, like_count: 5, quote_count: 1, impression_count: 100 },
        entities: { urls: [{ expanded_url: "https://news.example.test/a" }, { url: "https://t.co/x" }] },
        lang: "und",
      }),
      includes,
    );
    expect(p.url).toBe("https://x.com/someone_test/status/t1");
    expect(p.authorHandle).toBe("someone_test");
    expect(p.lang).toBeNull();
    expect(p.refs).toEqual([
      { type: "reply", targetId: "t0", targetAuthorId: "u2" },
      { type: "quote", targetId: "t9", targetAuthorId: null },
    ]);
    expect(p.metrics).toEqual({ reposts: 2, likes: 5, replies: 1, quotes: 1, views: 100 });
    expect(p.links).toEqual(["https://news.example.test/a", "https://t.co/x"]);
  });
});

describe("検索式と期間", () => {
  test("URL・ドメイン・語・言語を X の検索式にし、リツイートを外す", () => {
    const since = NOW.toISOString();
    expect(xQuery({ url: "https://news.example.test/a", domain: "news.example.test", since, limit: 10 })).toBe('url:"https://news.example.test/a" -is:retweet');
    expect(xQuery({ domain: "news.example.test", text: "気候 対策", since, limit: 10 })).toBe('url:"news.example.test" (気候 対策) -is:retweet');
    expect(xQuery({ text: "脱炭素", lang: "ja", since, limit: 10 })).toBe("脱炭素 lang:ja -is:retweet");
    expect(() => xQuery({ since, limit: 10 })).toThrow(PermanentError);
  });

  test("求めた期間と直近 7 日の重なりで検索し、外だけを求めたら permanent_error", () => {
    const w = xWindow({ since: new Date(NOW.getTime() - 30 * DAY).toISOString() }, NOW);
    expect(Date.parse(w.since)).toBeGreaterThan(NOW.getTime() - 7 * DAY);
    expect(Date.parse(w.until)).toBeLessThan(NOW.getTime());
    let err: unknown;
    try {
      xWindow({ since: new Date(NOW.getTime() - 30 * DAY).toISOString(), until: new Date(NOW.getTime() - 20 * DAY).toISOString() }, NOW);
    } catch (e) {
      err = e;
    }
    expect(errorKind(err)).toBe("permanent_error");
  });
});

describe("xAdapter", () => {
  test("有効にしていない・鍵が無いときは使えない", () => {
    expect(xAdapter(parseConfig({}).platforms.x, env).available().ok).toBe(false);
    expect(xAdapter(cfg(), {}).available()).toEqual({ ok: false, reason: "X_BEARER_TOKEN が未設定です" });
    expect(xAdapter(cfg(), env).available().ok).toBe(true);
  });

  test("検索は次のページをたどり、取れた期間を返す。鍵はヘッダーで送る", async () => {
    const calls = stubFetch((u): XPage => (u.searchParams.get("next_token") ? { data: [tweet("t2")], includes } : { data: [tweet("t1")], includes, meta: { next_token: "n1" } }));
    const a = xAdapter(cfg(), env, { now: () => NOW });
    const r = await a.search({ text: "脱炭素", lang: "ja", since: new Date(NOW.getTime() - 30 * DAY).toISOString(), limit: 300 });
    expect(r.posts.map((p) => p.id)).toEqual(["t1", "t2"]);
    expect(r.truncated).toBeNull();
    expect(Date.parse(r.effective.since)).toBeGreaterThan(NOW.getTime() - 7 * DAY);
    expect(calls[0].url.pathname).toBe("/2/tweets/search/recent");
    expect(calls[0].auth).toBe("Bearer test-token");
  });

  test("要求の上限を超えたら BudgetError（その回は飛ばし、次回にやり直す）", async () => {
    stubFetch(() => ({ data: [tweet("t1")], includes, meta: { next_token: "more" } }));
    const a = xAdapter(cfg({ budget: { max_requests_per_run: 2 } }), env, { now: () => NOW });
    await expect(a.search({ text: "脱炭素", since: new Date(NOW.getTime() - DAY).toISOString(), limit: 1000 })).rejects.toBeInstanceOf(BudgetError);
    await expect(a.lookup(["t1"])).rejects.toBeInstanceOf(BudgetError);
  });

  test("lookup は返らなかった ID を missing にする。上限は 100 件", async () => {
    stubFetch(() => ({ data: [tweet("t1")], includes, errors: [{ resource_id: "t2", type: "https://api.twitter.com/2/problems/resource-not-found" }] }));
    const a = xAdapter(cfg(), env, { now: () => NOW });
    expect(await a.lookup(["t1", "t2"])).toMatchObject({ found: [{ id: "t1" }], missing: ["t2"] });
    await expect(a.lookup(Array.from({ length: X_LOOKUP_MAX + 1 }, (_, i) => `t${i}`))).rejects.toThrow("100 件まで");
  });

  test("展開はリツイートした人を反応に、引用と返信を投稿にする", async () => {
    stubFetch((u) => {
      if (u.pathname.endsWith("/retweeted_by")) return { data: [{ id: "u7", username: "rt_user" }] };
      if (u.pathname.endsWith("/quote_tweets")) return { data: [tweet("q1")], includes };
      return { data: [tweet("r1", { referenced_tweets: [{ type: "replied_to", id: "t1" }] })], includes };
    });
    const a = xAdapter(cfg(), env, { now: () => NOW });
    const seed = toXPost(tweet("t1"), includes);
    const ex = await a.expand(seed, 100);
    expect(ex.engagements).toEqual([{ platform: "x", type: "repost", actorId: "u7", actorHandle: "rt_user", targetId: "t1", targetAuthorId: "u1", createdAt: null }]);
    expect(ex.posts.map((p) => p.id)).toEqual(["q1", "r1"]);
  });
});

describe("レビューで見つかった抜け", () => {
  test("lookup は、消えた・見られないと答えがあった ID だけを missing にし、ほかは unknown（消さない）", async () => {
    stubFetch(() => ({
      data: [tweet("t1")],
      includes,
      errors: [
        { resource_id: "t2", type: "https://api.twitter.com/2/problems/resource-not-found" },
        { resource_id: "t3", type: "https://api.twitter.com/2/problems/not-authorized-for-resource" },
        { resource_id: "t4", type: "https://api.twitter.com/2/problems/service-unavailable" },
      ],
    }));
    const a = xAdapter(cfg(), env, { now: () => NOW });
    const r = await a.lookup(["t1", "t2", "t3", "t4", "t5"]);
    expect(r.missing).toEqual(["t2", "t3"]);
    expect(r.unknown).toEqual(["t4", "t5"]);
  });

  test("要求の上限は、再試行を含む実際の要求ごとに数える", async () => {
    let n = 0;
    globalThis.fetch = (async () => {
      n++;
      return new Response("busy", { status: 503 });
    }) as unknown as typeof fetch;
    const a = xAdapter(cfg({ budget: { max_requests_per_run: 1 } }), env, { now: () => NOW });
    await expect(a.lookup(["t1"])).rejects.toBeInstanceOf(BudgetError);
    expect(n).toBe(1);
  });

  test("空のページでも次があればたどる。返信は起点への直接の返信で探す", async () => {
    const calls = stubFetch((u): XPage => {
      if (u.searchParams.get("next_token") === "n2") return { data: [tweet("t9")], includes };
      if (u.searchParams.get("next_token") === "n1") return { meta: { next_token: "n2", result_count: 0 } };
      if (u.pathname.endsWith("/retweeted_by") || u.pathname.endsWith("/quote_tweets")) return {};
      return { data: [], meta: { next_token: "n1", result_count: 0 } };
    });
    const a = xAdapter(cfg(), env, { now: () => NOW });
    const r = await a.search({ text: "脱炭素", since: new Date(NOW.getTime() - DAY).toISOString(), limit: 300 });
    expect(r.posts.map((p) => p.id)).toEqual(["t9"]);
    await a.expand(toXPost(tweet("t5", { conversation_id: "t0" }), includes), 100);
    expect(calls.at(-1)!.url.searchParams.get("query")).toBe("in_reply_to_tweet_id:t5");
  });
});
