import { NewsApp } from "./NewsApp";
import { parseNewsTab } from "./news-view";
import { buildNewsState } from "./state";

// news:collect や Discord からの取り込みの結果を再ビルドなしで反映するため毎リクエスト読み直す
export const dynamic = "force-dynamic";

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ tab?: string; id?: string }> }) {
  const { tab, id } = await searchParams;
  return <NewsApp initialState={buildNewsState()} initialTab={parseNewsTab(tab)} initialId={id || null} />;
}
