import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { collect, coverageGap, runFailed } from "./collect.js";
import { BudgetError, HttpError } from "./http.js";
import { keywordPlan } from "./plan.js";
import { loadDataset, V1DatasetError } from "./store/dataset.js";
import { datasetDir } from "./store/paths.js";
import { addTombstones } from "./store/tombstones.js";
import { cfg, fakeAdapter, post, repost, resetSns, writeV1Dataset } from "./test-helpers.js";

beforeEach(resetSns);

const T0 = new Date("2026-12-07T00:00:00.000Z");
const T1 = new Date("2026-12-14T00:00:00.000Z");
const plan = (now = T0) => keywordPlan("気候 偽情報", cfg, { now });
const opts = (now: Date) => ({ platforms: ["bluesky" as const], expandTop: 5, expandLimit: 10, pauseMs: 0, log: () => {}, now: () => now });

describe("collect", () => {
  test("検索と展開の両方で拾った投稿は origins に両方を持ち、件数は保存した一意の数", async () => {
    const seed = post("1", { metrics: { reposts: 1, likes: 0, replies: 0, quotes: 0, views: null } });
    const reply = post("2", { authorId: "did:plc:bob" });
    const a = fakeAdapter({
      search: (q) => ({ posts: [seed, reply], truncated: "limit", effective: { since: q.since, until: T0.toISOString() } }),
      expand: () => ({ posts: [reply], engagements: [repost(seed, "did:plc:carol")], truncated: false }),
    });
    const { dataset, run } = await collect(plan(), cfg, opts(T0), [a]);
    const r = dataset.posts.find((p) => p.id === reply.id)!;
    expect(r.origins).toEqual(["expand", "search"]);
    expect(r.observations.map((o) => o.method).sort()).toEqual(["expand", "search"]);
    expect(dataset.meta.counts.bluesky).toEqual({ posts: 2, engagements: 1 });
    expect(dataset.meta.dataRevision).toBe(1);
    expect(r.expiresAt).toBe("2027-12-07T00:00:00.000Z");
    expect(run.platforms.bluesky).toMatchObject({ status: "success", truncated: "limit", matchStrategy: "keyword", runCounts: { found: 2, expanded: 1, engagements: 1 } });
  });

  test("期限を延ばすのは取り直せたレコードだけ", async () => {
    const p1 = post("1");
    const p2 = post("2");
    const first = fakeAdapter({ search: (q) => ({ posts: [p1, p2], truncated: null, effective: { since: q.since, until: T0.toISOString() } }) });
    await collect(plan(), cfg, opts(T0), [first]);
    const second = fakeAdapter({ search: (q) => ({ posts: [p1], truncated: null, effective: { since: q.since, until: T1.toISOString() } }) });
    const { dataset } = await collect(plan(), cfg, opts(T1), [second]);
    const byId = new Map(dataset.posts.map((p) => [p.id, p]));
    expect(byId.get(p1.id)!.lastFetchedAt).toBe(T1.toISOString());
    expect(byId.get(p1.id)!.firstFetchedAt).toBe(T0.toISOString());
    expect(byId.get(p2.id)!.lastFetchedAt).toBe(T0.toISOString());
    expect(byId.get(p2.id)!.expiresAt).toBe("2027-12-07T00:00:00.000Z");
    expect(dataset.meta.runs).toHaveLength(2);
  });

  test("墓標のある投稿・アカウントは取り込まない", async () => {
    const gone = post("1");
    const byBanned = post("2", { authorId: "did:plc:banned" });
    addTombstones([
      { platform: "bluesky", kind: "post", id: gone.id, reason: "deleted", at: T0.toISOString() },
      { platform: "bluesky", kind: "account", id: "did:plc:banned", reason: "request", at: T0.toISOString() },
    ]);
    const a = fakeAdapter({ search: (q) => ({ posts: [gone, byBanned, post("3")], truncated: null, effective: { since: q.since, until: T0.toISOString() } }) });
    const { dataset } = await collect(plan(), cfg, opts(T0), [a]);
    expect(dataset.posts.map((p) => p.id)).toEqual([post("3").id]);
  });

  test("同じ ID の v1 のデータセットには書き足さず、通信もしない", async () => {
    writeV1Dataset(plan().id, [post("1")]);
    const a = fakeAdapter();
    await expect(collect(plan(), cfg, opts(T0), [a])).rejects.toBeInstanceOf(V1DatasetError);
    expect(a.calls.search).toBe(0);
  });

  test("状態：該当なし・展開の一部失敗・5xx・4xx", async () => {
    const empty = await collect(plan(), cfg, opts(T0), [fakeAdapter()]);
    expect(empty.run.platforms.bluesky!.status).toBe("success_empty");

    const seed = post("9", { metrics: { reposts: 2, likes: 0, replies: 0, quotes: 0, views: null } });
    const partial = await collect(plan(), cfg, opts(T0), [
      fakeAdapter({
        search: (q) => ({ posts: [seed], truncated: null, effective: { since: q.since, until: T0.toISOString() } }),
        expand: () => {
          throw new HttpError(500, "boom");
        },
      }),
    ]);
    expect(partial.run.platforms.bluesky).toMatchObject({ status: "partial", failedExpansions: [seed.id] });

    // 要求の上限：検索でも展開の途中でも skipped（失敗ではない。取れた分は保存し、次回にやり直す）
    const budgetSearch = await collect(plan(), cfg, opts(T0), [
      fakeAdapter({
        search: () => {
          throw new BudgetError("上限");
        },
      }),
    ]);
    expect(budgetSearch.run.platforms.bluesky).toMatchObject({ status: "skipped", reason: "上限" });
    expect(runFailed(budgetSearch.run)).toBe(false);
    const seeds = ["7", "8"].map((n) => post(n, { metrics: { reposts: Number(n), likes: 0, replies: 0, quotes: 0, views: null } }));
    let expands = 0;
    const budgetExpand = await collect(plan(), cfg, opts(T0), [
      fakeAdapter({
        search: (q) => ({ posts: seeds, truncated: null, effective: { since: q.since, until: T0.toISOString() } }),
        expand: () => {
          expands++;
          throw new BudgetError("上限");
        },
      }),
    ]);
    expect(expands).toBe(1);
    expect(budgetExpand.run.platforms.bluesky).toMatchObject({ status: "skipped", failedExpansions: [seeds[1].id, seeds[0].id] });
    expect(seeds.every((x) => budgetExpand.dataset.posts.some((p) => p.id === x.id))).toBe(true); // 取れた分は保存する

    const fail = (status: number) =>
      fakeAdapter({
        search: () => {
          throw new HttpError(status, `HTTP ${status}`);
        },
      });
    const r5 = await collect(plan(), cfg, opts(T0), [fail(503)]);
    expect(r5.run.platforms.bluesky!.status).toBe("retryable_error");
    expect(r5.run.platforms.bluesky!.coverageGap).toEqual([]);
    expect(runFailed(r5.run)).toBe(true);
    const r4 = await collect(plan(), cfg, opts(T0), [fail(400)]);
    expect(r4.run.platforms.bluesky!.status).toBe("permanent_error");
  });

  test("データが変わったら古い派生物（分析・公開用の集計）を消し、版を上げる", async () => {
    const a = fakeAdapter({ search: (q) => ({ posts: [post("1")], truncated: null, effective: { since: q.since, until: T0.toISOString() } }) });
    await collect(plan(), cfg, opts(T0), [a]);
    const dir = datasetDir(plan().id);
    fs.writeFileSync(path.join(dir, "analysis.json"), "{}");
    fs.writeFileSync(path.join(dir, "public-summary.json"), "{}");
    await collect(plan(), cfg, opts(T1), [a]);
    expect(fs.existsSync(path.join(dir, "analysis.json"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "public-summary.json"))).toBe(false);
    expect(loadDataset(plan().id)!.meta.dataRevision).toBe(2);
  });
});

describe("coverageGap", () => {
  const w = (since: string, until: string) => ({ since, until });
  test("求めた期間のうち取れなかった前後を返す。取れなければ全体", () => {
    expect(coverageGap(w("2026-12-01", "2026-12-10"), w("2026-12-03", "2026-12-10"))).toEqual([w("2026-12-01", "2026-12-03")]);
    expect(coverageGap(w("2026-12-01", "2026-12-10"), w("2026-12-01", "2026-12-10"))).toEqual([]);
    expect(coverageGap(w("2026-12-01", "2026-12-10"), null)).toEqual([w("2026-12-01", "2026-12-10")]);
  });
});
