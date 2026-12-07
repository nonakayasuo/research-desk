// 期限切れのレコードを、削除と同じ範囲から消す（§5）。
// あわせて、墓標に当たるもの（古い写しを戻してしまった分）も消し直す。
// 扱うのは v2 のデータだけ（v1 は古い道具がまだ書いているかもしれないので触らない）。

import path from "node:path";
import { codingVersion, purgeCodingKeys } from "../store/coding.js";
import { datasetVersion, listDatasetIds, loadDataset, readJsonl, saveDataset, scrubRuns, type Dataset } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { datasetDir } from "../store/paths.js";
import { isEngagementBuried, isPostBuried, isPostIdBuried, loadTombstones, type Tombstones } from "../store/tombstones.js";
import { accountKey, postKey, type Platform } from "../types.js";
import { scrubRefs } from "./purge.js";

/** v1 から移して隔離したレコードを、取り直せないまま置いておく日数 */
export const QUARANTINE_DAYS = 30;

const DAY = 24 * 60 * 60 * 1000;
const NO_TOMBSTONES: Tombstones = { posts: new Set(), accounts: new Set() };

export type ExpireReport = { datasets: number; posts: number; engagements: number; buried: number; coding: number };

export async function expire(opts: { now?: Date } = {}): Promise<ExpireReport> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  return withLock(() => {
    const report: ExpireReport = { datasets: 0, posts: 0, engagements: 0, buried: 0, coding: 0 };
    const tombstones = loadTombstones();
    const all: Dataset[] = [];
    const v1Keys = new Set<string>();
    for (const id of listDatasetIds()) {
      if (datasetVersion(id) === 2) all.push(loadDataset(id, NO_TOMBSTONES)!);
      else for (const p of readJsonl<{ platform: Platform; id: string }>(path.join(datasetDir(id), "posts.jsonl"))) v1Keys.add(postKey(p));
    }

    // 1 回目：消える投稿と残る投稿を、データセットをまたいで集める
    const removed = new Set<string>();
    const live = new Set<string>();
    const keptPosts = new Map<string, Dataset["posts"]>();
    for (const ds of all) {
      const quarantineEnds = ds.meta.migratedAt ? new Date(ds.meta.migratedAt).getTime() + QUARANTINE_DAYS * DAY : null;
      const expired = (r: { expiresAt: string | null; lastFetchedAt: string | null }) =>
        (r.expiresAt !== null && r.expiresAt <= nowIso) || (r.lastFetchedAt === null && quarantineEnds !== null && quarantineEnds <= now.getTime());
      const kept = ds.posts.filter((p) => {
        if (isPostBuried(tombstones, p)) report.buried++;
        else if (expired(p)) report.posts++;
        else return live.add(postKey(p)), true;
        removed.add(postKey(p));
        return false;
      });
      keptPosts.set(ds.meta.id, kept);
      // 反応の期限は 2 回目で見る
      (ds as Dataset & { expired?: typeof expired }).expired = expired;
    }
    // どこにも残っていない投稿だけを「消えた」とする（同じ投稿が別のデータセットで取り直されていれば残す）
    const gone = new Set([...removed].filter((k) => !live.has(k)));
    const goneTarget = { posts: new Set([...gone, ...tombstones.posts]), accounts: tombstones.accounts };

    // 2 回目：反応・参照・実行の記録から、消えた投稿を外して保存する
    for (const ds of all) {
      const expired = (ds as Dataset & { expired: (r: { expiresAt: string | null; lastFetchedAt: string | null }) => boolean }).expired;
      const posts = keptPosts.get(ds.meta.id)!.map((p) => scrubRefs(p, goneTarget));
      const engagements = ds.engagements.filter((e) => {
        if (isEngagementBuried(tombstones, e)) {
          report.buried++;
          return false;
        }
        if (expired(e) || gone.has(postKey({ platform: e.platform, id: e.targetId }))) {
          report.engagements++;
          return false;
        }
        return true;
      });
      const runsChanged = scrubRuns(ds.meta, (platform, pid) => goneTarget.posts.has(postKey({ platform, id: pid })) || isPostIdBuried(tombstones, platform, pid));
      const changed =
        runsChanged ||
        posts.length !== ds.posts.length ||
        engagements.length !== ds.engagements.length ||
        posts.some((p, i) => p !== keptPosts.get(ds.meta.id)![i]);
      delete (ds as Dataset & { expired?: unknown }).expired;
      if (!changed) continue;
      ds.posts = posts;
      ds.engagements = engagements;
      saveDataset(ds, { changed: true, now: nowIso });
      report.datasets++;
    }

    // v2 の分類のデータ：墓標に当たるもの、元の投稿がどこにも残っていないもの（期限切れ・削除）を消す。
    // v1 のデータセットにある投稿はまだ元が残っているとみなす
    report.coding += purgeCodingKeys(
      (key, authorId) => {
        if (tombstones.posts.has(key)) return true;
        const platform = key.slice(0, key.indexOf(":")) as Platform;
        if (authorId !== null && tombstones.accounts.has(accountKey(platform, authorId))) return true;
        return !live.has(key) && !v1Keys.has(key);
      },
      (cb) => codingVersion(cb) === 2,
    );
    return report;
  });
}
