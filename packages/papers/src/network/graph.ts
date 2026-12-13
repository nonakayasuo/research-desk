// 引用ネットワーク図のデータを組み立てる（通信しない純粋な計算）。
// OpenAlex から引いた論文（Work）を受け取り、次の 5 種類の線でつなぐ:
//   cite   … セットの論文が、セットの別の論文を参考文献に挙げている（向きあり）
//   share  … 2 本の論文が同じ文献を minShared 本以上参考にしている（書誌結合。w が本数）
//   author … 同じ著者がいる
//   inst   … 論文と、著者の所属機関
//   root   … 論文と、セットの minRoot 本以上が共通して引いている外部の文献（土台の文献）

import type { Paper } from "../types.js";

export type WorkInstitution = { id: string; name: string; country: string | null };
export type WorkAuthor = { id: string | null; name: string; institutions: WorkInstitution[] };
/** OpenAlex の論文の主なトピック（topic → subfield → field の 3 段の分類） */
export type WorkTopic = { id: string; name: string; subfield: string | null; field: string | null };
export type Work = {
  id: string;
  title: string;
  year: number | null;
  venue: string | null;
  citedBy: number | null;
  authors: WorkAuthor[];
  /** 参考文献の OpenAlex ID */
  refs: string[];
  /** 主なトピック。null は「無い」、undefined は「まだ引いていない」（古い取り置き） */
  topic?: WorkTopic | null;
};
export type RootMeta = { id: string; title: string; year: number | null; firstAuthor: string; institution: string | null };

export type NetworkPaper = {
  id: string;
  label: string;
  title: string;
  year: number | null;
  venue: string | null;
  cited: number | null;
  status: Paper["status"];
  category: string;
  url: string;
  authors: { name: string; institutions: string[]; /** OpenAlex の著者 ID（OpenAlex に無い論文は無い） */ id?: string | null }[];
  /** OpenAlex で見つかったか。見つからない論文は参考文献のつながりがわからない */
  matched: boolean;
  /** 参考文献の本数（まとまりの計算に使う。古い network.json には無い） */
  refs?: number;
  /** OpenAlex の主なトピック（古い network.json には無い） */
  topic?: WorkTopic | null;
};
export type NetworkInstitution = { id: string; name: string; country: string | null; n: number };
export type NetworkRoot = { id: string; label: string; title: string; year: number | null; institution: string | null; n: number };
export type NetworkLink = { s: string; t: string; k: "cite" | "share" | "author" | "inst" | "root"; w?: number; who?: string };
export type NetworkFile = {
  generatedAt: string;
  papers: NetworkPaper[];
  institutions: NetworkInstitution[];
  roots: NetworkRoot[];
  links: NetworkLink[];
};

export type GraphOptions = { minShared: number; minRoot: number };
export const DEFAULT_GRAPH_OPTIONS: GraphOptions = { minShared: 2, minRoot: 3 };

/** 図に載せる論文：採用・読了のもの。OpenAlex に無く年も無いもの（投稿規定など論文でない文献）は外す */
export function networkTargets(papers: Paper[], works: Map<string, Work | null>): Paper[] {
  return papers.filter((p) => (p.status === "queued" || p.status === "reviewed") && (works.get(p.id) || p.year != null));
}

/** 姓（英語名は最後の語、空白の無い名前はそのまま） */
export function surname(name: string): string {
  const n = name.trim().replace(/\s+(Jr\.?|et al\.?)$/i, "");
  const parts = n.split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1] : n;
}

function paperAuthors(p: Paper, w: Work | null): NetworkPaper["authors"] {
  if (w) return w.authors.map((a) => ({ name: a.name, institutions: a.institutions.map((i) => i.name), id: a.id }));
  return (p.authors ?? "")
    .split(/,|、/)
    .map((s) => s.trim())
    .filter((s) => s && !/^(他|et al\.?)$/i.test(s))
    .map((name) => ({ name: name.replace(/\s*(他|et al\.?)$/i, ""), institutions: [] }));
}

export function buildGraph(
  targets: Paper[],
  works: Map<string, Work | null>,
  rootMeta: Map<string, RootMeta>,
  opts: GraphOptions = DEFAULT_GRAPH_OPTIONS,
  now = new Date(),
): NetworkFile {
  const links: NetworkLink[] = [];
  const papers: NetworkPaper[] = targets.map((p) => {
    const w = works.get(p.id) ?? null;
    const authors = paperAuthors(p, w);
    const year = w?.year ?? p.year;
    return {
      id: p.id,
      label: `${authors[0] ? surname(authors[0].name) : "?"}${year ? ` ${year}` : ""}`,
      title: p.title,
      year,
      venue: w?.venue ?? p.venue,
      cited: w?.citedBy ?? p.citedByCount,
      status: p.status,
      category: p.category,
      url: p.url,
      authors,
      matched: Boolean(w),
      refs: w ? w.refs.length : undefined,
      topic: w?.topic ?? null,
    };
  });

  const matched = targets.filter((p) => works.get(p.id)).map((p) => ({ p, w: works.get(p.id)! }));
  const byWork = new Map(matched.map(({ p, w }) => [w.id, p.id]));

  // cite
  for (const { p, w } of matched) {
    for (const ref of w.refs) {
      const t = byWork.get(ref);
      if (t && t !== p.id) links.push({ s: p.id, t, k: "cite" });
    }
  }

  // share（書誌結合）
  const refSets = matched.map(({ p, w }) => ({ id: p.id, refs: new Set(w.refs) }));
  for (let i = 0; i < refSets.length; i++) {
    for (let j = i + 1; j < refSets.length; j++) {
      let n = 0;
      for (const r of refSets[i].refs) if (refSets[j].refs.has(r)) n++;
      if (n >= opts.minShared) links.push({ s: refSets[i].id, t: refSets[j].id, k: "share", w: n });
    }
  }

  // author（OpenAlex の著者 ID、無ければ名前で同一とみなす）
  const byAuthor = new Map<string, { name: string; ids: string[] }>();
  for (const p of targets) {
    const w = works.get(p.id) ?? null;
    const list = w ? w.authors.map((a) => ({ key: a.id ?? `name:${a.name}`, name: a.name })) : paperAuthors(p, null).map((a) => ({ key: `name:${a.name}`, name: a.name }));
    for (const a of list) {
      const e = byAuthor.get(a.key) ?? { name: a.name, ids: [] };
      if (!e.ids.includes(p.id)) e.ids.push(p.id);
      byAuthor.set(a.key, e);
    }
  }
  for (const { name, ids } of byAuthor.values()) {
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) links.push({ s: ids[i], t: ids[j], k: "author", who: name });
  }

  // inst
  const insts = new Map<string, { name: string; country: string | null; papers: Set<string> }>();
  for (const { p, w } of matched) {
    for (const a of w.authors) {
      for (const i of a.institutions) {
        const e = insts.get(i.id) ?? { name: i.name, country: i.country, papers: new Set<string>() };
        e.papers.add(p.id);
        insts.set(i.id, e);
      }
    }
  }
  const institutions: NetworkInstitution[] = [...insts.entries()]
    .map(([id, e]) => ({ id, name: e.name, country: e.country, n: e.papers.size }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  for (const [id, e] of insts) for (const pid of e.papers) links.push({ s: pid, t: id, k: "inst" });

  // root（セット外で、セットの minRoot 本以上が引いている文献）
  const roots: NetworkRoot[] = [];
  for (const [id, ps] of commonRefs(matched.map(({ p, w }) => ({ id: p.id, refs: w.refs })), byWork, opts.minRoot)) {
    const m = rootMeta.get(id);
    if (!m) continue;
    roots.push({ id, label: `${surname(m.firstAuthor)}${m.year ? ` ${m.year}` : ""}`, title: m.title, year: m.year, institution: m.institution, n: ps.length });
    for (const pid of ps) links.push({ s: pid, t: id, k: "root" });
  }
  roots.sort((a, b) => b.n - a.n);

  return { generatedAt: now.toISOString(), papers, institutions, roots, links };
}

/** セット外の文献のうち、minRoot 本以上の論文が引いているもの（文献 ID → 引いている論文の ID） */
export function commonRefs(items: { id: string; refs: string[] }[], inSet: Map<string, string>, minRoot: number): Map<string, string[]> {
  const count = new Map<string, string[]>();
  for (const it of items) {
    for (const r of new Set(it.refs)) {
      if (inSet.has(r)) continue;
      const list = count.get(r) ?? [];
      list.push(it.id);
      count.set(r, list);
    }
  }
  return new Map([...count].filter(([, ps]) => ps.length >= minRoot));
}
