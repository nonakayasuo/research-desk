import { loadNetwork } from "@research-desk/papers/network/fetch";
import { NetworkApp } from "./NetworkApp";

// papers:network の結果を再ビルドなしで反映するため毎リクエスト読み直す
export const dynamic = "force-dynamic";

export default function NetworkPage() {
  const data = loadNetwork();
  if (!data) {
    return (
      <main className="mx-auto max-w-[1280px] px-5 py-10">
        <h1 className="font-serif text-2xl font-bold">つながり</h1>
        <p className="mt-3 text-ink2">
          まだ図のデータがありません。<code>bun run papers:network</code> を実行すると、「採用」「読了」の論文の引用・共著・所属を OpenAlex から引いて図にします。
        </p>
      </main>
    );
  }
  return <NetworkApp data={data} />;
}
