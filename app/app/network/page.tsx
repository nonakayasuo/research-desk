import { loadNetwork } from "@research-desk/papers/network/fetch";
import { loadLibrary } from "@research-desk/papers/store/collections";
import { EmptyState } from "../ui/empty-state";
import { PageHeader } from "../ui/page-header";
import { NetworkApp } from "./NetworkApp";

// papers:network の結果を再ビルドなしで反映するため毎リクエスト読み直す
export const dynamic = "force-dynamic";

export default function NetworkPage() {
  const data = loadNetwork();
  if (!data) {
    return (
      <main className="mx-auto max-w-[1280px] px-5 pb-10">
        <PageHeader section="network" title="論文どうしのつながり" />
        <EmptyState title="まだ図のデータがありません" command="bun run papers:network" className="mt-6">
          「採用」「読了」の論文の引用・共著・所属を OpenAlex から引いて図にします。
        </EmptyState>
      </main>
    );
  }
  // コレクションごとに図を絞れるように、論文 → コレクションの対応を渡す
  const lib = loadLibrary();
  const membership: Record<string, string[]> = {};
  for (const [id, it] of Object.entries(lib.items)) if (it.collections?.length) membership[id] = it.collections;
  return <NetworkApp data={data} collections={lib.collections} membership={membership} />;
}
