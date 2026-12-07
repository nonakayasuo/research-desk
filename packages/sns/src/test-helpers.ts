// テスト用の合成データと偽のアダプタ。実在の投稿・アカウントは使わない。

import fs from "node:fs";
import path from "node:path";
import type { Adapter, Expansion, LookupResult, SearchQuery, SearchResult } from "./adapters/types.js";
import { parseConfig } from "./config.js";
import { snsRoot } from "./store/paths.js";
import type { FetchedEngagement, FetchedPost } from "./types.js";

export const cfg = parseConfig({});

/** 毎回 sns/ を空にする（テストの置き場所は test/preload.ts の一時フォルダ） */
export function resetSns(): void {
  fs.rmSync(snsRoot(), { recursive: true, force: true });
}

export function post(n: string, over: Partial<FetchedPost> = {}): FetchedPost {
  const author = over.authorId ?? "did:plc:alice";
  return {
    platform: "bluesky",
    kind: "post",
    id: `at://${author}/app.bsky.feed.post/${n}`,
    url: `https://bsky.app/profile/example/post/${n}`,
    authorId: author,
    authorHandle: "example.test",
    authorName: null,
    text: `本文 ${n}`,
    createdAt: "2026-12-01T00:00:00.000Z",
    lang: "ja",
    metrics: { reposts: 0, likes: 0, replies: 0, quotes: 0, views: null },
    refs: [],
    links: [],
    ...over,
  };
}

export function repost(target: FetchedPost, actorId: string): FetchedEngagement {
  return { platform: "bluesky", type: "repost", actorId, actorHandle: "someone.test", targetId: target.id, targetAuthorId: target.authorId, createdAt: null };
}

export type FakeOptions = {
  search?: (q: SearchQuery) => Promise<SearchResult> | SearchResult;
  expand?: (p: FetchedPost) => Promise<Expansion> | Expansion;
  lookup?: (ids: string[]) => Promise<LookupResult> | LookupResult;
  batch?: number;
};

export function fakeAdapter(o: FakeOptions = {}): Adapter & { calls: { search: number; expand: number; lookup: string[][] } } {
  const calls = { search: 0, expand: 0, lookup: [] as string[][] };
  return {
    platform: "bluesky",
    calls,
    lookupBatchSize: o.batch ?? 25,
    available: () => ({ ok: true }),
    describe: (q) => `fake?q=${q.text ?? q.url ?? ""}`,
    async search(q) {
      calls.search++;
      return o.search ? o.search(q) : { posts: [], truncated: null, effective: { since: q.since, until: q.until ?? new Date().toISOString() } };
    },
    async expand(p) {
      calls.expand++;
      return o.expand ? o.expand(p) : { posts: [], engagements: [], truncated: false };
    },
    async lookup(ids) {
      calls.lookup.push(ids);
      return o.lookup ? o.lookup(ids) : { found: [], missing: ids };
    },
  };
}

/** v1（移植元の形式）のデータセットを書く */
export function writeV1Dataset(id: string, posts: (FetchedPost & { origin?: "search" | "expand" })[], engagements: FetchedEngagement[] = []): string {
  const dir = path.join(snsRoot(), "data", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "meta.json"),
    JSON.stringify({ id, kind: "keyword", label: "例", queries: { bluesky: "searchPosts?q=例" }, articleId: null, articleUrl: null, sourceDomain: null, lang: "ja", since: "2026-11-01T00:00:00.000Z", until: null, collectedAt: "2026-11-08T00:00:00.000Z", counts: {}, skipped: [] }),
  );
  fs.writeFileSync(path.join(dir, "posts.jsonl"), posts.map((p) => JSON.stringify(p)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "engagements.jsonl"), engagements.map((e) => JSON.stringify(e)).join("\n") + (engagements.length ? "\n" : ""));
  return dir;
}

/** 分類の作業データ（v1 の形）を書く */
export function writeV1Coding(codebook: string, items: FetchedPost[], extraJevKeys: string[] = []): string {
  const dir = path.join(snsRoot(), "coding", codebook);
  fs.mkdirSync(path.join(dir, "subsets"), { recursive: true });
  const keys = items.map((p) => `${p.platform}:${p.id}`);
  const w = (f: string, v: unknown) => fs.writeFileSync(path.join(dir, f), JSON.stringify(v));
  w("sample.json", {
    codebook,
    createdAt: "2026-11-09T00:00:00.000Z",
    draws: [],
    items: items.map((p, i) => ({ key: keys[i], datasetId: "kw-v1", platform: p.platform, kind: p.kind, url: p.url, text: p.text, createdAt: p.createdAt })),
  });
  w("labels.json", { codebook, coders: { main: Object.fromEntries(keys.map((k) => [k, { answers: { q1: "yes" }, labeledAt: "2026-11-10T00:00:00.000Z" }])) } });
  w("drafts.json", { codebook, codebookVersion: 1, by: "claude", createdAt: "2026-11-09T00:00:00.000Z", drafts: Object.fromEntries(keys.map((k) => [k, { q1: "yes" }])) });
  w("jev.json", {
    codebook,
    model: "typesafe/jev-1.13",
    questionsHash: "abc",
    updatedAt: "2026-11-10T00:00:00.000Z",
    results: Object.fromEntries([...keys, ...extraJevKeys].map((k) => [k, { answers: {}, ms: 1, cost: null }])),
  });
  w("subsets/blind.json", { name: "blind", createdAt: "2026-11-10T00:00:00.000Z", seed: 1, from: "main:accepted", keys });
  fs.writeFileSync(path.join(dir, "report.md"), "# report\n");
  return dir;
}

export const readJsonFile = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;
