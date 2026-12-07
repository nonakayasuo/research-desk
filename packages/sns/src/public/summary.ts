// 外に出してよい集計（PublicSummary、§8）。Discord・CSV・サイト・スライド・撮影用の画面はこれだけを使う。
//
// 入れないもの：本文、投稿・アカウントの ID、ハンドル、プロフィール、投稿へのリンク、個人ごとの順位、
// 個人単位のネットワーク図、アカウント起点のデータセットの名前と ID（@handle を含むため）。
// 語・ハッシュタグ・ドメインは、MIN_POSTS 件以上の投稿に出たものだけを出す（少数の投稿から本人が分からないように）。

import type { AnalysisResult } from "../analysis/analyze.js";
import { METRICS } from "../analysis/metrics.js";
import type { DailyCount } from "../analysis/trends.js";
import type { TermCount } from "../analysis/text.js";
import type { DatasetKind, Platform, TruncateReason, Window } from "../types.js";

export const MIN_POSTS = 5;

export type PublicPlatformSummary = {
  posts: number;
  engagements: number;
  metrics: Record<string, number | null>;
  daily: DailyCount[];
  topTerms: TermCount[];
  topHashtags: TermCount[];
  topDomains: TermCount[];
  /** 観測した範囲と限界（値と一緒に必ず出す） */
  observation: {
    windows: Window[];
    coverageGaps: Window[];
    truncatedRuns: number;
    truncationReasons: TruncateReason[];
    expansionsTruncated: number;
    failedExpansions: number;
    legacy: boolean;
  };
};

export type PublicSummary = {
  schemaVersion: 1;
  /** アカウント起点のデータセットは null（ID に @handle を含むため） */
  datasetId: string | null;
  kind: DatasetKind;
  /** キーワード・記事の見出し。アカウント起点は null */
  label: string | null;
  dataRevision: number;
  generatedAt: string;
  platforms: Partial<Record<Platform, PublicPlatformSummary>>;
  excluded: AnalysisResult["excluded"];
  /** 指標の意味と注意書き（値だけが独り歩きしないように） */
  metricNotes: Record<string, { label: string; caveat: string }>;
};

const common = (xs: TermCount[]) => xs.filter((t) => t.count >= MIN_POSTS);

export function buildPublicSummary(a: AnalysisResult, now = new Date()): PublicSummary {
  const account = a.kind === "account";
  const platforms: PublicSummary["platforms"] = {};
  for (const [platform, p] of Object.entries(a.platforms) as [Platform, NonNullable<AnalysisResult["platforms"][Platform]>][]) {
    const o = p.observation;
    platforms[platform] = {
      posts: p.posts,
      engagements: p.engagements,
      metrics: { ...p.metrics },
      daily: p.trends.daily.map((d) => ({ ...d })),
      topTerms: common(p.trends.topTerms),
      topHashtags: common(p.trends.topHashtags),
      topDomains: common(p.trends.topDomains),
      observation: {
        windows: o.windows,
        coverageGaps: o.coverageGaps,
        truncatedRuns: o.truncatedRuns,
        truncationReasons: o.truncationReasons,
        expansionsTruncated: o.expansionsTruncated,
        failedExpansions: o.failedExpansions,
        legacy: o.legacy,
      },
    };
  }
  return {
    schemaVersion: 1,
    datasetId: account ? null : a.datasetId,
    kind: a.kind,
    label: account ? null : a.label,
    dataRevision: a.dataRevision,
    generatedAt: now.toISOString(),
    platforms,
    excluded: a.excluded,
    metricNotes: Object.fromEntries(METRICS.map((m) => [m.name, { label: m.label, caveat: m.caveat }])),
  };
}
