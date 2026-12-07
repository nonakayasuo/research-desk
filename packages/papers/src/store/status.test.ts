import { expect, test } from "bun:test";
import os from "node:os";
import type { Paper } from "../types.js";

// データの置き場所は test/preload.ts（bunfig.toml）で一時フォルダになっている
const { PAPERS_JSON, PAPERS_MANUAL_JSON } = await import("../paths.js");
const { loadPapersFile, mergePapers, savePapersFile } = await import("./merge.js");
const { restorePaper, updatePaper } = await import("./status.js");

test("手で登録した論文に画面で書いたメモは、次の収集で消えない", () => {
  // 念のため、一時フォルダを指していなければ何も書かずに落とす
  expect(PAPERS_JSON.startsWith(os.tmpdir())).toBe(true);
  const p = {
    id: "manual-1", title: "A manual paper", authors: null, year: 2020, venue: null, url: "", doi: "10.9/manual-1", abstract: null,
    abstractJa: null, category: "c", source: "manual", status: "queued", readAt: null, collectedAt: null, memo: "最初のメモ", extra: [],
    citedByCount: null,
  } as unknown as Paper;
  // もう 1 件は、手で書いた最小限の欄だけの論文
  const other = { id: "manual-2", title: "Another", category: "c", source: "manual", status: "reviewed", memo: null, extra: [] } as unknown as Paper;
  savePapersFile(PAPERS_MANUAL_JSON, [p, other]);
  savePapersFile(PAPERS_JSON, [p, other]);

  updatePaper("manual-1", { memo: "追記" });

  const manual = loadPapersFile(PAPERS_MANUAL_JSON).papers;
  expect(manual[0].memo).toBe("最初のメモ\n追記");
  // 触っていない論文は、手で書いた欄のまま（空の欄が足されない）
  expect(Object.keys(manual[1]).sort()).toEqual(Object.keys(other).sort());
  const merged = mergePapers(manual, loadPapersFile(PAPERS_JSON).papers, []);
  expect(merged.find((x) => x.id === "manual-1")!.memo).toBe("最初のメモ\n追記");
});

test("元に戻すと、状態・読了日・メモが変更の前に戻る。ほかで書き換わっていたら戻さない", () => {
  expect(PAPERS_JSON.startsWith(os.tmpdir())).toBe(true);
  const p = { id: "undo-1", title: "Undo", category: "c", source: "openalex", status: "new", readAt: null, memo: "前のメモ", extra: [] } as unknown as Paper;
  savePapersFile(PAPERS_JSON, [p]);
  const prev = { status: "new" as const, readAt: null, memo: "前のメモ" };

  const done = updatePaper("undo-1", { status: "reviewed", memo: "読んだ" });
  expect(done.readAt).not.toBeNull();
  const after = { status: done.status, readAt: done.readAt, memo: done.memo };

  const back = restorePaper("undo-1", prev, after);
  expect(back.status).toBe("new");
  expect(back.readAt).toBeNull();
  expect(back.memo).toBe("前のメモ");
  expect(loadPapersFile(PAPERS_JSON).papers[0].memo).toBe("前のメモ");

  // もう戻した（after と食い違う）ので、二度目は断る
  expect(() => restorePaper("undo-1", prev, after)).toThrow();
});
