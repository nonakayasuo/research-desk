import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { FOLLOWS_JSON } from "../paths.js";
import { addFollow, loadFollows, removeFollow } from "./follows.js";

describe("追いかける著者・掲載誌", () => {
  beforeEach(() => fs.rmSync(FOLLOWS_JSON, { force: true }));

  test("足す（URL の形も受け付け、同じものは 1 つ）・外す。追いかけ始めた日の 90 日前から拾う", () => {
    const now = new Date("2026-12-13T00:00:00Z");
    const a = addFollow({ kind: "author", id: "https://openalex.org/a123", name: " Hana Tanaka ", category: "main" }, now);
    expect(a).toMatchObject({ kind: "author", id: "A123", name: "Hana Tanaka", since: "2026-09-14" });
    addFollow({ kind: "author", id: "A123", name: "again", category: "main" }, now);
    addFollow({ kind: "venue", id: "S9", name: "Poetics", category: "lit" }, now);
    expect(loadFollows().map((f) => f.id)).toEqual(["A123", "S9"]);
    removeFollow("A123");
    expect(loadFollows().map((f) => f.id)).toEqual(["S9"]);
  });

  test("種類に合わない ID は断る。壊れた記録は読まない", () => {
    expect(() => addFollow({ kind: "author", id: "S1", name: "x", category: "main" })).toThrow("著者");
    expect(() => addFollow({ kind: "venue", id: "W1", name: "x", category: "main" })).toThrow("掲載誌");
    fs.writeFileSync(FOLLOWS_JSON, JSON.stringify({ follows: [{ kind: "author", id: "A1" }, { kind: "x", id: "A2" }, { kind: "venue", id: "bad" }] }));
    expect(loadFollows().map((f) => f.id)).toEqual(["A1"]);
  });
});
