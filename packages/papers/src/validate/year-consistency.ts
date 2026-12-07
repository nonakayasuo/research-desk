import type { Paper } from "../types.js";

/**
 * タイトル・URL に現れる年（1900–2099）を集める。
 * 桁が続く数字（DOI の `zenodo.20391935`、arXiv ID の `2604.13047`）は年として拾わない。
 */
export function extractYearHints(title: string, url: string): number[] {
  const pattern = /(?<!\d)(?:19|20)\d{2}(?!\d)/g;
  const hints = new Set<number>();
  for (const m of `${title} ${url}`.matchAll(pattern)) {
    hints.add(Number(m[0]));
  }
  return [...hints];
}

/**
 * レコードの year が、タイトル・URL の示す年より古いときにその年を返す。
 * 「2025年の火災を扱う論文の掲載年が 2020」のような上流メタデータの
 * 取り違えを検出する。逆向き（過去の出来事を扱う新しい論文）は正常なので見逃す。
 */
export function inconsistentYearHint(
  p: Paper,
  tolerance: number,
): number | null {
  if (p.year == null) return null;
  const hints = extractYearHints(p.title, p.url);
  if (hints.length === 0) return null;
  const maxHint = Math.max(...hints);
  return maxHint - p.year > tolerance ? maxHint : null;
}
