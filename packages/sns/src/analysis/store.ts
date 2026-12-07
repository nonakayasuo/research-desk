// 分析と公開用の集計の保存（§3）。どの版のデータから作ったかを持ち、版が合わなければ使わない。
// 計算はロックの外で行い、保存の直前にロックを取って、データセットの版が変わっていないことを確かめる。

import path from "node:path";
import { buildPublicSummary, type PublicSummary } from "../public/summary.js";
import { loadDataset, loadDatasetChecked, readJson, saveDataset, writeJson } from "../store/dataset.js";
import { withLock } from "../store/lock.js";
import { datasetDir } from "../store/paths.js";
import { analyzeDataset, type AnalysisResult } from "./analyze.js";

export class StaleAnalysisError extends Error {}

const analysisFile = (id: string) => path.join(datasetDir(id), "analysis.json");
const summaryFile = (id: string) => path.join(datasetDir(id), "public-summary.json");

/** 分析して保存する。分析のあいだにデータが変わったら、作り直す（2 回まで） */
export async function analyzeAndSave(id: string, now = new Date()): Promise<{ analysis: AnalysisResult; summary: PublicSummary }> {
  // 古い写しを戻した分（墓標に当たるもの）があれば、先に消して版を上げる（戻した古い分析を使わせない）
  await withLock(() => {
    const checked = loadDatasetChecked(id);
    if (checked?.dropped) saveDataset(checked.dataset, { changed: true });
  });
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

/**
 * 今の版のデータから作った派生物だけを返す（違えば null。作り直しが要る）。
 * 墓標に当たるものがファイルに残っている（古い写しを戻した）ときも、版が合っていても使わない
 */
function current(id: string): number | null {
  const checked = loadDatasetChecked(id);
  return checked && !checked.dropped ? checked.dataset.meta.dataRevision : null;
}

export function loadAnalysis(id: string): AnalysisResult | null {
  const rev = current(id);
  const a = readJson<AnalysisResult>(analysisFile(id));
  return rev !== null && a && a.dataRevision === rev ? a : null;
}

export function loadPublicSummary(id: string): PublicSummary | null {
  const rev = current(id);
  const s = readJson<PublicSummary>(summaryFile(id));
  return rev !== null && s && s.dataRevision === rev ? s : null;
}
