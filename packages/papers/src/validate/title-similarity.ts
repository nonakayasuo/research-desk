import { normalizeTitle } from "../filter/relevance.js";

function tokenize(title: string): Set<string> {
  return new Set(
    normalizeTitle(title)
      .split(/[^a-z0-9\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]+/)
      .filter((t) => t.length > 1),
  );
}

/** Token Jaccard similarity between two titles (0–1). */
export function titleSimilarity(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.size === 0 || tb.size === 0) return 0;

  let intersection = 0;
  for (const t of ta) {
    if (tb.has(t)) intersection += 1;
  }
  const union = ta.size + tb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function titlesMatch(
  a: string,
  b: string,
  minSimilarity: number,
): boolean {
  return titleSimilarity(a, b) >= minSimilarity;
}
