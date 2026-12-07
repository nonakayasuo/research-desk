import { describe, expect, test } from "bun:test";
import { mergeRejected, toRejected, type RejectedPaper } from "./rejected.js";
import { normalizePaper } from "../types.js";

const rej = (id: string, at: string): RejectedPaper => ({
  id, category: "climate-misinformation", title: id, abstract: null, url: "https://example.org",
  doi: null, source: "openalex", year: 2024, relevanceScore: 1, query: "q", rejectedAt: at,
});

describe("mergeRejected", () => {
  test("同じ id は取り込まず、最初に落とした時点の記録を残す", () => {
    const existing = [rej("a", "2026-01-01T00:00:00Z")];
    const merged = mergeRejected(existing, [{ ...rej("a", "2026-09-01T00:00:00Z"), relevanceScore: 0 }]);
    expect(merged).toHaveLength(1);
    expect(merged[0].relevanceScore).toBe(1);
    expect(merged[0].rejectedAt).toBe("2026-01-01T00:00:00Z");
  });

  test("上限を超えたら古いものから捨てる", () => {
    const existing = [rej("old", "2026-01-01T00:00:00Z"), rej("mid", "2026-05-01T00:00:00Z")];
    const merged = mergeRejected(existing, [rej("new", "2026-09-01T00:00:00Z")], 2);
    expect(merged.map((r) => r.id).sort()).toEqual(["mid", "new"]);
  });

  test("上限以内なら取り込み順を保つ", () => {
    const merged = mergeRejected([rej("a", "2026-01-01T00:00:00Z")], [rej("b", "2026-02-01T00:00:00Z")], 10);
    expect(merged.map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("toRejected", () => {
  test("判定の手掛かりになる項目を写し取る", () => {
    const p = normalizePaper({ id: "x", category: "css-misinformation", title: "T", url: "https://e.org", source: "arxiv", abstract: "A" });
    const r = toRejected(p, 1, "social network misinformation", new Date("2026-09-27T00:00:00Z"));
    expect(r).toMatchObject({ id: "x", title: "T", abstract: "A", relevanceScore: 1, query: "social network misinformation" });
    expect(r.rejectedAt).toBe("2026-09-27T00:00:00.000Z");
  });
});
