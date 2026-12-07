import { describe, expect, test } from "bun:test";
import { renderScreenReport, type ScreenRow } from "./screen.js";

const row = (id: string, p: number, label: boolean | null, title = id): ScreenRow => ({
  paper: { id, category: "climate-misinformation", title, abstract: null, url: "https://example.org",
    doi: null, source: "openalex", year: 2024, relevanceScore: 1, query: "q", rejectedAt: "2026-09-27T00:00:00Z" },
  label,
  jev: { pRelevant: p, score: p * 3, cost: 0.00002 },
});

describe("renderScreenReport", () => {
  test("ラベルが無いうちは判定せず、ラベル付けを促す", () => {
    const md = renderScreenReport([row("a", 0.9, null), row("b", 0.2, null)], { model: "typesafe/jev-1.13", now: new Date("2026-09-27") });
    expect(md).toContain("人手のラベル: 0 件");
    expect(md).toContain("まだ判定できない");
    expect(md).not.toContain("## 取りこぼしと、Jev がそれを拾えるか");
  });

  test("ラベルが付いたら取りこぼし率と閾値ごとの性能を出す", () => {
    const md = renderScreenReport(
      [row("a", 0.9, true), row("b", 0.2, false), row("c", 0.7, true)],
      { model: "typesafe/jev-1.13", now: new Date("2026-09-27") },
    );
    expect(md).toContain("## 取りこぼしと、Jev がそれを拾えるか");
    expect(md).toContain("**拾うべきだった論文は 2 件**（67%）");
    // P>=0.65 で a,c を拾い b は拾わない → TP2/FP0/TN1/FN0
    expect(md).toContain("| P ≥ 0.65 | 100% | 100% | 1.00 | 2/0/1/0 |");
  });

  test("P の高い順に並べ、表を壊す | はエスケープする", () => {
    const md = renderScreenReport([row("a", 0.2, null), row("b", 0.9, null, "Pipe | in title")], { model: "m", now: new Date("2026-09-27") });
    const ia = md.indexOf("`a`"), ib = md.indexOf("`b`");
    expect(ib).toBeLessThan(ia);
    expect(md).toContain("Pipe \\| in title");
  });
});
