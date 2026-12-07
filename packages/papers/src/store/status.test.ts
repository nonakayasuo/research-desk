import { expect, test } from "bun:test";
import os from "node:os";
import type { Paper } from "../types.js";

// データの置き場所は test/preload.ts（bunfig.toml）で一時フォルダになっている
const { PAPERS_JSON, PAPERS_MANUAL_JSON } = await import("../paths.js");
const { loadPapersFile, mergePapers, savePapersFile } = await import("./merge.js");
const { updatePaper } = await import("./status.js");

test("手で登録した論文に画面で書いたメモは、次の収集で消えない", () => {
  // 念のため、一時フォルダを指していなければ何も書かずに落とす
  expect(PAPERS_JSON.startsWith(os.tmpdir())).toBe(true);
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
