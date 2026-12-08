// 画面（app）が読むための入口。v1 と v2 のデータセットを同じ形で見せる（書き込まない）。
// - v2：保存してある分析が今の版なら使い、無ければ（古ければ）その場で計算する（保存はしない。保存は sns:analyze）
// - v1：移すまでのあいだ、v2 の形に読み替えてその場で分析する（store/v1.ts）
// 外に出す画面（撮影用）は publicSummaryForView だけを使う

import { createHash } from "node:crypto";
import path from "node:path";
import { analyzeDataset, type AnalysisResult } from "./analysis/analyze.js";
import { METRICS, type MetricUnit } from "./analysis/metrics.js";
import { loadAnalysis } from "./analysis/store.js";
import { buildPublicSummary, type PublicSummary } from "./public/summary.js";
import { datasetVersion, listDatasetIds, loadDataset, readJson, type Dataset } from "./store/dataset.js";
import { datasetDir } from "./store/paths.js";
import { loadTombstones } from "./store/tombstones.js";
import { loadConfig } from "./config.js";
import { readV1Dataset } from "./store/v1.js";
import type { DatasetKind, DatasetMeta, Platform } from "./types.js";

export type DatasetListItem = {
  id: string;
  kind: DatasetKind;
  label: string;
  version: 1 | 2;
  articleId: string | null;
  posts: number;
  engagements: number;
  platforms: Platform[];
  createdAt: string;
  updatedAt: string;
  /** 撮影用の画面の鍵（データセットの ID を URL に出さないため） */
  captureKey: string;
};

export type MetricInfo = { name: string; label: string; unit: MetricUnit; meaning: string; caveat: string };

export const captureKey = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 16);

function read(id: string): { version: 1 | 2; dataset: Dataset } | null {
  const v = datasetVersion(id);
  if (v === 2) {
    const dataset = loadDataset(id);
    return dataset ? { version: 2, dataset } : null;
  }
  if (v === 1) {
    const r = readV1Dataset(id, loadTombstones(), { quarantine: false, now: new Date().toISOString() });
    return r ? { version: 1, dataset: r.dataset } : null;
  }
  return null;
}

export function listDatasetsForView(): DatasetListItem[] {
  const out: DatasetListItem[] = [];
  for (const id of listDatasetIds()) {
    const r = read(id);
    if (!r) continue;
    const m = r.dataset.meta;
    const counts = Object.values(m.counts);
    out.push({
      id,
      kind: m.kind,
      label: m.label,
      version: r.version,
      articleId: m.articleId,
      posts: counts.reduce((a, c) => a + (c?.posts ?? 0), 0),
      engagements: counts.reduce((a, c) => a + (c?.engagements ?? 0), 0),
      platforms: (Object.keys(m.counts) as Platform[]).sort(),
      createdAt: m.createdAt,
      updatedAt: m.legacy?.collectedAt ?? m.updatedAt,
      captureKey: captureKey(id),
    });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

/** 内部用の分析（本文・ハンドルを含む。手元の画面だけで使う） */
export function analysisForView(id: string, now = new Date()): { version: 1 | 2; analysis: AnalysisResult; saved: boolean; articleId: string | null } | null {
  if (datasetVersion(id) === 2) {
    const saved = loadAnalysis(id);
    const meta = readJson<DatasetMeta>(path.join(datasetDir(id), "meta.json"));
    if (saved) return { version: 2, analysis: saved, saved: true, articleId: meta?.articleId ?? null };
  }
  const r = read(id);
  return r ? { version: r.version, analysis: analyzeDataset(r.dataset, now), saved: false, articleId: r.dataset.meta.articleId } : null;
}

/** 外に出してよい集計。撮影用の画面はこれだけを読む */
export function publicSummaryForView(key: string, now = new Date()): PublicSummary | null {
  const id = listDatasetIds().find((i) => captureKey(i) === key);
  if (!id) return null;
  const a = analysisForView(id, now);
  return a ? buildPublicSummary(a.analysis, now) : null;
}

/** 記事 ID → その記事を起点に集めたデータセットの ID（ニュースの詳細からのリンク用） */
export function articleDatasets(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of listDatasetsForView()) if (d.articleId && !out[d.articleId]) out[d.articleId] = d.id;
  return out;
}

/** 指標の横に出す関連論文（sns.yaml の frameworks）。考え方の出どころの案内で、論文の結果を再現したという主張ではない */
export type FrameworkInfo = { id: string; label: string; metric: string; papers: { ref: string; url: string }[] };

export const paperUrl = (ref: string) => (/^https?:\/\//.test(ref) ? ref : `https://doi.org/${ref.replace(/^doi:/i, "")}`);

export function frameworksForView(): { frameworks: FrameworkInfo[]; error: string | null } {
  try {
    const frameworks = loadConfig().frameworks.map((f) => ({ id: f.id, label: f.label, metric: f.metric, papers: f.papers.map((ref) => ({ ref, url: paperUrl(ref) })) }));
    return { frameworks, error: null };
  } catch (e) {
    // 設定の誤りで分析の画面ごと開けなくなるのは困るので、理由を出して frameworks だけ外す
    return { frameworks: [], error: (e as Error).message };
  }
}

export function metricInfo(): MetricInfo[] {
  return METRICS.map(({ name, label, unit, meaning, caveat }) => ({ name, label, unit, meaning, caveat }));
}
