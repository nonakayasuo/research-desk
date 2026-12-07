import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { collect } from "../collect.js";
import { keywordPlan } from "../plan.js";
import type { CodingJev, CodingLabels, CodingSample, CodingSubset } from "../store/coding.js";
import { loadDataset, readJsonl } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { datasetDir, snsRoot } from "../store/paths.js";
import { readTombstoneList } from "../store/tombstones.js";
import { cfg, fakeAdapter, post, readJsonFile, repost, resetSns, writeV1Coding, writeV1Dataset } from "../test-helpers.js";
import type { FetchedPost } from "../types.js";
import { expire } from "./expire.js";
import { forget, parseForgetTarget } from "./forget.js";
import { verify } from "./verify.js";

beforeEach(resetSns);

const T0 = new Date("2026-12-07T00:00:00.000Z");
const at = (iso: string) => () => new Date(iso);
const plan = keywordPlan("例", cfg, { now: T0 });
const quiet = () => {};

/** 投稿 3 件（2 は 1 への返信、3 は 1 を引用）と、1 へのリポスト 1 件を集めておく */
async function seed(posts: FetchedPost[] = defaultPosts()) {
  const [p1] = posts;
  await collect(plan, cfg, { platforms: ["bluesky"], expandTop: 5, expandLimit: 10, pauseMs: 0, log: quiet, now: () => T0 }, [
    fakeAdapter({
      search: (q) => ({ posts, truncated: null, effective: { since: q.since, until: T0.toISOString() } }),
      expand: (p) => ({ posts: [], engagements: p.id === p1.id ? [repost(p1, "did:plc:dave")] : [], truncated: false }),
    }),
  ]);
}

function defaultPosts(): FetchedPost[] {
  const p1 = post("1", { metrics: { reposts: 1, likes: 0, replies: 1, quotes: 1, views: null } });
  return [
    p1,
    post("2", { authorId: "did:plc:bob", refs: [{ type: "reply", targetId: p1.id, targetAuthorId: p1.authorId }] }),
    post("3", { authorId: "did:plc:carol", refs: [{ type: "quote", targetId: p1.id, targetAuthorId: p1.authorId }] }),
  ];
}

/** 分類のデータを v2 の印つきで置く（中身の形は v1 と同じキー） */
function writeCodingV2(items: FetchedPost[]) {
  const dir = writeV1Coding("cb", items);
  const s = readJsonFile<CodingSample>(path.join(dir, "sample.json"));
  fs.writeFileSync(path.join(dir, "sample.json"), JSON.stringify({ ...s, schemaVersion: 2, items: s.items.map((i, n) => ({ ...i, authorId: items[n].authorId })) }));
  return dir;
}

describe("verify", () => {
  test("ID で見つからない投稿は墓標を残し、反応・参照・標本・ラベル・Jev の答え・サブセットから消す。見つかった投稿は期限を延ばす", async () => {
    const posts = defaultPosts();
    await seed(posts);
    const dir = writeCodingV2(posts);
    const gone = posts[0].id;
    const a = fakeAdapter({ lookup: (ids) => ({ found: posts.filter((p) => ids.includes(p.id) && p.id !== gone), missing: ids.filter((i) => i === gone) }) });
    const [r] = await verify(cfg, [a], { now: at("2026-12-08T00:00:00.000Z"), log: quiet });
    expect(r).toMatchObject({ scope: "all", checked: 3, found: 2, deleted: 1, unknown: 0 });

    expect(readTombstoneList()).toMatchObject([{ platform: "bluesky", kind: "post", id: gone, reason: "deleted" }]);
    const ds = loadDataset(plan.id)!;
    expect(ds.posts.map((p) => p.id).sort()).toEqual([posts[1].id, posts[2].id].sort());
    expect(ds.engagements).toEqual([]);
    expect(ds.posts.flatMap((p) => p.refs)).toEqual([]);
    expect(ds.posts[0].lastFetchedAt).toBe("2026-12-08T00:00:00.000Z");
    // 保存したファイルにも残っていない
    expect(fs.readFileSync(path.join(datasetDir(plan.id), "posts.jsonl"), "utf8")).not.toContain(gone);

    const key = `bluesky:${gone}`;
    expect(readJsonFile<CodingSample>(path.join(dir, "sample.json")).items.map((i) => i.key)).not.toContain(key);
    expect(Object.keys(readJsonFile<CodingLabels>(path.join(dir, "labels.json")).coders.main)).not.toContain(key);
    expect(Object.keys(readJsonFile<CodingJev>(path.join(dir, "jev.json")).results)).not.toContain(key);
    expect(readJsonFile<CodingSubset>(path.join(dir, "subsets", "blind.json")).keys).not.toContain(key);
    expect(fs.existsSync(path.join(dir, "report.md"))).toBe(false);
  });

  test("要求そのものが失敗したら、どの投稿も消さず、次回にやり直す", async () => {
    await seed();
    const a = fakeAdapter({
      lookup: () => {
        throw new Error("network down");
      },
    });
    const [r] = await verify(cfg, [a], { now: at("2026-12-08T00:00:00.000Z"), log: quiet });
    expect(r).toMatchObject({ deleted: 0, unknown: 3 });
    expect(loadDataset(plan.id)!.posts).toHaveLength(3);
    expect(readTombstoneList()).toEqual([]);
    // 間隔を待たずに、次の日もまた全件を確かめる
    const again = fakeAdapter({ lookup: (ids) => ({ found: defaultPosts().filter((p) => ids.includes(p.id)), missing: [] }) });
    const [r2] = await verify(cfg, [again], { now: at("2026-12-09T00:00:00.000Z"), log: quiet });
    expect(r2.scope).toBe("all");
  });

  test("25 件ずつに分けて問い合わせる", async () => {
    await seed(Array.from({ length: 30 }, (_, i) => post(String(i))));
    const a = fakeAdapter({ lookup: (ids) => ({ found: [], missing: [] }) });
    await verify(cfg, [a], { now: at("2026-12-08T00:00:00.000Z"), log: quiet });
    expect(a.calls.lookup.map((c) => c.length)).toEqual([25, 5]);
  });

  test("全件が見つからないのは API の異常とみて消さない", async () => {
    await seed(Array.from({ length: 12 }, (_, i) => post(String(i))));
    const [r] = await verify(cfg, [fakeAdapter()], { now: at("2026-12-08T00:00:00.000Z"), log: quiet });
    expect(r.deleted).toBe(0);
    expect(r.note).toContain("API の異常");
    expect(loadDataset(plan.id)!.posts).toHaveLength(12);
  });

  test("Bluesky の全件確認は週 1 回。間のときは何も問い合わせない", async () => {
    await seed();
    const ok = () => fakeAdapter({ lookup: (ids) => ({ found: defaultPosts().filter((p) => ids.includes(p.id)), missing: [] }) });
    await verify(cfg, [ok()], { now: at("2026-12-08T00:00:00.000Z"), log: quiet });
    const mid = ok();
    const [r] = await verify(cfg, [mid], { now: at("2026-12-10T00:00:00.000Z"), log: quiet });
    expect(r.scope).toBe("none");
    expect(mid.calls.lookup).toEqual([]);
    const [r2] = await verify(cfg, [ok()], { now: at("2026-12-15T00:00:00.000Z"), log: quiet });
    expect(r2.scope).toBe("all");
  });

  test("--dry-run は消さない・書かない", async () => {
    await seed();
    const [r] = await verify(cfg, [fakeAdapter({ lookup: (ids) => ({ found: [], missing: ids.slice(0, 1) }) })], { dryRun: true, now: at("2026-12-08T00:00:00.000Z"), log: quiet });
    expect(r.deleted).toBe(1);
    expect(loadDataset(plan.id)!.posts).toHaveLength(3);
    expect(readTombstoneList()).toEqual([]);
  });
});

describe("forget", () => {
  test("書き方：投稿とアカウント", () => {
    expect(parseForgetTarget("bluesky:at://did:plc:a/app.bsky.feed.post/1")).toEqual({ platform: "bluesky", kind: "post", id: "at://did:plc:a/app.bsky.feed.post/1" });
    expect(parseForgetTarget("bluesky:account:did:plc:a")).toEqual({ platform: "bluesky", kind: "account", id: "did:plc:a" });
    expect(() => parseForgetTarget("mastodon:1")).toThrow();
    expect(() => parseForgetTarget("bluesky:account:")).toThrow();
  });

  test("アカウントの削除は、その人の投稿・反応・その人の投稿への反応と参照を、v1 のデータセットからも消す", async () => {
    const posts = defaultPosts();
    await seed(posts);
    const v1dir = writeV1Dataset("kw-v1-20261101", [posts[0], post("9", { authorId: "did:plc:erin" })], [repost(posts[0], "did:plc:erin")]);
    const r = await forget(["bluesky:account:did:plc:alice"]);
    expect(r.posts).toBe(2);
    const ds = loadDataset(plan.id)!;
    expect(ds.posts.map((p) => p.authorId).sort()).toEqual(["did:plc:bob", "did:plc:carol"]);
    expect(ds.engagements).toEqual([]);
    expect(ds.posts.flatMap((p) => p.refs)).toEqual([]);
    // v1 は形式を変えずに消す
    const meta = readJsonFile<{ schemaVersion?: number }>(path.join(v1dir, "meta.json"));
    expect(meta.schemaVersion).toBeUndefined();
    expect(readJsonl<FetchedPost>(path.join(v1dir, "posts.jsonl")).map((p) => p.authorId)).toEqual(["did:plc:erin"]);
    expect(readJsonl(path.join(v1dir, "engagements.jsonl"))).toEqual([]);
    const stones = readTombstoneList();
    expect(stones[0]).toMatchObject({ kind: "account", id: "did:plc:alice", reason: "request" });
    // アカウント単位で消えた投稿も、投稿の墓標に残る
    expect(stones.filter((t) => t.kind === "post").map((t) => t.id).sort()).toEqual([posts[0].id, post("1").id].filter((v, i, a) => a.indexOf(v) === i).sort());
  });

  test("消したあとで古い写しを戻しても、読み込みで外れ、次の expire で消し直す（分類のデータも）", async () => {
    const posts = defaultPosts();
    await seed(posts);
    const codingDir = writeCodingV2(posts);
    const dsDir = datasetDir(plan.id);
    const backupPosts = fs.readFileSync(path.join(dsDir, "posts.jsonl"), "utf8");
    const backupSample = fs.readFileSync(path.join(codingDir, "sample.json"), "utf8");
    await forget([`bluesky:${posts[1].id}`]);
    // 古い写しを戻してしまう
    fs.writeFileSync(path.join(dsDir, "posts.jsonl"), backupPosts);
    fs.writeFileSync(path.join(codingDir, "sample.json"), backupSample);
    expect(loadDataset(plan.id)!.posts.map((p) => p.id)).not.toContain(posts[1].id);
    const r = await expire({ now: new Date("2026-12-08T00:00:00.000Z") });
    expect(r.buried).toBe(1);
    expect(fs.readFileSync(path.join(dsDir, "posts.jsonl"), "utf8")).not.toContain(posts[1].id);
    expect(readJsonFile<CodingSample>(path.join(codingDir, "sample.json")).items.map((i) => i.key)).not.toContain(`bluesky:${posts[1].id}`);
  });
});

describe("expire", () => {
  test("期限切れの投稿と、それへの反応を消す。分類のデータは元の投稿が残っていないものを消す", async () => {
    const posts = defaultPosts();
    await seed(posts);
    const dir = writeCodingV2(posts);
    // 1 だけ取り直して期限を延ばす
    await collect(plan, cfg, { platforms: ["bluesky"], expandTop: 0, expandLimit: 0, pauseMs: 0, log: quiet, now: at("2027-06-01T00:00:00.000Z") }, [
      fakeAdapter({ search: (q) => ({ posts: [posts[0]], truncated: null, effective: { since: q.since, until: "2027-06-01T00:00:00.000Z" } }) }),
    ]);
    const r = await expire({ now: new Date("2027-12-08T00:00:00.000Z") });
    expect(r).toMatchObject({ posts: 2, engagements: 1 });
    expect(loadDataset(plan.id)!.posts.map((p) => p.id)).toEqual([posts[0].id]);
    expect(readJsonFile<CodingSample>(path.join(dir, "sample.json")).items.map((i) => i.key)).toEqual([`bluesky:${posts[0].id}`]);
  });

  test("期限前は何も変えない（版も上げない）", async () => {
    await seed();
    const before = loadDataset(plan.id)!.meta.dataRevision;
    const r = await expire({ now: new Date("2026-12-08T00:00:00.000Z") });
    expect(r).toMatchObject({ datasets: 0, posts: 0, engagements: 0 });
    expect(loadDataset(plan.id)!.meta.dataRevision).toBe(before);
  });
});

describe("lock", () => {
  test("止まったプロセスの残したロックは外して取る。入れ子に呼べる", async () => {
    const dir = path.join(snsRoot(), ".lock");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ pid: 999999, at: new Date().toISOString() }));
    const v = await withLock(() => withLock(() => 42), { timeoutMs: 2000 });
    expect(v).toBe(42);
    expect(fs.existsSync(dir)).toBe(false);
  });

  test("生きているプロセスのロックは待つ", async () => {
    const dir = path.join(snsRoot(), ".lock");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ pid: process.ppid, at: new Date().toISOString() }));
    await expect(withLock(() => 1, { timeoutMs: 300 })).rejects.toThrow("ほかの処理");
    fs.rmSync(dir, { recursive: true });
  });
});
