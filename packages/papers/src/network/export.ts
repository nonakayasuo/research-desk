// つながりの図を、ほかの道具で開ける形に書き出す（docs/library-design.md §5）。純粋な計算なので画面でも動かす。
//   GraphML … Gephi・Cytoscape など
//   VOSviewer … VOSviewer の JSON 形式（https://app.vosviewer.com/docs/file-types/json-file-type/）
//   CSV … 論文の表と、線の表

import type { NetworkFile, NetworkLink, NetworkPaper } from "./graph.js";

export type ExportInput = { papers: NetworkPaper[]; links: NetworkLink[]; clusterOf: Map<string, number>; categoryLabel?: (c: string) => string };

/** 論文どうしの線だけ（機関・土台の文献への線は除く） */
export function paperLinks(data: Pick<NetworkFile, "links">, ids: Set<string>): NetworkLink[] {
  return data.links.filter((l) => (l.k === "cite" || l.k === "share" || l.k === "author") && ids.has(l.s) && ids.has(l.t));
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LINK_LABEL: Record<NetworkLink["k"], string> = { cite: "引用", share: "参考文献の重なり", author: "同じ著者", inst: "所属", root: "土台の文献" };

export function toGraphML({ papers, links, clusterOf, categoryLabel = (c) => c }: ExportInput): string {
  const keys: [string, string, "node" | "edge", "string" | "int" | "double"][] = [
    ["label", "label", "node", "string"],
    ["title", "title", "node", "string"],
    ["year", "year", "node", "int"],
    ["venue", "venue", "node", "string"],
    ["cited", "cited_by", "node", "int"],
    ["status", "status", "node", "string"],
    ["category", "category", "node", "string"],
    ["cluster", "cluster", "node", "int"],
    ["url", "url", "node", "string"],
    ["kind", "kind", "edge", "string"],
    ["weight", "weight", "edge", "double"],
  ];
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">',
    ...keys.map(([id, name, f, t]) => `  <key id="${id}" for="${f}" attr.name="${name}" attr.type="${t}"/>`),
    '  <graph id="research-desk" edgedefault="undirected">',
  ];
  const d = (k: string, v: string | number | null | undefined) => (v == null || v === "" ? "" : `<data key="${k}">${xml(String(v))}</data>`);
  for (const p of papers) {
    out.push(
      `    <node id="${xml(p.id)}">${d("label", p.label)}${d("title", p.title)}${d("year", p.year)}${d("venue", p.venue)}${d("cited", p.cited)}${d("status", p.status)}${d("category", categoryLabel(p.category))}${d("cluster", clusterOf.get(p.id) ?? 0)}${d("url", p.url)}</node>`,
    );
  }
  links.forEach((l, i) => {
    const dir = l.k === "cite" ? ' directed="true"' : "";
    out.push(`    <edge id="e${i}" source="${xml(l.s)}" target="${xml(l.t)}"${dir}>${d("kind", LINK_LABEL[l.k])}${d("weight", l.w ?? 1)}</edge>`);
  });
  out.push("  </graph>", "</graphml>", "");
  return out.join("\n");
}

/** VOSviewer の JSON。線は向きを持たないので、同じ 2 本の間の線は重みを足して 1 本にする */
export function toVosviewer({ papers, links, clusterOf }: ExportInput): string {
  const num = new Map(papers.map((p, i) => [p.id, i + 1]));
  const strength = new Map<string, number>();
  for (const l of links) {
    const [a, b] = [num.get(l.s)!, num.get(l.t)!].sort((x, y) => x - y);
    const key = `${a}-${b}`;
    strength.set(key, (strength.get(key) ?? 0) + (l.k === "share" ? (l.w ?? 1) : 1));
  }
  const links2 = [...strength].map(([k, s]) => {
    const [a, b] = k.split("-").map(Number);
    return { source_id: a, target_id: b, strength: s };
  });
  const deg = new Map<number, number>();
  for (const l of links2) for (const x of [l.source_id, l.target_id]) deg.set(x, (deg.get(x) ?? 0) + 1);
  return `${JSON.stringify(
    {
      network: {
        items: papers.map((p) => ({
          id: num.get(p.id),
          label: p.label,
          description: `${p.title}${p.venue ? `<br>${p.venue}` : ""}`,
          url: p.url || undefined,
          ...(clusterOf.has(p.id) ? { cluster: clusterOf.get(p.id) } : {}),
          weights: { Links: deg.get(num.get(p.id)!) ?? 0, Citations: p.cited ?? 0 },
          scores: p.year ? { "Pub. year": p.year } : undefined,
        })),
        links: links2,
      },
    },
    null,
    1,
  )}\n`;
}

const csvCell = (v: string | number | null | undefined) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: (string | number | null | undefined)[][]) => `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

export function toNodesCsv({ papers, links, clusterOf, categoryLabel = (c) => c }: ExportInput): string {
  const deg = new Map<string, number>();
  for (const l of links) for (const x of [l.s, l.t]) deg.set(x, (deg.get(x) ?? 0) + 1);
  return csv([
    ["id", "label", "title", "year", "venue", "cited_by", "status", "category", "cluster", "links", "authors", "url"],
    ...papers.map((p) => [
      p.id,
      p.label,
      p.title,
      p.year,
      p.venue,
      p.cited,
      p.status,
      categoryLabel(p.category),
      clusterOf.get(p.id) ?? "",
      deg.get(p.id) ?? 0,
      p.authors.map((a) => a.name).join("; "),
      p.url,
    ]),
  ]);
}

export function toEdgesCsv({ links }: ExportInput): string {
  return csv([["source", "target", "kind", "weight", "author"], ...links.map((l) => [l.s, l.t, l.k, l.w ?? 1, l.who ?? ""])]);
}
