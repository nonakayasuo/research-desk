// 墓標：消した投稿・アカウントの記録（platform・ID・理由・日時だけ。本文は持たない）。
// 次の収集で同じ投稿を取り込まないことと、古い写しを戻してしまったときに消し直すことに使う。

import fs from "node:fs";
import { writeFileAtomic } from "@research-desk/shared";
import { accountKey, postKey, type Platform, type PostRef } from "../types.js";
import { safeSnsPath, tombstonesFile } from "./paths.js";

export type TombstoneReason = "deleted" | "request";
export type Tombstone = { platform: Platform; kind: "post" | "account"; id: string; reason: TombstoneReason; at: string };

export type Tombstones = { posts: Set<string>; accounts: Set<string> };

export function readTombstoneList(): Tombstone[] {
  const file = safeSnsPath(tombstonesFile());
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Tombstone);
}

export function loadTombstones(): Tombstones {
  const t: Tombstones = { posts: new Set(), accounts: new Set() };
  for (const s of readTombstoneList()) {
    if (s.kind === "post") t.posts.add(postKey(s));
    else t.accounts.add(accountKey(s.platform, s.id));
  }
  return t;
}

/** 書き足す（ロックの中で呼ぶ）。既にある墓標は重ねない */
export function addTombstones(list: Tombstone[]): number {
  const have = new Set(readTombstoneList().map((s) => `${s.kind}:${s.platform}:${s.id}`));
  const fresh = list.filter((s) => {
    const k = `${s.kind}:${s.platform}:${s.id}`;
    if (have.has(k)) return false;
    have.add(k);
    return true;
  });
  if (!fresh.length) return 0;
  const all = [...readTombstoneList(), ...fresh];
  writeFileAtomic(safeSnsPath(tombstonesFile()), all.map((s) => JSON.stringify(s)).join("\n") + "\n");
  return fresh.length;
}

export function isPostBuried(t: Tombstones, p: { platform: Platform; id: string; authorId: string }): boolean {
  return t.posts.has(postKey(p)) || t.accounts.has(accountKey(p.platform, p.authorId));
}

/** 消した投稿・アカウントを指す参照（返信先・引用先）を外す。取り直した投稿が古い参照を持ち帰っても戻さない */
export function withoutBuriedRefs<T extends { platform: Platform; refs: PostRef[] }>(p: T, t: Tombstones): T {
  const refs = p.refs.filter(
    (r) => !t.posts.has(postKey({ platform: p.platform, id: r.targetId })) && !(r.targetAuthorId !== null && t.accounts.has(accountKey(p.platform, r.targetAuthorId))),
  );
  return refs.length === p.refs.length ? p : { ...p, refs };
}

/** 投稿 ID だけで、墓標に当たるかを見る（Bluesky の at:// URI は投稿者の DID を含む） */
export function isPostIdBuried(t: Tombstones, platform: Platform, id: string): boolean {
  if (t.posts.has(postKey({ platform, id }))) return true;
  const did = platform === "bluesky" ? id.match(/^at:\/\/([^/]+)\//)?.[1] : undefined;
  return did !== undefined && t.accounts.has(accountKey(platform, did));
}

export function isEngagementBuried(
  t: Tombstones,
  e: { platform: Platform; actorId: string; targetId: string; targetAuthorId: string | null },
): boolean {
  return (
    t.accounts.has(accountKey(e.platform, e.actorId)) ||
    t.posts.has(postKey({ platform: e.platform, id: e.targetId })) ||
    (e.targetAuthorId !== null && t.accounts.has(accountKey(e.platform, e.targetAuthorId)))
  );
}
