#!/usr/bin/env node
// ニュース収集 CLI。Google ニュースの RSS 検索と専門媒体の RSS から
// 見出し・リンク・媒体・日時・短いスニペットだけを集め、articles.json に保存する。
// 本文は取得も保存もしない。

import { Command } from "commander";
import { loadConfig } from "./config.js";
import { ARTICLES_JSON } from "./paths.js";
import { stripSourceSuffix, type ParsedFeedItem } from "./rss.js";
import { fetchGoogleNews } from "./sources/google-news.js";
import { fetchOutletFeed } from "./sources/outlets.js";
import { rankArticles } from "./rank.js";
import { articleId, isDismissed, loadArticlesFile, loadDismissed, mergeArticles, saveArticlesKeepingEdits } from "./store.js";
import type { NewsArticle } from "./types.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function domainOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** keyword_filter 用。見出しかスニペットにキーワードが含まれるか（大文字小文字を無視） */
function matchedKeywords(item: ParsedFeedItem, keywords: string[]): string[] {
  const hay = `${item.title}\n${item.snippet}`.toLowerCase();
  return keywords.filter((k) => hay.includes(k.toLowerCase()));
}

function toArticle(
  item: ParsedFeedItem,
  meta: {
    feed: string;
    lang: "ja" | "en";
    category: string;
    matchedQueries: string[];
    sourceName: string | null;
    sourceDomain: string | null;
    /** Google ニュース経由か。見出しの「 - 媒体名」を除き、中継 URL を googleUrl に残す */
    viaGoogleNews: boolean;
  },
  collectedAt: string,
): NewsArticle {
  return {
    id: articleId(item),
    title: meta.viaGoogleNews ? stripSourceSuffix(item.title, item.sourceName) : item.title,
    url: item.url,
    googleUrl: meta.viaGoogleNews ? item.url : null,
    sourceName: meta.viaGoogleNews ? item.sourceName : meta.sourceName,
    sourceDomain: meta.viaGoogleNews ? domainOf(item.sourceUrl) : meta.sourceDomain,
    feed: meta.feed,
    lang: meta.lang,
    category: meta.category,
    matchedQueries: meta.matchedQueries,
    publishedAt: item.publishedAt ? item.publishedAt.toISOString() : null,
    collectedAt,
    snippet: item.snippet,
    status: "new",
    readAt: null,
    memo: null,
  };
}

async function runCollect(): Promise<void> {
  const config = loadConfig();
  const existing = loadArticlesFile().articles;

  const collectedAt = new Date().toISOString();
  const incoming: NewsArticle[] = [];
  const failures: string[] = [];
  let attempts = 0;
  // Google ニュースの RSS は個人のフィードリーダー用途に限られる。使わないなら news.yaml の google_news.enabled を false に
  const useGoogleNews = config.google_news?.enabled !== false;

  for (const [, group] of useGoogleNews ? Object.entries(config.queries) : []) {
    for (const lang of ["ja", "en"] as const) {
      for (const query of group[lang] ?? []) {
        attempts++;
        console.log(`[collect] Google News (${lang}): ${query}`);
        let items: ParsedFeedItem[] = [];
        try {
          items = await fetchGoogleNews(query, lang, {
            sinceDays: config.limits.since_days,
            max: config.limits.per_query,
          });
        } catch (e) {
          // 1検索の失敗で収集全体を落とさない。取れた分は保存する
          console.warn(`[collect] skip "${query}": ${(e as Error).message}`);
          failures.push(`google-news(${lang}): ${query}`);
        }
        for (const item of items) {
          incoming.push(
            toArticle(
              item,
              {
                feed: "google-news",
                lang,
                category: group.category,
                matchedQueries: [query],
                sourceName: null,
                sourceDomain: null,
                viaGoogleNews: true,
              },
              collectedAt,
            ),
          );
        }
        await sleep(1500); // Google ニュースに連続で叩かれないよう間を置く
      }
    }
  }

  for (const outlet of config.outlets) {
    attempts++;
    console.log(`[collect] outlet: ${outlet.name}`);
    let items: ParsedFeedItem[] = [];
    try {
      items = await fetchOutletFeed(outlet.feed, config.limits.per_outlet);
    } catch (e) {
      console.warn(`[collect] skip "${outlet.name}": ${(e as Error).message}`);
      failures.push(`outlet: ${outlet.name}`);
    }
    const keywords = config.outlet_keywords[outlet.lang] ?? [];
    for (const item of items) {
      // keyword_filter がある媒体は当たったキーワードを、無い媒体は slug を記録する
      const matchedQueries = outlet.keyword_filter
        ? matchedKeywords(item, keywords)
        : [outlet.slug];
      if (!matchedQueries.length) continue;
      incoming.push(
        toArticle(
          item,
          {
            feed: `outlet:${outlet.slug}`,
            lang: outlet.lang,
            category: outlet.category,
            matchedQueries,
            sourceName: outlet.name,
            sourceDomain: domainOf(item.url),
            viaGoogleNews: false,
          },
          collectedAt,
        ),
      );
    }
    await sleep(500);
  }

  // 古い記事は取り込まない（日付不明は残す）
  const cutoff = Date.now() - config.limits.since_days * 24 * 60 * 60 * 1000;
  // 一度 Discord に回した・手元から外した記事も取り込み直さない（dismissed.json）
  const dismissed = loadDismissed();
  const recent = incoming.filter((a) => {
    if (isDismissed(a, dismissed)) return false;
    if (!a.publishedAt) return true;
    const t = Date.parse(a.publishedAt);
    return Number.isNaN(t) || t >= cutoff;
  });

  const merged = saveArticlesKeepingEdits(ARTICLES_JSON, rankArticles(mergeArticles(existing, recent), config.ranking), existing);

  console.log(
    `[collect] done: ${recent.length} fetched, ${merged.length - existing.length} new, ${merged.length} total in ${ARTICLES_JSON}`,
  );
  if (failures.length) {
    console.warn(`[collect] 取得できなかったフィード ${failures.length} 件:`);
    for (const f of failures) console.warn(`  - ${f}`);
  }
  printTop(merged);
  // 全部の取得元が失敗したときは「0 件だった」と区別できるよう失敗で終える（候補送信が再試行できるように）
  if (attempts > 0 && failures.length === attempts) {
    console.error("[collect] すべての取得元で失敗しました");
    process.exit(1);
  }
}

/** 点数の高い未処理の記事を、内訳付きで数件表示する（重みの調整の手がかり） */
function printTop(articles: NewsArticle[], n = 8): void {
  const top = articles
    .filter((a) => a.status === "new")
    .sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0))
    .slice(0, n);
  if (!top.length) return;
  console.log("[rank] 上位の未処理記事:");
  for (const a of top) {
    const reasons = (a.scoreReasons ?? []).map((r) => `${r.label}${r.points >= 0 ? "+" : ""}${r.points}`).join(" ");
    console.log(`  ${String(a.priorityScore ?? 0).padStart(3)}  ${a.title.slice(0, 44)}（${a.sourceName ?? "?"}）  ${reasons}`);
  }
}

const program = new Command();
program.name("news").description("設定した検索語と媒体の RSS からニュースを集める");

program.command("collect").action(async () => {
  await runCollect();
});

program
  .command("rank")
  .description("取り直さずに点数だけ付け直す（採用した記事から学び直す・重みを変えた後に）")
  .action(() => {
    const before = loadArticlesFile().articles;
    const ranked = saveArticlesKeepingEdits(ARTICLES_JSON, rankArticles(before, loadConfig().ranking), before);
    printTop(ranked);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err);
  process.exit(1);
});
