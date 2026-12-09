"use client";

// データセットの分析（内部用）。本文・ハンドルを出すので、手元の画面（127.0.0.1）だけで使う。
// 外に出すときは「撮影用の表示」（PublicSummary だけを読む）を使う

import type { AnalysisResult, PlatformAnalysis } from "@research-desk/sns/analysis/analyze";
import type { RelationScope } from "@research-desk/sns/analysis/network";
import type { TermCount } from "@research-desk/sns/analysis/text";
import type { Platform } from "@research-desk/sns/types";
import type { FrameworkInfo, MetricInfo } from "@research-desk/sns/view";
import { Download } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import "../graph/palette.css";
import { Button } from "../ui/button";
import { PageHeader } from "../ui/page-header";
import { DailyChart } from "./DailyChart";
import { fmtDate, fmtDateTime, fmtMetric, fmtWindow, hue, KIND_LABEL, PLATFORM_LABEL, RELATION_LABEL, TRUNCATE_LABEL } from "./format";
import { SnsGraph } from "./SnsGraph";

type Props = {
  analysis: AnalysisResult;
  version: 1 | 2;
  saved: boolean;
  metrics: MetricInfo[];
  frameworks: { frameworks: FrameworkInfo[]; error: string | null };
  captureHref: string;
  articleHref: string | null;
};

export function SnsDataset({ analysis, version, saved, metrics, frameworks, captureHref, articleHref }: Props) {
  const platforms = Object.keys(analysis.platforms) as Platform[];
  const [platform, setPlatform] = useState<Platform | null>(platforms[0] ?? null);
  const a = platform ? analysis.platforms[platform] : undefined;

  return (
    <main className="sns mx-auto max-w-[1280px] px-5 pb-16">
      <p className="pt-5 text-[0.84rem]">
        <Link href="/sns" className="text-ink2 hover:text-accent">← SNS のデータセット</Link>
      </p>
      <PageHeader
        section="sns"
        title={analysis.label}
        className="pt-2"
        lead={
          <>
            <span className="flex flex-wrap items-center gap-2 text-[0.8rem] font-semibold">
              <span>{KIND_LABEL[analysis.kind]}</span>
              {version === 1 ? <Badge tone="warn">v1（古い形式・読むだけ）</Badge> : null}
              {!saved ? <Badge>その場で計算</Badge> : null}
            </span>
            <span className="mt-1 block text-[0.84rem]">
              分析 {fmtDateTime(analysis.analyzedAt)}・データの版 {analysis.dataRevision}
              {articleHref ? (
                <>
                  ・<Link href={articleHref} className="text-accent">元のニュース記事</Link>
                </>
              ) : null}
            </span>
          </>
        }
        actions={
          <>
            <Button asChild size="md">
              <a href={`/export/sns/${encodeURIComponent(analysis.datasetId)}`} download>
                <Download aria-hidden />
                集計を CSV で
              </a>
            </Button>
            <Button asChild size="md">
              <Link href={captureHref}>撮影用の表示（外に出せる集計だけ）</Link>
            </Button>
          </>
        }
      />

      {platforms.length > 1 ? (
        <div role="tablist" aria-label="サービス" className="mt-5 flex gap-1 border-b border-border">
          {platforms.map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={p === platform}
              onClick={() => setPlatform(p)}
              className={`-mb-px min-h-10 border-b-2 px-3.5 text-[0.88rem] font-semibold ${p === platform ? "border-accent text-accent" : "border-transparent text-ink2 hover:text-accent"}`}
            >
              {PLATFORM_LABEL[p]}
            </button>
          ))}
        </div>
      ) : null}

      <Excluded analysis={analysis} />
      {a && platform ? <PlatformView key={platform} platform={platform} a={a} metrics={metrics} frameworks={frameworks} /> : <p className="mt-8 text-ink2">分析できる投稿がありません。</p>}
    </main>
  );
}

function Badge({ children, tone }: { children: React.ReactNode; tone?: "warn" }) {
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[0.74rem] font-semibold ${tone === "warn" ? "border-warn-border bg-warn-bg text-warn-ink" : "border-border bg-surface2 text-ink2"}`}>{children}</span>
  );
}

function Excluded({ analysis }: { analysis: AnalysisResult }) {
  const x = analysis.excluded;
  const notes = [
    x.quarantinedPosts || x.quarantinedEngagements ? `v1 から移して、まだ取り直せていない投稿 ${x.quarantinedPosts} 件・反応 ${x.quarantinedEngagements} 件は使っていません（sns:verify や次の収集で取り直せたものから使います）。` : null,
    x.platformsOnHold.length ? `${x.platformsOnHold.map((p) => PLATFORM_LABEL[p]).join("・")} は分析を保留しています（規約の確認が済むまで）。` : null,
  ].filter(Boolean);
  return notes.length ? (
    <div className="mt-4 rounded-card border border-warn-border bg-warn-bg px-4 py-3 text-[0.86rem] text-warn-ink">
      {notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  ) : null;
}

type PA = PlatformAnalysis & { metrics: Record<string, number | null> };

function PlatformView({ platform, a, metrics, frameworks }: { platform: Platform; a: PA; metrics: MetricInfo[]; frameworks: Props["frameworks"] }) {
  const info = useMemo(() => new Map(metrics.map((m) => [m.name, m])), [metrics]);
  const m = (name: string) => fmtMetric(a.metrics[name], info.get(name)?.unit ?? "count");
  const d = a.diffusion;

  return (
    <>
      <section className="mt-6 grid grid-cols-2 border-t border-ink sm:grid-cols-3 lg:grid-cols-6">
        <Stat v={a.posts.toLocaleString("ja-JP")} l="投稿" />
        <Stat v={a.trends.searchPosts.toLocaleString("ja-JP")} l="うち検索で当たった" />
        <Stat v={a.engagements.toLocaleString("ja-JP")} l="反応（リポスト）" />
        <Stat v={m("diffusion.uniqueAccounts")} l="関わったアカウント" />
        <Stat v={m("network.modularity")} l="モジュラリティ" hint={info.get("network.modularity")?.caveat} />
        <Stat v={m("diffusion.largestCascade.structuralVirality")} l="構造的バイラリティ" hint={info.get("diffusion.largestCascade.structuralVirality")?.caveat} />
      </section>

      <Observation a={a} />

      <Section title="日別の件数" note="日本時間。検索で当たった投稿だけを数え、展開で拾った投稿は含めません">
        <DailyChart daily={a.trends.daily} />
        {a.trends.outsideWindows ? <p className="mt-1 text-[0.8rem] text-ink2">観測した期間の外の日付の投稿 {a.trends.outsideWindows} 件は、日別の件数に入れていません。</p> : null}
      </Section>

      <Section title="ネットワーク" note="誰が誰に反応したか（返信・引用・リポスト）。自分への反応は数えません">
        <Network a={a} />
      </Section>

      <Section title="広がり" note="時刻は日本時間">
        <div className="grid grid-cols-2 border-t border-border sm:grid-cols-4">
          <Stat v={fmtDateTime(d.firstAt)} l="最初の投稿" small />
          <Stat v={fmtDateTime(d.peakHour)} l="いちばん多かった 1 時間" small />
          <Stat v={m("diffusion.halfLifeHours")} l="半分に達するまで" small hint={info.get("diffusion.halfLifeHours")?.caveat} />
          <Stat v={`${d.cascades.count} 本`} l={`木（最大 ${d.cascades.largest.size} 件・深さ ${d.cascades.largest.depth}）`} small />
        </div>
        <p className="mt-3 text-[0.84rem] text-ink2">
          反応の数（各投稿の表示上の数の合計）：リポスト {d.reach.reposts.toLocaleString("ja-JP")}（うち展開で見えた {d.reach.observedReposts}）・引用 {d.reach.quotes}・返信 {d.reach.replies}・いいね {d.reach.likes.toLocaleString("ja-JP")}
          {d.reach.views !== null ? `・表示 ${d.reach.views.toLocaleString("ja-JP")}` : ""}
        </p>
      </Section>

      <Section title="話題" note="検索語そのものは除いています">
        <div className="grid gap-6 md:grid-cols-3">
          <Terms title="よく出る語" items={a.trends.topTerms} />
          <Terms title="ハッシュタグ" items={a.trends.topHashtags} />
          <Terms title="リンク先のドメイン" items={a.trends.topDomains} />
        </div>
      </Section>

      <Section title="指標の一覧" note="値の意味と、読み違えやすいところ">
        <MetricsTable a={a} metrics={metrics} />
        <Frameworks a={a} metrics={metrics} {...frameworks} />
      </Section>

      <Section title="よく反応された投稿" note={`${PLATFORM_LABEL[platform]} の表示上の反応の数（リポスト・いいね・返信・引用）で並べています`}>
        <ol className="divide-y divide-border border-y border-border">
          {a.trends.topPosts.map((p) => (
            <li key={p.id} className="py-3">
              <p className="text-[0.8rem] text-ink2">
                @{p.authorHandle}・{fmtDateTime(p.createdAt)}・
                <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-accent">
                  元の投稿
                </a>
              </p>
              <p className="mt-1 whitespace-pre-wrap text-[0.9rem] leading-relaxed">{p.text}</p>
              <p className="mt-1 text-[0.78rem] text-ink3 tabular-nums">
                リポスト {p.metrics.reposts}・いいね {p.metrics.likes}・返信 {p.metrics.replies}・引用 {p.metrics.quotes}
              </p>
            </li>
          ))}
        </ol>
      </Section>
    </>
  );
}

function Stat({ v, l, hint, small }: { v: string; l: string; hint?: string; small?: boolean }) {
  return (
    <div className="pt-2.5 pr-3 pb-1" title={hint}>
      <b className={`block font-serif leading-tight tabular-nums ${small ? "text-[1.15rem]" : "text-[1.7rem]"}`}>{v}</b>
      <span className="text-[0.8rem] text-ink2">
        {l}
        {hint ? <span aria-hidden> ⓘ</span> : null}
      </span>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-serif text-[1.3rem] font-bold">{title}</h2>
      {note ? <p className="mt-0.5 mb-3 text-[0.82rem] text-ink2">{note}</p> : <div className="mb-3" />}
      {children}
    </section>
  );
}

function Observation({ a }: { a: PA }) {
  const o = a.observation;
  const rows: [string, React.ReactNode][] = [
    ["観測した期間", o.windows.length ? o.windows.map(fmtWindow).join("、") : "なし"],
    ["取れなかった期間", o.coverageGaps.length ? o.coverageGaps.map(fmtWindow).join("、") : "なし"],
    [
      "検索の打ち切り",
      o.truncatedRuns ? `${o.runs} 回のうち ${o.truncatedRuns} 回（${o.truncationReasons.map((r) => TRUNCATE_LABEL[r]).join("・")}）` : o.legacy ? "分からない（v1 は記録していない）" : "なし",
    ],
    ["展開", `上限で打ち切った起点 ${o.expansionsTruncated}・失敗 ${o.failedExpansions}`],
    ["実行", o.legacy ? `v1 の記録（取得 ${fmtDate(o.lastRunAt ?? o.windows.at(-1)?.until ?? null)}）` : `${o.runs} 回（失敗 ${o.failedRuns}）・最後 ${fmtDateTime(o.lastRunAt)}`],
  ];
  return (
    <details className="mt-5 rounded-card border border-border bg-surface px-4 py-3" open={o.legacy || o.truncatedRuns > 0 || o.coverageGaps.length > 0}>
      <summary className="cursor-pointer text-[0.9rem] font-semibold">観測した範囲と限界</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.86rem]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink2">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {o.legacy ? <p className="mt-2 text-[0.8rem] text-ink2">v1 のデータは打ち切りの記録が無いため、「検索で当たったいちばん古い投稿 〜 取得日時」を観測した期間とみています。</p> : null}
    </details>
  );
}

function Terms({ title, items }: { title: string; items: TermCount[] }) {
  const max = Math.max(1, ...items.map((t) => t.count));
  return (
    <div>
      <h3 className="mb-1.5 text-[0.86rem] font-semibold text-ink2">{title}</h3>
      {items.length ? (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 text-[0.84rem]">
          {items.slice(0, 12).map((t) => (
            <div key={t.term} className="contents">
              <span className="truncate">{t.term}</span>
              <div className="h-2.5 rounded-sm" style={{ width: `${(t.count / max) * 100}%`, background: "var(--c0)" }} />
              <em className="not-italic text-ink2 tabular-nums">{t.count}</em>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[0.84rem] text-ink3">なし</p>
      )}
    </div>
  );
}

/** sns.yaml の frameworks：指標の考え方の出どころの論文。案内で、論文の結果を再現したという主張ではない */
function Frameworks({ a, metrics, frameworks, error }: { a: PA; metrics: MetricInfo[]; frameworks: FrameworkInfo[]; error: string | null }) {
  if (error) return <p className="mt-4 text-[0.8rem] text-warn-ink">関連する論文を出せません（{error}）</p>;
  if (!frameworks.length) return null;
  const byName = new Map(metrics.map((m) => [m.name, m]));
  return (
    <div className="mt-6">
      <h3 className="text-[0.88rem] font-bold">関連する論文</h3>
      <p className="mt-0.5 text-[0.78rem] text-ink3">指標の考え方の出どころの案内です。ここでの値は論文の結果を再現したものではありません。</p>
      <ul className="mt-2 divide-y divide-border border-y border-border text-[0.86rem]">
        {frameworks.map((f) => {
          const m = byName.get(f.metric);
          return (
            <li key={f.id} className="grid gap-x-3 py-1.5 sm:grid-cols-[minmax(0,14rem)_auto_minmax(0,1fr)]">
              <span className="font-semibold">{f.label}</span>
              <span className="text-ink2 tabular-nums">
                {m?.label ?? f.metric} {m ? fmtMetric(a.metrics[f.metric], m.unit) : "—"}
              </span>
              <span className="flex flex-wrap gap-x-3">
                {f.papers.length ? (
                  f.papers.map((p) => (
                    <a key={p.ref} href={p.url} target="_blank" rel="noopener noreferrer" className="text-accent break-all">
                      {p.ref}
                    </a>
                  ))
                ) : (
                  <span className="text-ink3">論文はまだ書いていません</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SCOPES: RelationScope[] = ["all", "repost", "quote", "reply"];

function MetricsTable({ a, metrics }: { a: PA; metrics: MetricInfo[] }) {
  // 関係の種類ごとの指標（network.repost.* など）は、表の列にまとめる
  const perRelation = ["nodes", "edges", "modularity"];
  const isScoped = (name: string) => /^network\.(repost|quote|reply)\./.test(name) || perRelation.some((k) => name === `network.${k}`);
  const byName = new Map(metrics.map((m) => [m.name, m]));
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <table className="w-full text-[0.86rem]">
        <thead>
          <tr className="border-b border-ink text-left text-[0.8rem] text-ink2">
            <th className="py-1.5 font-semibold">関係の種類ごと</th>
            {SCOPES.map((s) => (
              <th key={s} className="py-1.5 text-right font-semibold">{RELATION_LABEL[s]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {perRelation.map((k) => {
            const info = byName.get(`network.${k}`)!;
            return (
              <tr key={k} className="border-b border-border">
                <th className="py-1.5 text-left font-normal" title={info.caveat}>{info.label.replace(/（.*）$/, "")}</th>
                {SCOPES.map((s) => (
                  <td key={s} className="py-1.5 text-right tabular-nums">{fmtMetric(a.metrics[s === "all" ? `network.${k}` : `network.${s}.${k}`], info.unit)}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="text-[0.86rem]">
        {metrics
          .filter((m) => !isScoped(m.name))
          .map((m) => (
            <div key={m.name} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-b border-border py-1.5">
              <dt>
                {m.label}
                <span className="block text-[0.76rem] text-ink3">{m.caveat}</span>
              </dt>
              <dd className="text-right tabular-nums">{fmtMetric(a.metrics[m.name], m.unit)}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function Network({ a }: { a: PA }) {
  const net = a.network.all;
  const [sel, setSel] = useState<string | null>(null);
  // コミュニティの色は大きい順に固定（関係の種類を切り替えても塗り直さない）
  const rank = useMemo(() => new Map(net.communities.map((c, i) => [c.id, i])), [net]);
  const acct = useMemo(() => {
    const all = [...net.topByPagerank, ...net.topByBetweenness, ...net.topByInDegree];
    return new Map(all.map((x) => [x.id, x]));
  }, [net]);
  const node = sel ? net.graph?.nodes.find((n) => n.id === sel) : undefined;
  const stat = sel ? acct.get(sel) : undefined;

  if (!net.graph || net.edges === 0) return <p className="text-[0.88rem] text-ink2">反応の辺がありません（反応が観測できていないか、自分への反応だけ）。</p>;
  return (
    <div className="grid border-y border-border md:grid-cols-[minmax(0,1fr)_320px]">
      <SnsGraph graph={net.graph} communityRank={rank} selected={sel} onSelect={setSel} />
      <aside className="max-h-[640px] overflow-y-auto border-t border-border px-4 py-3 md:border-t-0 md:border-l">
        {node ? (
          <>
            <Button className="float-right ml-2" onClick={() => setSel(null)}>
              閉じる
            </Button>
            <p className="text-[0.8rem] font-semibold text-ink2">
              <i className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: hue(rank.get(node.community) ?? 99) }} />
              コミュニティ {(rank.get(node.community) ?? 0) + 1}
            </p>
            <h3 className="mt-1 font-serif text-lg font-bold">@{node.handle}</h3>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[0.86rem] tabular-nums">
              <dt className="text-ink2">PageRank</dt>
              <dd>{node.pagerank.toFixed(4)}</dd>
              {stat ? (
                <>
                  <dt className="text-ink2">反応された相手の数</dt>
                  <dd>{stat.inDegree}</dd>
                  <dt className="text-ink2">反応した相手の数</dt>
                  <dd>{stat.outDegree}</dd>
                  {stat.betweenness !== null ? (
                    <>
                      <dt className="text-ink2">媒介中心性</dt>
                      <dd>{stat.betweenness.toFixed(4)}</dd>
                    </>
                  ) : null}
                </>
              ) : null}
            </dl>
          </>
        ) : (
          <>
            <h3 className="text-[0.86rem] font-semibold text-ink2">
              コミュニティ（{net.communityCount}）{net.graph.nodes.length < net.nodes ? `・図は上位 ${net.graph.nodes.length} / ${net.nodes} アカウント` : ""}
            </h3>
            <ul className="mt-1">
              {net.communities.map((c, i) => (
                <li key={c.id} className="border-b border-border py-2 text-[0.84rem]">
                  <p className="font-semibold">
                    <i className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: hue(i) }} />
                    {c.size} アカウント（{Math.round(c.share * 100)}%）
                  </p>
                  <p className="text-ink2">{c.topAccounts.map((h) => `@${h}`).join("　")}</p>
                  {c.topTerms.length ? <p className="text-[0.8rem] text-ink3">{c.topTerms.map((t) => t.term).join("・")}</p> : null}
                </li>
              ))}
            </ul>
            {net.betweennessSkipped ? <p className="mt-2 text-[0.8rem] text-ink3">アカウントが多いため、媒介中心性は計算していません。</p> : null}
          </>
        )}
      </aside>
    </div>
  );
}
