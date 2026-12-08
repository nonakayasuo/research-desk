// 検索 → 展開 → 保存（§3・§7）。分析は呼ばない（分析が無くても収集は動く）。
// 通信はロックの外で済ませ、保存の直前にロックを取って墓標を確かめてから書く。

import { randomUUID } from "node:crypto";
import type { Adapter } from "./adapters/types.js";
import { expiryFrom, type SnsConfig } from "./config.js";
import { BudgetError, errorKind, sleep } from "./http.js";
import type { CollectPlan } from "./plan.js";
import { datasetVersion, loadDatasetChecked, mergeFetched, saveDataset, scrubRuns, V1DatasetError, type Dataset, type FetchedBatch } from "./store/dataset.js";
import { withLock } from "./store/lock.js";
import { isPostBuried, isPostIdBuried, loadTombstones } from "./store/tombstones.js";
import type { DatasetMeta, FetchedEngagement, FetchedPost, Platform, PlatformRun, Run, Window } from "./types.js";

export type CollectOptions = {
  platforms: Platform[];
  expandTop: number;
  expandLimit: number;
  log?: (msg: string) => void;
  now?: () => Date;
  /** 展開のあいだに空ける時間（テストでは 0） */
  pauseMs?: number;
};

/** 反応の大きさ。展開の起点を選ぶ順に使う */
export function engagementScore(p: FetchedPost): number {
  const m = p.metrics;
  return m.reposts + m.quotes + m.replies + m.likes * 0.2;
}

/** 求めた期間のうち、取れなかった部分 */
export function coverageGap(requested: Window, effective: Window | null): Window[] {
  if (!effective) return [requested];
  const gaps: Window[] = [];
  if (effective.since > requested.since) gaps.push({ since: requested.since, until: effective.since });
  if (effective.until < requested.until) gaps.push({ since: effective.until, until: requested.until });
  return gaps;
}

function emptyRun(status: PlatformRun["status"], reason?: string): PlatformRun {
  return {
    status,
    ...(reason ? { reason } : {}),
    coverageGap: [],
    truncated: null,
    failedExpansions: [],
    expansionsTruncated: 0,
    runCounts: { found: 0, expanded: 0, engagements: 0 },
  };
}

function newMeta(plan: CollectPlan, now: string): DatasetMeta {
  return {
    schemaVersion: 2,
    id: plan.id,
    kind: plan.kind,
    label: plan.label,
    articleId: plan.articleId,
    articleUrl: plan.articleUrl,
    sourceDomain: plan.sourceDomain,
    lang: plan.lang,
    dataRevision: 0,
    createdAt: now,
    updatedAt: now,
    migratedAt: null,
    runs: [],
    counts: {},
  };
}

/**
 * 計画に沿ってサービスごとに検索し、反応の大きい投稿からリポスト・引用・返信を広げて保存する。
 * 1 つのサービスが失敗しても他は続け、状態と理由を runs に残す。
 */
export async function collect(plan: CollectPlan, cfg: SnsConfig, opts: CollectOptions, adapters: Adapter[]): Promise<{ dataset: Dataset; run: Run }> {
  const log = opts.log ?? console.log;
  const clock = opts.now ?? (() => new Date());
  // v1 のデータセットに書き足さない（移す前に通信して無駄にしないよう、先に確かめる）
  if (datasetVersion(plan.id) === 1) throw new V1DatasetError(plan.id);

  const runId = randomUUID();
  const startedAt = clock().toISOString();
  const run: Run = { runId, startedAt, finishedAt: startedAt, platforms: {} };
  const batch: FetchedBatch = { posts: [], engagements: [] };

  for (const adapter of adapters) {
    const platform = adapter.platform;
    if (!opts.platforms.includes(platform)) continue;
    const planned = plan.queries[platform];
    if (!planned) {
      run.platforms[platform] = emptyRun("permanent_error", "この条件ではこのサービスを検索できません");
      continue;
    }
    const availability = adapter.available();
    if (!availability.ok) {
      run.platforms[platform] = emptyRun("skipped", availability.reason);
      log(`[${platform}] 飛ばす: ${availability.reason}`);
      continue;
    }
    const q = planned.query;
    const requested: Window = { since: q.since, until: q.until ?? clock().toISOString() };
    const pr: PlatformRun = { ...emptyRun("success"), query: adapter.describe(q), matchStrategy: planned.matchStrategy, requested };
    run.platforms[platform] = pr;
    try {
      log(`[${platform}] 検索: ${pr.query}`);
      const result = await adapter.search(q);
      pr.effective = result.effective;
      pr.coverageGap = coverageGap(requested, result.effective);
      pr.truncated = result.truncated;
      pr.runCounts.found = result.posts.length;
      for (const post of result.posts) batch.posts.push({ post, method: "search" });

      // 反応の無い投稿は広げても何も出ないので、反応のあるものだけを起点にする
      const seeds = result.posts
        .filter((p) => p.metrics.reposts + p.metrics.quotes + p.metrics.replies > 0)
        .sort((a, b) => engagementScore(b) - engagementScore(a) || a.id.localeCompare(b.id))
        .slice(0, opts.expandTop);
      for (const [i, seed] of seeds.entries()) {
        try {
          const ex = await adapter.expand(seed, opts.expandLimit);
          for (const post of ex.posts) batch.posts.push({ post, method: "expand" });
          batch.engagements.push(...ex.engagements);
          pr.runCounts.expanded += ex.posts.length;
          pr.runCounts.engagements += ex.engagements.length;
          if (ex.truncated) pr.expansionsTruncated++;
        } catch (e) {
          if (e instanceof BudgetError) {
            // 要求の上限に達した。残りの起点は次回に回す
            pr.failedExpansions.push(...seeds.slice(i).map((x) => x.id));
            pr.status = "skipped";
            pr.reason = `${e.message}（展開の途中。残りの起点 ${seeds.length - i} 件は次回）`;
            log(`[${platform}] ${pr.reason}`);
            break;
          }
          pr.failedExpansions.push(seed.id);
          log(`[${platform}] 展開に失敗 ${seed.id}: ${(e as Error).message}`);
        }
        if (opts.pauseMs !== 0) await sleep(opts.pauseMs ?? 300);
      }
      if (pr.status === "skipped") {
        // 要求の上限で展開を途中でやめた。取れた分は保存し、回は次回にやり直す
      } else if (pr.failedExpansions.length) {
        pr.status = "partial";
        pr.reason = `展開に失敗した起点 ${pr.failedExpansions.length} 件`;
      } else if (result.posts.length === 0) pr.status = "success_empty";
      log(`[${platform}] 検索 ${pr.runCounts.found} 件、展開 ${pr.runCounts.expanded} 件、反応 ${pr.runCounts.engagements} 件`);
    } catch (e) {
      // 要求の上限に達したのは失敗ではなく「飛ばした」。次回にやり直す（§7）
      pr.status = e instanceof BudgetError ? "skipped" : errorKind(e);
      pr.reason = (e as Error).message;
      pr.effective = null;
      log(`[${platform}] 失敗: ${pr.reason}`);
    }
  }

  // ここから保存。通信中に消された投稿（墓標）は入れない
  const dataset = await withLock(() => {
    const at = clock().toISOString();
    run.finishedAt = at;
    if (datasetVersion(plan.id) === 1) throw new V1DatasetError(plan.id);
    const tombstones = loadTombstones();
    const loaded = loadDatasetChecked(plan.id, tombstones);
    const ds = loaded?.dataset ?? { meta: newMeta(plan, startedAt), posts: [], engagements: [] };
    const merged = mergeFetched(ds, batch, {
      runId,
      at,
      tombstones,
      expiry: (r: FetchedPost | FetchedEngagement) => expiryFrom(cfg, r.platform, at),
    });
    ds.meta.runs.push(run);
    // 通信中に消された起点の ID も記録に残さない
    const buriedFetched = new Set(batch.posts.filter(({ post }) => isPostBuried(tombstones, post)).map(({ post }) => `${post.platform}:${post.id}`));
    scrubRuns(ds.meta, (platform, pid) => buriedFetched.has(`${platform}:${pid}`) || isPostIdBuried(tombstones, platform, pid));
    // 墓標で外したもの（古い写しを戻した分）があれば、それも変更として版を上げる。初めて作るデータセットも版を 1 にする
    saveDataset(ds, { changed: merged || Boolean(loaded?.dropped) || ds.meta.dataRevision === 0, now: at });
    return ds;
  });
  return { dataset, run };
}

/** 全部のサービスが失敗したか（対象が無い・設定で飛ばした、は失敗にしない） */
export function runFailed(run: Run): boolean {
  const states = Object.values(run.platforms).map((p) => p!.status);
  return states.length > 0 && states.every((s) => s === "retryable_error" || s === "permanent_error");
}
