// 期限切れのレコードを、削除と同じ範囲から消す（§5）。
// あわせて、墓標に当たるもの（古い写しを戻してしまった分）も消し直す。

import { codingVersion, purgeCodingKeys } from "../store/coding.js";
import { datasetVersion, listDatasetIds, loadDataset, saveDataset } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { isEngagementBuried, isPostBuried, loadTombstones, withoutBuriedRefs, type Tombstones } from "../store/tombstones.js";
import { accountKey, postKey, type Platform } from "../types.js";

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
    const live = new Set<string>();
    let v1 = 0;
    for (const id of listDatasetIds()) {
      if (datasetVersion(id) !== 2) {
        v1++;
        continue;
      }
      const ds = loadDataset(id, NO_TOMBSTONES)!;
      const quarantineEnds = ds.meta.migratedAt ? new Date(ds.meta.migratedAt).getTime() + QUARANTINE_DAYS * DAY : null;
      const expired = (r: { expiresAt: string | null; lastFetchedAt: string | null }) =>
        (r.expiresAt !== null && r.expiresAt <= nowIso) || (r.lastFetchedAt === null && quarantineEnds !== null && quarantineEnds <= now.getTime());

      const removedPosts = new Set<string>();
      let scrubbed = false;
      const posts = ds.posts.filter((p) => {
        if (isPostBuried(tombstones, p)) {
          report.buried++;
          removedPosts.add(postKey(p));
          return false;
        }
        if (expired(p)) {
          report.posts++;
          removedPosts.add(postKey(p));
          return false;
        }
        return true;
      }).map((p) => {
        const s = withoutBuriedRefs(p, tombstones);
        if (s !== p) scrubbed = true;
        return s;
      });
      const engagements = ds.engagements.filter((e) => {
        if (isEngagementBuried(tombstones, e)) {
          report.buried++;
          return false;
        }
        // 期限切れの反応と、消した投稿への反応
        if (expired(e) || removedPosts.has(postKey({ platform: e.platform, id: e.targetId }))) {
          report.engagements++;
          return false;
        }
        return true;
      });
      for (const p of posts) live.add(postKey(p));
      if (!scrubbed && posts.length === ds.posts.length && engagements.length === ds.engagements.length) continue;
      ds.posts = posts;
      ds.engagements = engagements;
      saveDataset(ds, { changed: true, now: nowIso });
      report.datasets++;
    }

    // 分類のデータ：墓標に当たるものは形式を問わず消す
    report.coding += purgeCodingKeys((key, authorId) => {
      if (tombstones.posts.has(key)) return true;
      const platform = key.slice(0, key.indexOf(":")) as Platform;
      return authorId !== null && tombstones.accounts.has(accountKey(platform, authorId));
    });
    // v2 の分類のデータ：元の投稿が残っていないもの（期限切れ・削除）を消す。
    // v1 のデータセットが残っているあいだは、元の投稿が v1 側にあるかもしれないので行わない
    if (v1 === 0) report.coding += purgeCodingKeys((key) => !live.has(key), (cb) => codingVersion(cb) === 2);
    return report;
  });
}
