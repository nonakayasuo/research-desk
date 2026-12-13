// 人と場所・トピック（docs/library-design.md §5）。通信もファイルの読み書きもしない純粋な計算なので、画面でも動かす。
//   authorStats … 著者ごとの本数・共著者の数・所属（OpenAlex の著者 ID で同じ人とみなし、無ければ名前）
//   venueStats  … 掲載誌ごとの本数
//   topicStats  … OpenAlex のトピックの subfield（分野の中の領域）ごとの本数と、中のトピック

import type { NetworkPaper } from "./graph.js";

export type AuthorStat = { key: string; name: string; papers: string[]; coauthors: number; institutions: string[] };
export type VenueStat = { name: string; papers: string[] };
export type TopicStat = { key: string; field: string | null; papers: string[]; topics: { name: string; n: number }[] };

/** 共著者を数えるのはこの人数までの論文（数百人の共同研究の論文で、共著者の数が意味を失わないように） */
const MAX_TEAM = 30;

type P = Pick<NetworkPaper, "id" | "authors">;

export const authorKey = (a: NetworkPaper["authors"][number]) => (a.id ? a.id : `name:${a.name.trim().toLowerCase().replace(/\s+/g, " ")}`);

export function authorStats(papers: P[]): AuthorStat[] {
  const by = new Map<string, { name: string; papers: Set<string>; co: Set<string>; inst: Map<string, number> }>();
  for (const p of papers) {
    const keys = p.authors.filter((a) => a.name.trim()).map((a) => ({ k: authorKey(a), a }));
    for (const { k, a } of keys) {
      const e = by.get(k) ?? { name: a.name, papers: new Set<string>(), co: new Set<string>(), inst: new Map<string, number>() };
      e.papers.add(p.id);
      if (keys.length <= MAX_TEAM) for (const o of keys) if (o.k !== k) e.co.add(o.k);
      for (const i of a.institutions) e.inst.set(i, (e.inst.get(i) ?? 0) + 1);
      by.set(k, e);
    }
  }
  return [...by]
    .map(([key, e]) => ({
      key,
      name: e.name,
      papers: [...e.papers],
      coauthors: e.co.size,
      institutions: [...e.inst].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([i]) => i),
    }))
    .sort((a, b) => b.papers.length - a.papers.length || b.coauthors - a.coauthors || a.name.localeCompare(b.name));
}

export function venueStats(papers: Pick<NetworkPaper, "id" | "venue">[]): VenueStat[] {
  const by = new Map<string, { name: string; papers: string[] }>();
  for (const p of papers) {
    const v = p.venue?.trim();
    if (!v) continue;
    const k = v.toLowerCase();
    const e = by.get(k) ?? { name: v, papers: [] };
    e.papers.push(p.id);
    by.set(k, e);
  }
  return [...by.values()].sort((a, b) => b.papers.length - a.papers.length || a.name.localeCompare(b.name));
}

export function topicStats(papers: Pick<NetworkPaper, "id" | "topic">[]): TopicStat[] {
  const by = new Map<string, { field: string | null; papers: string[]; topics: Map<string, number> }>();
  for (const p of papers) {
    const t = p.topic;
    if (!t?.subfield) continue;
    const e = by.get(t.subfield) ?? { field: t.field, papers: [], topics: new Map<string, number>() };
    e.papers.push(p.id);
    e.topics.set(t.name, (e.topics.get(t.name) ?? 0) + 1);
    by.set(t.subfield, e);
  }
  return [...by]
    .map(([key, e]) => ({ key, field: e.field, papers: e.papers, topics: [...e.topics].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)) }))
    .sort((a, b) => b.papers.length - a.papers.length || a.key.localeCompare(b.key));
}
