import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  articleId,
  loadArticlesFile,
  mergeArticles,
  saveArticlesFile,
  restoreArticle,
  updateArticle,
} from "./store.js";
import type { NewsArticle } from "./types.js";

let seq = 0;
function makeArticle(overrides: Partial<NewsArticle> = {}): NewsArticle {
  seq += 1;
  return {
    id: `news-test${seq}`,
    title: "テスト見出し",
    url: `https://example.com/articles/${seq}`,
    googleUrl: null,
    sourceName: "Example News",
    sourceDomain: "example.com",
    feed: "outlet:example",
    lang: "ja",
    category: "climate-media",
    matchedQueries: [],
    publishedAt: "2026-09-10T00:00:00.000Z",
    collectedAt: "2026-09-12T00:00:00.000Z",
    snippet: "スニペット",
    status: "new",
    readAt: null,
    memo: null,
    ...overrides,
  };
}

function tmpJsonPath(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "news-collector-test-")), "articles.json");
}

describe("mergeArticles", () => {
  test("同じ URL の記事は 1 件になり、既存の状態を保ち、検索語は和集合になる", () => {
    const a = makeArticle({
      matchedQueries: ["気候変動 報道"],
      status: "reviewed",
      memo: "メモ",
      readAt: "2026-09-12T01:00:00.000Z",
    });
    const b = makeArticle({
      url: a.url,
      matchedQueries: ["気候変動 SNS"],
      collectedAt: "2026-09-13T00:00:00.000Z",
    });
    const merged = mergeArticles([a], [b]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe(a.id);
    expect(merged[0].status).toBe("reviewed");
    expect(merged[0].memo).toBe("メモ");
    expect(merged[0].readAt).toBe("2026-09-12T01:00:00.000Z");
    expect(merged[0].collectedAt).toBe("2026-09-12T00:00:00.000Z");
    expect(merged[0].matchedQueries).toEqual(["気候変動 報道", "気候変動 SNS"]);
  });

  test("Google 中継 URL と元 URL（同じ媒体ドメイン＋同じ見出し）は 1 件にまとまり、url は元 URL になる", () => {
    const relay = "https://news.google.com/rss/articles/CBMiAbc?oc=5";
    const original = "https://www.nikkei.com/articles/abc/";
    const viaGoogle = makeArticle({
      url: relay,
      googleUrl: relay,
      sourceDomain: "www.nikkei.com",
      title: "AI が気候報道を変える",
      feed: "google-news",
      publishedAt: "2026-09-11T00:00:00.000Z",
      snippet: "",
    });
    const fromOutlet = makeArticle({
      url: original,
      googleUrl: null,
      sourceDomain: "www.nikkei.com",
      title: "AI が気候報道を変える",
      feed: "outlet:nikkei",
      snippet: "中身のあるスニペット",
    });

    // どちらの順で来ても元 URL 側に寄せる
    for (const [first, second] of [
      [viaGoogle, fromOutlet],
      [fromOutlet, viaGoogle],
    ]) {
      const merged = mergeArticles([], [first, second]);
      expect(merged).toHaveLength(1);
      expect(merged[0].url).toBe(original);
      expect(merged[0].googleUrl).toBe(relay);
      expect(merged[0].snippet).toBe("中身のあるスニペット");
      expect(merged[0].matchedQueries).toEqual([
        ...first.matchedQueries,
        ...second.matchedQueries.filter((q) => !first.matchedQueries.includes(q)),
      ]);
    }
  });

  test("並びは publishedAt の新しい順。日付不明は末尾", () => {
    const unknown = makeArticle({ title: "日時不明", publishedAt: null });
    const older = makeArticle({ title: "古い", publishedAt: "2026-09-01T00:00:00.000Z" });
    const newer = makeArticle({ title: "新しい", publishedAt: "2026-09-12T00:00:00.000Z" });
    const merged = mergeArticles([unknown, older], [newer]);
    expect(merged.map((a) => a.title)).toEqual(["新しい", "古い", "日時不明"]);
  });
});

describe("articles.json の入出力", () => {
  const jsonPath = tmpJsonPath();

  afterEach(() => {
    if (fs.existsSync(jsonPath)) fs.rmSync(jsonPath);
  });

  test("saveArticlesFile は 2 スペースインデント＋末尾改行で、ディレクトリを作る", () => {
    const deep = path.join(path.dirname(jsonPath), "nested", "articles.json");
    const a = makeArticle();
    saveArticlesFile(deep, [a]);
    const raw = fs.readFileSync(deep, "utf8");
    expect(raw.endsWith("\n")).toBe(true);
    const parsed = JSON.parse(raw) as { updatedAt: string; articles: NewsArticle[] };
    expect(parsed.articles).toHaveLength(1);
    expect(loadArticlesFile(deep).articles[0].id).toBe(a.id);
  });

  test("loadArticlesFile はファイルが無ければ空を返す", () => {
    expect(loadArticlesFile(path.join(path.dirname(jsonPath), "missing.json")).articles).toEqual([]);
  });
});

describe("updateArticle", () => {
  const jsonPath = tmpJsonPath();
  const writeFixture = (a: NewsArticle) => saveArticlesFile(jsonPath, [a]);

  afterEach(() => {
    if (fs.existsSync(jsonPath)) fs.rmSync(jsonPath);
  });

  test("メモだけ追記できる", () => {
    const a = makeArticle({ memo: null });
    writeFixture(a);
    const updated = updateArticle(a.id, { memo: "あとで読む" }, jsonPath);
    expect(updated.status).toBe("new");
    expect(updated.memo).toBe("あとで読む");
    expect(updated.readAt).toBeNull();
    expect(loadArticlesFile(jsonPath).articles[0].memo).toBe("あとで読む");
  });

  test("メモは改行で追記される", () => {
    const a = makeArticle({ memo: "一行目" });
    writeFixture(a);
    const updated = updateArticle(a.id, { memo: "二行目" }, jsonPath);
    expect(updated.memo).toBe("一行目\n二行目");
  });

  test("reviewed で readAt が付き、reviewed のまま触っても不変、new に戻すと null", () => {
    const a = makeArticle();
    writeFixture(a);
    const reviewed = updateArticle(a.id, { status: "reviewed" }, jsonPath);
    expect(reviewed.status).toBe("reviewed");
    expect(reviewed.readAt).not.toBeNull();

    const touched = updateArticle(a.id, { memo: "メモ" }, jsonPath);
    expect(touched.readAt).toBe(reviewed.readAt);

    const reverted = updateArticle(a.id, { status: "new" }, jsonPath);
    expect(reverted.readAt).toBeNull();
  });

  test("未知の id は throw", () => {
    writeFixture(makeArticle());
    expect(() => updateArticle("news-unknown", { status: "reviewed" }, jsonPath)).toThrow(
      "article not found: news-unknown",
    );
  });
});

describe("articleId", () => {
  test("正規化した URL から決まり、utm が違っても同じ id になる", () => {
    expect(articleId({ url: "https://example.com/a?utm_source=x" })).toBe(
      articleId({ url: "https://example.com/a" }),
    );
    expect(articleId({ url: "https://example.com/a" }).startsWith("news-")).toBe(true);
  });
});

describe("restoreArticle", () => {
  const jsonPath = tmpJsonPath();
  afterEach(() => {
    if (fs.existsSync(jsonPath)) fs.rmSync(jsonPath);
  });

  test("変更の前の状態・読了日・メモに戻す", () => {
    const a = makeArticle({ memo: "前" });
    saveArticlesFile(jsonPath, [a]);
    const done = updateArticle(a.id, { status: "reviewed", memo: "後" }, jsonPath);
    const back = restoreArticle(
      a.id,
      { status: "new", readAt: null, memo: "前" },
      { status: done.status, readAt: done.readAt, memo: done.memo },
      jsonPath,
    );
    expect(back.status).toBe("new");
    expect(back.readAt).toBeNull();
    expect(loadArticlesFile(jsonPath).articles[0].memo).toBe("前");
  });

  test("ほかで書き換わっていたら戻さない", () => {
    const a = makeArticle({ memo: null });
    saveArticlesFile(jsonPath, [a]);
    updateArticle(a.id, { status: "queued" }, jsonPath);
    updateArticle(a.id, { status: "rejected" }, jsonPath);
    expect(() =>
      restoreArticle(a.id, { status: "new", readAt: null, memo: null }, { status: "queued", readAt: null, memo: null }, jsonPath),
    ).toThrow();
    expect(loadArticlesFile(jsonPath).articles[0].status).toBe("rejected");
  });
});
