// sns:track（§7）：採用した記事の SNS での広がりを、決まった回（初回と recheck_after_days 日後）に集める。
// candidates とは別に動く（自分の lastRun を持ち、candidates が止まっていても待ち行列のやり直しは進む）。
// 通信はロックの外、待ち行列の読み書きはロックの中。1 記事ごとに結果を書くので、途中で止まっても進んだ分は残る

import { randomUUID } from "node:crypto";
import type { NewsArticle } from "@research-desk/news/types";
import type { Adapter } from "../adapters/types.js";
import { collect } from "../collect.js";
import type { SnsConfig } from "../config.js";
import { errorKind } from "../http.js";
import { articlePlan, PlanError, type CollectPlan } from "../plan.js";
import { withLock } from "../store/lock.js";
import type { Platform } from "../types.js";
import { addToTrack, applyResult, claimWork, loadTrack, saveTrack, selectWork, type RoundResult, type Work } from "./queue.js";

export type TrackDeps = {
  adapters: Adapter[];
  /** ニュースの記事（news/articles.json） */
  loadArticles: () => NewsArticle[];
  /** 集めたデータセットの分析（失敗しても追跡の結果は残す） */
  analyze?: (datasetId: string) => Promise<void>;
  now?: () => Date;
  log?: (m: string) => void;
  /** 展開のあいだの待ち（テストでは 0） */
  pauseMs?: number;
};

export type TrackReport = {
  enabled: boolean;
  /** 採用済みの記事から新しく積んだ件数 */
  picked: number;
  work: Work[];
  /** 記事ごとの、サービスごとの結果 */
  results: { articleId: string; platforms: Partial<Record<Platform, RoundResult>> }[];
  /** 追跡を終えた記事の数（今回） */
  finished: number;
};

const ADOPTED: NewsArticle["status"][] = ["queued", "reviewed"];

/** 失敗した記事か（対象のサービスがすべて失敗）。飛ばした・該当なしは失敗にしない */
export const articleFailed = (r: TrackReport["results"][number]) => {
  const s = Object.values(r.platforms).map((x) => x!.status);
  return s.length > 0 && s.every((x) => x === "retryable_error" || x === "permanent_error");
};

export async function runTrack(cfg: SnsConfig, deps: TrackDeps, opts: { dryRun?: boolean; force?: boolean } = {}): Promise<TrackReport> {
  const log = deps.log ?? console.log;
  const clock = deps.now ?? (() => new Date());
  const report: TrackReport = { enabled: cfg.track.enabled, picked: 0, work: [], results: [], finished: 0 };
  if (!cfg.track.enabled) {
    log("[track] sns.yaml の track.enabled が false なので何もしません");
    return report;
  }
  const startedAt = clock();
  const token = randomUUID();
  let articles = new Map(deps.loadArticles().map((a) => [a.id, a]));
  let reloaded = false;
  /** 積んだあとで記事一覧に入った記事もあるので、見つからなければ一度だけ読み直してから「外された」とする */
  const findArticle = (id: string) => {
    if (!articles.has(id) && !reloaded) {
      articles = new Map(deps.loadArticles().map((a) => [a.id, a]));
      reloaded = true;
    }
    return articles.get(id);
  };
  const adopted = [...articles.values()].filter((a) => ADOPTED.includes(a.status)).map((a) => ({ articleId: a.id, adoptedAt: startedAt.toISOString() }));

  // 画面で手で採用にした記事も拾って積み、今回の分を選んで印を付ける（--dry-run は読むだけで、ロックも取らない）
  const choose = () => {
    const t = loadTrack();
    const picked = addToTrack(t, adopted, "articles", cfg, startedAt);
    const work = selectWork(t, cfg, startedAt, { force: opts.force });
    if (!opts.dryRun) {
      claimWork(t, work, token, startedAt);
      if (picked || work.length) saveTrack(t);
    }
    return { work, picked };
  };
  const { work, picked } = opts.dryRun ? choose() : await withLock(choose);
  report.picked = picked;
  report.work = work;
  if (picked) log(`[track] 採用済みの記事から ${picked} 件を${opts.dryRun ? "積みます（--dry-run なので書かない）" : "積みました"}`);
  if (!work.length) {
    log("[track] 今回行う回はありません");
    return finish(report, opts, startedAt);
  }

  for (const w of work) {
    const result: TrackReport["results"][number] = { articleId: w.articleId, platforms: {} };
    report.results.push(result);
    const set = (p: Platform, r: RoundResult) => (result.platforms[p] = r);
    const article = findArticle(w.articleId);
    let plan: CollectPlan | null = null;
    if (!article) for (const p of w.platforms) set(p, { status: "permanent_error", reason: "ニュースの一覧に記事がありません（外された）" });
    else {
      try {
        plan = articlePlan(article, cfg, startedAt);
      } catch (e) {
        if (!(e instanceof PlanError)) throw e;
        for (const p of w.platforms) set(p, { status: "permanent_error", reason: e.message });
      }
    }

    const ready: Platform[] = [];
    if (plan) {
      for (const p of w.platforms) {
        const adapter = deps.adapters.find((a) => a.platform === p);
        if (!adapter) set(p, { status: "permanent_error", reason: "このサービスはまだ使えません（アダプタが無い）" });
        else {
          const av = adapter.available();
          if (!av.ok) set(p, { status: "no_key", reason: av.reason });
          else ready.push(p);
        }
      }
    }

    if (opts.dryRun) {
      log(`[track] ${w.isNew ? "初回" : "取り直し"} ${w.articleId}: ${w.platforms.join(",")}${article ? `「${article.title.slice(0, 40)}」` : ""}`);
      for (const p of ready) {
        const q = plan!.queries[p];
        log(`  ${p}: ${q ? `${deps.adapters.find((a) => a.platform === p)!.describe(q.query)}（${q.matchStrategy}）` : "この記事では検索できない"}`);
      }
      for (const [p, r] of Object.entries(result.platforms)) log(`  ${p}: ${r!.status}（${r!.reason ?? ""}）`);
      continue;
    }

    if (plan && ready.length) {
      try {
        const { run } = await collect(plan, cfg, { platforms: ready, expandTop: cfg.defaults.expand_top, expandLimit: cfg.defaults.expand_limit, log, now: clock, pauseMs: deps.pauseMs }, deps.adapters);
        for (const p of ready) {
          const pr = run.platforms[p];
          set(p, pr ? { status: pr.status, reason: pr.reason } : { status: "permanent_error", reason: "この記事ではこのサービスを検索できません" });
        }
        if (deps.analyze) {
          try {
            await deps.analyze(plan.id);
          } catch (e) {
            log(`[track] ${plan.id} の分析に失敗（収集は保存済み）: ${(e as Error).message}`);
          }
        }
      } catch (e) {
        // ロックが取れない・v1 のデータセット など。記事ごとの失敗として次回にやり直す（v1 は移すまで同じ）
        const kind = errorKind(e);
        for (const p of ready) set(p, { status: kind, reason: (e as Error).message });
      }
    }

    // 結果を書く（読み直して書くので、そのあいだに積まれた記事も消さない）
    const finished = await withLock(() => {
      const t = loadTrack();
      for (const { platform, round } of w.rounds) {
        const r = result.platforms[platform];
        if (r) applyResult(t, w.articleId, { platform, round, token }, r, cfg, startedAt, clock());
      }
      saveTrack(t);
      return Boolean(t.items.find((i) => i.articleId === w.articleId)?.doneAt);
    });
    if (finished) report.finished++;
    log(`[track] ${w.articleId}: ${Object.entries(result.platforms).map(([p, r]) => `${p} ${r!.status}${r!.reason ? `（${r!.reason}）` : ""}`).join("・")}${finished ? " → 追跡を終えた" : ""}`);
  }
  return finish(report, opts, startedAt);
}

async function finish(report: TrackReport, opts: { dryRun?: boolean }, startedAt: Date): Promise<TrackReport> {
  if (!opts.dryRun) {
    await withLock(() => {
      const t = loadTrack();
      t.lastRun = startedAt.toISOString();
      saveTrack(t);
    });
  }
  return report;
}
