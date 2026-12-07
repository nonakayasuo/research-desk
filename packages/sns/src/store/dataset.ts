// データセットの読み書き（形式 v2）。§3。
//
//   data/<ID>/meta.json          schemaVersion・検索条件・実行の履歴（runs）・dataRevision
//   data/<ID>/posts.jsonl        投稿（1 行 1 件）
//   data/<ID>/engagements.jsonl  反応
//   data/<ID>/analysis.json など 派生物。投稿・反応が変わったら消し、作り直す

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@research-desk/shared";
import {
  engagementKey,
  postKey,
  type DatasetMeta,
  type FetchedEngagement,
  type FetchedPost,
  type Observation,
  type Platform,
  type SnsEngagement,
  type SnsPost,
} from "../types.js";
import { datasetDir, datasetsRoot, safeSnsPath } from "./paths.js";
import { isEngagementBuried, isPostBuried, isPostIdBuried, loadTombstones, withoutBuriedRefs, type Tombstones } from "./tombstones.js";

export type Dataset = { meta: DatasetMeta; posts: SnsPost[]; engagements: SnsEngagement[] };

/** 分析・公開用の集計など、投稿と反応から作り直せるファイル */
export const DERIVED_FILES = ["analysis.json", "public-summary.json"];

/** 観測の記録は新しいものから残す（取り直すたびに増え続けないように） */
const MAX_OBSERVATIONS = 50;

export class V1DatasetError extends Error {
  constructor(readonly id: string) {
    super(`データセット ${id} は古い形式（v1）です。bun run sns:migrate で移すまで、このコマンドでは扱いません`);
  }
}

export function textHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export function readJsonl<T>(file: string): T[] {
  safeSnsPath(file);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

export function writeJsonl(file: string, rows: unknown[]): void {
  safeSnsPath(file);
  writeFileAtomic(file, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}

export function readJson<T>(file: string): T | null {
  safeSnsPath(file);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : null;
}

export function writeJson(file: string, data: unknown): void {
  safeSnsPath(file);
  writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
}

/** 保存されているデータセットの ID（meta.json のあるフォルダだけ。ID に使えない名前は飛ばす） */
export function listDatasetIds(): string[] {
  const root = safeSnsPath(datasetsRoot());
  if (!fs.existsSync(root)) return [];
  const ids: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    // リンクは止める（たどって外を読み書きしない）。ID に使えない名前のフォルダや、ファイルは飛ばす
    if (entry.isSymbolicLink()) throw new Error(`シンボリックリンクは使えません: ${path.join(root, entry.name)}`);
    if (!entry.isDirectory()) continue;
    let dir: string;
    try {
      dir = datasetDir(entry.name);
    } catch {
      continue;
    }
    if (fs.existsSync(safeSnsPath(path.join(dir, "meta.json")))) ids.push(entry.name);
  }
  return ids.sort();
}

/** sns/ の下のファイルを消す（リンクを通さない） */
export function removeFile(file: string): void {
  fs.rmSync(safeSnsPath(file), { force: true });
}

/** 1 = 移植元の形式、2 = この形式、null = 無い */
export function datasetVersion(id: string): 1 | 2 | null {
  const meta = readJson<{ schemaVersion?: number }>(path.join(datasetDir(id), "meta.json"));
  if (!meta) return null;
  return meta.schemaVersion === 2 ? 2 : 1;
}

/**
 * v2 のデータセットを読む。墓標に当たる投稿・反応は読み込んだ時点で外す
 * （古い写しを戻してしまっても、消したものが分析や画面に出ないように）
 */
export function loadDataset(id: string, tombstones: Tombstones = loadTombstones()): Dataset | null {
  return loadDatasetChecked(id, tombstones)?.dataset ?? null;
}

/**
 * 読み込んで、墓標で外したものがあったかも返す。外したものがあれば、保存のときに版を上げて古い派生物を消す
 */
export function loadDatasetChecked(id: string, tombstones: Tombstones = loadTombstones()): { dataset: Dataset; dropped: boolean } | null {
  const dir = datasetDir(id);
  const meta = readJson<DatasetMeta>(path.join(dir, "meta.json"));
  if (!meta) return null;
  if (meta.schemaVersion !== 2) throw new V1DatasetError(id);
  const rawPosts = readJsonl<SnsPost>(path.join(dir, "posts.jsonl"));
  const rawEngagements = readJsonl<SnsEngagement>(path.join(dir, "engagements.jsonl"));
  let dropped = false;
  const posts = rawPosts
    .filter((p) => !isPostBuried(tombstones, p))
    .map((p) => {
      const s = withoutBuriedRefs(p, tombstones);
      if (s !== p) dropped = true;
      return s;
    });
  const engagements = rawEngagements.filter((e) => !isEngagementBuried(tombstones, e));
  if (posts.length !== rawPosts.length || engagements.length !== rawEngagements.length) dropped = true;
  const dataset = { meta, posts, engagements };
  if (scrubRuns(meta, (platform, pid) => isPostIdBuried(tombstones, platform, pid))) dropped = true;
  return { dataset, dropped };
}

/** 実行の記録（展開に失敗した起点）から、消した投稿の ID を外す。返り値: 変えたか */
export function scrubRuns(meta: DatasetMeta, gone: (platform: Platform, id: string) => boolean): boolean {
  let changed = false;
  for (const run of meta.runs ?? []) {
    for (const [platform, pr] of Object.entries(run.platforms)) {
      if (!pr?.failedExpansions?.length) continue;
      const keep = pr.failedExpansions.filter((id) => !gone(platform as Platform, id));
      if (keep.length !== pr.failedExpansions.length) {
        pr.failedExpansions = keep;
        changed = true;
      }
    }
  }
  return changed;
}

export function recount(ds: Dataset): DatasetMeta["counts"] {
  const counts: DatasetMeta["counts"] = {};
  for (const p of ds.posts) (counts[p.platform] ??= { posts: 0, engagements: 0 }).posts++;
  for (const e of ds.engagements) (counts[e.platform] ??= { posts: 0, engagements: 0 }).engagements++;
  return counts;
}

/** 書き出す（ロックの中で呼ぶ）。changed なら dataRevision を上げ、古い派生物を消す */
export function saveDataset(ds: Dataset, opts: { changed: boolean; now?: string }): void {
  const dir = datasetDir(ds.meta.id);
  fs.mkdirSync(dir, { recursive: true });
  const now = opts.now ?? new Date().toISOString();
  if (opts.changed) {
    ds.meta.dataRevision += 1;
    for (const f of DERIVED_FILES) removeFile(path.join(dir, f));
  }
  ds.meta.updatedAt = now;
  ds.meta.counts = recount(ds);
  writeJsonl(path.join(dir, "posts.jsonl"), ds.posts);
  writeJsonl(path.join(dir, "engagements.jsonl"), ds.engagements);
  // meta は最後に書く（途中で止まっても、版が上がらないまま古い派生物が残ることはない。派生物は先に消している）
  writeJson(path.join(dir, "meta.json"), ds.meta);
}

/** その投稿を「取り直せた」として反映する。期限を延ばすのはこのレコードだけ */
export function refreshPost(prev: SnsPost | undefined, fetched: FetchedPost, obs: Observation, expiresAt: string): SnsPost {
  const origin = obs.method === "lookup" ? null : obs.method;
  const origins = new Set(prev?.origins ?? []);
  if (origin) origins.add(origin);
  return {
    ...fetched,
    origins: [...origins].sort(),
    observations: [...(prev?.observations ?? []), obs].slice(-MAX_OBSERVATIONS),
    textHash: textHash(fetched.text),
    firstFetchedAt: prev ? prev.firstFetchedAt : obs.at,
    lastFetchedAt: obs.at,
    expiresAt,
  };
}

export function refreshEngagement(prev: SnsEngagement | undefined, fetched: FetchedEngagement, obs: Observation, expiresAt: string): SnsEngagement {
  return {
    ...fetched,
    observations: [...(prev?.observations ?? []), obs].slice(-MAX_OBSERVATIONS),
    firstFetchedAt: prev ? prev.firstFetchedAt : obs.at,
    lastFetchedAt: obs.at,
    expiresAt,
  };
}

export type FetchedBatch = {
  posts: { post: FetchedPost; method: "search" | "expand" | "lookup" }[];
  engagements: FetchedEngagement[];
};

/**
 * 取れた投稿・反応をデータセットに重ねる。墓標に当たるものは入れない。
 * 返り値: 何か変わったか
 */
export function mergeFetched(
  ds: Dataset,
  batch: FetchedBatch,
  ctx: { runId: string; at: string; expiry: (p: FetchedPost | FetchedEngagement) => string; tombstones: Tombstones },
): boolean {
  let changed = false;
  const posts = new Map(ds.posts.map((p) => [postKey(p), p]));
  for (const { post, method } of batch.posts) {
    if (isPostBuried(ctx.tombstones, post)) continue;
    const k = postKey(post);
    posts.set(k, refreshPost(posts.get(k), withoutBuriedRefs(post, ctx.tombstones), { runId: ctx.runId, method, at: ctx.at }, ctx.expiry(post)));
    changed = true;
  }
  const engagements = new Map(ds.engagements.map((e) => [engagementKey(e), e]));
  for (const e of batch.engagements) {
    if (isEngagementBuried(ctx.tombstones, e)) continue;
    const k = engagementKey(e);
    engagements.set(k, refreshEngagement(engagements.get(k), e, { runId: ctx.runId, method: "expand", at: ctx.at }, ctx.expiry(e)));
    changed = true;
  }
  ds.posts = [...posts.values()];
  ds.engagements = [...engagements.values()];
  return changed;
}

/** 隔離中（v1 から移して、まだ取り直せていない）か */
export const isQuarantined = (r: { lastFetchedAt: string | null }) => r.lastFetchedAt === null;
