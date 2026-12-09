import { describe, expect, test } from "bun:test";
import { hasPaperQueries } from "./config.js";

describe("論文の検索語", () => {
  test("OpenAlex か arXiv に 1 つでもあれば集められる。雛形（空）は集められない", () => {
    expect(hasPaperQueries({ queries: { main: { openalex: [], arxiv: [], category: "main" } } })).toBe(false);
    expect(hasPaperQueries({ queries: {} })).toBe(false);
    expect(hasPaperQueries({ queries: { main: { openalex: [], arxiv: ["x"], category: "main" } } })).toBe(true);
  });
});
