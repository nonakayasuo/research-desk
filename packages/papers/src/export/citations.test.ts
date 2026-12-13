import { describe, expect, test } from "bun:test";
import type { Paper } from "../types.js";
import { bibEscape, citeKey, kindOf, papersToExport, splitAuthors, toBibtex, toRis } from "./citations.js";

function paper(over: Partial<Paper> = {}): Paper {
  return {
    id: "p1",
    category: "css",
    year: 2024,
    title: "Tracing a Rumor Across Platforms",
    authors: "Alex Example, Kei Sample",
    url: "https://example.org/p1",
    doi: "10.5555/demo.1",
    abstract: "An abstract\nwith a line break & 50% of {braces}.",
    abstractJa: null,
    source: "openalex",
    status: "queued",
    readAt: null,
    collectedAt: null,
    memo: null,
    extra: [],
    venue: "Journal of Example Studies",
    citedByCount: null,
    fwci: null,
    journalCitedness: null,
    priorityScore: null,
    recommended: false,
    relevanceScore: null,
    countries: null,
    oaUrl: null,
    qualityFlags: [],
    ...over,
  };
}

describe("書き出す論文", () => {
  test("adopted は採用と読了、all は却下以外", () => {
    const ps = (["new", "queued", "reviewed", "rejected"] as const).map((status, i) => paper({ id: `p${i}`, status }));
    expect(papersToExport(ps, "adopted").map((p) => p.status)).toEqual(["queued", "reviewed"]);
    expect(papersToExport(ps, "all").map((p) => p.status)).toEqual(["new", "queued", "reviewed"]);
  });
  test("著者の「他」「et al.」は名前に入れず、省いた印にする", () => {
    expect(splitAuthors("A One, B Two, C Three 他")).toEqual({ names: ["A One", "B Two", "C Three"], others: true });
    expect(splitAuthors("A One et al.")).toEqual({ names: ["A One"], others: true });
    expect(splitAuthors(null)).toEqual({ names: [], others: false });
  });
  test("種類：arXiv は預稿、会議名なら会議録、ほかは雑誌", () => {
    expect(kindOf(paper({ source: "arxiv" }))).toBe("preprint");
    expect(kindOf(paper({ venue: "Proceedings of the Demo Conference" }))).toBe("conference");
    expect(kindOf(paper())).toBe("article");
  });
});

describe("RIS", () => {
  test("1 本ずつ TY で始まり ER で終わる。著者は 1 人 1 行、値に改行を入れない", () => {
    const ris = toRis([paper({ memo: "メモ\n2 行目" }), paper({ id: "p2", source: "arxiv", venue: null })], (id) => (id === "css" ? "CSS×情報" : id));
    const lines = ris.split("\r\n");
    expect(lines[0]).toBe("TY  - JOUR");
    expect(lines.filter((l) => l.startsWith("AU  - "))).toEqual(["AU  - Alex Example", "AU  - Kei Sample", "AU  - Alex Example", "AU  - Kei Sample"]);
    expect(lines).toContain("DO  - 10.5555/demo.1");
    expect(lines).toContain("KW  - CSS×情報");
    expect(lines).toContain("N1  - メモ 2 行目");
    expect(lines).toContain("TY  - UNPB");
    expect(lines.filter((l) => l === "ER  - ").length).toBe(2);
    expect(lines.every((l) => l === "" || /^[A-Z][A-Z0-9]  - /.test(l))).toBe(true);
  });
});

describe("BibTeX", () => {
  test("特別な文字を逃がす", () => {
    expect(bibEscape("50% & {x} #1 a_b ~ ^ \\")).toBe("50\\% \\& \\{x\\} \\#1 a\\_b \\textasciitilde{} \\textasciicircum{} \\textbackslash{}");
  });
  test("引用キーは姓・年・題名の最初の語。重なれば a, b を付ける", () => {
    expect(citeKey(paper())).toBe("example2024tracing");
    expect(citeKey(paper({ authors: "José Müller", title: "The Ünïcode Test" }))).toBe("muller2024unicode");
    const bib = toBibtex([paper(), paper({ id: "p2" }), paper({ id: "p3" })]);
    expect(bib.match(/^@\w+\{[^,]+/gm)).toEqual(["@article{example2024tracing", "@article{example2024tracinga", "@article{example2024tracingb"]);
  });
  test("種類ごとの項目：雑誌は journal、会議は booktitle、arXiv は eprint", () => {
    const bib = toBibtex([
      paper({ authors: "A One, B Two, C Three 他" }),
      paper({ id: "c", venue: "Proceedings of the Demo Conference" }),
      paper({ id: "x", source: "arxiv", venue: null, doi: null, url: "https://arxiv.org/abs/2401.01234v2" }),
    ]);
    expect(bib).toContain("  author = {A One and B Two and C Three and others}");
    expect(bib).toContain("  title = {{Tracing a Rumor Across Platforms}}");
    expect(bib).toContain("  journal = {Journal of Example Studies}");
    expect(bib).toContain("@inproceedings{");
    expect(bib).toContain("  booktitle = {Proceedings of the Demo Conference}");
    expect(bib).toContain("@misc{");
    expect(bib).toContain("  eprint = {2401.01234v2}");
    expect(bib).toContain("  abstract = {An abstract with a line break \\& 50\\% of \\{braces\\}.}");
    // 括弧の数が合っている（取り込めない .bib にしない）
    const unescaped = bib.replace(/\\[{}]/g, "");
    expect(unescaped.split("{").length).toBe(unescaped.split("}").length);
  });
});
