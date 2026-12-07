import { describe, expect, test } from "bun:test";
import { clampSnippet, normalizeUrl, parseFeed, stripSourceSuffix } from "./rss.js";

function rss2(items: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>test</title>${items}</channel></rss>`;
}

const GOOGLE_ITEM = `<item>
<title>AI が気候報道を変える - 日本経済新聞</title>
<link>https://news.google.com/rss/articles/CBMiAbc?oc=5</link>
<guid isPermaLink="false">CBMiAbc</guid>
<pubDate>Fri, 11 Sep 2026 03:00:00 GMT</pubDate>
<description>&lt;a href="https://news.google.com/rss/articles/CBMiAbc?oc=5"&gt;AI が気候報道を変える&lt;/a&gt; 日本経済新聞</description>
<source url="https://www.nikkei.com">日本経済新聞</source>
</item>`;

describe("parseFeed", () => {
  test("Google ニュース形式: source 要素から媒体名と URL が取れ、snippet は空", () => {
    const { items, ok } = parseFeed(rss2(GOOGLE_ITEM), 60, { isGoogleNews: true });
    expect(ok).toBe(true);
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item.sourceName).toBe("日本経済新聞");
    expect(item.sourceUrl).toBe("https://www.nikkei.com/");
    expect(item.snippet).toBe("");
    expect(item.url).toBe("https://news.google.com/rss/articles/CBMiAbc?oc=5");
    expect(item.publishedAt?.toISOString()).toBe("2026-09-11T03:00:00.000Z");
  });

  test("Google ニュース形式でも isGoogleNews を付けなければ snippet を埋める", () => {
    const { items } = parseFeed(rss2(GOOGLE_ITEM));
    expect(items[0].snippet).toContain("AI が気候報道を変える");
  });

  test("RSS 2.0: item が取れ、utm パラメータが URL から消え、HTML が除かれる", () => {
    const xml = rss2(`<item>
<title>猛暑日の記録更新</title>
<link>https://www3.nhk.or.jp/news/html/20260910/k100123.html?utm_source=rss&amp;utm_campaign=all</link>
<pubDate>Thu, 10 Sep 2026 00:00:00 GMT</pubDate>
<description>猛暑日の記録について。&lt;br&gt;続報に注意。</description>
</item>`);
    const { items, ok } = parseFeed(xml);
    expect(ok).toBe(true);
    expect(items).toHaveLength(1);
    expect(items[0].url).toBe("https://www3.nhk.or.jp/news/html/20260910/k100123.html");
    expect(items[0].snippet).toBe("猛暑日の記録について。 続報に注意。");
    expect(items[0].sourceName).toBeNull();
    expect(items[0].sourceUrl).toBeNull();
  });

  test("Atom: rel=alternate の link が取れ、fbclid が消え、media 要素は null", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>Carbon Brief</title>
<entry>
<title>Climate bill passes</title>
<link rel="alternate" href="https://www.carbonbrief.org/bill?fbclid=xyz"/>
<id>tag:carbonbrief.org,2026:bill</id>
<updated>2026-09-09T10:00:00Z</updated>
<summary>MPs approved the bill.</summary>
</entry>
</feed>`;
    const { items, ok } = parseFeed(xml);
    expect(ok).toBe(true);
    expect(items).toHaveLength(1);
    expect(items[0].url).toBe("https://www.carbonbrief.org/bill");
    expect(items[0].snippet).toBe("MPs approved the bill.");
    expect(items[0].publishedAt?.toISOString()).toBe("2026-09-09T10:00:00.000Z");
    expect(items[0].sourceName).toBeNull();
    expect(items[0].sourceUrl).toBeNull();
  });

  test("壊れた XML は ok=false", () => {
    expect(parseFeed("<rss><channel>").ok).toBe(false);
  });
});

describe("stripSourceSuffix", () => {
  test("末尾の「 - 媒体名」を除く", () => {
    expect(stripSourceSuffix("見出し - 日本経済新聞", "日本経済新聞")).toBe("見出し");
    expect(stripSourceSuffix("Headline - The Japan Times", "The Japan Times")).toBe("Headline");
  });

  test("媒体名が一致しなければそのまま", () => {
    expect(stripSourceSuffix("見出し - 日本経済新聞", "朝日新聞")).toBe("見出し - 日本経済新聞");
    expect(stripSourceSuffix("見出し - 日本経済新聞", null)).toBe("見出し - 日本経済新聞");
  });
});

describe("clampSnippet", () => {
  test("上限は引数で変えられる（既定 200）", () => {
    expect(clampSnippet("あ".repeat(250)).length).toBe(200);
    expect(clampSnippet("あ".repeat(250)).endsWith("…")).toBe(true);
    expect(clampSnippet("い".repeat(50), 30).length).toBe(30);
  });
});

describe("normalizeUrl", () => {
  test("utm 系パラメータを落とし、ホストを小文字化する", () => {
    expect(normalizeUrl("https://Example.com/a/?utm_source=x&id=1")).toBe(
      "https://example.com/a/?id=1",
    );
  });

  test("http(s) 以外と不正な URL は null", () => {
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("not a url")).toBeNull();
  });
});
