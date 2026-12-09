import { describe, expect, test } from "bun:test";
import { byPriority } from "./order.js";

describe("優先度の順", () => {
  test("優先度が同じ（上限に並んだ）なら、関連度、次に新しさの順", () => {
    const ps = [
      { id: "cited-off-topic", priorityScore: 200, relevanceScore: 2, year: 2023 },
      { id: "on-topic-old", priorityScore: 200, relevanceScore: 3, year: 2020 },
      { id: "on-topic-new", priorityScore: 200, relevanceScore: 3, year: 2024 },
      { id: "low", priorityScore: 30, relevanceScore: 3, year: 2026 },
      { id: "none", priorityScore: null, relevanceScore: null, year: null },
    ];
    expect([...ps].sort(byPriority).map((p) => p.id)).toEqual(["on-topic-new", "on-topic-old", "cited-off-topic", "low", "none"]);
  });
});
