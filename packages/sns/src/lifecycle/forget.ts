// 削除の依頼（§5）。収集と別に、いつでも実行できる。
//   bluesky:at://did:plc:xxx/app.bsky.feed.post/yyy   投稿
//   bluesky:account:did:plc:xxx                       アカウント（その人の投稿と反応をすべて）

import { withLock } from "../store/lock.js";
import { addTombstones, type Tombstone } from "../store/tombstones.js";
import { accountKey, PLATFORMS, postKey, type Platform } from "../types.js";
import { purgeEverywhere, type PurgeReport } from "./purge.js";

export function parseForgetTarget(s: string): { platform: Platform; kind: "post" | "account"; id: string } {
  const i = s.indexOf(":");
  const platform = s.slice(0, i) as Platform;
  if (i < 0 || !PLATFORMS.includes(platform)) throw new Error(`「<サービス>:<投稿 ID>」か「<サービス>:account:<アカウント ID>」で指定してください: ${s}`);
  const rest = s.slice(i + 1);
  if (rest.startsWith("account:")) {
    const id = rest.slice("account:".length);
    if (!id) throw new Error(`アカウント ID がありません: ${s}`);
    return { platform, kind: "account", id };
  }
  if (!rest) throw new Error(`投稿 ID がありません: ${s}`);
  return { platform, kind: "post", id: rest };
}

export async function forget(targets: string[], now = new Date()): Promise<PurgeReport> {
  const parsed = targets.map(parseForgetTarget);
  const at = now.toISOString();
  return withLock(() => {
    // 墓標を先に書く（途中で止まっても、次の収集で取り込まず、次の保守で消し直せる）
    addTombstones(parsed.map((t): Tombstone => ({ ...t, reason: "request", at })));
    const report = purgeEverywhere(
      {
        posts: new Set(parsed.filter((t) => t.kind === "post").map((t) => postKey(t))),
        accounts: new Set(parsed.filter((t) => t.kind === "account").map((t) => accountKey(t.platform, t.id))),
      },
      // 削除の依頼は、移す前の v1 のデータからも消す（24 時間以内の対応のため）
      { now: at, includeV1: true },
    );
    // アカウント単位で消えた投稿も、投稿の墓標に残す（参照の相手が分からない投稿を、あとで取り直したときにも外せるように）
    addTombstones(
      report.removedPostKeys.map((k): Tombstone => {
        const i = k.indexOf(":");
        return { platform: k.slice(0, i) as Platform, kind: "post", id: k.slice(i + 1), reason: "request", at };
      }),
    );
    return report;
  });
}
