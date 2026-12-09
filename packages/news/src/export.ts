// 記事を CSV で書き出す（docs/gui-design.md §2.6）。Excel・R・SPSS で開ける。
// 記事の抜粋（snippet）は媒体の文なので入れない。見出し・媒体・URL・日付と、自分で付けた状態とメモだけ

import { toCsv } from "@research-desk/shared";
import type { NewsArticle } from "./types.js";

export type ExportScope = "adopted" | "all";

/** adopted は「採用」と「読了」、all は却下以外 */
export function articlesToExport(articles: NewsArticle[], scope: ExportScope): NewsArticle[] {
  return articles.filter((a) => (scope === "adopted" ? a.status === "queued" || a.status === "reviewed" : a.status !== "rejected"));
}

const STATUS_JA: Record<NewsArticle["status"], string> = { new: "未処理", queued: "採用", reviewed: "読了", rejected: "却下" };

export function newsCsv(articles: NewsArticle[], categoryLabel: (id: string) => string = (id) => id): string {
  return toCsv(
    ["id", "title", "source", "source_domain", "url", "published_at", "collected_at", "lang", "category", "status", "status_ja", "read_at", "memo", "priority_score", "matched_queries"],
    articles.map((a) => [
      a.id,
      a.title,
      a.sourceName,
      a.sourceDomain,
      a.url,
      a.publishedAt,
      a.collectedAt,
      a.lang,
      categoryLabel(a.category),
      a.status,
      STATUS_JA[a.status],
      a.readAt,
      a.memo,
      a.priorityScore ?? null,
      a.matchedQueries.join(" | "),
    ]),
  );
}
