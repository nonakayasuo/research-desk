// 誰が誰に反応したかのネットワーク。サービスごと・関係の種類（リポスト・引用・返信）ごとに計算する（§9）。
// サービスをまたぐ辺は無いので、1 つのネットワークにまとめない。
// 入力の順に依らない結果にするため、辺を並べてからグラフを作り、Louvain は種を固定した乱数で回す。

import Graph from "graphology";
import louvain from "graphology-communities-louvain";
import betweenness from "graphology-metrics/centrality/betweenness";
import pagerank from "graphology-metrics/centrality/pagerank";
import type { SnsEngagement, SnsPost } from "../types.js";
import { excludeSet, termsOf, topCounts, type TermCount } from "./text.js";

export type Relation = "repost" | "quote" | "reply";
export const RELATIONS: Relation[] = ["repost", "quote", "reply"];
/** all はリポスト・引用・返信をまとめたもの */
export type RelationScope = "all" | Relation;

/** 内部用（ハンドルを含む）。外には出さない */
export type AccountStat = { id: string; handle: string; community: number; inDegree: number; outDegree: number; pagerank: number; betweenness: number | null };

export type CommunityStat = { id: number; size: number; share: number; topAccounts: string[]; topTerms: TermCount[] };

export type NetworkResult = {
  nodes: number;
  edges: number;
  density: number | null;
  /** 観測した反応のグラフの分かれ方（Louvain 法）。エコーチェンバーの判定値ではない */
  modularity: number | null;
  communityCount: number;
  averageClustering: number | null;
  largestComponentShare: number | null;
  reciprocity: number | null;
  edgeCount: Record<Relation, number>;
  topByPagerank: AccountStat[];
  topByBetweenness: AccountStat[];
  topByInDegree: AccountStat[];
  communities: CommunityStat[];
  /** 媒介中心性は重いので、アカウントが多いときは省く */
  betweennessSkipped: boolean;
  /** 画面で描くための縮約グラフ（PageRank 上位のアカウントと、その間の辺）。all にだけ入れる */
  graph: { nodes: { id: string; handle: string; community: number; pagerank: number }[]; links: { source: string; target: string; weight: number }[] } | null;
};

const BETWEENNESS_MAX_NODES = 3000;
const DRAW_MAX_NODES = 150;
const round = (x: number, digits = 3) => Math.round(x * 10 ** digits) / 10 ** digits;

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Interaction = { from: string; to: string; type: Relation };

/** 投稿の返信・引用・リポストと、リポストした人の一覧を「誰が誰に反応したか」の辺にする。自分への反応（連投）は数えない */
export function interactionsOf(posts: SnsPost[], engagements: SnsEngagement[]): Interaction[] {
  const out: Interaction[] = [];
  for (const p of posts) {
    for (const r of p.refs) {
      if (!r.targetAuthorId || r.targetAuthorId === p.authorId) continue;
      out.push({ from: p.authorId, to: r.targetAuthorId, type: r.type });
    }
  }
  for (const e of engagements) {
    if (e.type !== "repost" || !e.targetAuthorId || e.targetAuthorId === e.actorId) continue;
    out.push({ from: e.actorId, to: e.targetAuthorId, type: "repost" });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.type.localeCompare(b.type));
}

function averageClustering(g: Graph): number | null {
  const coeffs: number[] = [];
  g.forEachNode((node) => {
    const nb = g.neighbors(node);
    const k = nb.length;
    if (k < 2) return;
    let links = 0;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) if (g.areNeighbors(nb[i], nb[j])) links++;
    coeffs.push((2 * links) / (k * (k - 1)));
  });
  return coeffs.length ? round(coeffs.reduce((a, b) => a + b, 0) / coeffs.length) : null;
}

function largestComponentSize(g: Graph): number {
  const seen = new Set<string>();
  let best = 0;
  g.forEachNode((start) => {
    if (seen.has(start)) return;
    let size = 0;
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const cur = stack.pop()!;
      size++;
      for (const next of g.neighbors(cur)) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    best = Math.max(best, size);
  });
  return best;
}

export function analyzeNetwork(posts: SnsPost[], engagements: SnsEngagement[], scope: RelationScope, queries: string[]): NetworkResult {
  const handles = new Map<string, string>();
  for (const p of [...posts].sort((a, b) => a.id.localeCompare(b.id))) handles.set(p.authorId, p.authorHandle);
  for (const e of engagements) if (!handles.has(e.actorId)) handles.set(e.actorId, e.actorHandle);

  const all = interactionsOf(posts, engagements);
  const edgeCount: Record<Relation, number> = { repost: 0, quote: 0, reply: 0 };
  for (const i of all) edgeCount[i.type]++;
  const used = scope === "all" ? all : all.filter((i) => i.type === scope);

  const directed = new Graph({ type: "directed", allowSelfLoops: false });
  const undirected = new Graph({ type: "undirected", allowSelfLoops: false });
  for (const { from, to } of used) {
    for (const g of [directed, undirected]) {
      if (!g.hasNode(from)) g.addNode(from);
      if (!g.hasNode(to)) g.addNode(to);
      if (g.hasEdge(from, to)) g.updateEdgeAttribute(from, to, "weight", (w: number) => w + 1);
      else g.addEdge(from, to, { weight: 1 });
    }
  }

  const base: NetworkResult = {
    nodes: directed.order,
    edges: directed.size,
    density: null,
    modularity: null,
    communityCount: 0,
    averageClustering: null,
    largestComponentShare: null,
    reciprocity: null,
    edgeCount: scope === "all" ? edgeCount : { repost: 0, quote: 0, reply: 0, [scope]: edgeCount[scope] },
    topByPagerank: [],
    topByBetweenness: [],
    topByInDegree: [],
    communities: [],
    betweennessSkipped: false,
    graph: scope === "all" ? { nodes: [], links: [] } : null,
  };
  if (directed.order < 2 || directed.size === 0) return base;

  const detailed = louvain.detailed(undirected, { getEdgeWeight: "weight", rng: seededRandom(42) });
  const ranks = pagerank(directed, { getEdgeWeight: "weight" });
  const betweennessSkipped = directed.order > BETWEENNESS_MAX_NODES;
  const between = betweennessSkipped ? null : betweenness(undirected, { normalized: true });
  let reciprocal = 0;
  directed.forEachEdge((_e, _a, s, t) => {
    if (directed.hasEdge(t, s)) reciprocal++;
  });

  const accounts: AccountStat[] = directed
    .mapNodes((id) => ({
      id,
      handle: handles.get(id) ?? id,
      community: detailed.communities[id],
      inDegree: directed.inDegree(id),
      outDegree: directed.outDegree(id),
      pagerank: round(ranks[id], 5),
      betweenness: between ? round(between[id], 5) : null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const top = (f: (a: AccountStat) => number, n = 15) => [...accounts].sort((a, b) => f(b) - f(a) || a.id.localeCompare(b.id)).slice(0, n);

  const exclude = excludeSet(queries);
  const termsByCommunity = new Map<number, string[][]>();
  for (const p of posts) {
    const c = detailed.communities[p.authorId];
    if (c === undefined) continue;
    termsByCommunity.set(c, [...(termsByCommunity.get(c) ?? []), termsOf(p.text, exclude)]);
  }
  const byCommunity = new Map<number, AccountStat[]>();
  for (const a of accounts) byCommunity.set(a.community, [...(byCommunity.get(a.community) ?? []), a]);
  const communities = [...byCommunity.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
    .slice(0, 8)
    .map(([id, members]) => ({
      id,
      size: members.length,
      share: round(members.length / accounts.length),
      topAccounts: [...members].sort((a, b) => b.pagerank - a.pagerank || a.id.localeCompare(b.id)).slice(0, 5).map((m) => m.handle),
      topTerms: topCounts(termsByCommunity.get(id) ?? [], 8),
    }));

  let graph: NetworkResult["graph"] = null;
  if (scope === "all") {
    const drawn = new Set(top((a) => a.pagerank, DRAW_MAX_NODES).map((a) => a.id));
    const links: { source: string; target: string; weight: number }[] = [];
    directed.forEachEdge((_e, attr, source, target) => {
      if (drawn.has(source) && drawn.has(target)) links.push({ source, target, weight: attr.weight as number });
    });
    graph = {
      nodes: accounts.filter((a) => drawn.has(a.id)).map((a) => ({ id: a.id, handle: a.handle, community: a.community, pagerank: a.pagerank })),
      links: links.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target)),
    };
  }

  return {
    ...base,
    density: round(directed.size / (directed.order * (directed.order - 1)), 5),
    modularity: round(detailed.modularity),
    communityCount: detailed.count,
    averageClustering: averageClustering(undirected),
    largestComponentShare: round(largestComponentSize(undirected) / undirected.order),
    reciprocity: round(reciprocal / directed.size),
    topByPagerank: top((a) => a.pagerank),
    topByBetweenness: between ? top((a) => a.betweenness ?? 0) : [],
    topByInDegree: top((a) => a.inDegree),
    communities,
    betweennessSkipped,
    graph,
  };
}
