// ニュースの追跡の待ち行列（sns/track.json。§7）。積む・選ぶ・結果を回に書く、の決まりをここに置く。
// 通信はしない。candidates からも読み込む（採用した記事を積む）ので、重いものを import しない

import type { SnsConfig } from "../config.js";
import { readJson, writeJson } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { trackFile } from "../store/paths.js";
import { PLATFORMS, type Platform, type RunStatus } from "../types.js";

export type TrackStatus = RunStatus | "pending";

/** 1 つのサービスの 1 回分（round 0 = 初回、1 以降 = recheck_after_days の取り直し） */
export type TrackRound = {
  platform: Platform;
  round: number;
  /** この日時を過ぎたら行う */
  dueAt: string;
  status: TrackStatus;
  attempts: number;
  lastAttemptAt: string | null;
  reason?: string;
  /** 鍵が無くて飛ばし始めた日時（14 日続いたら permanent_error。ほかの結果が来たら数え直す） */
  skippedSince?: string;
  /** partial になった回数（PARTIAL_MAX_ATTEMPTS で打ち切る） */
  partialAttempts?: number;
  succeededAt?: string;
  /** 実行中の印。同時に動いた sns:track と sns:maintain が同じ回を二重に行わないよう、選んだ実行だけが結果を書ける */
  claim?: { token: string; at: string };
};

export type TrackItem = {
  articleId: string;
  adoptedAt: string;
  /** candidates = 👍 で採用したとき積んだ / articles = sns:track が採用済みの記事から拾った */
  source: "candidates" | "articles";
  /** 積んだ時点で有効だったサービス（あとで有効にしたサービスは、次に積む記事から） */
  platforms: Platform[];
  rounds: TrackRound[];
  /** すべての回が終わった日時（保持と削除の処理は続く） */
  doneAt: string | null;
};

export type TrackFile = { schemaVersion: 1; lastRun: string | null; items: TrackItem[] };

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** やり直しは次の日の起動で行う（毎日 1 回の起動が少し早く始まっても拾えるよう、20 時間後にする） */
export const RETRY_AFTER_MS = 20 * HOUR;
/** 鍵が無いまま、この日数たったら終える */
export const NO_KEY_GIVE_UP_DAYS = 14;
/** 展開の一部の失敗（partial）は、この回数まで回をやり直す。それでも残れば、取れた分で終える */
export const PARTIAL_MAX_ATTEMPTS = 3;
/** 実行中の印の有効時間。止まった実行の印は、これを過ぎたら無視する */
export const CLAIM_TTL_MS = 6 * HOUR;

const TERMINAL: TrackStatus[] = ["success", "success_empty", "permanent_error"];
export const isTerminal = (s: TrackStatus) => TERMINAL.includes(s);

export const loadTrack = (): TrackFile => readJson<TrackFile>(trackFile()) ?? { schemaVersion: 1, lastRun: null, items: [] };
export const saveTrack = (t: TrackFile) => writeJson(trackFile(), t);

export const enabledPlatforms = (cfg: SnsConfig): Platform[] => PLATFORMS.filter((p) => cfg.platforms[p].enabled);

function newItem(articleId: string, adoptedAt: string, source: TrackItem["source"], cfg: SnsConfig, now: Date): TrackItem {
  const platforms = enabledPlatforms(cfg);
  const at = now.toISOString();
  return {
    articleId,
    adoptedAt,
    source,
    platforms,
    rounds: platforms.map((platform) => ({ platform, round: 0, dueAt: at, status: "pending", attempts: 0, lastAttemptAt: null })),
    doneAt: platforms.length ? null : at,
  };
}

/** まだ積んでいない記事だけを足す（ロックの中で呼ぶ）。足した件数を返す */
export function addToTrack(t: TrackFile, articles: { articleId: string; adoptedAt: string }[], source: TrackItem["source"], cfg: SnsConfig, now: Date): number {
  const have = new Set(t.items.map((i) => i.articleId));
  let n = 0;
  for (const a of articles) {
    if (have.has(a.articleId)) continue;
    t.items.push(newItem(a.articleId, a.adoptedAt, source, cfg, now));
    have.add(a.articleId);
    n++;
  }
  return n;
}

/**
 * 採用した記事を積む（candidates から呼ぶ）。track.enabled が false なら何もしない。
 * 積むのは記録だけで、通信はしない（追うのは sns:track）
 */
export async function enqueueTrack(articles: { articleId: string; adoptedAt: string }[], cfg: SnsConfig, now = new Date()): Promise<number> {
  if (!cfg.track.enabled || !articles.length) return 0;
  return withLock(() => {
    const t = loadTrack();
    const n = addToTrack(t, articles, "candidates", cfg, now);
    if (n) saveTrack(t);
    return n;
  });
}

const FAILED: TrackStatus[] = ["retryable_error", "partial", "skipped"];

/** 今回行う回。サービスごとに、期限の来たいちばん古い回を 1 つ */
export type Work = { articleId: string; platforms: Platform[]; rounds: { platform: Platform; round: number }[]; isNew: boolean };

const claimedByOther = (r: TrackRound, now: Date) => r.claim !== undefined && Date.parse(r.claim.at) > now.getTime() - CLAIM_TTL_MS;

/**
 * 今回行う回を選ぶ。期限を過ぎた取り直し・やり直し（古い順）を先に、そのあと新しく追い始める記事を max_new_per_run まで。
 * force：失敗した回（やり直し待ち）だけ、期限を待たずに今すぐ行う。終わった回はやり直さない
 */
export function selectWork(t: TrackFile, cfg: SnsConfig, now: Date, opts: { force?: boolean } = {}): Work[] {
  const due = (r: TrackRound) =>
    !isTerminal(r.status) && !claimedByOther(r, now) && (Date.parse(r.dueAt) <= now.getTime() || (opts.force === true && FAILED.includes(r.status)));
  const old: { w: Work; at: number }[] = [];
  const fresh: { w: Work; at: number }[] = [];
  for (const item of t.items) {
    if (item.doneAt) continue;
    const rounds = item.platforms
      .map((p) => item.rounds.filter((r) => r.platform === p && due(r)).sort((a, b) => a.round - b.round)[0])
      .filter((r): r is TrackRound => r !== undefined);
    if (!rounds.length) continue;
    const isNew = item.rounds.every((r) => r.attempts === 0);
    const w: Work = { articleId: item.articleId, platforms: rounds.map((r) => r.platform), rounds: rounds.map((r) => ({ platform: r.platform, round: r.round })), isNew };
    if (isNew) fresh.push({ w, at: Date.parse(item.adoptedAt) });
    else old.push({ w, at: Math.min(...rounds.map((r) => Date.parse(r.dueAt))) });
  }
  old.sort((a, b) => a.at - b.at);
  fresh.sort((a, b) => a.at - b.at);
  return [...old.map((x) => x.w), ...fresh.slice(0, cfg.track.max_new_per_run).map((x) => x.w)];
}

/** 選んだ回に、この実行の印を付ける（ロックの中で呼ぶ） */
export function claimWork(t: TrackFile, work: Work[], token: string, now: Date): void {
  for (const w of work) {
    const item = t.items.find((i) => i.articleId === w.articleId);
    for (const { platform, round } of w.rounds) {
      const r = item?.rounds.find((x) => x.platform === platform && x.round === round);
      if (r) r.claim = { token, at: now.toISOString() };
    }
  }
}

/** 結果 1 件を、選んだ回に書く。印が今回の実行のものでなければ書かない（ほかの実行が先に選び直した） */
export type RoundResult =
  | { status: RunStatus; reason?: string }
  /** 鍵が無い・設定で無効になった（アダプタが使えない） */
  | { status: "no_key"; reason: string };

export function applyResult(
  t: TrackFile,
  articleId: string,
  target: { platform: Platform; round: number; token: string },
  result: RoundResult,
  cfg: SnsConfig,
  startedAt: Date,
  now: Date,
): boolean {
  const { platform } = target;
  const item = t.items.find((i) => i.articleId === articleId);
  const round = item?.rounds.find((r) => r.platform === platform && r.round === target.round);
  if (!item || !round || isTerminal(round.status) || round.claim?.token !== target.token) return false;
  delete round.claim;
  const at = now.toISOString();
  // 鍵が無い状態が続いているかは、鍵が無い結果が続いたときだけ数える
  if (result.status !== "no_key") delete round.skippedSince;
  round.attempts++;
  round.lastAttemptAt = at;
  const retryAt = new Date(now.getTime() + RETRY_AFTER_MS).toISOString();
  const succeed = (status: "success" | "success_empty", reason?: string) => {
    round.status = status;
    round.succeededAt = at;
    if (reason) round.reason = reason;
    else delete round.reason;
    delete round.skippedSince;
    // 初回が取れた日から recheck_after_days 日後に取り直す（毎日の起動に間に合うよう、始めた時刻から数えて 1 時間早める）
    if (round.round === 0) {
      cfg.track.recheck_after_days.forEach((d, i) => {
        if (item.rounds.some((r) => r.platform === platform && r.round === i + 1)) return;
        item.rounds.push({ platform, round: i + 1, dueAt: new Date(startedAt.getTime() + d * DAY - HOUR).toISOString(), status: "pending", attempts: 0, lastAttemptAt: null });
      });
    }
  };

  switch (result.status) {
    case "success":
    case "success_empty":
      succeed(result.status);
      break;
    case "partial":
      round.partialAttempts = (round.partialAttempts ?? 0) + 1;
      if (round.partialAttempts >= PARTIAL_MAX_ATTEMPTS) succeed("success", `展開の一部が ${round.partialAttempts} 回とも取れなかったので、取れた分で終えた（${result.reason ?? ""}）`);
      else {
        round.status = "partial";
        round.reason = result.reason;
        round.dueAt = retryAt;
      }
      break;
    case "no_key": {
      round.skippedSince ??= at;
      if (now.getTime() - Date.parse(round.skippedSince) >= NO_KEY_GIVE_UP_DAYS * DAY) {
        round.status = "permanent_error";
        round.reason = `鍵が無いまま ${NO_KEY_GIVE_UP_DAYS} 日たったので終えた（${result.reason}）`;
      } else {
        round.status = "skipped";
        round.reason = result.reason;
        round.dueAt = retryAt;
      }
      break;
    }
    case "skipped": // 予算切れ。次回にやり直す
    case "retryable_error":
      round.status = result.status;
      round.reason = result.reason;
      round.dueAt = retryAt;
      break;
    case "permanent_error":
      round.status = "permanent_error";
      round.reason = result.reason;
      break;
  }
  if (item.rounds.every((r) => isTerminal(r.status))) item.doneAt = at;
  return true;
}
