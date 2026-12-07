import { loadConfig } from "@research-desk/news/config";
import { rankArticles } from "@research-desk/news/rank";
import { loadArticlesFile } from "@research-desk/news/store";
import type { NewsArticle } from "@research-desk/news/types";

export type NewsState = {
  articles: NewsArticle[];
  updatedAt: string | null;
};

/**
 * 記事を読み、点数を付け直して返す。点数は保存せず毎回計算する
 * （採用・却下するたびに「採用した記事に近い」の学習が変わるため）。
 */
export function buildNewsState(): NewsState {
  const file = loadArticlesFile();
  const articles = rankArticles(file.articles, loadConfig().ranking);
  return { articles, updatedAt: file.updatedAt || null };
}
