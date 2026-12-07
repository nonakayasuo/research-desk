// キーワード判定で落とした論文を、標本として取っておく。
// 収集器は落とした論文をその場で捨てるため、「取りこぼしがあったか」を後から確かめる術がない。
// 判定の当否を検証できるようにするための、収集とは独立した記録である。

import { readJsonFile, writeJsonFile } from "./merge.js";
import { REJECTED_SAMPLE_JSON } from "../paths.js";
import type { Paper } from "../types.js";

export type RejectedPaper = {
  id: string;
  category: string;
  title: string;
  abstract: string | null;
  url: string;
  doi: string | null;
  source: string;
  year: number | null;
  /** 却下時の関連性スコア（min_relevance_score 未満） */
  relevanceScore: number;
  /** どの検索語で引かれたか。判定の当否を読むときの手掛かりになる */
  query: string;
  rejectedAt: string;
};

export type RejectedFile = { updatedAt: string; rejected: RejectedPaper[] };

/** 既定の保管上限。Jev に掛ける費用も人手でラベルを付ける手間も、これに比例する */
export const DEFAULT_MAX = 400;

export function loadRejected(file = REJECTED_SAMPLE_JSON): RejectedFile {
  return readJsonFile<RejectedFile>(file, { updatedAt: "", rejected: [] });
}

export function toRejected(p: Paper, score: number, query: string, now = new Date()): RejectedPaper {
  return {
    id: p.id,
    category: p.category,
    title: p.title,
    abstract: p.abstract,
    url: p.url,
    doi: p.doi,
    source: p.source,
    year: p.year,
    relevanceScore: score,
    query,
    rejectedAt: now.toISOString(),
  };
}

/**
 * 既存の標本に取り込む。id が重複したものは既存を残し（最初に落とした時点の記録を保つ）、
 * 上限を超えたぶんは古いものから捨てる。
 */
export function mergeRejected(existing: RejectedPaper[], incoming: RejectedPaper[], max = DEFAULT_MAX): RejectedPaper[] {
  const seen = new Set(existing.map((r) => r.id));
  const merged = [...existing];
  for (const r of incoming) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    merged.push(r);
  }
  if (merged.length <= max) return merged;
  // rejectedAt の新しい順に残す（同着は取り込み順を保つ）
  return [...merged].sort((a, b) => b.rejectedAt.localeCompare(a.rejectedAt)).slice(0, max);
}

export function saveRejected(rejected: RejectedPaper[], file = REJECTED_SAMPLE_JSON): void {
  writeJsonFile(file, { updatedAt: new Date().toISOString(), rejected } satisfies RejectedFile);
}
