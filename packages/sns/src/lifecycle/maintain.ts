// 毎日の保守（§5）：verify（X は毎回、Bluesky は週 1 回。隔離中の投稿は毎回）→ expire。
// SNS のデータが無ければ何もしない（設定ファイルも作らない）。

import type { Adapter } from "../adapters/types.js";
import type { SnsConfig } from "../config.js";
import { listCodebookDirs } from "../store/coding.js";
import { datasetVersion, listDatasetIds } from "../store/dataset.js";
import { expire, type ExpireReport } from "./expire.js";
import { verify, type VerifyReport } from "./verify.js";

/** 保守の対象があるか（設定を読む前に確かめる） */
export function hasSnsData(): boolean {
  return listDatasetIds().length > 0 || listCodebookDirs().length > 0;
}

export async function maintain(
  loadDeps: () => { cfg: SnsConfig; adapters: Adapter[] },
  opts: { now?: () => Date; log?: (m: string) => void } = {},
): Promise<{ verify: VerifyReport[]; expire: ExpireReport } | null> {
  const log = opts.log ?? console.log;
  if (!hasSnsData()) {
    log("[maintain] SNS のデータが無いので何もしません");
    return null;
  }
  const v1 = listDatasetIds().filter((id) => datasetVersion(id) === 1).length;
  if (v1) log(`[maintain] 古い形式（v1）のデータセットが ${v1} 件あります。sns:migrate で移すまで、確かめも期限の処理もしません（削除の依頼 sns:forget は届きます）`);
  const { cfg, adapters } = loadDeps();
  const v = await verify(cfg, adapters, { now: opts.now, log });
  const e = await expire({ now: opts.now?.() });
  return { verify: v, expire: e };
}
