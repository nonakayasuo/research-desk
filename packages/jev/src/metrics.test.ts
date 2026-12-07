import { describe, expect, test } from "bun:test";
import { binaryMetrics, brierScore, coverageAtAccuracy, expectedCalibrationError, rocAuc } from "./metrics.js";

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
