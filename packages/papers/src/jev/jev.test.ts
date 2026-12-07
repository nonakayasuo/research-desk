import { describe, expect, test } from "bun:test";
import type { Paper } from "../types.js";
import { normalizePaper } from "../types.js";
import { buildState, detectLang, labelFromStatus, renderReport, type CompareRow } from "./compare.js";
import { binaryMetrics, brierScore, coverageAtAccuracy, expectedCalibrationError, rocAuc } from "./metrics.js";

function paper(overrides: Partial<Paper>): Paper {
  return normalizePaper({ id: "p", category: "climate-misinformation", title: "T", url: "https://example.org", source: "arxiv", ...overrides });
}

describe("binaryMetrics", () => {
  test("混同行列と適合率・再現率・F1", () => {
    const m = binaryMetrics([
      { label: true, predicted: true },
      { label: true, predicted: false },
      { label: false, predicted: true },
      { label: false, predicted: false },
      { label: true, predicted: true },
    ]);
    expect([m.tp, m.fp, m.tn, m.fn]).toEqual([2, 1, 1, 1]);
    expect(m.accuracy).toBeCloseTo(3 / 5);
    expect(m.precision).toBeCloseTo(2 / 3);
    expect(m.recall).toBeCloseTo(2 / 3);
    expect(m.f1).toBeCloseTo(2 / 3);
  });

  test("関連ありと一度も答えなければ適合率は求まらない", () => {
    const m = binaryMetrics([{ label: true, predicted: false }]);
    expect(m.precision).toBeNull();
    expect(m.f1).toBeNull();
  });
});

describe("rocAuc", () => {
  test("完全に分けられれば 1、逆なら 0、同点は 0.5", () => {
    expect(rocAuc([{ label: true, score: 0.9 }, { label: false, score: 0.1 }])).toBe(1);
    expect(rocAuc([{ label: true, score: 0.1 }, { label: false, score: 0.9 }])).toBe(0);
    expect(rocAuc([{ label: true, score: 2 }, { label: false, score: 2 }])).toBe(0.5);
  });

  test("片方のラベルしか無いときは null", () => {
    expect(rocAuc([{ label: true, score: 1 }])).toBeNull();
  });
});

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

describe("coverageAtAccuracy", () => {
  test("確信度の高い順に任せ、目標正解率を割る手前で止める", () => {
    const c = coverageAtAccuracy(
      [
        { label: true, p: 0.95 },
        { label: false, p: 0.1 },
        { label: true, p: 0.8 },
        { label: false, p: 0.7 },
        { label: true, p: 0.55 },
      ],
      0.9,
    );
    expect(c.k).toBe(3);
    expect(c.coverage).toBeCloseTo(3 / 5);
    expect(c.minConfidence).toBeCloseTo(0.8);
  });

  test("最も自信のある答えが外れても、後ろで目標を満たせばそこまで任せる", () => {
    const pairs = [{ label: false, p: 0.99 }, ...Array.from({ length: 19 }, () => ({ label: true, p: 0.9 }))];
    expect(coverageAtAccuracy(pairs, 0.95).k).toBe(20);
  });

  test("同じ確信度の途中では切らない", () => {
    const c = coverageAtAccuracy([{ label: true, p: 0.9 }, { label: false, p: 0.9 }], 0.9);
    expect(c.k).toBe(0);
    expect(c.coverage).toBe(0);
  });
});

describe("brierScore / expectedCalibrationError", () => {
  test("常に 0.5 なら Brier は 0.25", () => {
    expect(brierScore([{ label: true, p: 0.5 }, { label: false, p: 0.5 }])).toBeCloseTo(0.25);
  });

  test("確率どおりに当たれば ECE は 0、外れた分だけ大きくなる", () => {
    expect(expectedCalibrationError([{ label: true, p: 0.5 }, { label: false, p: 0.5 }])).toBeCloseTo(0);
    expect(expectedCalibrationError([{ label: false, p: 0.9 }, { label: false, p: 0.9 }])).toBeCloseTo(0.9);
  });
});
