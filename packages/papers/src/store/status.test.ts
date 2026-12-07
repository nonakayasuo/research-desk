import { expect, test } from "bun:test";
import { PAPERS_JSON, PAPERS_MANUAL_JSON } from "../paths.js";
import type { Paper } from "../types.js";
import { loadPapersFile, mergePapers, savePapersFile } from "./merge.js";
import { updatePaper } from "./status.js";

// テストでは RESEARCH_DESK_DATA=.test-data（package.json の test）なので、本物のデータには触れない
test("手で登録した論文に画面で書いたメモは、次の収集で消えない", () => {
  const p = {
    id: "manual-1", title: "A manual paper", authors: null, year: 2020, venue: null, url: "", doi: "10.9/manual-1", abstract: null,
    abstractJa: null, category: "c", source: "manual", status: "queued", readAt: null, collectedAt: null, memo: "最初のメモ", extra: [],
    citedByCount: null,
  } as unknown as Paper;
  savePapersFile(PAPERS_MANUAL_JSON, [p]);
  savePapersFile(PAPERS_JSON, [p]);

  updatePaper("manual-1", { memo: "追記" });

  const manual = loadPapersFile(PAPERS_MANUAL_JSON).papers;
  expect(manual[0].memo).toBe("最初のメモ\n追記");
  const merged = mergePapers(manual, loadPapersFile(PAPERS_JSON).papers, []);
  expect(merged[0].memo).toBe("最初のメモ\n追記");
});
