// 論文を「まとまり」（群）に分ける（docs/library-design.md §5）。通信もファイルの読み書きもしない純粋な計算なので、画面でも動かす。
//
// 線の重み：
//   書誌結合（同じ文献を参考にしている）… 重なった本数 / √(両方の参考文献の数)（Salton の余弦。参考文献の数が分からなければ 重なり / 10）
//   直接の引用 … 0.3
//   共引用（セットの別の論文が 2 本を一緒に引いている）… 一緒に引いている論文 1 本ごとに 0.2
// これを Louvain 法（モジュラリティを上げるように点を動かし、群をまとめて繰り返す）で分ける。並び順を固定しているので、同じ入力なら同じ結果になる。
// 同じ著者・所属は「中身が近い」とは限らないので使わない。

import type { NetworkLink, NetworkPaper } from "./graph.js";

export type Cluster = {
  /** 1 から。大きい順 */
  n: number;
  ids: string[];
  /** 群の中でつながりの強い論文（重みの合計が大きい順に 3 本まで） */
  central: string[];
  /** 群の題名に多く、ほかの群に少ない語 */
  terms: string[];
};
export type Clustering = {
  clusters: Cluster[];
  /** 論文 ID → 群の番号。どの群にも入らない（つながりが無い・1 本だけの群）論文は入れない */
  of: Map<string, number>;
};

type Graph = Map<number, Map<number, number>>;

function addW(g: Graph, a: number, b: number, w: number) {
  if (a === b || w <= 0) return;
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    const m = g.get(x) ?? new Map<number, number>();
    m.set(y, (m.get(y) ?? 0) + w);
    g.set(x, m);
  }
}

/** 論文どうしの重みつきの図（論文の並びの番号で表す） */
export function similarityGraph(papers: Pick<NetworkPaper, "id" | "refs">[], links: NetworkLink[]): Graph {
  const idx = new Map(papers.map((p, i) => [p.id, i]));
  const g: Graph = new Map();
  const citedBy = new Map<string, string[]>();
  for (const l of links) {
    const a = idx.get(l.s);
    const b = idx.get(l.t);
    if (a == null || b == null) continue;
    if (l.k === "share") {
      const ra = papers[a].refs;
      const rb = papers[b].refs;
      addW(g, a, b, ra && rb ? (l.w ?? 1) / Math.sqrt(ra * rb) : (l.w ?? 1) / 10);
    } else if (l.k === "cite") {
      addW(g, a, b, 0.3);
      citedBy.set(l.s, [...(citedBy.get(l.s) ?? []), l.t]);
    }
  }
  for (const cited of citedBy.values()) {
    const u = [...new Set(cited)];
    for (let i = 0; i < u.length; i++) for (let j = i + 1; j < u.length; j++) addW(g, idx.get(u[i])!, idx.get(u[j])!, 0.2);
  }
  return g;
}

/** Louvain 法。点の番号 → 群の番号（0 から、つながりの無い点もそれぞれ 1 つの群） */
export function louvain(size: number, g: Graph): number[] {
  let comm = Array.from({ length: size }, (_, i) => i);
  let graph = g;
  let nodes = size;
  // members[x] = 今の段の点 x に入っている元の点
  let members: number[][] = Array.from({ length: size }, (_, i) => [i]);
  for (let level = 0; level < 20; level++) {
    const k = Array.from({ length: nodes }, (_, i) => [...(graph.get(i)?.values() ?? [])].reduce((s, w) => s + w, 0));
    const m2 = k.reduce((s, w) => s + w, 0);
    if (m2 === 0) break;
    const c = Array.from({ length: nodes }, (_, i) => i);
    const tot = [...k];
    let moved = false;
    for (let pass = 0; pass < 50; pass++) {
      let any = false;
      for (let i = 0; i < nodes; i++) {
        const nb = graph.get(i);
        if (!nb) continue;
        const own = c[i];
        const toC = new Map<number, number>();
        for (const [j, w] of nb) if (j !== i) toC.set(c[j], (toC.get(c[j]) ?? 0) + w);
        tot[own] -= k[i];
        let best = own;
        let bestGain = (toC.get(own) ?? 0) - (tot[own] * k[i]) / m2;
        for (const [cc, w] of [...toC].sort((a, b) => a[0] - b[0])) {
          const gain = w - (tot[cc] * k[i]) / m2;
          if (gain > bestGain + 1e-12) {
            best = cc;
            bestGain = gain;
          }
        }
        tot[best] += k[i];
        if (best !== own) {
          c[i] = best;
          any = true;
          moved = true;
        }
      }
      if (!any) break;
    }
    if (!moved) break;
    // 群を 1 つの点にまとめて次の段へ
    const ren = new Map<number, number>();
    for (const x of c) if (!ren.has(x)) ren.set(x, ren.size);
    // 群の中の線は、まとめた点の自分自身への線として残す（消すと、次の段で群どうしが不当にくっつく）
    const next: Graph = new Map();
    const self = (x: number, w: number) => {
      const m = next.get(x) ?? new Map<number, number>();
      m.set(x, (m.get(x) ?? 0) + w);
      next.set(x, m);
    };
    for (const [i, nb] of graph) {
      for (const [j, w] of nb) {
        const a = ren.get(c[i])!;
        const b = ren.get(c[j])!;
        if (i === j) self(a, w);
        else if (a === b) self(a, w);
        else if (i < j) addW(next, a, b, w);
      }
    }
    const nextMembers: number[][] = Array.from({ length: ren.size }, () => []);
    members.forEach((ms, i) => nextMembers[ren.get(c[i])!].push(...ms));
    members = nextMembers;
    graph = next;
    nodes = ren.size;
  }
  comm = new Array(size);
  members.forEach((ms, ci) => {
    for (const m of ms) comm[m] = ci;
  });
  return comm;
}

const STOP = new Set(
  "a an and are as at be between by can do does for from has have how in into is it its of on or our over than that the their them these this through to toward towards under using via vs was we what when where which while who why with within without new study studies analysis evidence effect effects role based approach case review paper toward among across after before during about more less not use used".split(" "),
);

/** 題名の語（英字は 3 文字以上で、ありふれた語を除く。漢字・カタカナは 2 文字以上の連なり） */
export function titleWords(title: string): string[] {
  const out = new Set<string>();
  for (const w of title.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? []) {
    const s = w
      .replace(/-+$/, "")
      .replace(/(?<=[a-z]{2})ies$/, "y")
      .replace(/(?<=[a-z]{3}[^siu])s$/, "");
    if (!STOP.has(s) && !STOP.has(w)) out.add(s);
  }
  for (const w of title.match(/[\p{Script=Han}\p{Script=Katakana}ー]{2,}/gu) ?? []) out.add(w);
  return [...out];
}

/** 論文を群に分け、群ごとの中心の論文と語を出す */
export function clusterPapers(papers: Pick<NetworkPaper, "id" | "title" | "refs">[], links: NetworkLink[]): Clustering {
  const g = similarityGraph(papers, links);
  const comm = louvain(papers.length, g);
  const groups = new Map<number, number[]>();
  comm.forEach((c, i) => groups.set(c, [...(groups.get(c) ?? []), i]));
  const real = [...groups.values()].filter((ms) => ms.length >= 2).sort((a, b) => b.length - a.length || a[0] - b[0]);

  // 語の重み：群の中での割合 × log(全体の本数 / その語を含む本数)
  const words = papers.map((p) => titleWords(p.title));
  const df = new Map<string, number>();
  for (const ws of words) for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1);

  const of = new Map<string, number>();
  const clusters: Cluster[] = real.map((ms, ci) => {
    const n = ci + 1;
    for (const m of ms) of.set(papers[m].id, n);
    const inside = new Set(ms);
    const strength = (i: number) => [...(g.get(i) ?? [])].reduce((s, [j, w]) => s + (inside.has(j) ? w : 0), 0);
    const central = [...ms].sort((a, b) => strength(b) - strength(a) || a - b).slice(0, 3).map((i) => papers[i].id);
    const tf = new Map<string, number>();
    for (const m of ms) for (const w of words[m]) tf.set(w, (tf.get(w) ?? 0) + 1);
    const terms = [...tf]
      .filter(([, c]) => c >= 2 || ms.length <= 2)
      .map(([w, c]) => [w, (c / ms.length) * Math.log((papers.length + 1) / df.get(w)!)] as const)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([w]) => w);
    return { n, ids: ms.map((i) => papers[i].id), central, terms };
  });
  return { clusters, of };
}
