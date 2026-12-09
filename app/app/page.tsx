import { buildPapersState } from "@research-desk/papers/store/inbox";
import { redirect } from "next/navigation";
import { loadInboxInfo } from "./inbox-server";
import { parseTab } from "./paper-view";
import { PapersApp } from "./PapersApp";
import { needsWelcome } from "./welcome/state";

// 判定・メモ・Discord からの取り込みを再ビルドなしで反映するため毎リクエスト読み直す
export const dynamic = "force-dynamic";

export default async function PapersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; id?: string; cat?: string; col?: string; tag?: string }>;
}) {
  const { tab, id, cat, col, tag } = await searchParams;
  // まだ何も集めていなければ、初めての案内へ
  if (needsWelcome()) redirect("/welcome");
  // ⌘K から別の論文・分野を開いたら（URL が変わったら）作り直し、選択と絞り込みを URL に合わせる
  return (
    <PapersApp
      key={`${tab ?? ""}|${id ?? ""}|${cat ?? ""}|${col ?? ""}|${tag ?? ""}`}
      initialState={buildPapersState()}
      inbox={loadInboxInfo()}
      initialTab={parseTab(tab)}
      initialId={id || null}
      initialCategory={cat || "all"}
      initialCollection={col || "all"}
      initialTag={tag || "all"}
    />
  );
}
