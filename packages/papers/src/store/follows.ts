// 追いかけている著者・掲載誌（docs/library-design.md §4）。papers/follows.json に置く。
// 毎週の収集（papers:collect）で、ここに書いた著者・掲載誌の新しい論文を OpenAlex で引いて候補にする

import fs from "node:fs";
import { writeFileAtomic } from "@research-desk/shared";
import { FOLLOWS_JSON } from "../paths.js";

export type FollowKind = "author" | "venue";
export type Follow = {
  kind: FollowKind;
  /** OpenAlex の ID（著者は A…、掲載誌は S…） */
  id: string;
  name: string;
  /** 新しい論文を入れる分類（追いかけ始めた論文の分類） */
  category: string;
  /** この日より後に出た論文を候補にする（YYYY-MM-DD） */
  since: string;
  addedAt: string;
};
export type FollowsFile = { schemaVersion: 1; follows: Follow[] };

/** 追いかけ始めた日より少し前から拾う（出たばかりで OpenAlex に載るのが遅れた論文も入るように） */
const LOOKBACK_DAYS = 90;

export function loadFollows(file = FOLLOWS_JSON): Follow[] {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<FollowsFile>;
    return Array.isArray(j.follows) ? j.follows.filter((f) => (f.kind === "author" || f.kind === "venue") && /^[AS]\d+$/.test(f.id)) : [];
  } catch {
    return [];
  }
}

function save(follows: Follow[], file: string): void {
  writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, follows } satisfies FollowsFile, null, 2)}\n`);
}

export function addFollow(f: { kind: FollowKind; id: string; name: string; category: string }, now = new Date(), file = FOLLOWS_JSON): Follow {
  const id = f.id.replace(/^https?:\/\/openalex\.org\//, "").toUpperCase();
  const want = f.kind === "author" ? /^A\d+$/ : /^S\d+$/;
  if (!want.test(id)) throw new Error(`${f.kind === "author" ? "著者" : "掲載誌"}の OpenAlex の ID ではありません：${f.id}`);
  const follows = loadFollows(file);
  const have = follows.find((x) => x.id === id);
  if (have) return have;
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86400_000).toISOString().slice(0, 10);
  const next: Follow = { kind: f.kind, id, name: f.name.trim() || id, category: f.category, since, addedAt: now.toISOString() };
  save([...follows, next], file);
  return next;
}

export function removeFollow(id: string, file = FOLLOWS_JSON): void {
  save(
    loadFollows(file).filter((f) => f.id !== id),
    file,
  );
}
