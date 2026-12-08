// 保存している投稿を ID で確かめる（§5）。
// 検索に出なくなったことは削除とみなさない。ID で問い合わせて返ってこなかった投稿だけを消す。
// 要求そのものが失敗したら（通信の失敗・429・5xx）、どの投稿も消さない。

import type { Adapter } from "../adapters/types.js";
import { expiryFrom, type SnsConfig } from "../config.js";
import { datasetVersion, listDatasetIds, loadDataset, loadDatasetChecked, readJson, refreshPost, saveDataset, writeJson } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { stateFile } from "../store/paths.js";
import { addTombstones, loadTombstones, withoutBuriedRefs } from "../store/tombstones.js";
import { postKey, type FetchedPost, type Platform } from "../types.js";
import { purgeEverywhere } from "./purge.js";

/** 全件を確かめる間隔（日）。X は毎回（規約で削除への追従が求められる） */
export const VERIFY_EVERY_DAYS: Record<Platform, number> = { bluesky: 7, x: 0, youtube: 0 };

/** 1 回で全部が見つからないのは API の異常のことが多い。この件数以上が全部見つからなければ消さない */
export const ALL_MISSING_GUARD = 10;

export type SnsState = { lastVerifiedAt: Partial<Record<Platform, string>> };

export const loadState = (): SnsState => readJson<SnsState>(stateFile()) ?? { lastVerifiedAt: {} };

export type VerifyReport = {
  platform: Platform;
  scope: "all" | "quarantined" | "none";
  checked: number;
  found: number;
  deleted: number;
  /** 確かめられなかった件数（要求の失敗）。消さずに次回へ */
  unknown: number;
  note?: string;
};

const DAY = 24 * 60 * 60 * 1000;

export async function verify(
  cfg: SnsConfig,
  adapters: Adapter[],
  opts: { force?: boolean; dryRun?: boolean; now?: () => Date; log?: (m: string) => void } = {},
): Promise<VerifyReport[]> {
  const log = opts.log ?? console.log;
  const clock = opts.now ?? (() => new Date());
  const state = loadState();

  // 確かめる投稿を集める（読むだけなのでロックの外）
  const byPlatform = new Map<Platform, { all: Set<string>; quarantined: Set<string> }>();
  for (const id of listDatasetIds()) {
    if (datasetVersion(id) !== 2) continue;
    for (const p of loadDataset(id)!.posts) {
      const s = byPlatform.get(p.platform) ?? { all: new Set(), quarantined: new Set() };
      s.all.add(p.id);
      if (p.lastFetchedAt === null) s.quarantined.add(p.id);
      byPlatform.set(p.platform, s);
    }
  }

  const reports: VerifyReport[] = [];
  const found: FetchedPost[] = [];
  const missing: { platform: Platform; id: string }[] = [];
  const completed: Platform[] = [];

  for (const adapter of adapters) {
    const platform = adapter.platform;
    const ids = byPlatform.get(platform);
    if (!ids) continue;
    const last = state.lastVerifiedAt[platform];
    const due = opts.force || !last || clock().getTime() - new Date(last).getTime() >= VERIFY_EVERY_DAYS[platform] * DAY - 60 * 60 * 1000;
    const target = due ? [...ids.all] : [...ids.quarantined];
    const report: VerifyReport = { platform, scope: target.length ? (due ? "all" : "quarantined") : "none", checked: 0, found: 0, deleted: 0, unknown: 0 };
    reports.push(report);
    if (!target.length) continue;
    const availability = adapter.available();
    if (!availability.ok) {
      report.unknown = target.length;
      report.note = availability.reason;
      continue;
    }
    const pFound: FetchedPost[] = [];
    const pMissing: string[] = [];
    for (let i = 0; i < target.length; i += adapter.lookupBatchSize) {
      const chunk = target.slice(i, i + adapter.lookupBatchSize);
      try {
        const r = await adapter.lookup(chunk);
        pFound.push(...r.found);
        pMissing.push(...r.missing);
        if (r.unknown?.length) {
          report.unknown += r.unknown.length;
          log(`[verify] ${platform}: ${r.unknown.length} 件は答えが分からなかったので、消さずに次回へ`);
        }
      } catch (e) {
        report.unknown += chunk.length;
        log(`[verify] ${platform}: ${chunk.length} 件を確かめられませんでした（消さずに次回へ）: ${(e as Error).message}`);
      }
    }
    if (pFound.length === 0 && pMissing.length >= ALL_MISSING_GUARD) {
      report.unknown += pMissing.length;
      report.note = `${pMissing.length} 件がすべて見つからなかったため、API の異常とみて消していません`;
      log(`[verify] ${platform}: ${report.note}`);
      pMissing.length = 0;
    }
    report.checked = target.length;
    report.found = pFound.length;
    report.deleted = pMissing.length;
    found.push(...pFound);
    missing.push(...pMissing.map((id) => ({ platform, id })));
    if (due && report.unknown === 0) completed.push(platform);
  }

  if (opts.dryRun) return reports;

  await withLock(() => {
    const at = clock().toISOString();
    if (missing.length) {
      addTombstones(missing.map((m) => ({ ...m, kind: "post" as const, reason: "deleted" as const, at })));
      // v1 のデータは触らない（古い道具がまだ書いているかもしれない。v1 から消すのは削除の依頼だけ）
      const r = purgeEverywhere({ posts: new Set(missing.map(postKey)), accounts: new Set() }, { now: at, includeV1: false });
      log(`[verify] 消えていた投稿 ${missing.length} 件を消しました（データセット ${r.datasets}・分類のデータ ${r.coding} 件）`);
    }
    if (found.length) {
      const byKey = new Map(found.map((p) => [postKey(p), p]));
      const tombstones = loadTombstones();
      for (const id of listDatasetIds()) {
        if (datasetVersion(id) !== 2) continue;
        const { dataset: ds, dropped } = loadDatasetChecked(id, tombstones)!;
        let changed = dropped;
        ds.posts = ds.posts.map((p) => {
          const f = byKey.get(postKey(p));
          if (!f) return p;
          changed = true;
          return refreshPost(p, withoutBuriedRefs(f, tombstones), { runId: `verify-${at}`, method: "lookup", at }, expiryFrom(cfg, p.platform, at));
        });
        if (changed) saveDataset(ds, { changed: true, now: at });
      }
    }
    if (completed.length) {
      const s = loadState();
      for (const p of completed) s.lastVerifiedAt[p] = at;
      writeJson(stateFile(), s);
    }
  });
  return reports;
}
