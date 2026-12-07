import { describe, expect, test } from "bun:test";
import { parseConfig } from "./config.js";
import { articlePlan, keywordDatasetId, PlanError, slugify, type ArticleInput } from "./plan.js";
import { assertDatasetId, datasetDir } from "./store/paths.js";

const cfg = parseConfig({});
const now = new Date("2026-12-07T00:00:00.000Z");
const article = (over: Partial<ArticleInput> = {}): ArticleInput => ({
  id: "news-0123456789ab",
  title: "温室効果ガスの排出量 過去最高に（例）",
  url: "https://news.example.com/a/1",
  googleUrl: null,
  sourceDomain: "news.example.com",
  lang: "ja",
  publishedAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

describe("データセット ID", () => {
  test("slug が同じでも検索条件が違えば別の ID", () => {
    expect(slugify("a b")).toBe(slugify("a-b"));
    expect(keywordDatasetId("a b", { lang: "ja", days: 7 }, now)).not.toBe(keywordDatasetId("a-b", { lang: "ja", days: 7 }, now));
    expect(keywordDatasetId("気候変動", { lang: "ja", days: 7 }, now)).toMatch(/^kw-気候変動-[0-9a-f]{8}-20261207$/);
  });

  test("置き場所の外を指す ID は通さない", () => {
    expect(() => assertDatasetId("../x")).toThrow();
    expect(() => datasetDir("a/b")).toThrow();
    expect(() => assertDatasetId(".hidden")).toThrow();
    expect(() => assertDatasetId("kw-気候変動-20261012")).not.toThrow();
  });
});

describe("articlePlan", () => {
  test("元記事の URL があれば URL で絞る", () => {
    const p = articlePlan(article(), cfg, now);
    expect(p.id).toBe("article-news-0123456789ab");
    expect(p.articleUrl).toBe("https://news.example.com/a/1");
    expect(p.queries.bluesky).toMatchObject({ matchStrategy: "url", query: { url: "https://news.example.com/a/1", since: "2026-11-30T00:00:00.000Z" } });
  });

  test("まとめたあとで googleUrl が残っていても、url が元記事なら URL で絞る", () => {
    const p = articlePlan(article({ googleUrl: "https://news.google.com/x" }), cfg, now);
    expect(p.queries.bluesky!.matchStrategy).toBe("url");
  });

  test("中継 URL しか無ければドメイン＋見出しの語、ドメインも無ければ見出しの語だけ", () => {
    const g = "https://news.google.com/x";
    expect(articlePlan(article({ url: g, googleUrl: g }), cfg, now).queries.bluesky!.matchStrategy).toBe("domain_terms");
    const t = articlePlan(article({ url: g, googleUrl: g, sourceDomain: null }), cfg, now);
    expect(t.queries.bluesky!.matchStrategy).toBe("terms");
    expect(t.articleUrl).toBeNull();
  });

  test("公開日時が無い・読めない・未来、検索語が取れない、はやり直しても同じ失敗", () => {
    expect(() => articlePlan(article({ publishedAt: null }), cfg, now)).toThrow(PlanError);
    expect(() => articlePlan(article({ publishedAt: "not a date" }), cfg, now)).toThrow(PlanError);
    expect(() => articlePlan(article({ publishedAt: "2027-01-01T00:00:00.000Z" }), cfg, now)).toThrow(PlanError);
    const g = "https://news.google.com/x";
    expect(() => articlePlan(article({ url: g, googleUrl: g, title: "（例）" }), cfg, now)).toThrow(PlanError);
  });
});

describe("設定", () => {
  test("X と YouTube の本文は外部に送れない。保持日数は 1 以上", () => {
    expect(() => parseConfig({ classify: { external_send: ["x"] } })).toThrow();
    expect(() => parseConfig({ platforms: { bluesky: { retention_days: 0 } } })).toThrow();
    expect(parseConfig({}).platforms.x.enabled).toBe(false);
    expect(parseConfig({}).platforms.youtube.enabled).toBe(false);
  });
});
