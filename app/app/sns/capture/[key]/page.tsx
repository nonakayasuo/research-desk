// 撮影用の表示。外に出してよい集計（PublicSummary）だけを読む（§8）。
// 内部のデータを画面に渡したうえで隠す、はしない。URL にもデータセットの ID を出さない（鍵で引く）

import { metricInfo, publicSummaryForView } from "@research-desk/sns/view";
import type { Platform } from "@research-desk/sns/types";
import { notFound } from "next/navigation";
import "../../../graph/palette.css";
import { DailyChart } from "../../DailyChart";
import { fmtDate, fmtMetric, fmtWindow, KIND_LABEL, PLATFORM_LABEL, TRUNCATE_LABEL } from "../../format";

export const dynamic = "force-dynamic";

const SHOWN = ["trends.searchPosts", "network.nodes", "network.modularity", "diffusion.largestCascade.structuralVirality", "diffusion.halfLifeHours"];

export default async function CapturePage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!/^[0-9a-f]{16}$/.test(key)) notFound();
  const s = publicSummaryForView(key);
  if (!s) notFound();
  const info = new Map(metricInfo().map((m) => [m.name, m]));
  const platforms = Object.entries(s.platforms) as [Platform, NonNullable<(typeof s.platforms)[Platform]>][];

  return (
    // タブなどの画面の部品を隠し、集計だけを全面に出す
    <div className="sns theme-light fixed inset-0 z-50 overflow-auto bg-bg text-ink">
      <main className="mx-auto max-w-[1100px] px-8 py-10">
        <p className="text-[0.9rem] font-semibold text-ink2">SNS の反応・{KIND_LABEL[s.kind]}を起点に集計</p>
        <h1 className="mt-1 font-serif text-[2.2rem] font-bold leading-tight">{s.label ?? "アカウントを起点にしたデータセット"}</h1>

        {platforms.map(([platform, p]) => (
          <section key={platform} className="mt-8">
            <h2 className="font-serif text-[1.3rem] font-bold">
              {PLATFORM_LABEL[platform]}・投稿 {p.posts.toLocaleString("ja-JP")} 件
            </h2>
            <div className="mt-3 grid grid-cols-2 border-t border-ink sm:grid-cols-5">
              {SHOWN.map((name) => {
                const m = info.get(name)!;
                return (
                  <div key={name} className="pt-2.5 pr-3">
                    <b className="block font-serif text-[1.6rem] leading-tight tabular-nums">{fmtMetric(p.metrics[name], m.unit)}</b>
                    <span className="text-[0.8rem] text-ink2">{m.label}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-6">
              <h3 className="mb-2 text-[0.9rem] font-semibold text-ink2">日別の件数（日本時間・検索で当たった投稿）</h3>
              <DailyChart daily={p.daily} />
            </div>
            <div className="mt-6 grid gap-6 sm:grid-cols-3">
              {(
                [
                  ["よく出る語", p.topTerms],
                  ["ハッシュタグ", p.topHashtags],
                  ["リンク先のドメイン", p.topDomains],
                ] as const
              ).map(([title, items]) => (
                <div key={title}>
                  <h3 className="mb-1 text-[0.9rem] font-semibold text-ink2">{title}</h3>
                  {items.length ? (
                    <ol className="text-[0.9rem]">
                      {items.slice(0, 10).map((t) => (
                        <li key={t.term} className="flex justify-between border-b border-border py-1">
                          <span>{t.term}</span>
                          <span className="tabular-nums text-ink2">{t.count}</span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-[0.86rem] text-ink3">5 件以上の投稿に出たものはありません</p>
                  )}
                </div>
              ))}
            </div>
            <footer className="mt-6 border-t border-border pt-3 text-[0.8rem] leading-relaxed text-ink2">
              <p>
                観測した期間：{p.observation.windows.length ? p.observation.windows.map(fmtWindow).join("、") : "なし"}
                {p.observation.coverageGaps.length ? `／取れなかった期間：${p.observation.coverageGaps.map(fmtWindow).join("、")}` : ""}
                {p.observation.truncatedRuns ? `／検索を打ち切った回 ${p.observation.truncatedRuns}（${p.observation.truncationReasons.map((r) => TRUNCATE_LABEL[r]).join("・")}）` : ""}
                {p.observation.legacy ? "／古い形式の記録のため、検索の打ち切りの有無は分からない" : ""}
              </p>
              {SHOWN.filter((n) => p.metrics[n] !== null).map((n) => (
                <p key={n}>
                  {info.get(n)!.label}：{info.get(n)!.caveat}
                </p>
              ))}
              <p>語・ハッシュタグ・ドメインは 5 件以上の投稿に出たものだけ。本文・アカウントは載せていません。集計 {fmtDate(s.generatedAt)}</p>
            </footer>
          </section>
        ))}
      </main>
    </div>
  );
}
