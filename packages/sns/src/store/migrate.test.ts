import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { forget } from "../lifecycle/forget.js";
import { expire } from "../lifecycle/expire.js";
import { verify } from "../lifecycle/verify.js";
import { collect } from "../collect.js";
import { cfg, fakeAdapter, post, readJsonFile, repost, resetSns, writeV1Coding, writeV1Dataset } from "../test-helpers.js";
import type { CodingDrafts, CodingJev, CodingLabels, CodingSample } from "./coding.js";
import { datasetVersion, isQuarantined, loadDataset } from "./dataset.js";
import { migrate } from "./migrate.js";
import { addTombstones } from "./tombstones.js";
import type { CollectPlan } from "../plan.js";

beforeEach(resetSns);

const ID = "kw-気候変動-20261108";
const NOW = new Date("2026-12-20T00:00:00.000Z");
const quiet = () => {};

function fixture() {
  const p1 = { ...post("1", { metrics: { reposts: 1, likes: 0, replies: 0, quotes: 0, views: null } }), origin: "search" as const };
  const p2 = { ...post("2", { authorId: "did:plc:bob" }), origin: "expand" as const };
  const p3 = post("3", { authorId: "did:plc:carol" });
  writeV1Dataset(ID, [p1, p2, p3], [repost(p1, "did:plc:dave")]);
  const coding = writeV1Coding("cb", [p1, p2], ["bluesky:at://unknown/app.bsky.feed.post/x"]);
  return { p1, p2, p3, coding };
}

describe("migrate", () => {
  test("--apply が無ければ数えるだけで書かない", async () => {
    fixture();
    const r = await migrate({ apply: false, now: NOW });
    expect(r).toMatchObject({ datasets: 1, posts: 3, engagements: 1, codebooks: 1, labels: 2, drafts: 2, jev: 2, jevDropped: 1 });
    expect(datasetVersion(ID)).toBe(1);
  });

  test("投稿・反応は隔離で移し、ラベルは来歴不明・本文のハッシュつき、本文の分からない Jev の答えは移さない", async () => {
    const { p1, p2, coding } = fixture();
    await migrate({ apply: true, now: NOW });
    const ds = loadDataset(ID)!;
    expect(ds.meta).toMatchObject({ schemaVersion: 2, migratedAt: NOW.toISOString(), dataRevision: 1, legacy: { collectedAt: "2026-11-08T00:00:00.000Z" } });
    expect(ds.posts.every(isQuarantined)).toBe(true);
    expect(ds.engagements.every(isQuarantined)).toBe(true);
    expect(ds.posts.find((p) => p.id === p1.id)!.origins).toEqual(["search"]);
    expect(ds.posts.find((p) => p.id === p2.id)!.origins).toEqual(["expand"]);

    const sample = readJsonFile<CodingSample>(path.join(coding, "sample.json"));
    expect(sample.schemaVersion).toBe(2);
    expect(sample.items.map((i) => i.authorId)).toEqual(["did:plc:alice", "did:plc:bob"]);
    const labels = readJsonFile<CodingLabels>(path.join(coding, "labels.json"));
    const l = labels.coders.main[`bluesky:${p1.id}`];
    expect(l.provenance).toBe("v1-unknown");
    expect(l.textHash).toBe(sample.items[0].textHash);
    const drafts = readJsonFile<CodingDrafts>(path.join(coding, "drafts.json"));
    expect(drafts.drafts[`bluesky:${p1.id}`]).toEqual({ answers: { q1: "yes" }, textHash: sample.items[0].textHash });
    const jev = readJsonFile<CodingJev>(path.join(coding, "jev.json"));
    expect(Object.keys(jev.results)).toHaveLength(2);
    expect(jev.questionsHash).toBe("abc");
    expect(fs.existsSync(path.join(coding, "report.md"))).toBe(false);

    // 2 回目は何もしない
    expect(await migrate({ apply: true, now: NOW })).toMatchObject({ datasets: 0, codebooks: 0 });
  });

  test("墓標に当たるものは移さない", async () => {
    const { p2, coding } = fixture();
    addTombstones([{ platform: "bluesky", kind: "account", id: "did:plc:bob", reason: "request", at: NOW.toISOString() }]);
    const r = await migrate({ apply: true, now: NOW });
    expect(r.buried).toBe(1);
    expect(loadDataset(ID)!.posts.map((p) => p.id)).not.toContain(p2.id);
    expect(readJsonFile<CodingSample>(path.join(coding, "sample.json")).items.map((i) => i.key)).not.toContain(`bluesky:${p2.id}`);
  });

  test("隔離は verify で取り直せた投稿から解け、30 日で解けなかったものは消える。反応は次の展開で解ける", async () => {
    const { p1, p2, p3 } = fixture();
    await migrate({ apply: true, now: NOW });
    await verify(cfg, [fakeAdapter({ lookup: (ids) => ({ found: [p1, p3].filter((p) => ids.includes(p.id)), missing: [] }) })], {
      now: () => new Date("2026-12-21T00:00:00.000Z"),
      log: quiet,
    });
    const ds = loadDataset(ID)!;
    expect(ds.posts.filter(isQuarantined).map((p) => p.id)).toEqual([p2.id]);
    // 反応は展開で同じものが見えたら解ける（同じ ID のデータセットに取り直す）
    const plan: CollectPlan = { id: ID, kind: "keyword", label: "例", articleId: null, articleUrl: null, sourceDomain: null, lang: "ja", queries: { bluesky: { query: { text: "例", since: "2026-12-01T00:00:00.000Z", limit: 10 }, matchStrategy: "keyword" } } };
    await collect(plan, cfg, { platforms: ["bluesky"], expandTop: 5, expandLimit: 10, pauseMs: 0, log: quiet, now: () => new Date("2026-12-22T00:00:00.000Z") }, [
      fakeAdapter({
        search: (q) => ({ posts: [p1], truncated: null, effective: { since: q.since, until: "2026-12-22T00:00:00.000Z" } }),
        expand: () => ({ posts: [], engagements: [repost(p1, "did:plc:dave")], truncated: false }),
      }),
    ]);
    expect(loadDataset(ID)!.engagements.filter(isQuarantined)).toEqual([]);

    const r = await expire({ now: new Date("2027-01-20T00:00:00.000Z") });
    expect(r.posts).toBe(1);
    expect(loadDataset(ID)!.posts.map((p) => p.id).sort()).toEqual([p1.id, p3.id].sort());
  });

  test("移したあとの削除の依頼は、標本・ラベル・下書き・Jev の答えまで届く", async () => {
    const { p1, coding } = fixture();
    await migrate({ apply: true, now: NOW });
    const r = await forget([`bluesky:account:${p1.authorId}`]);
    expect(r.coding).toBeGreaterThan(0);
    const key = `bluesky:${p1.id}`;
    expect(readJsonFile<CodingSample>(path.join(coding, "sample.json")).items.map((i) => i.key)).not.toContain(key);
    expect(readJsonFile<CodingLabels>(path.join(coding, "labels.json")).coders.main[key]).toBeUndefined();
    expect(readJsonFile<CodingDrafts>(path.join(coding, "drafts.json")).drafts[key]).toBeUndefined();
    expect(readJsonFile<CodingJev>(path.join(coding, "jev.json")).results[key]).toBeUndefined();
  });
});
