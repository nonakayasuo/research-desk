import { listDatasetsForView } from "@research-desk/sns/view";
import Link from "next/link";
import { fmtDate, KIND_LABEL, PLATFORM_LABEL } from "./format";

// 収集・移行・保守の結果を再ビルドなしで反映するため毎リクエスト読み直す
export const dynamic = "force-dynamic";

export default function SnsPage() {
  const list = listDatasetsForView();
  return (
    <main className="mx-auto max-w-[1280px] px-5 pb-16">
      <header className="pt-7">
        <h1 className="font-serif text-[1.9rem] font-bold leading-tight">SNS のデータセット</h1>
        <p className="mt-2 max-w-[68ch] text-ink2">
          キーワード・ニュース記事・アカウントを起点に集めた投稿の分析です。本文やハンドルが出るのはこの PC の中だけで、外に出すときは各データセットの「撮影用の表示」（集計だけ）を使います。
        </p>
        <p className="mt-3">
          <Link href="/sns/label" className="inline-flex min-h-10 items-center rounded-md border border-border bg-surface px-3.5 text-[0.86rem] font-semibold no-underline hover:border-accent hover:text-accent">
            分類のラベル付け
          </Link>
        </p>
      </header>
      {list.length === 0 ? (
        <p className="mt-8 text-ink2">
          まだデータセットがありません。<code>bun run sns:keyword &lt;語&gt;</code> などで集めると、ここに並びます。
        </p>
      ) : (
        <table className="mt-6 w-full border-t border-ink text-[0.88rem]">
          <thead>
            <tr className="border-b border-border text-left text-[0.8rem] text-ink2">
              <th className="py-2 font-semibold">データセット</th>
              <th className="py-2 font-semibold">起点</th>
              <th className="py-2 font-semibold">サービス</th>
              <th className="py-2 text-right font-semibold">投稿</th>
              <th className="py-2 text-right font-semibold">反応</th>
              <th className="py-2 text-right font-semibold">取得</th>
            </tr>
          </thead>
          <tbody>
            {list.map((d) => (
              <tr key={d.id} className="border-b border-border hover:bg-surface2">
                <td className="py-2.5">
                  <Link href={`/sns/${encodeURIComponent(d.id)}`} className="font-semibold text-ink hover:text-accent">
                    {d.label}
                  </Link>
                  {d.version === 1 ? <span className="ml-2 rounded-full border border-warn-border bg-warn-bg px-1.5 py-0.5 text-[0.72rem] font-semibold text-warn-ink">v1</span> : null}
                </td>
                <td className="py-2.5 text-ink2">{KIND_LABEL[d.kind]}</td>
                <td className="py-2.5 text-ink2">{d.platforms.map((p) => PLATFORM_LABEL[p]).join("・") || "—"}</td>
                <td className="py-2.5 text-right tabular-nums">{d.posts.toLocaleString("ja-JP")}</td>
                <td className="py-2.5 text-right tabular-nums">{d.engagements.toLocaleString("ja-JP")}</td>
                <td className="py-2.5 text-right tabular-nums text-ink2">{fmtDate(d.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.some((d) => d.version === 1) ? (
        <p className="mt-3 text-[0.8rem] text-ink2">v1 は古い形式のデータセットです。移すまでのあいだ、ここでは読むだけで、分析はその場で計算しています。</p>
      ) : null}
    </main>
  );
}
