import { articlesToExport, newsCsv } from "@research-desk/news/export";
import { loadArticlesFile } from "@research-desk/news/store";
import { loadCategoryInfo } from "../../categories";
import { download, scopeOf, stamp } from "../download";

export const dynamic = "force-dynamic";

/** 記事を CSV で。?scope=all（既定は採用と読了） */
export function GET(req: Request): Response {
  const scope = scopeOf(req);
  const articles = articlesToExport(loadArticlesFile().articles, scope);
  const { labels } = loadCategoryInfo();
  return download(newsCsv(articles, (id) => labels[id] ?? id), `research-desk-news-${scope}-${stamp()}.csv`, "text/csv; charset=utf-8");
}
