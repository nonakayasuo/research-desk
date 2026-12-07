// 論文が研究テーマに関係するかの判定。カテゴリごとの規則は papers.yaml の categories.<id>.relevance に書く。
//
//   relevance:
//     groups:                # 各グループから 1 語でも当たれば 1 点（題名と要旨を小文字で探す）
//       - [cancer, tumor, oncology]
//       - [immunotherapy, checkpoint inhibitor]
//     min_groups: 2          # 何グループ当たれば通すか（省略時はすべて）
//
//   relevance:
//     preset: climate-misinformation   # 作り込んだ判定（filter/presets.ts）を名前で使う
//
// 規則が無いカテゴリは、検索語そのものを絞り込みとみなして全件を通す。
// 規則が無くても、カテゴリ名がプリセットの名前と同じならそのプリセットを使う（以前の設定との互換のため）。

import { PRESETS } from "./presets.js";

export type RelevanceResult = {
  score: number;
  passed: boolean;
};

export type RelevanceRule = { preset: string } | { groups: string[][]; min_groups?: number };

export function scoreRelevance(
  category: string,
  title: string,
  abstract: string | null,
  minScore: number,
  rule?: RelevanceRule | null,
): RelevanceResult {
  if (rule && "preset" in rule) {
    const preset = PRESETS[rule.preset];
    if (!preset) throw new Error(`関連度のプリセット「${rule.preset}」はありません（${Object.keys(PRESETS).join(" / ")}）`);
    return preset(title, abstract, minScore);
  }
  if (rule && "groups" in rule) {
    const text = `${title} ${abstract ?? ""}`.toLowerCase();
    const hits = rule.groups.filter((g) => g.some((kw) => text.includes(kw.toLowerCase()))).length;
    const need = rule.min_groups ?? rule.groups.length;
    return { score: hits, passed: hits >= need };
  }
  const preset = PRESETS[category];
  if (preset) return preset(title, abstract, minScore);
  return { score: minScore, passed: true };
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/\s+/g, " ").trim();
}

export function doiKey(doi: string | null): string | null {
  if (!doi) return null;
  return doi.toLowerCase().replace(/^https?:\/\/doi\.org\//i, "").trim();
}
