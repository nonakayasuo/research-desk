import { afterEach, describe, expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { blueskyAdapter, BSKY_GET_POSTS_MAX, didOfUri, toBlueskyPost, type BskyPostView } from "./bluesky.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const cfg = parseConfig({}).platforms.bluesky;

const view = (n: string, did = "did:plc:alice"): BskyPostView => ({
  uri: `at://${did}/app.bsky.feed.post/${n}`,
  author: { did, handle: "alice.example.test", displayName: "Alice" },
  record: { text: `本文 ${n}`, createdAt: "2026-12-01T00:00:00.000Z", langs: ["ja"] },
});

function stubFetch(handler: (url: string) => unknown) {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(handler(url)), { status: 200 });
  }) as typeof fetch;
  return urls;
}

describe("toBlueskyPost", () => {
  test("返信・引用（recordWithMedia）・リンクを取り出す", () => {
    const p = toBlueskyPost({
      ...view("3abc"),
      record: {
        text: "記事 https://example.com/a",
        reply: { parent: { uri: "at://did:plc:bob/app.bsky.feed.post/1" } },
        embed: { $type: "app.bsky.embed.recordWithMedia", record: { record: { uri: "at://did:plc:carol/app.bsky.feed.post/2" } } },
        facets: [{ features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://example.com/a" }] }],
      },
      repostCount: 3,
    });
    expect(p.url).toBe("https://bsky.app/profile/alice.example.test/post/3abc");
    expect(p.refs.map((r) => r.type)).toEqual(["reply", "quote"]);
    expect(p.links).toEqual(["https://example.com/a"]);
    expect(p.metrics.reposts).toBe(3);
    expect(didOfUri("at://did:plc:xyz/app.bsky.feed.post/9")).toBe("did:plc:xyz");
  });
});

describe("lookup（getPosts）", () => {
  test("返らなかった投稿を missing にする。1 回 25 件まで", async () => {
    const urls = stubFetch(() => ({ posts: [view("1")] }));
    const a = blueskyAdapter(cfg, {});
    expect(a.lookupBatchSize).toBe(BSKY_GET_POSTS_MAX);
    expect(BSKY_GET_POSTS_MAX).toBe(25);
    const ids = [view("1").uri, view("2").uri];
    const r = await a.lookup(ids);
    expect(r.found.map((p) => p.id)).toEqual([ids[0]]);
    expect(r.missing).toEqual([ids[1]]);
    expect(new URL(urls[0]).searchParams.getAll("uris")).toEqual(ids);
    await expect(a.lookup(Array.from({ length: 26 }, (_, i) => view(String(i)).uri))).rejects.toThrow();
  });

  test("要求そのものの失敗は例外にする（missing にしない）", async () => {
    globalThis.fetch = (async () => new Response("bad", { status: 400 })) as unknown as typeof fetch;
    await expect(blueskyAdapter(cfg, {}).lookup([view("1").uri])).rejects.toThrow("HTTP 400");
  });
});

describe("search", () => {
  test("ログイン無しで次のページがあれば page_limit で打ち切ったと返す", async () => {
    stubFetch(() => ({ posts: [view("1")], cursor: "next" }));
    const r = await blueskyAdapter(cfg, {}).search({ text: "例", since: "2026-12-01T00:00:00.000Z", limit: 300 });
    expect(r.truncated).toBe("page_limit");
    expect(r.effective.since).toBe("2026-12-01T00:00:00.000Z");
  });

  test("求めた件数に達して打ち切ったときは limit", async () => {
    stubFetch(() => ({ posts: [view("1"), view("2")], cursor: "next" }));
    const r = await blueskyAdapter(cfg, {}).search({ text: "例", since: "2026-12-01T00:00:00.000Z", limit: 2 });
    expect(r.truncated).toBe("limit");
  });

  test("次のページが無ければ打ち切りなし", async () => {
    stubFetch(() => ({ posts: [view("1")] }));
    const r = await blueskyAdapter(cfg, {}).search({ text: "例", since: "2026-12-01T00:00:00.000Z", limit: 300 });
    expect(r.truncated).toBeNull();
  });
});
