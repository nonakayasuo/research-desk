import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Paper } from "../types.js";
import { loadPapersFile, savePapersFile, savePapersKeepingEdits } from "./merge.js";

function paper(id: string, over: Partial<Paper> = {}): Paper {
  return {
    id, title: `Paper ${id}`, authors: null, year: 2024, venue: null, url: "", doi: `10.1/${id}`, abstract: null, abstractJa: null,
    category: "c", source: "openalex", status: "new", readAt: null, collectedAt: null, memo: null, extra: [], citedByCount: null,
    ...over,
  } as Paper;
}

describe("savePapersKeepingEdits", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rd-keep-")), "papers.json");

  test("処理中に画面で変えた状態・メモは残し、処理中に外された論文は外し、足された論文は残す", () => {
    const snapshot = [paper("a"), paper("b"), paper("c")];
    // 処理中: a を採用にしてメモを書き、b を外し、d を足した
    savePapersFile(file, [paper("a", { status: "queued", memo: "読む" }), paper("c"), paper("d", { status: "queued" })]);
    // 処理の結果: 被引用数を埋めた
    const result = snapshot.map((p) => ({ ...p, citedByCount: 5 }));
    savePapersKeepingEdits(file, result, snapshot);
    const saved = loadPapersFile(file).papers;
    expect(saved.map((p) => p.id)).toEqual(["a", "c", "d"]);
    expect(saved[0]).toMatchObject({ status: "queued", memo: "読む", citedByCount: 5 });
    expect(saved[1].citedByCount).toBe(5);
  });
});
