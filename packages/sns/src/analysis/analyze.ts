// データセットの分析（内部用。第三者の本文・ID・ハンドルを含むので、手元の画面だけで使う）。§9。
// - サービスごと・関係の種類ごとに計算する
// - 隔離中（v1 から移して取り直せていない）のレコードは使わない
// - YouTube は分析を保留する（独自の指標づくりに条件があるため。§6）
// - 入力の順・重複に依らない結果にする

import { engagementKey, postKey, PLATFORMS, type DatasetKind, type Platform } from "../types.js";
import { isQuarantined, type Dataset } from "../store/dataset.js";
import { analyzeDiffusion, type DiffusionResult } from "./diffusion.js";
import { metricValues } from "./metrics.js";
import { analyzeNetwork, RELATIONS, type NetworkResult, type RelationScope } from "./network.js";
import { observationOf, type ObservationSummary } from "./observation.js";
import { analyzeTrends, isSearchHit, type TrendsResult } from "./trends.js";

/** 分析を保留するサービス */
export const ANALYSIS_ON_HOLD: Platform[] = ["youtube"];

export type PlatformAnalysis = {
  posts: number;
  engagements: number;
  observation: ObservationSummary;
  trends: TrendsResult;
  diffusion: DiffusionResult;
  network: Record<RelationScope, NetworkResult>;
};

export type AnalysisResult = {
  schemaVersion: 1;
  datasetId: string;
  kind: DatasetKind;
  label: string;
  /** どの版のデータから作ったか。データセットの版と合わなければ使わない */
  dataRevision: number;
  analyzedAt: string;
  excluded: { quarantinedPosts: number; quarantinedEngagements: number; platformsOnHold: Platform[] };
  platforms: Partial<Record<Platform, PlatformAnalysis & { metrics: Record<string, number | null> }>>;
};

/** 同じキーが重なっていたら、最後に取り直したもの（同じなら中身の順）を残す。入力の順に依らない */
function dedupe<T extends { lastFetchedAt: string | null }>(xs: T[], key: (x: T) => string): T[] {
  const m = new Map<string, T>();
  const rank = (x: T) => `${x.lastFetchedAt ?? ""}\u0000${JSON.stringify(x)}`;
  for (const x of xs) {
    const k = key(x);
    const have = m.get(k);
    if (!have || rank(x) > rank(have)) m.set(k, x);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
}

export function analyzeDataset(ds: Dataset, now = new Date()): AnalysisResult {
  const posts = dedupe(ds.posts, postKey);
  const engagements = dedupe(ds.engagements, engagementKey);
  const livePosts = posts.filter((p) => !isQuarantined(p));
  const liveEngagements = engagements.filter((e) => !isQuarantined(e));
  // 検索語そのものは話題語から外す（どの投稿にも含まれていて情報にならない）
  const queries = ds.meta.kind === "account" ? [] : [ds.meta.label];

  const present = new Set<Platform>([...livePosts.map((p) => p.platform), ...liveEngagements.map((e) => e.platform)]);
  for (const run of ds.meta.runs) for (const p of Object.keys(run.platforms) as Platform[]) present.add(p);
  const onHold = PLATFORMS.filter((p) => ANALYSIS_ON_HOLD.includes(p) && present.has(p));

  const platforms: AnalysisResult["platforms"] = {};
  for (const platform of PLATFORMS) {
    if (!present.has(platform) || ANALYSIS_ON_HOLD.includes(platform)) continue;
    const ps = livePosts.filter((p) => p.platform === platform);
    const es = liveEngagements.filter((e) => e.platform === platform);
    const oldest = ps
      .filter(isSearchHit)
      .map((p) => p.createdAt)
      .filter((t) => !Number.isNaN(new Date(t).getTime()))
      .sort()[0];
    const observation = observationOf(ds.meta, platform, { oldestSearchHit: oldest ? new Date(oldest).toISOString() : null });
    const network = Object.fromEntries(
      (["all", ...RELATIONS] as RelationScope[]).map((scope) => [scope, analyzeNetwork(ps, es, scope, queries)]),
    ) as Record<RelationScope, NetworkResult>;
    const a: PlatformAnalysis = {
      posts: ps.length,
      engagements: es.length,
      observation,
      trends: analyzeTrends(ps, observation, queries),
      diffusion: analyzeDiffusion(ps, es),
      network,
    };
    platforms[platform] = { ...a, metrics: metricValues(a) };
  }

  return {
    schemaVersion: 1,
    datasetId: ds.meta.id,
    kind: ds.meta.kind,
    label: ds.meta.label,
    dataRevision: ds.meta.dataRevision,
    analyzedAt: now.toISOString(),
    excluded: {
      quarantinedPosts: posts.length - livePosts.length,
      quarantinedEngagements: engagements.length - liveEngagements.length,
      platformsOnHold: onHold,
    },
    platforms,
  };
}
