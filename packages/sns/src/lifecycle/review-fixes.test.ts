// Codex のレビュー（PR 2）で見つかった穴の再発を防ぐテスト
import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { collect } from "../collect.js";
import { HttpError } from "../http.js";
import { keywordPlan } from "../plan.js";
import type { CodingSample, CodingSubset } from "../store/coding.js";
import { loadDataset, readJsonl } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { migrate } from "../store/migrate.js";
import { datasetDir, datasetsRoot, snsRoot } from "../store/paths.js";
import { addTombstones } from "../store/tombstones.js";
import { cfg, fakeAdapter, post, readJsonFile, repost, resetSns, writeV1Coding, writeV1Dataset } from "../test-helpers.js";
import type { FetchedPost } from "../types.js";
import { expire } from "./expire.js";
import { forget } from "./forget.js";
import { verify } from "./verify.js";

beforeEach(resetSns);
const quiet = () => {};
const T0 = new Date("2026-12-07T00:00:00.000Z");

async function save(query: string, posts: FetchedPost[], now: Date, expand?: (p: FetchedPost) => { posts: FetchedPost[]; engagements: ReturnType<typeof repost>[]; truncated: boolean }) {
  const plan = keywordPlan(query, cfg, { now: T0 });
  await collect(plan, cfg, { platforms: ["bluesky"], expandTop: 5, expandLimit: 10, pauseMs: 0, log: quiet, now: () => now }, [
    fakeAdapter({ search: (q) => ({ posts, truncated: null, effective: { since: q.since, until: now.toISOString() } }), expand }),
  ]);
  return plan.id;
}

describe("データセットをまたぐ削除と期限", () => {
  test("期限切れの投稿への参照と反応は、別のデータセットからも外す（どこかで取り直されていれば残す）", async () => {
    const parent = post("p", { metrics: { reposts: 1, likes: 0, replies: 0, quotes: 0, views: null } });
    const a = await save("a", [parent], T0);
    const child = post("c", { authorId: "did:plc:bob", refs: [{ type: "reply", targetId: parent.id, targetAuthorId: parent.authorId }] });
    const later = new Date("2027-06-01T00:00:00.000Z");
    // b は後から取り直したので残る。c は a と同じ時に取ったので、parent も child も期限切れになる
    const b = await save("b", [child], later);
    const c = await save("c", [child, parent], T0);
    await expire({ now: new Date("2027-12-08T00:00:00.000Z") });
    expect(loadDataset(a)!.posts).toEqual([]);
    expect(loadDataset(b)!.posts[0].refs).toEqual([]);
    expect(loadDataset(c)!.posts).toEqual([]);
  });

  test("アカウントの削除は、相手の分からない参照（targetAuthorId: null）も、別のデータセットの反応も外す", async () => {
    const theirs = post("t", { authorId: "did:plc:gone" });
    await save("a", [theirs], T0);
    const mine = post("m", { refs: [{ type: "quote", targetId: theirs.id, targetAuthorId: null }], metrics: { reposts: 1, likes: 0, replies: 0, quotes: 0, views: null } });
    const b = await save("b", [mine], T0, () => ({ posts: [], engagements: [{ ...repost(theirs, "did:plc:x"), targetAuthorId: null }], truncated: false }));
    await forget(["bluesky:account:did:plc:gone"]);
    const ds = loadDataset(b)!;
    expect(ds.posts[0].refs).toEqual([]);
    expect(ds.engagements).toEqual([]);
  });

  test("消した起点の ID は実行の記録（展開に失敗した起点）からも外す", async () => {
    const seed = post("s", { metrics: { reposts: 1, likes: 0, replies: 0, quotes: 0, views: null } });
    const id = await save("a", [seed], T0, () => {
      throw new HttpError(500, "x");
    });
    expect(loadDataset(id)!.meta.runs[0].platforms.bluesky!.failedExpansions).toEqual([seed.id]);
    await forget([`bluesky:${seed.id}`]);
    expect(JSON.stringify(readJsonFile(path.join(datasetDir(id), "meta.json")))).not.toContain(seed.id);
  });
});

describe("古い写しの復元", () => {
  test("戻したあとの収集が空でも、墓標で外した分を変更として扱い、古い派生物を消す", async () => {
    const p = post("1");
    const id = await save("a", [p], T0);
    const dir = datasetDir(id);
    const backup = fs.readFileSync(path.join(dir, "posts.jsonl"), "utf8");
    await forget([`bluesky:${p.id}`]);
    fs.writeFileSync(path.join(dir, "posts.jsonl"), backup);
    fs.writeFileSync(path.join(dir, "analysis.json"), JSON.stringify({ text: p.text }));
    const before = loadDataset(id)!.meta.dataRevision;
    await save("a", [], T0);
    expect(fs.existsSync(path.join(dir, "analysis.json"))).toBe(false);
    expect(loadDataset(id)!.meta.dataRevision).toBe(before + 1);
    expect(fs.readFileSync(path.join(dir, "posts.jsonl"), "utf8")).not.toContain(p.id);
  });
});

describe("v1 を触らない", () => {
  test("verify で消えた投稿は、v1 のデータセットと v1 の分類のデータからは消さない（消すのは削除の依頼だけ）", async () => {
    const p = post("1");
    await save("a", [p], T0);
    const v1 = writeV1Dataset("kw-v1-20261101", [p]);
    const coding = writeV1Coding("old", [p]);
    await verify(cfg, [fakeAdapter({ lookup: (ids) => ({ found: [], missing: ids }) })], { now: () => T0, log: quiet });
    expect(readJsonl(path.join(v1, "posts.jsonl"))).toHaveLength(1);
    expect(readJsonFile<CodingSample>(path.join(coding, "sample.json")).items).toHaveLength(1);
    await expire({ now: T0 });
    expect(readJsonFile<CodingSample>(path.join(coding, "sample.json")).items).toHaveLength(1);
  });

  test("関係のない v1 のデータセットがあっても、v2 の分類のデータの期限切れは消す", async () => {
    const p = post("1");
    await save("a", [p], T0);
    writeV1Dataset("kw-v1-20261101", [post("other")]);
    const coding = writeV1Coding("cb", [p]);
    const s = readJsonFile<CodingSample>(path.join(coding, "sample.json"));
    fs.writeFileSync(path.join(coding, "sample.json"), JSON.stringify({ ...s, schemaVersion: 2 }));
    await expire({ now: new Date("2028-01-01T00:00:00.000Z") });
    expect(readJsonFile<CodingSample>(path.join(coding, "sample.json")).items).toEqual([]);
  });
});

describe("migrate", () => {
  test("墓標に当たる投稿は、サブセットからも外して移す", async () => {
    const p = post("1");
    writeV1Dataset("kw-v1-20261101", [p, post("2")]);
    const coding = writeV1Coding("cb", [p, post("2")]);
    addTombstones([{ platform: "bluesky", kind: "post", id: p.id, reason: "request", at: T0.toISOString() }]);
    await migrate({ apply: true, now: T0 });
    expect(readJsonFile<CodingSubset>(path.join(coding, "subsets", "blind.json")).keys).toEqual([`bluesky:${post("2").id}`]);
  });
});

describe("lock", () => {
  test("同じプロセスの中の並行した呼び出しも順に待つ（入れ子とは区別する）", async () => {
    let inside = 0;
    let overlap = false;
    const job = () =>
      withLock(async () => {
        inside++;
        if (inside > 1) overlap = true;
        await new Promise((r) => setTimeout(r, 30));
        inside--;
      });
    await Promise.all([job(), job(), job()]);
    expect(overlap).toBe(false);
  });

  test("生きている持ち主のロックは、古くても奪わない", async () => {
    const dir = path.join(snsRoot(), ".lock");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "owner.json"), JSON.stringify({ pid: process.ppid, token: "other", at: "2000-01-01T00:00:00.000Z" }));
    await expect(withLock(() => 1, { timeoutMs: 300 })).rejects.toThrow("ほかの処理");
    expect(fs.existsSync(dir)).toBe(true);
    fs.rmSync(dir, { recursive: true });
  });
});

describe("パス", () => {
  test("sns/ の下のシンボリックリンクは通さない", async () => {
    fs.mkdirSync(datasetsRoot(), { recursive: true });
    const outside = fs.mkdtempSync(path.join(snsRoot(), "..", "outside-"));
    fs.symlinkSync(outside, path.join(datasetsRoot(), "kw-link-20261207"));
    expect(() => datasetDir("kw-link-20261207")).toThrow("シンボリックリンク");
    fs.rmSync(outside, { recursive: true });
  });
});

describe("2 回目のレビュー", () => {
  test("アカウントの墓標で取り込まなかった起点の ID も、実行の記録に残さない", async () => {
    addTombstones([{ platform: "bluesky", kind: "account", id: "did:plc:gone", reason: "request", at: T0.toISOString() }]);
    const seed = post("s", { authorId: "did:plc:gone", metrics: { reposts: 1, likes: 0, replies: 0, quotes: 0, views: null } });
    const id = await save("a", [seed], T0, () => {
      throw new HttpError(500, "x");
    });
    expect(JSON.stringify(readJsonFile(path.join(datasetDir(id), "meta.json")))).not.toContain(seed.id);
  });

  test("サブセットのフォルダがリンクなら、migrate は書かずに止まる。sns/ 自身がリンクでも止まる", async () => {
    const p = post("1");
    writeV1Dataset("kw-v1-20261101", [p]);
    const coding = writeV1Coding("cb", [p]);
    const outside = fs.mkdtempSync(path.join(snsRoot(), "..", "outside-"));
    fs.writeFileSync(path.join(outside, "blind.json"), JSON.stringify({ name: "blind", keys: ["x"] }));
    fs.rmSync(path.join(coding, "subsets"), { recursive: true });
    fs.symlinkSync(outside, path.join(coding, "subsets"));
    await expect(migrate({ apply: true, now: T0 })).rejects.toThrow("シンボリックリンク");
    expect(readJsonFile<{ keys: string[] }>(path.join(outside, "blind.json")).keys).toEqual(["x"]);

    resetSns();
    const real = fs.mkdtempSync(path.join(snsRoot(), "..", "real-sns-"));
    fs.symlinkSync(real, snsRoot());
    await expect(expire({ now: T0 })).rejects.toThrow("シンボリックリンク");
    fs.unlinkSync(snsRoot());
    fs.rmSync(real, { recursive: true });
    fs.rmSync(outside, { recursive: true });
  });
});

describe("3 回目のレビュー", () => {
  test("data/ の下のリンクは一覧の時点で止める。ロックの owner.json がリンクでも読まない", async () => {
    const outside = fs.mkdtempSync(path.join(snsRoot(), "..", "outside-"));
    fs.mkdirSync(datasetsRoot(), { recursive: true });
    fs.symlinkSync(outside, path.join(datasetsRoot(), "kw-link-20261207"));
    await expect(expire({ now: T0 })).rejects.toThrow("シンボリックリンク");
    fs.unlinkSync(path.join(datasetsRoot(), "kw-link-20261207"));

    const lock = path.join(snsRoot(), ".lock");
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(outside, "owner.json"), JSON.stringify({ pid: process.ppid, token: "x", at: T0.toISOString() }));
    fs.symlinkSync(path.join(outside, "owner.json"), path.join(lock, "owner.json"));
    await expect(withLock(() => 1, { timeoutMs: 300 })).rejects.toThrow("シンボリックリンク");
    fs.rmSync(lock, { recursive: true });
    fs.rmSync(outside, { recursive: true });
  });

  test("migrate は、墓標に当たる投稿への返信・引用の参照も外して移す", async () => {
    const gone = post("g");
    const reply = post("r", { authorId: "did:plc:bob", refs: [{ type: "reply", targetId: gone.id, targetAuthorId: gone.authorId }] });
    writeV1Dataset("kw-v1-20261101", [gone, reply]);
    addTombstones([{ platform: "bluesky", kind: "post", id: gone.id, reason: "request", at: T0.toISOString() }]);
    await migrate({ apply: true, now: T0 });
    expect(fs.readFileSync(path.join(datasetDir("kw-v1-20261101"), "posts.jsonl"), "utf8")).not.toContain(gone.id);
  });
});

describe("4 回目のレビュー", () => {
  test("アカウントの墓標だけでも、相手の分からない参照・反応を外す（Bluesky は投稿 ID から投稿者が分かる）", async () => {
    const theirs = post("t", { authorId: "did:plc:gone" });
    const quote = post("q", { refs: [{ type: "quote", targetId: theirs.id, targetAuthorId: null }] });
    writeV1Dataset("kw-v1-20261101", [quote], [{ ...repost(theirs, "did:plc:x"), targetAuthorId: null }]);
    addTombstones([{ platform: "bluesky", kind: "account", id: "did:plc:gone", reason: "request", at: T0.toISOString() }]);
    await migrate({ apply: true, now: T0 });
    // 読み込みで外れるだけでなく、保存したファイルにも残らない
    const dir = datasetDir("kw-v1-20261101");
    expect(fs.readFileSync(path.join(dir, "posts.jsonl"), "utf8")).not.toContain(theirs.id);
    expect(fs.readFileSync(path.join(dir, "engagements.jsonl"), "utf8")).not.toContain(theirs.id);
  });
});
