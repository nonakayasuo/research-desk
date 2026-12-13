import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { LIBRARY_JSON, PAPERS_JSON, PAPERS_MANUAL_JSON, SNOWBALL_JSON } from "../paths.js";
import { createCollection, loadLibrary, setShelf, shelfOf } from "../store/collections.js";
import { loadPapersFile, savePapersFile } from "../store/merge.js";
import { normalizePaper, type Paper } from "../types.js";
import { addSnowballPicks, markCandidates } from "./snowball.js";

const paper = (id: string, title: string, over: Partial<Paper> = {}) =>
  normalizePaper({ id, category: "main", title, url: `https://example.org/${id}`, source: "openalex", ...over });

describe("たどる", () => {
  beforeEach(() => {
    for (const f of [LIBRARY_JSON, PAPERS_MANUAL_JSON, SNOWBALL_JSON]) fs.rmSync(f, { force: true });
    savePapersFile(PAPERS_JSON, [paper("seed", "Seed Paper", { status: "queued" }), paper("old", "Already Here", { doi: "10.1/here", status: "reviewed" }), paper("rej", "Was Rejected", { status: "rejected" })]);
  });

  test("手元にあるものに印を付け、手元に無いもの → テーマに合いそうなもの → 被引用の多い順に並べる", () => {
    const seed = paper("seed", "Seed Paper");
    const out = markCandidates(
      [paper("a", "Low cited", { citedByCount: 1 }), paper("b", "Same DOI", { doi: "10.1/HERE" }), paper("c", "High cited", { citedByCount: 50 })],
      seed,
      loadPapersFile(PAPERS_JSON).papers,
    );
    expect(out.map((c) => [c.paper.id, c.have])).toEqual([
      ["c", null],
      ["a", null],
      ["b", "reviewed"],
    ]);
    expect(out.every((c) => c.fits)).toBe(true); // 分類に判定が無ければ全部通す
  });

  test("選んだものを文献庫に入れ、起点と同じコレクションに入れ、どこからたどったかをメモに残す", () => {
    const col = createCollection("卒論");
    setShelf("seed", { collections: [col.id] });
    const found = [paper("doi-new", "New One", { doi: "10.2/new" }), paper("x-rej", "Was Rejected"), paper("skip", "Not Picked")];
    fs.writeFileSync(SNOWBALL_JSON, JSON.stringify({ "references:seed": { seedId: "seed", direction: "references", fetchedAt: new Date().toISOString(), total: 3, papers: found } }));
    const r = addSnowballPicks("seed", "references", ["doi-new", "x-rej"]);
    expect(r.added.map((p) => p.title)).toEqual(["New One"]);
    expect(r.moved.map((p) => p.id)).toEqual(["rej"]);
    const mine = loadPapersFile(PAPERS_JSON).papers;
    const added = mine.find((p) => p.id === "doi-new")!;
    expect(added.status).toBe("queued");
    expect(added.memo).toBe("「Seed Paper」の参考文献からたどった");
    expect(mine.find((p) => p.id === "rej")!.status).toBe("queued");
    expect(mine.some((p) => p.id === "skip")).toBe(false);
    expect(shelfOf(loadLibrary(), "doi-new").collections).toEqual([col.id]);
    expect(shelfOf(loadLibrary(), "rej").collections).toEqual([col.id]);
  });

  test("取り置きが無い・何も選んでいなければ、分かるように失敗する", () => {
    expect(() => addSnowballPicks("seed", "citations", ["a"])).toThrow("もう一度たどって");
    fs.writeFileSync(SNOWBALL_JSON, JSON.stringify({ "citations:seed": { seedId: "seed", direction: "citations", fetchedAt: new Date().toISOString(), total: 0, papers: [] } }));
    expect(() => addSnowballPicks("seed", "citations", ["a"])).toThrow("選んでください");
  });
});
