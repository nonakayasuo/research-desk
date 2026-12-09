import { describe, expect, test } from "bun:test";
import { articlesToExport, newsCsv } from "./export.js";
import type { NewsArticle } from "./types.js";

function article(over: Partial<NewsArticle> = {}): NewsArticle {
  return {
    id: "a1",
    title: "見出し, 引用符 \"付き\"",
    url: "https://example.org/a1",
    googleUrl: null,
    sourceName: "例示新聞",
    sourceDomain: "example.org",
    feed: "google-news",
    lang: "ja",
    category: "media",
    matchedQueries: ["気候", "偽情報"],
    publishedAt: "2026-12-01T00:00:00.000Z",
    collectedAt: "2026-12-01T01:00:00.000Z",
    snippet: "媒体の抜粋の文",
    status: "queued",
    readAt: null,
    memo: "=SUM(A1)",
    ...over,
  };
}

describe("ニュースの CSV", () => {
  test("採用と読了だけ、抜粋は入れず、引用符と式を逃がす", () => {
    const xs = [article(), article({ id: "a2", status: "new" }), article({ id: "a3", status: "rejected" })];
    expect(articlesToExport(xs, "adopted").map((a) => a.id)).toEqual(["a1"]);
    expect(articlesToExport(xs, "all").map((a) => a.id)).toEqual(["a1", "a2"]);
    const csv = newsCsv(articlesToExport(xs, "adopted"), (id) => (id === "media" ? "気候・メディア" : id));
    expect(csv.startsWith("﻿id,title,")).toBe(true);
    expect(csv).not.toContain("媒体の抜粋");
    const row = csv.split("\r\n")[1];
    expect(row).toContain('"見出し, 引用符 ""付き"""');
    expect(row).toContain(",'=SUM(A1),");
    expect(row).toContain(",気候・メディア,queued,採用,");
    expect(row).toContain(",気候 | 偽情報");
  });
});
