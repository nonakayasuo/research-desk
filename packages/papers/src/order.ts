// 論文の「優先度の順」。候補を選ぶとき（candidates）と、画面の「並び 優先度」で同じ順にする。
// 被引用の多い論文は優先度が上限（guardrails の max_priority_score）に並びやすいので、
// 同じ優先度なら関連度（集めたときの判定の点）の高いもの、次に新しいものを先にする

import type { Paper } from "./types.js";

type Orderable = Pick<Paper, "priorityScore" | "relevanceScore" | "year">;

export function byPriority(a: Orderable, b: Orderable): number {
  return (b.priorityScore ?? 0) - (a.priorityScore ?? 0) || (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0) || (b.year ?? 0) - (a.year ?? 0);
}
