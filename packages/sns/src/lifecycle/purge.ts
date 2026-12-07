// 消すと決めた投稿・アカウントを、すべての写しから消す（§5）。
// 投稿・反応・参照・実行の記録・派生物（分析・公開用の集計）・標本・ラベル・下書き・Jev の答え・サブセット・レポート。
// v1（移す前）のデータは、削除の依頼（forget）のときだけ形式を変えずに消す。確かめ（verify）や期限では触らない
// （古い道具がまだ書いているかもしれないため。設計 §5）。

import fs from "node:fs";
import path from "node:path";
import { codingVersion, purgeCodingKeys } from "../store/coding.js";
import { DERIVED_FILES, datasetVersion, listDatasetIds, readJson, readJsonl, recount, scrubRuns, writeJson, writeJsonl, type Dataset } from "../store/dataset.js";
import { datasetDir } from "../store/paths.js";
import { accountKey, postKey, type DatasetMeta, type Platform, type PostRef } from "../types.js";

export type PurgeTarget = { posts: Set<string>; accounts: Set<string> };

export type PurgeReport = {
  datasets: number;
  posts: number;
  engagements: number;
  coding: number;
  /** 消した投稿のキー（アカウント単位の削除で消えた投稿を含む）。墓標を足すのに使う */
  removedPostKeys: string[];
};

type RawPost = { platform: Platform; id: string; authorId: string; refs?: PostRef[] };
type RawEngagement = { platform: Platform; actorId: string; targetId: string; targetAuthorId: string | null };

const postHit = (t: PurgeTarget, p: RawPost) => t.posts.has(postKey(p)) || t.accounts.has(accountKey(p.platform, p.authorId));

const engagementHit = (t: PurgeTarget, e: RawEngagement) =>
  t.accounts.has(accountKey(e.platform, e.actorId)) ||
  t.posts.has(postKey({ platform: e.platform, id: e.targetId })) ||
  (e.targetAuthorId !== null && t.accounts.has(accountKey(e.platform, e.targetAuthorId)));

/** 消した投稿・アカウントを指す参照を外す */
export function scrubRefs<T extends RawPost>(p: T, t: PurgeTarget): T {
  if (!p.refs?.length) return p;
  const refs = p.refs.filter(
    (r) =>
      !t.posts.has(postKey({ platform: p.platform, id: r.targetId })) &&
      !(r.targetAuthorId !== null && t.accounts.has(accountKey(p.platform, r.targetAuthorId))),
  );
  return refs.length === p.refs.length ? p : { ...p, refs };
}

/** ロックの中で呼ぶ */
export function purgeEverywhere(target: PurgeTarget, opts: { now?: string; includeV1: boolean }): PurgeReport {
  const now = opts.now ?? new Date().toISOString();
  const report: PurgeReport = { datasets: 0, posts: 0, engagements: 0, coding: 0, removedPostKeys: [] };
  if (!target.posts.size && !target.accounts.size) return report;
  const ids = listDatasetIds().filter((id) => opts.includeV1 || datasetVersion(id) === 2);

  // 1 回目：消える投稿を、データセットをまたいで集める（アカウント単位の削除で消える投稿 ID を、参照・反応の判定にも使う）
  const expanded: PurgeTarget = { posts: new Set(target.posts), accounts: target.accounts };
  for (const id of ids) {
    for (const p of readJsonl<RawPost>(path.join(datasetDir(id), "posts.jsonl"))) {
      if (postHit(target, p)) expanded.posts.add(postKey(p));
    }
  }

  // 2 回目：消す
  for (const id of ids) {
    const dir = datasetDir(id);
    const meta = readJson<DatasetMeta | { schemaVersion?: number }>(path.join(dir, "meta.json"));
    if (!meta) continue;
    const posts = readJsonl<RawPost>(path.join(dir, "posts.jsonl"));
    const engagements = readJsonl<RawEngagement>(path.join(dir, "engagements.jsonl"));
    let changed = false;
    const keptPosts: RawPost[] = [];
    for (const p of posts) {
      if (postHit(expanded, p)) {
        report.posts++;
        changed = true;
        continue;
      }
      const s = scrubRefs(p, expanded);
      if (s !== p) changed = true;
      keptPosts.push(s);
    }
    const keptEngagements = engagements.filter((e) => !engagementHit(expanded, e));
    if (keptEngagements.length !== engagements.length) {
      report.engagements += engagements.length - keptEngagements.length;
      changed = true;
    }
    const v2 = (meta as { schemaVersion?: number }).schemaVersion === 2;
    if (v2 && scrubRuns(meta as DatasetMeta, (platform, pid) => expanded.posts.has(postKey({ platform, id: pid })))) changed = true;
    if (!changed) continue;
    report.datasets++;
    for (const f of DERIVED_FILES) fs.rmSync(path.join(dir, f), { force: true });
    writeJsonl(path.join(dir, "posts.jsonl"), keptPosts);
    writeJsonl(path.join(dir, "engagements.jsonl"), keptEngagements);
    if (v2) {
      const m = meta as DatasetMeta;
      m.dataRevision += 1;
      m.updatedAt = now;
      m.counts = recount({ meta: m, posts: keptPosts, engagements: keptEngagements } as unknown as Dataset);
      writeJson(path.join(dir, "meta.json"), m);
    }
    // v1 は形式を変えない（meta.json も触らない）。分析（analysis.json）は消したので、古い道具で作り直す
  }

  report.coding = purgeCodingKeys(
    (key, authorId) => {
      if (expanded.posts.has(key)) return true;
      if (!authorId) return false;
      const platform = key.slice(0, key.indexOf(":")) as Platform;
      return target.accounts.has(accountKey(platform, authorId));
    },
    opts.includeV1 ? undefined : (cb) => codingVersion(cb) === 2,
  );
  report.removedPostKeys = [...expanded.posts];
  return report;
}
