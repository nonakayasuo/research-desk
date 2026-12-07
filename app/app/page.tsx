import { buildPapersState } from "@research-desk/papers/store/inbox";
import { parseTab } from "./paper-view";
import { PapersApp } from "./PapersApp";

// 判定・メモ・Discord からの取り込みを再ビルドなしで反映するため毎リクエスト読み直す
export const dynamic = "force-dynamic";

export default async function PapersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; id?: string }>;
}) {
  const { tab, id } = await searchParams;
  return <PapersApp initialState={buildPapersState()} initialTab={parseTab(tab)} initialId={id || null} />;
}
