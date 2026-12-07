// 指標の登録表（§9）。名前・単位・意味・注意書きを持つ。
// sns.yaml の frameworks.metric にはここにある名前だけを書ける。外に出す集計（PublicSummary）もこの表の値だけを使う。

import type { PlatformAnalysis } from "./analyze.js";
import { RELATIONS, type RelationScope } from "./network.js";

export type MetricUnit = "count" | "ratio" | "hours" | "score";

export type MetricDef = {
  name: string;
  label: string;
  unit: MetricUnit;
  meaning: string;
  /** 読み違えやすいところ。値の横に出す */
  caveat: string;
  get: (a: PlatformAnalysis) => number | null;
};

const REL_LABEL: Record<RelationScope, string> = { all: "反応すべて", repost: "リポスト", quote: "引用", reply: "返信" };

function networkMetrics(scope: RelationScope): MetricDef[] {
  const p = scope === "all" ? "network" : `network.${scope}`;
  const l = REL_LABEL[scope];
  const net = (a: PlatformAnalysis) => a.network[scope];
  return [
    { name: `${p}.nodes`, label: `アカウント数（${l}）`, unit: "count", meaning: "観測した反応の辺に現れたアカウントの数", caveat: "展開した起点と上限の範囲だけ。実際の参加者はもっと多い", get: (a) => net(a).nodes },
    { name: `${p}.edges`, label: `辺の数（${l}）`, unit: "count", meaning: "反応した人 → 反応された人の組の数（向きあり）", caveat: "同じ組の反応は 1 本にまとめ、回数は重みに持つ", get: (a) => net(a).edges },
    {
      name: `${p}.modularity`,
      label: `モジュラリティ（${l}）`,
      unit: "ratio",
      meaning: "観測した反応のグラフが、まとまり（コミュニティ）にどれだけはっきり分かれるか（Louvain 法）",
      caveat: "エコーチェンバーの判定値ではない。小さいグラフや、展開の上限で切れたグラフでは高く出やすい",
      get: (a) => net(a).modularity,
    },
  ];
}

export const METRICS: MetricDef[] = [
  { name: "trends.searchPosts", label: "検索で当たった投稿", unit: "count", meaning: "検索で当たった投稿の数（展開で拾った投稿は含めない）", caveat: "検索の上限に当たっていれば、実際はもっと多い", get: (a) => a.trends.searchPosts },
  ...networkMetrics("all"),
  { name: "network.density", label: "密度", unit: "ratio", meaning: "ありうる辺のうち、実際にある辺の割合", caveat: "アカウントが多いほど小さくなるので、規模の違うデータセットでは比べにくい", get: (a) => a.network.all.density },
  { name: "network.communityCount", label: "コミュニティの数", unit: "count", meaning: "Louvain 法で分けたまとまりの数", caveat: "小さな孤立した組も 1 つと数える", get: (a) => a.network.all.communityCount },
  { name: "network.averageClustering", label: "平均クラスタ係数", unit: "ratio", meaning: "反応した相手どうしも互いに反応している度合い（向きを無視）", caveat: "辺の少ないグラフでは不安定", get: (a) => a.network.all.averageClustering },
  { name: "network.largestComponentShare", label: "最大連結成分の割合", unit: "ratio", meaning: "いちばん大きなつながりに含まれるアカウントの割合", caveat: "展開した起点の選び方に左右される", get: (a) => a.network.all.largestComponentShare },
  { name: "network.reciprocity", label: "相互性", unit: "ratio", meaning: "反応が双方向になっている辺の割合", caveat: "観測期間が短いと低く出る", get: (a) => a.network.all.reciprocity },
  ...RELATIONS.flatMap(networkMetrics),
  { name: "diffusion.cascadeCount", label: "木の数", unit: "count", meaning: "返信・引用でつながった木の数（単独の投稿も 1 本）", caveat: "リポストは投稿を作らないので含めない", get: (a) => a.diffusion.cascades.count },
  { name: "diffusion.largestCascade.size", label: "最大の木の大きさ", unit: "count", meaning: "最大の返信・引用の木の投稿数", caveat: "観測した範囲の木。手元に無い親でつながりが切れていることがある", get: (a) => a.diffusion.cascades.largest.size },
  { name: "diffusion.largestCascade.depth", label: "最大の木の深さ", unit: "count", meaning: "最大の木の、根からの最長の段数", caveat: "観測した範囲の木", get: (a) => a.diffusion.cascades.largest.depth },
  {
    name: "diffusion.largestCascade.structuralVirality",
    label: "構造的バイラリティ",
    unit: "score",
    meaning: "最大の返信・引用の木の、全ノード対の平均距離（Goel et al. 2016）。一斉に広めた形は 2 に近く、人から人へ伝わった形ほど大きい",
    caveat: "観測した返信・引用の木の値で、実際の再共有（リポスト）の経路とは違う。論文の値を再現したものではない",
    get: (a) => a.diffusion.cascades.largest.structuralVirality,
  },
  { name: "diffusion.halfLifeHours", label: "半減の時間", unit: "hours", meaning: "最初の投稿から、全体の半分の件数に達するまでの時間", caveat: "収集した期間の端で切れていると短く出る", get: (a) => a.diffusion.halfLifeHours },
  { name: "diffusion.uniqueAccounts", label: "関わったアカウント", unit: "count", meaning: "投稿した人と、展開で見えたリポストをした人の数", caveat: "展開の上限の外にいる人は数えていない", get: (a) => a.diffusion.uniqueAccounts },
];

export const METRIC_NAMES = new Set(METRICS.map((m) => m.name));

export function metricValues(a: PlatformAnalysis): Record<string, number | null> {
  return Object.fromEntries(METRICS.map((m) => [m.name, m.get(a)]));
}
