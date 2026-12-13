import { describe, expect, test } from "bun:test";
import { groupSpans, yearBins } from "./timeline.js";

const g: Record<string, string> = { a: "1", b: "1", c: "2", d: "2", e: "1", f: "" };
const groupOf = (id: string) => g[id] ?? "";

describe("年ごとの流れ", () => {
  const papers = [
    { id: "a", year: 2020 },
    { id: "b", year: 2022 },
    { id: "c", year: 2022 },
    { id: "d", year: 2024 },
    { id: "e", year: 2024 },
    { id: "f", year: null },
  ];

  test("年ごとに群で数え、本の無い年も 0 で残し、群は決めた順に積む", () => {
    const { bins, noYear } = yearBins(papers, groupOf, ["2", "1", ""]);
    expect(noYear).toBe(1);
    expect(bins.map((b) => [b.label, b.total])).toEqual([
      ["2020", 1],
      ["2021", 0],
      ["2022", 2],
      ["2023", 0],
      ["2024", 2],
    ]);
    expect(bins[2].parts.map((p) => [p.key, p.n])).toEqual([
      ["2", 1],
      ["1", 1],
    ]);
  });

  test("年の幅が 30 年を超えれば 5 年ごとにまとめる", () => {
    const { bins } = yearBins([{ id: "a", year: 1987 }, { id: "b", year: 1989 }, { id: "c", year: 2024 }], groupOf, []);
    expect(bins[0]).toMatchObject({ from: 1985, to: 1989, label: "1985–89", total: 2 });
    expect(bins.at(-1)).toMatchObject({ from: 2020, to: 2024, total: 1 });
    expect(bins).toHaveLength(8);
  });

  test("群ごとの最初・最後・真ん中の年と、新しい論文（最新の年から 2 年以内）の割合", () => {
    const s = groupSpans(papers, groupOf, ["1", "2"]);
    expect(s).toEqual([
      { key: "1", n: 3, first: 2020, last: 2024, median: 2022, recent: 1 / 3 },
      { key: "2", n: 2, first: 2022, last: 2024, median: 2023, recent: 0.5 },
    ]);
  });

  test("年のわかる論文が無ければ空", () => {
    expect(yearBins([{ id: "x", year: null }], groupOf, [])).toEqual({ bins: [], noYear: 1 });
    expect(groupSpans([], groupOf, [])).toEqual([]);
  });
});
