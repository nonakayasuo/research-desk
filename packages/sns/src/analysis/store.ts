// 分析と公開用の集計の保存（§3）。どの版のデータから作ったかを持ち、版が合わなければ使わない。
// 計算はロックの外で行い、保存の直前にロックを取って、データセットの版が変わっていないことを確かめる。

import path from "node:path";
import { buildPublicSummary, type PublicSummary } from "../public/summary.js";
import { loadDataset, readJson, writeJson } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { datasetDir } from "../store/paths.js";
import { analyzeDataset, type AnalysisResult } from "./analyze.js";

export class StaleAnalysisError extends Error {}

const analysisFile = (id: string) => path.join(datasetDir(id), "analysis.json");
const summaryFile = (id: string) => path.join(datasetDir(id), "public-summary.json");

/** 分析して保存する。分析のあいだにデータが変わったら、作り直す（2 回まで） */
export async function analyzeAndSave(id: string, now = new Date()): Promise<{ analysis: AnalysisResult; summary: PublicSummary }> {
  for (let attempt = 0; ; attempt++) {
    const ds = loadDataset(id);
    if (!ds) throw new Error(`データセットが見つかりません: ${id}`);
    const analysis = analyzeDataset(ds, now);
    const summary = buildPublicSummary(analysis, now);
    try {
      await withLock(() => {
        const current = loadDataset(id);
        if (!current || current.meta.dataRevision !== analysis.dataRevision) throw new StaleAnalysisError(`分析のあいだに ${id} のデータが変わりました`);
        writeJson(analysisFile(id), analysis);
        writeJson(summaryFile(id), summary);
      });
      return { analysis, summary };
    } catch (e) {
      if (!(e instanceof StaleAnalysisError) || attempt >= 2) throw e;
    }
  }
}

/** 今の版の分析だけを返す（古い版なら null。作り直しが要る） */
export function loadAnalysis(id: string): AnalysisResult | null {
  const ds = loadDataset(id);
  const a = readJson<AnalysisResult>(analysisFile(id));
  return ds && a && a.dataRevision === ds.meta.dataRevision ? a : null;
}

export function loadPublicSummary(id: string): PublicSummary | null {
  const ds = loadDataset(id);
  const s = readJson<PublicSummary>(summaryFile(id));
  return ds && s && s.dataRevision === ds.meta.dataRevision ? s : null;
}
