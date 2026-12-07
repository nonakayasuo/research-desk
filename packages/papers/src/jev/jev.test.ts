import { describe, expect, test } from "bun:test";
import type { Paper } from "../types.js";
import { normalizePaper } from "../types.js";
import { buildState, detectLang, labelFromStatus, renderReport, type CompareRow } from "./compare.js";

function paper(overrides: Partial<Paper>): Paper {
  return normalizePaper({ id: "p", category: "climate-misinformation", title: "T", url: "https://example.org", source: "arxiv", ...overrides });
}

describe("正解ラベルと送信内容", () => {
  test("reviewed・queued は関連あり、rejected は関連なし、new は未判断", () => {
    expect(labelFromStatus("reviewed")).toBe(true);
    expect(labelFromStatus("queued")).toBe(true);
    expect(labelFromStatus("rejected")).toBe(false);
    expect(labelFromStatus("new")).toBeNull();
  });

  test("カテゴリはキーワード判定の答えを漏らすので Jev に渡さない。長い要旨は切る", () => {
    const state = buildState(paper({ title: "Climate rumors", abstract: "x".repeat(5000) }));
    expect(Object.keys(state).sort()).toEqual(["abstract", "title"]);
    expect(state.abstract?.length).toBe(2500);
  });

  test("かな・漢字があれば日本語", () => {
    expect(detectLang("気候変動と偽情報")).toBe("ja");
    expect(detectLang("Climate misinformation on Twitter")).toBe("en");
  });
});

describe("renderReport", () => {
  const row = (id: string, label: boolean | null, basePassed: boolean, p: number, title = id): CompareRow => ({
    paper: paper({ id, title }),
    label,
    labelSource: label === null ? null : "status",
    lang: "en",
    baseline: { score: basePassed ? 3 : 1, passed: basePassed },
    jev: { pRelevant: p, score: p * 3, ms: 300, cost: 0.00002 },
  });

  const md = renderReport(
    [row("a", true, true, 0.9), row("b", false, true, 0.2, "Political climate | at work"), row("c", true, false, 0.8), row("d", null, true, 0.7)],
    { model: "typesafe/jev-1.13", servedModels: ["typesafe/jev-1.13-20260917"], failures: [], now: new Date("2026-09-24") },
  );

  test("採点は正解のある論文だけで、未判断は並びとして別に出す", () => {
    expect(md).toContain("採点した論文: 3 件（関連あり 2 / 関連なし 1）");
    expect(md).toContain("## 未判断の論文を Jev で並べた順（1 件）");
  });

  test("キーワード判定と答えが分かれた論文を挙げ、表を壊す | はエスケープする", () => {
    expect(md).toContain("## 食い違い（2 件）");
    expect(md).toContain("Political climate \\| at work");
  });

  test("無思考の基準線を指標表に並べる（F1 の読み違いを防ぐ）", () => {
    expect(md).toContain("**（基準線）全件「関連あり」と答えるだけ**");
    // 関連あり 2 / 関連なし 1 を全件通すので TP2/FP1/TN0/FN0
    expect(md).toContain("| 3 | 67% | 67% | 100% | 0.80 | — | 2/1/0/0 |");
  });

  test("Jev は 3 件とも正解なので取り違えは無い", () => {
    expect(md).toContain("## Jev の取り違え（0 件、自信の強い順）");
  });
});

