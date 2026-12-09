import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { parseConfig } from "../config.js";
import { SUMMARY_CSV_HEADER, summaryCsv } from "../public/csv.js";
import { buildPublicSummary, MIN_POSTS } from "../public/summary.js";
import { refreshEngagement, refreshPost, saveDataset, type Dataset } from "../store/dataset.js";
import { datasetDir } from "../store/paths.js";
import { post, repost, resetSns } from "../test-helpers.js";
import type { DatasetMeta, FetchedEngagement, FetchedPost, Run } from "../types.js";
import { analyzeDataset } from "./analyze.js";
import { METRIC_NAMES } from "./metrics.js";
import { mergeWindows, subtractWindows } from "./observation.js";
import { analyzeAndSave, loadAnalysis, loadPublicSummary } from "./store.js";

beforeEach(resetSns);

const AT = "2026-12-05T00:00:00.000Z";
const NOW = new Date("2026-12-06T00:00:00.000Z");

function run(since: string, until: string, over: Partial<NonNullable<Run["platforms"]["bluesky"]>> = {}, platform: "bluesky" | "x" = "bluesky"): Run {
  return {
    runId: `r-${since}-${platform}`,
    startedAt: until,
    finishedAt: until,
    platforms: {
      [platform]: { status: "success", coverageGap: [], truncated: null, failedExpansions: [], expansionsTruncated: 0, runCounts: { found: 0, expanded: 0, engagements: 0 }, requested: { since, until }, effective: { since, until }, ...over },
    },
  };
}

function dataset(posts: FetchedPost[], engagements: FetchedEngagement[] = [], runs: Run[] = [run("2026-12-01T00:00:00.000Z", AT)], kind: DatasetMeta["kind"] = "keyword"): Dataset {
  const obs = { runId: "r", method: "search" as const, at: AT };
  return {
    meta: { schemaVersion: 2, id: "kw-example-00000000-20261205", kind, label: "例", articleId: null, articleUrl: null, sourceDomain: null, lang: "ja", dataRevision: 1, createdAt: AT, updatedAt: AT, migratedAt: null, runs, counts: {} },
    posts: posts.map((p) => refreshPost(undefined, p, obs, "2027-12-05T00:00:00.000Z")),
    engagements: engagements.map((e) => refreshEngagement(undefined, e, { ...obs, method: "expand" }, "2027-12-05T00:00:00.000Z")),
  };
}

/** 1 にボブとキャロルが返信し、デイブがリポストした小さな広がり */
function sample() {
  const root = post("1", { createdAt: "2026-12-02T01:00:00.000Z", metrics: { reposts: 3, likes: 5, replies: 2, quotes: 0, views: null } });
  const r1 = post("2", { authorId: "did:plc:bob", createdAt: "2026-12-02T02:00:00.000Z", refs: [{ type: "reply", targetId: root.id, targetAuthorId: root.authorId }] });
  const r2 = post("3", { authorId: "did:plc:carol", createdAt: "2026-12-02T03:00:00.000Z", refs: [{ type: "reply", targetId: root.id, targetAuthorId: root.authorId }] });
  return { posts: [root, r1, r2], engagements: [repost(root, "did:plc:dave")] };
}

describe("analyzeDataset", () => {
  test("入力の順と重複した反応に依らず、同じ結果になる", () => {
    const { posts, engagements } = sample();
    const a = analyzeDataset(dataset(posts, engagements), NOW);
    const shuffled = dataset([...posts].reverse(), [...engagements, ...engagements]);
    const b = analyzeDataset(shuffled, NOW);
    expect(b).toEqual(a);
  });

  test("同じ投稿が重なっていても、入力の順に依らず新しく取り直した方を使う", () => {
    const ds = dataset([post("1", { text: "古い本文" })]);
    const newer = { ...ds.posts[0], text: "新しい本文", lastFetchedAt: "2026-12-06T00:00:00.000Z" };
    const a = analyzeDataset({ ...ds, posts: [ds.posts[0], newer] }, NOW);
    const b = analyzeDataset({ ...ds, posts: [newer, ds.posts[0]] }, NOW);
    expect(a).toEqual(b);
    expect(a.platforms.bluesky!.trends.topPosts[0].text).toBe("新しい本文");
  });

  test("空のグラフでも落ちず、指標は null（0 とは書かない）", () => {
    const a = analyzeDataset(dataset([post("1")]), NOW);
    const m = a.platforms.bluesky!.metrics;
    expect(m["network.nodes"]).toBe(0);
    expect(m["network.modularity"]).toBeNull();
    expect(m["network.density"]).toBeNull();
    expect(m["diffusion.largestCascade.structuralVirality"]).toBeNull();
    expect(a.platforms.bluesky!.network.all.graph).toEqual({ nodes: [], links: [] });
  });

  test("返信の木：根に 2 人が返信した形の構造的バイラリティは (1+1+2)/3", () => {
    const a = analyzeDataset(dataset(sample().posts), NOW).platforms.bluesky!;
    expect(a.diffusion.cascades).toEqual({ count: 1, largest: { size: 3, depth: 1, structuralVirality: 1.33 } });
  });

  test("関係の種類ごとに分けて計算する", () => {
    const { posts, engagements } = sample();
    const n = analyzeDataset(dataset(posts, engagements), NOW).platforms.bluesky!.network;
    expect(n.all.edges).toBe(3);
    expect(n.reply.edges).toBe(2);
    expect(n.repost.edges).toBe(1);
    expect(n.quote.edges).toBe(0);
    expect(n.reply.graph).toBeNull();
  });

  test("サービスごとに分け、YouTube は保留、隔離中のレコードは使わない", () => {
    const { posts } = sample();
    const xPost = { ...post("x1", { authorId: "u1" }), platform: "x" as const, id: "100" };
    const ds = dataset([...posts, xPost], [], [run("2026-12-01T00:00:00.000Z", AT), run("2026-12-01T00:00:00.000Z", AT, {}, "x")]);
    ds.posts.push({ ...ds.posts[0], platform: "youtube", id: "yt1" });
    ds.posts[1] = { ...ds.posts[1], lastFetchedAt: null };
    const a = analyzeDataset(ds, NOW);
    expect(Object.keys(a.platforms).sort()).toEqual(["bluesky", "x"]);
    expect(a.platforms.bluesky!.posts).toBe(2);
    expect(a.platforms.x!.posts).toBe(1);
    expect(a.excluded).toEqual({ quarantinedPosts: 1, quarantinedEngagements: 0, platformsOnHold: ["youtube"] });
  });

  test("日別件数：観測していない日は null、観測して該当なしは 0、端の日は partial", () => {
    const posts = [post("1", { createdAt: "2026-12-02T01:00:00.000Z" })];
    // 日本時間 12/1 12:00 〜 12/3 12:00 を観測。12/5 の回は失敗
    const runs = [run("2026-12-01T03:00:00.000Z", "2026-12-03T03:00:00.000Z"), run("2026-12-05T00:00:00.000Z", "2026-12-06T00:00:00.000Z", { status: "retryable_error", effective: null })];
    const a = analyzeDataset(dataset(posts, [], runs), NOW).platforms.bluesky!;
    expect(a.trends.daily).toEqual([
      { date: "2026-12-01", count: 0, partial: true },
      { date: "2026-12-02", count: 1, partial: false },
      { date: "2026-12-03", count: 0, partial: true },
    ]);
    expect(a.observation.coverageGaps).toEqual([{ since: "2026-12-05T00:00:00.000Z", until: "2026-12-06T00:00:00.000Z" }]);
    expect(a.observation.failedRuns).toBe(1);
  });

  test("観測した期間の外の投稿は日別件数に入れず、間の観測していない日は null", () => {
    const posts = [post("1", { createdAt: "2026-12-10T01:00:00.000Z" })];
    const a = analyzeDataset(dataset(posts, [], [run("2026-12-07T15:00:00.000Z", "2026-12-08T15:00:00.000Z")]), NOW).platforms.bluesky!;
    expect(a.trends.daily[0]).toEqual({ date: "2026-12-08", count: 0, partial: false });
    expect(a.trends.daily.slice(1).map((d) => d.count)).toEqual([null, null]);
    expect(a.trends.outsideWindows).toBe(1);
  });
});

describe("期間の計算", () => {
  const w = (since: string, until: string) => ({ since, until });
  test("重なりをまとめ、引き算する", () => {
    expect(mergeWindows([w("b", "d"), w("a", "c"), w("e", "f")])).toEqual([w("a", "d"), w("e", "f")]);
    expect(subtractWindows([w("a", "f")], [w("b", "c"), w("d", "e")])).toEqual([w("a", "b"), w("c", "d"), w("e", "f")]);
  });
});

describe("PublicSummary", () => {
  test("本文・ID・ハンドル・リンクを含まず、語は 5 件以上の投稿に出たものだけ", () => {
    const many = Array.from({ length: MIN_POSTS }, (_, i) =>
      post(`m${i}`, { authorId: `did:plc:user${i}`, text: `脱炭素 政策 https://news.example.com/a #気候 @someone.bsky.social`, links: ["https://news.example.com/a"], createdAt: "2026-12-02T00:00:00.000Z" }),
    );
    const rare = post("rare", { authorId: "did:plc:rare", text: "珍しい固有の語 ひみつ", createdAt: "2026-12-02T00:00:00.000Z" });
    const { posts, engagements } = sample();
    const s = buildPublicSummary(analyzeDataset(dataset([...posts, ...many, rare], engagements), NOW), NOW);
    const json = JSON.stringify(s);
    for (const bad of ["did:plc", "at://", "bsky.app/profile", "example.test", "someone.bsky.social", "珍しい", "本文"]) expect(json).not.toContain(bad);
    const b = s.platforms.bluesky!;
    expect(b.topTerms.map((t) => t.term)).toContain("政策");
    expect(b.topHashtags).toEqual([{ term: "#気候", count: MIN_POSTS }]);
    expect(b.topDomains).toEqual([{ term: "news.example.com", count: MIN_POSTS }]);
    expect(Object.keys(b.metrics).every((k) => METRIC_NAMES.has(k))).toBe(true);
    expect(s.metricNotes["network.modularity"].caveat).toContain("エコーチェンバーの判定値ではない");
  });

  test("CSV に書き出しても、本文・ID・ハンドル・リンクを含まない（集計の値だけ）", () => {
    const many = Array.from({ length: MIN_POSTS }, (_, i) =>
      post(`m${i}`, { authorId: `did:plc:user${i}`, text: `脱炭素 政策 #気候 @someone.bsky.social`, createdAt: "2026-12-02T00:00:00.000Z" }),
    );
    const { posts, engagements } = sample();
    const csv = summaryCsv(buildPublicSummary(analyzeDataset(dataset([...posts, ...many], engagements), NOW), NOW));
    for (const bad of ["did:plc", "at://", "bsky.app/profile", "example.test", "someone.bsky.social", "本文"]) expect(csv).not.toContain(bad);
    const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0]).toBe(SUMMARY_CSV_HEADER.join(","));
    expect(lines.some((l) => l.includes(",bluesky,total,posts,"))).toBe(true);
    expect(lines.some((l) => l.includes(",bluesky,metric,network.modularity,"))).toBe(true);
    expect(lines.some((l) => l.includes(",bluesky,hashtag,#気候,5,"))).toBe(true);
  });

  test("アカウント起点のデータセットは名前も ID も出さない", () => {
    const ds = dataset(sample().posts, [], undefined, "account");
    ds.meta.id = "acct-someone-00000000-20261205";
    ds.meta.label = "@someone.example";
    const s = buildPublicSummary(analyzeDataset(ds, NOW), NOW);
    expect(s.datasetId).toBeNull();
    expect(s.label).toBeNull();
    expect(JSON.stringify(s)).not.toContain("someone");
  });
});

describe("保存と版", () => {
  test("データの版が変わったら、古い分析と公開用の集計は使わない", async () => {
    const ds = dataset(sample().posts);
    saveDataset(ds, { changed: false });
    await analyzeAndSave(ds.meta.id, NOW);
    expect(loadAnalysis(ds.meta.id)?.dataRevision).toBe(1);
    expect(loadPublicSummary(ds.meta.id)?.dataRevision).toBe(1);
    // 版だけ上げる（派生物のファイルは残したまま）
    const meta = JSON.parse(fs.readFileSync(path.join(datasetDir(ds.meta.id), "meta.json"), "utf8"));
    fs.writeFileSync(path.join(datasetDir(ds.meta.id), "meta.json"), JSON.stringify({ ...meta, dataRevision: 2 }));
    expect(loadAnalysis(ds.meta.id)).toBeNull();
    expect(loadPublicSummary(ds.meta.id)).toBeNull();
  });
});

describe("古い写しの復元", () => {
  test("データ・分析を丸ごと戻しても、墓標に当たるものがあれば古い分析を使わず、作り直すと消える", async () => {
    const { forget } = await import("../lifecycle/forget.js");
    const ds = dataset(sample().posts);
    saveDataset(ds, { changed: false });
    await analyzeAndSave(ds.meta.id, NOW);
    const dir = datasetDir(ds.meta.id);
    const backup = Object.fromEntries(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
    const gone = sample().posts[1];
    await forget([`bluesky:${gone.id}`]);
    for (const [f, text] of Object.entries(backup)) fs.writeFileSync(path.join(dir, f), text);
    expect(loadAnalysis(ds.meta.id)).toBeNull();
    expect(loadPublicSummary(ds.meta.id)).toBeNull();
    const { analysis } = await analyzeAndSave(ds.meta.id, NOW);
    expect(JSON.stringify(analysis)).not.toContain(gone.id);
    expect(loadAnalysis(ds.meta.id)).not.toBeNull();
    expect(fs.readFileSync(path.join(dir, "posts.jsonl"), "utf8")).not.toContain(gone.id);
  });
});

describe("設定の frameworks", () => {
  test("登録表にある指標の名前だけを受け付ける", () => {
    expect(() => parseConfig({ frameworks: [{ id: "a", label: "a", metric: "network.modularity", papers: [] }] })).not.toThrow();
    expect(() => parseConfig({ frameworks: [{ id: "a", label: "a", metric: "cascades.structuralVirality", papers: [] }] })).toThrow("登録表");
  });
});

describe("打ち切ったときの取れた期間", () => {
  test("新しい順に取って打ち切ったら、いちばん古い投稿より前は観測していない", async () => {
    const { effectiveWindow } = await import("../adapters/bluesky.js");
    const q = { since: "2026-11-01T00:00:00.000Z", until: "2026-12-05T00:00:00.000Z" };
    const ps = [post("1", { createdAt: "2026-12-03T00:00:00.000Z" }), post("2", { createdAt: "2026-12-04T00:00:00.000Z" })];
    expect(effectiveWindow(q, ps, "limit")).toEqual({ since: "2026-12-03T00:00:00.000Z", until: q.until });
    expect(effectiveWindow(q, ps, null)).toEqual(q);
  });

  test("v1 の記録は、当たったいちばん古い投稿から取得日時までを観測したとみる", () => {
    const ds = dataset([post("1", { createdAt: "2026-12-03T00:00:00.000Z" })], [], []);
    ds.meta.legacy = { since: "2025-12-01T00:00:00.000Z", until: null, collectedAt: "2026-12-05T00:00:00.000Z", queries: {} };
    ds.posts = ds.posts.map((p) => ({ ...p, origins: [] }));
    const a = analyzeDataset(ds, NOW).platforms.bluesky!;
    expect(a.observation.legacy).toBe(true);
    expect(a.observation.windows).toEqual([{ since: "2026-12-03T00:00:00.000Z", until: "2026-12-05T00:00:00.000Z" }]);
    expect(a.trends.daily.length).toBeLessThan(5);
  });
});
