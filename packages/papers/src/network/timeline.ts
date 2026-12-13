// 年ごとの流れ（docs/library-design.md §5）。通信もファイルの読み書きもしない純粋な計算なので、画面でも動かす。
//   yearBins … 年（幅が広ければ 5 年）ごとの本数を、群（まとまり・分類）ごとに数える。本の無い年も 0 の欄として残す
//   groupSpans … 群ごとの年の幅（最初・最後・真ん中）と、新しい論文の割合

export type YearPart = { key: string; n: number; ids: string[] };
export type YearBin = { from: number; to: number; label: string; total: number; parts: YearPart[] };
export type GroupSpan = { key: string; n: number; first: number; last: number; median: number; recent: number };

/** 年の幅がこれより広ければ 5 年ごとにまとめる */
const MAX_YEARLY_SPAN = 30;
/** 「新しい」とみなす年数（いちばん新しい年を含めて） */
export const RECENT_YEARS = 2;

type P = { id: string; year: number | null };

export function yearBins(papers: P[], groupOf: (id: string) => string, order: string[]): { bins: YearBin[]; noYear: number } {
  const dated = papers.filter((p): p is { id: string; year: number } => typeof p.year === "number" && Number.isFinite(p.year));
  if (!dated.length) return { bins: [], noYear: papers.length };
  const min = Math.min(...dated.map((p) => p.year));
  const max = Math.max(...dated.map((p) => p.year));
  const step = max - min + 1 > MAX_YEARLY_SPAN ? 5 : 1;
  const start = step === 1 ? min : Math.floor(min / 5) * 5;
  const bins: YearBin[] = [];
  for (let y = start; y <= max; y += step) {
    const to = Math.min(y + step - 1, max);
    bins.push({ from: y, to, label: step === 1 ? String(y) : `${y}–${String(y + step - 1).slice(-2)}`, total: 0, parts: [] });
  }
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  };
  for (const p of dated) {
    const b = bins[Math.floor((p.year - start) / step)];
    const key = groupOf(p.id);
    let part = b.parts.find((x) => x.key === key);
    if (!part) {
      part = { key, n: 0, ids: [] };
      b.parts.push(part);
    }
    part.n++;
    part.ids.push(p.id);
    b.total++;
  }
  for (const b of bins) b.parts.sort((a, c) => rank(a.key) - rank(c.key) || a.key.localeCompare(c.key));
  return { bins, noYear: papers.length - dated.length };
}

export function groupSpans(papers: P[], groupOf: (id: string) => string, order: string[]): GroupSpan[] {
  const dated = papers.filter((p): p is { id: string; year: number } => typeof p.year === "number" && Number.isFinite(p.year));
  if (!dated.length) return [];
  const latest = Math.max(...dated.map((p) => p.year));
  const by = new Map<string, number[]>();
  for (const p of dated) {
    const k = groupOf(p.id);
    by.set(k, [...(by.get(k) ?? []), p.year]);
  }
  return [...by]
    .map(([key, ys]) => {
      const s = [...ys].sort((a, b) => a - b);
      const mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
      return { key, n: s.length, first: s[0], last: s[s.length - 1], median: mid, recent: s.filter((y) => y > latest - RECENT_YEARS).length / s.length };
    })
    .sort((a, b) => {
      const ra = order.indexOf(a.key);
      const rb = order.indexOf(b.key);
      return (ra < 0 ? order.length : ra) - (rb < 0 ? order.length : rb) || a.key.localeCompare(b.key);
    });
}
