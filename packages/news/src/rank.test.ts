import { describe, expect, test } from "bun:test";
import path from "node:path";
import { REPO_ROOT } from "@research-desk/shared";
import { loadConfig } from "./config.js";
import { containsTerm, learnedTerms, rankArticles, scoreArticle } from "./rank.js";
import type { NewsArticle } from "./types.js";

// 書き方の例のテーマ（examples/themes/climate-misinformation）の重みで確かめる。
// 雛形（examples/config）は中立で重みが空なので、例のテーマの並びの意図が崩れていないかをここで見る
const cfg = loadConfig(path.join(REPO_ROOT, "examples", "themes", "climate-misinformation", "news.yaml")).ranking!;
const NOW = Date.parse("2026-09-13T12:00:00+09:00");

function article(over: Partial<NewsArticle>): NewsArticle {
  return {
    id: "news-x",
    title: "",
    url: "https://example.com/a",
    googleUrl: null,
    sourceName: null,
    sourceDomain: null,
    feed: "google-news",
    lang: "ja",
    category: "climate-media",
    matchedQueries: [],
    publishedAt: null,
    collectedAt: "2026-09-13T00:00:00Z",
    snippet: "",
    status: "new",
    readAt: null,
    memo: null,
    ...over,
  };
}

const labels = (r: { scoreReasons: { label: string }[] }) => r.scoreReasons.map((x) => x.label);

describe("scoreArticle", () => {
  test("受け止め・心理を扱う主要紙の解説（日経の例）が、地域の告知記事より上に来る", () => {
    const nikkei = scoreArticle(
      article({
        title: "気候変動の悲劇に「心が追いつかない」のはなぜ　脳に共感の壁か",
        sourceName: "日本経済新聞",
        publishedAt: "2026-09-13T02:00:00+09:00",
      }),
      cfg,
      [],
      NOW,
    );
    const local = scoreArticle(
      article({
        title: "開花したヒガンバナ撮影し報告を 愛媛県気候変動適応センターが県民参加型調査（愛媛新聞ONLINE）",
        sourceName: "Yahoo!ニュース",
        publishedAt: "2026-09-12T13:16:00+09:00",
      }),
      cfg,
      [],
      NOW,
    );
    expect(nikkei.priorityScore > local.priorityScore).toBe(true);
    for (const l of ["気候変動", "受け止め・心理", "解説", "主要な媒体", "新しい", "気候変動×伝わり方"]) {
      expect(labels(nikkei).includes(l)).toBe(true);
    }
  });

  test("同じ点の要素なら、気候と関係のない誤情報の記事より、気候変動の伝わり方の記事を上に出す", () => {
    const climate = scoreArticle(article({ title: "気候変動の偽情報がSNSで拡散", sourceName: "NHK" }), cfg, [], NOW);
    const election = scoreArticle(article({ title: "知事選の偽情報がSNSで拡散", sourceName: "NHK" }), cfg, [], NOW);
    expect(climate.priorityScore > election.priorityScore).toBe(true);
  });

  test("英字の語は単語の境界で見る（media が immediately に当たらない）", () => {
    expect(containsTerm("aid to be released immediately", "media")).toBe(false);
    expect(containsTerm("climate coverage in the media, experts say", "media")).toBe(true);
    expect(containsTerm("気候変動の報道", "報道")).toBe(true);
  });

  test("プレスリリースのサイトは減点する", () => {
    const pr = scoreArticle(article({ title: "脱炭素の新サービスを開始", sourceName: "PR TIMES" }), cfg, [], NOW);
    const news = scoreArticle(article({ title: "脱炭素の新サービスを開始", sourceName: "毎日新聞" }), cfg, [], NOW);
    expect(labels(pr).includes("プレスリリース")).toBe(true);
    expect(pr.priorityScore < news.priorityScore).toBe(true);
  });

  test("古い記事には新しさの加点が付かない", () => {
    const old = scoreArticle(article({ title: "気候変動", publishedAt: "2026-08-01T00:00:00Z" }), cfg, [], NOW);
    expect(labels(old).includes("新しい") || labels(old).includes("今週")).toBe(false);
  });
});

describe("learnedTerms / rankArticles", () => {
  test("採用した記事に2件以上出てくる語を学び、未処理の記事に加点する", () => {
    const adopted = [
      article({ id: "a1", title: "気候不安と共感の心理", status: "queued" }),
      article({ id: "a2", title: "共感が行動を変える", status: "reviewed" }),
    ];
    expect(learnedTerms(adopted, cfg.learn_from_adopted).includes("共感")).toBe(true);

    const target = article({ id: "t", title: "共感の壁をどう越えるか" });
    const ranked = rankArticles([...adopted, target], cfg, NOW);
    const t = ranked.find((x) => x.id === "t")!;
    expect(t.scoreReasons!.some((r) => r.label.startsWith("採用した記事に近い"))).toBe(true);
    // 採用した記事そのものは、自分の語で押し上げない
    expect(ranked.find((x) => x.id === "a1")!.scoreReasons!.some((r) => r.label.startsWith("採用した記事に近い"))).toBe(false);
  });
});
