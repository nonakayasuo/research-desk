import { describe, expect, test } from "bun:test";
import type { Paper } from "../types.js";
import { buildGraph, networkTargets, surname, type Work } from "./graph.js";

function paper(id: string, over: Partial<Paper> = {}): Paper {
  return {
    id, title: `Paper ${id}`, authors: "A. Author", year: 2024, venue: null, url: `https://example.org/${id}`, doi: null,
    abstract: null, abstractJa: null, category: "citation", source: "manual", status: "queued", citedByCount: null,
    ...over,
  } as Paper;
}
function work(id: string, refs: string[], authors: Work["authors"] = []): Work {
  return { id, title: id, year: 2024, venue: null, citedBy: 0, authors, refs };
}
const UVA = { id: "I1", name: "University of Amsterdam", country: "NL" };

describe("buildGraph", () => {
  const a = paper("a");
  const b = paper("b");
  const c = paper("c");
  const works = new Map<string, Work | null>([
    ["a", work("Wa", ["Wb", "X1", "X2", "X3"], [{ id: "A1", name: "Claes de Vreese", institutions: [UVA] }])],
    ["b", work("Wb", ["X1", "X2", "X3"], [{ id: "A1", name: "Claes de Vreese", institutions: [UVA] }])],
    ["c", work("Wc", ["X1", "X3"], [{ id: "A2", name: "Kazutoshi Sasahara", institutions: [] }])],
  ]);
  const roots = new Map([["X1", { id: "X1", title: "Root", year: 2018, firstAuthor: "Soroush Vosoughi", institution: "MIT" }]]);
  const g = buildGraph([a, b, c], works, roots, { minShared: 2, minRoot: 3 }, new Date("2026-12-07"));
  const kinds = (k: string) => g.links.filter((l) => l.k === k);

  test("セット内の引用は向きつきの cite", () => {
    expect(kinds("cite")).toEqual([{ s: "a", t: "b", k: "cite" }]);
  });
  test("共通の参考文献が minShared 本以上なら share（本数つき）", () => {
    const share = kinds("share").map((l) => `${l.s}-${l.t}:${l.w}`).sort();
    expect(share).toEqual(["a-b:3", "a-c:2", "b-c:2"]);
  });
  test("同じ著者は author、所属は inst", () => {
    expect(kinds("author")).toEqual([{ s: "a", t: "b", k: "author", who: "Claes de Vreese" }]);
    expect(g.institutions).toEqual([{ id: "I1", name: "University of Amsterdam", country: "NL", n: 2 }]);
    expect(kinds("inst")).toHaveLength(2);
  });
  test("minRoot 本以上が引く外部の文献は root（題名が取れたものだけ）", () => {
    expect(g.roots.map((r) => [r.id, r.label, r.n])).toEqual([["X1", "Vosoughi 2018", 3]]);
    expect(kinds("root")).toHaveLength(3);
  });
  test("ラベルは筆頭著者の姓と年", () => {
    expect(g.papers.map((p) => p.label)).toEqual(["Vreese 2024", "Vreese 2024", "Sasahara 2024"]);
  });
});

describe("networkTargets", () => {
  test("採用・読了だけ。OpenAlex に無く年も無い文献は外す", () => {
    const ps = [paper("q"), paper("r", { status: "reviewed" }), paper("n", { status: "new" }), paper("x", { year: null })];
    const works = new Map<string, Work | null>([["x", null]]);
    expect(networkTargets(ps, works).map((p) => p.id)).toEqual(["q", "r"]);
  });
});

test("surname", () => {
  expect(surname("Emilio Ferrara")).toBe("Ferrara");
  expect(surname("笹原和俊")).toBe("笹原和俊");
});
