// 観測の範囲と限界（§9）。分析の値の横に必ず出す。
// 実行の記録（runs）から、実際に取れた期間・取れなかった期間・打ち切り・展開の失敗をサービスごとにまとめる。

import type { DatasetMeta, Platform, TruncateReason, Window } from "../types.js";

export type ObservationSummary = {
  /** 検索を行った回数（失敗した回を除く） */
  runs: number;
  lastRunAt: string | null;
  /** 実際に取れた期間（重なりはまとめる）。この外は「観測していない」 */
  windows: Window[];
  /** 求めたのに取れなかった期間（どの回でも取れなかった部分） */
  coverageGaps: Window[];
  /** 件数・ページの上限で打ち切った回の数と理由 */
  truncatedRuns: number;
  truncationReasons: TruncateReason[];
  /** 展開で上限に当たった起点の数・展開に失敗した起点の数（延べ） */
  expansionsTruncated: number;
  failedExpansions: number;
  /** 失敗した回（retryable_error・permanent_error）の数 */
  failedRuns: number;
  /**
   * v1 から移したデータ。v1 は打ち切りの有無を残していないので、取れた期間は
   * 「検索で当たったいちばん古い投稿 〜 v1 の取得日時」と控えめに見る
   */
  legacy: boolean;
};

/** 期間の重なりをまとめる */
export function mergeWindows(ws: Window[]): Window[] {
  const sorted = ws.filter((w) => w.since < w.until).sort((a, b) => a.since.localeCompare(b.since) || a.until.localeCompare(b.until));
  const out: Window[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w.since <= last.until) {
      if (w.until > last.until) last.until = w.until;
    } else out.push({ ...w });
  }
  return out;
}

/** a から b を引いた期間 */
export function subtractWindows(a: Window[], b: Window[]): Window[] {
  let rest = mergeWindows(a);
  for (const cut of mergeWindows(b)) {
    const next: Window[] = [];
    for (const w of rest) {
      if (cut.until <= w.since || cut.since >= w.until) {
        next.push(w);
        continue;
      }
      if (cut.since > w.since) next.push({ since: w.since, until: cut.since });
      if (cut.until < w.until) next.push({ since: cut.until, until: w.until });
    }
    rest = next;
  }
  return rest;
}

export function observationOf(meta: DatasetMeta, platform: Platform, opts: { oldestSearchHit?: string | null } = {}): ObservationSummary {
  const s: ObservationSummary = {
    runs: 0,
    lastRunAt: null,
    windows: [],
    coverageGaps: [],
    truncatedRuns: 0,
    truncationReasons: [],
    expansionsTruncated: 0,
    failedExpansions: 0,
    failedRuns: 0,
    legacy: false,
  };
  const effective: Window[] = [];
  const requested: Window[] = [];
  const reasons = new Set<TruncateReason>();
  for (const run of meta.runs) {
    const pr = run.platforms[platform];
    if (!pr) continue;
    if (pr.status === "retryable_error" || pr.status === "permanent_error") {
      s.failedRuns++;
      if (pr.requested) requested.push(pr.requested);
      continue;
    }
    if (pr.status === "skipped") continue;
    s.runs++;
    if (!s.lastRunAt || run.finishedAt > s.lastRunAt) s.lastRunAt = run.finishedAt;
    if (pr.requested) requested.push(pr.requested);
    if (pr.effective) effective.push(pr.effective);
    if (pr.truncated) {
      s.truncatedRuns++;
      reasons.add(pr.truncated);
    }
    s.expansionsTruncated += pr.expansionsTruncated;
    s.failedExpansions += pr.failedExpansions.length;
  }
  if (!s.runs && meta.legacy) {
    s.legacy = true;
    const until = meta.legacy.until ?? meta.legacy.collectedAt;
    const since = opts.oldestSearchHit && opts.oldestSearchHit > meta.legacy.since ? opts.oldestSearchHit : meta.legacy.since;
    // 当たった投稿が無ければ、どこまで見えていたかは分からないので、観測した期間は無しとする
    if (opts.oldestSearchHit) effective.push({ since, until });
  }
  s.windows = mergeWindows(effective);
  s.coverageGaps = subtractWindows(requested, s.windows);
  s.truncationReasons = [...reasons].sort();
  return s;
}
