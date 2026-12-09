import { loadModules } from "@research-desk/shared";
import { articleDatasets } from "@research-desk/sns/view";
import { loadInboxInfo } from "../inbox-server";
import { redirect } from "next/navigation";
import { needsWelcome } from "../welcome/state";
import { NewsApp } from "./NewsApp";
import { parseNewsTab } from "./news-view";
import { buildNewsState } from "./state";

// news:collect や Discord からの取り込みの結果を再ビルドなしで反映するため毎リクエスト読み直す
export const dynamic = "force-dynamic";

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ tab?: string; id?: string }> }) {
  const { tab, id } = await searchParams;
  if (needsWelcome()) redirect("/welcome");
  // ⌘K から別の記事を開いたら（URL が変わったら）作り直し、選択を URL に合わせる
  return <NewsApp key={`${tab ?? ""}|${id ?? ""}`} initialState={buildNewsState()} initialTab={parseNewsTab(tab)} initialId={id || null} snsDatasets={snsLinks()} inbox={loadInboxInfo()} />;
}

/** SNS のデータが読めなくても、ニュースの画面は出す */
function snsLinks(): Record<string, string> {
  // SNS の機能を切っていれば、記事から SNS のデータセットへのリンクも出さない
  if (!loadModules().sns) return {};
  try {
    return articleDatasets();
  } catch (e) {
    console.warn(`[news] SNS のデータセットを読めませんでした: ${(e as Error).message}`);
    return {};
  }
}
