// 消すと決めた投稿・アカウントを、すべての写しから消す（§5）。
// 投稿・反応・派生物（分析・公開用の集計）・標本・ラベル・下書き・Jev の答え・サブセット・レポート。
// 削除の依頼は 24 時間以内の対応が要るので、v1（移す前）のデータセットと分類のデータからも、形式を変えずに消す。

import fs from "node:fs";
import path from "node:path";
import { purgeCodingKeys } from "../store/coding.js";
import { DERIVED_FILES, listDatasetIds, readJson, readJsonl, recount, writeJson, writeJsonl, type Dataset } from "../store/dataset.js";
import { datasetDir } from "../store/paths.js";
import { accountKey, postKey, type DatasetMeta, type Platform, type PostRef } from "../types.js";

export type PurgeTarget = { posts: Set<string>; accounts: Set<string> };

export type PurgeReport = { datasets: number; posts: number; engagements: number; coding: number };

type RawPost = { platform: Platform; id: string; authorId: string; refs?: PostRef[] };
type RawEngagement = { platform: Platform; actorId: string; targetId: string; targetAuthorId: string | null };

const postHit = (t: PurgeTarget, p: RawPost) => t.posts.has(postKey(p)) || t.accounts.has(accountKey(p.platform, p.authorId));

const engagementHit = (t: PurgeTarget, e: RawEngagement) =>
  t.accounts.has(accountKey(e.platform, e.actorId)) ||
  t.posts.has(postKey({ platform: e.platform, id: e.targetId })) ||
  (e.targetAuthorId !== null && t.accounts.has(accountKey(e.platform, e.targetAuthorId)));

/** 残る投稿の refs から、消した投稿・アカウントを指すものを外す（ID も写しのうち） */
function scrubRefs<T extends RawPost>(p: T, t: PurgeTarget): { post: T; changed: boolean } {
  if (!p.refs?.length) return { post: p, changed: false };
  const refs = p.refs.filter(
    (r) =>
      !t.posts.has(postKey({ platform: p.platform, id: r.targetId })) &&
      !(r.targetAuthorId !== null && t.accounts.has(accountKey(p.platform, r.targetAuthorId))),
  );
  return refs.length === p.refs.length ? { post: p, changed: false } : { post: { ...p, refs }, changed: true };
}

/** ロックの中で呼ぶ */
export function purgeEverywhere(target: PurgeTarget, now = new Date().toISOString()): PurgeReport {
  const report: PurgeReport = { datasets: 0, posts: 0, engagements: 0, coding: 0 };
  if (!target.posts.size && !target.accounts.size) return report;
  const removedKeys = new Set<string>();

  for (const id of listDatasetIds()) {
    const dir = datasetDir(id);
    const meta = readJson<DatasetMeta | { schemaVersion?: number }>(path.join(dir, "meta.json"));
    if (!meta) continue;
    const posts = readJsonl<RawPost>(path.join(dir, "posts.jsonl"));
    const engagements = readJsonl<RawEngagement>(path.join(dir, "engagements.jsonl"));
    let changed = false;
    const keptPosts: RawPost[] = [];
    for (const p of posts) {
      if (postHit(target, p)) {
        removedKeys.add(postKey(p));
        report.posts++;
        changed = true;
        continue;
      }
      const s = scrubRefs(p, target);
      if (s.changed) changed = true;
      keptPosts.push(s.post);
    }
    const keptEngagements = engagements.filter((e) => !engagementHit(target, e));
    if (keptEngagements.length !== engagements.length) {
      report.engagements += engagements.length - keptEngagements.length;
      changed = true;
    }
    if (!changed) continue;
    report.datasets++;
    for (const f of DERIVED_FILES) fs.rmSync(path.join(dir, f), { force: true });
    writeJsonl(path.join(dir, "posts.jsonl"), keptPosts);
    writeJsonl(path.join(dir, "engagements.jsonl"), keptEngagements);
    if ((meta as { schemaVersion?: number }).schemaVersion === 2) {
      const m = meta as DatasetMeta;
      m.dataRevision += 1;
      m.updatedAt = now;
      m.counts = recount({ meta: m, posts: keptPosts, engagements: keptEngagements } as unknown as Dataset);
      writeJson(path.join(dir, "meta.json"), m);
    } else {
      // v1 は形式を変えない。分析（analysis.json）は消したので、古い道具で作り直す
    }
  }

  report.coding = purgeCodingKeys((key, authorId) => {
    if (target.posts.has(key) || removedKeys.has(key)) return true;
    if (!authorId) return false;
    const platform = key.slice(0, key.indexOf(":")) as Platform;
    return target.accounts.has(accountKey(platform, authorId));
  });
  return report;
}
