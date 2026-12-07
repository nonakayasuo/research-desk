// v1（移植元の形式）のデータセットを、v2 の形に読み替える。書き込まない。
// - sns:migrate は「隔離」で読み替えて保存する（v1 には投稿ごとの取得日時が無いので、取り直せるまで使わない）
// - 画面は、移すまでのあいだ v1 を読むだけで見せる。v1 は古い道具が管理しているので隔離にせず、
//   v1 の取得日時を最後に取った日時とみる（画面には「v1 の記録」と出す）
// どちらでも墓標に当たるものは外す

import path from "node:path";
import { engagementKey, type DatasetKind, type DatasetMeta, type FetchedEngagement, type FetchedPost, type Platform, type SnsEngagement, type SnsPost } from "../types.js";
import { readJson, readJsonl, recount, textHash, type Dataset } from "./dataset.js";
import { datasetDir } from "./paths.js";
import { isEngagementBuried, isPostBuried, withoutBuriedRefs, type Tombstones } from "./tombstones.js";

export type V1Meta = {
  id: string;
  kind: DatasetKind;
  label: string;
  queries?: Partial<Record<Platform, string>>;
  articleId?: string | null;
  articleUrl?: string | null;
  sourceDomain?: string | null;
  lang?: string | null;
  since: string;
  until?: string | null;
  collectedAt: string;
};
export type V1Post = FetchedPost & { origin?: "search" | "expand" };

export type V1Read = {
  dataset: Dataset;
  /** v1 のファイルにあった投稿すべて（墓標に当たるものも。移行で標本の本文を引くため） */
  rawPosts: V1Post[];
  /** 墓標に当たって外した件数 */
  buried: number;
};

export function readV1Dataset(id: string, tombstones: Tombstones, opts: { quarantine: boolean; now: string }): V1Read | null {
  const dir = datasetDir(id);
  const v1 = readJson<V1Meta>(path.join(dir, "meta.json"));
  if (!v1) return null;
  const fetchedAt = opts.quarantine ? null : v1.collectedAt;
  let buried = 0;
  const rawPosts = readJsonl<V1Post>(path.join(dir, "posts.jsonl"));
  const posts: SnsPost[] = [];
  for (const p of rawPosts) {
    if (isPostBuried(tombstones, p)) {
      buried++;
      continue;
    }
    const { origin, ...rest } = p;
    posts.push({
      // 消した投稿・アカウントへの返信・引用の参照も外す
      ...withoutBuriedRefs({ ...rest, refs: rest.refs ?? [] }, tombstones),
      origins: origin ? [origin] : [],
      observations: [],
      textHash: textHash(p.text ?? ""),
      firstFetchedAt: fetchedAt,
      lastFetchedAt: fetchedAt,
      expiresAt: null,
    });
  }
  const seen = new Set<string>();
  const engagements: SnsEngagement[] = [];
  for (const e of readJsonl<FetchedEngagement>(path.join(dir, "engagements.jsonl"))) {
    if (isEngagementBuried(tombstones, e)) {
      buried++;
      continue;
    }
    if (seen.has(engagementKey(e))) continue;
    seen.add(engagementKey(e));
    engagements.push({ ...e, observations: [], firstFetchedAt: fetchedAt, lastFetchedAt: fetchedAt, expiresAt: null });
  }
  const meta: DatasetMeta = {
    schemaVersion: 2,
    id: v1.id,
    kind: v1.kind,
    label: v1.label,
    articleId: v1.articleId ?? null,
    articleUrl: v1.articleUrl ?? null,
    sourceDomain: v1.sourceDomain ?? null,
    lang: v1.lang ?? null,
    dataRevision: 1,
    createdAt: v1.collectedAt,
    updatedAt: opts.now,
    migratedAt: opts.now,
    runs: [],
    counts: {},
    legacy: { since: v1.since, until: v1.until ?? null, collectedAt: v1.collectedAt, queries: v1.queries ?? {} },
  };
  const dataset: Dataset = { meta, posts, engagements };
  meta.counts = recount(dataset);
  return { dataset, rawPosts, buried };
}
