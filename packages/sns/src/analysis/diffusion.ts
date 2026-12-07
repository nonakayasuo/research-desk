// 広がりの時間の形と、返信・引用の木（カスケード）。サービスごとに計算する（§9）。
// 木の投稿 ID はサービスで名前空間を分ける（bluesky:<id>）。

import type { SnsEngagement, SnsPost } from "../types.js";

export type HourlyPoint = { hour: string; count: number; cumulative: number };

export type CascadeStats = {
  /** 返信・引用でつながった木の数（1 件だけの投稿も 1 本と数える） */
  count: number;
  /** 最大の木（ノード数が同じなら根の ID の順で決める） */
  largest: {
    size: number;
    /** 根からの最長の段数 */
    depth: number;
    /**
     * 構造的バイラリティ（Goel et al. 2016）：木の全ノード対の平均距離。
     * 観測した返信・引用の木の値で、実際の再共有の経路とは違う
     */
    structuralVirality: number | null;
  };
};

export type DiffusionResult = {
  firstAt: string | null;
  lastAt: string | null;
  /** 投稿が最も多かった 1 時間（日本時間） */
  peakHour: string | null;
  /** 最初の投稿から、全体の半分の件数に達するまでの時間 */
  halfLifeHours: number | null;
  hourly: HourlyPoint[];
  /** 投稿した人と反応した人の数 */
  uniqueAccounts: number;
  /** 投稿が持つ反応数の合計と、展開で実際に見えたリポストの数（差は見えていない広がり） */
  reach: { reposts: number; observedReposts: number; quotes: number; replies: number; likes: number; views: number | null };
  cascades: CascadeStats;
};

const JST_HOUR = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
const jstHour = (d: Date) => `${JST_HOUR.format(d).replace(",", "")}:00`;
const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits;

/** 木 1 本の全ノード対の平均距離。ノードが多いときは起点を間引いて近似する（間引きは並びに依らないよう ID 順で） */
export function structuralVirality(adjacency: Map<string, string[]>, nodes: string[], maxSources = 400): number | null {
  const n = nodes.length;
  if (n < 2) return null;
  const sorted = [...nodes].sort();
  const sources = n <= maxSources ? sorted : sorted.filter((_, i) => i % Math.ceil(n / maxSources) === 0);
  let total = 0;
  let pairs = 0;
  for (const s of sources) {
    const dist = new Map<string, number>([[s, 0]]);
    const queue = [s];
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      for (const next of adjacency.get(cur) ?? []) {
        if (dist.has(next)) continue;
        dist.set(next, dist.get(cur)! + 1);
        queue.push(next);
      }
    }
    for (const [node, d] of dist) {
      if (node === s) continue;
      total += d;
      pairs++;
    }
  }
  return pairs ? round(total / pairs, 2) : null;
}

/** 返信・引用を親子にした木。親が手元に無い投稿は根になる。リポストは投稿を作らないので木に入れない */
export function cascadeStats(posts: SnsPost[]): CascadeStats {
  const key = (platform: string, id: string) => `${platform}:${id}`;
  const ids = new Set(posts.map((p) => key(p.platform, p.id)));
  const parent = new Map<string, string>();
  for (const p of [...posts].sort((a, b) => a.id.localeCompare(b.id))) {
    // 返信を引用より優先し、同じ種類なら ID の順（入力の順に依らない）
    const ref = [...p.refs]
      .filter((r) => r.type !== "repost" && ids.has(key(p.platform, r.targetId)))
      .sort((a, b) => (a.type === b.type ? a.targetId.localeCompare(b.targetId) : a.type === "reply" ? -1 : 1))[0];
    if (ref) parent.set(key(p.platform, p.id), key(p.platform, ref.targetId));
  }
  const adjacency = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    adjacency.set(a, [...(adjacency.get(a) ?? []), b]);
    adjacency.set(b, [...(adjacency.get(b) ?? []), a]);
  };
  for (const [child, par] of parent) link(child, par);

  const rootOf = (node: string) => {
    let cur = node;
    let depth = 0;
    const seen = new Set<string>();
    while (parent.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = parent.get(cur)!;
      depth++;
    }
    return { root: cur, depth };
  };
  const trees = new Map<string, { members: string[]; depth: number }>();
  for (const node of [...ids].sort()) {
    const { root, depth } = rootOf(node);
    const t = trees.get(root) ?? { members: [], depth: 0 };
    t.members.push(node);
    t.depth = Math.max(t.depth, depth);
    trees.set(root, t);
  }
  const largest = [...trees.entries()].sort((a, b) => b[1].members.length - a[1].members.length || a[0].localeCompare(b[0]))[0]?.[1];
  return {
    count: trees.size,
    largest: {
      size: largest?.members.length ?? 0,
      depth: largest?.depth ?? 0,
      structuralVirality: largest ? structuralVirality(adjacency, largest.members) : null,
    },
  };
}

export function analyzeDiffusion(posts: SnsPost[], engagements: SnsEngagement[]): DiffusionResult {
  const dated = posts
    .map((p) => ({ p, t: new Date(p.createdAt) }))
    .filter(({ t }) => !Number.isNaN(t.getTime()))
    .sort((a, b) => a.t.getTime() - b.t.getTime() || a.p.id.localeCompare(b.p.id));
  const buckets = new Map<string, number>();
  for (const { t } of dated) buckets.set(jstHour(t), (buckets.get(jstHour(t)) ?? 0) + 1);
  let cumulative = 0;
  const hourly = [...buckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([hour, count]) => ({ hour, count, cumulative: (cumulative += count) }));
  const peak = [...hourly].sort((a, b) => b.count - a.count || a.hour.localeCompare(b.hour))[0];
  const half = dated[Math.ceil(dated.length / 2) - 1];
  const first = dated[0];
  const sum = (f: (p: SnsPost) => number) => posts.reduce((acc, p) => acc + f(p), 0);
  return {
    firstAt: first?.t.toISOString() ?? null,
    lastAt: dated[dated.length - 1]?.t.toISOString() ?? null,
    peakHour: peak?.hour ?? null,
    halfLifeHours: first && half ? round((half.t.getTime() - first.t.getTime()) / 36e5, 1) : null,
    hourly,
    uniqueAccounts: new Set([...posts.map((p) => p.authorId), ...engagements.map((e) => e.actorId)]).size,
    reach: {
      reposts: sum((p) => p.metrics.reposts),
      observedReposts: engagements.filter((e) => e.type === "repost").length,
      quotes: sum((p) => p.metrics.quotes),
      replies: sum((p) => p.metrics.replies),
      likes: sum((p) => p.metrics.likes),
      views: posts.some((p) => p.metrics.views != null) ? sum((p) => p.metrics.views ?? 0) : null,
    },
    cascades: cascadeStats(posts),
  };
}
