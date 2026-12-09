"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RotateCw } from "lucide-react";
import { toast } from "sonner";
import type { NewsArticle } from "@research-desk/news/types";
import { ActionButton, actionsFor, type PaperAction } from "../PaperDetail";
import { useCategoryLabel } from "../CategoryLabels";
import { BADGE, STATUS_LABEL } from "../paper-view";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import { isOwnedByControl } from "../ui/keys";
import { detailMotion, rowVariants } from "../ui/motion";
import { inboxEmptyText, inboxLeft, NO_INBOX, type InboxInfo } from "../inbox-view";
import { PageHeader } from "../ui/page-header";
import { refreshMessage } from "../ui/refresh";
import { SearchInput } from "../ui/search-input";
import { FilterSelect } from "../ui/select";
import { getNewsStateAction, restoreArticleAction, updateArticleAction } from "./actions";
import { NEWS_TABS, type NewsTab } from "./news-view";
import type { NewsState } from "./state";
import { ExportMenu, NEWS_EXPORTS } from "../ui/export-menu";

type SortKey = "score" | "date";

const MEMO_ONLY: PaperAction = { label: "メモだけ保存", to: null, tone: "text", advance: false };

type Snapshot = Pick<NewsArticle, "status" | "readAt" | "memo">;
const snap = (a: Snapshot): Snapshot => ({ status: a.status, readAt: a.readAt, memo: a.memo });

const dateFmt = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtDate = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? dateFmt.format(new Date(iso)) : "日付不明");

const inTab = (tab: NewsTab, a: NewsArticle) => tab === "all" || a.status === tab;
const score = (a: NewsArticle) => a.priorityScore ?? 0;
const time = (a: NewsArticle) => (a.publishedAt ? Date.parse(a.publishedAt) || 0 : 0);

/**
 * ニュースの受信箱。論文と同じ流れ（未処理 → 採用／却下 → 読了）で捌き、
 * 並びは研究の関心に近い順（点数と、その内訳を出す）。
 */
export function NewsApp({
  initialState,
  initialTab,
  initialId,
  snsDatasets = {},
  inbox = NO_INBOX,
}: {
  /** 受信箱（候補の届け先が「この画面」のとき） */
  inbox?: InboxInfo;
  initialState: NewsState;
  initialTab: NewsTab;
  initialId: string | null;
  /** 記事 ID → その記事を起点に集めた SNS のデータセット ID */
  snsDatasets?: Record<string, string>;
}) {
  const [articles, setArticles] = useState(initialState.articles);
  const [tab, setTab] = useState<NewsTab>(initialTab);
  const [query, setQuery] = useState("");
  const [lang, setLang] = useState<"all" | "ja" | "en">("all");
  const [source, setSource] = useState("all");
  const [sort, setSort] = useState<SortKey>("score");
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [showDetail, setShowDetail] = useState(initialId !== null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  // 保存の通信中にキーを連打すると二重に書き込まれるので、保存後の描画が終わるまで弾く
  const busy = useRef(false);
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    busy.current = false;
  }, [settled]);
  // 一覧の行を動かすのは、採用・却下・元に戻すで出入りしたときだけ（論文と同じ）
  const animateRows = useRef(false);
  const animateNext = (on: boolean) => {
    animateRows.current = on;
    if (on) setTimeout(() => (animateRows.current = false), 400);
  };
  /** 直前の状態の変更を取り消す（トーストのボタンと z キー） */
  const lastUndo = useRef<(() => void) | null>(null);

  const counts = useMemo(() => {
    const c = {} as Record<NewsTab, number>;
    for (const t of NEWS_TABS) c[t.key] = articles.filter((a) => inTab(t.key, a)).length;
    return c;
  }, [articles]);

  const inCurrentTab = useMemo(() => articles.filter((a) => inTab(tab, a)), [articles, tab]);

  const sources = useMemo(() => {
    const n = new Map<string, number>();
    for (const a of inCurrentTab) {
      const name = a.sourceName ?? a.sourceDomain ?? "媒体不明";
      n.set(name, (n.get(name) ?? 0) + 1);
    }
    if (source !== "all" && !n.has(source)) n.set(source, 0);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  }, [inCurrentTab, source]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inCurrentTab
      .filter((a) => {
        if (lang !== "all" && a.lang !== lang) return false;
        if (source !== "all" && (a.sourceName ?? a.sourceDomain ?? "媒体不明") !== source) return false;
        if (!q) return true;
        return [a.title, a.snippet, a.sourceName, a.memo, ...a.matchedQueries].filter(Boolean).join(" ").toLowerCase().includes(q);
      })
      .sort((a, b) => (sort === "score" ? score(b) - score(a) || time(b) - time(a) : time(b) - time(a)));
  }, [inCurrentTab, lang, source, query, sort]);

  const selected = visible.find((a) => a.id === selectedId) ?? null;
  const filtered = query.trim() !== "" || lang !== "all" || source !== "all";

  useEffect(() => {
    if (!visible.some((a) => a.id === selectedId)) setSelectedId(visible[0]?.id ?? null);
  }, [visible, selectedId]);

  useEffect(() => {
    setDraft("");
    setError(null);
    detailRef.current?.scrollTo({ top: 0 });
    if (selectedId) rowRefs.current.get(selectedId)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (tab !== "new") params.set("tab", tab);
    if (selectedId) params.set("id", selectedId);
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [tab, selectedId]);

  function open(id: string) {
    setSelectedId(id);
    setShowDetail(true);
    if (window.matchMedia("(max-width: 1023px)").matches) window.scrollTo({ top: 0 });
  }

  function move(delta: number) {
    if (!visible.length) return;
    const i = visible.findIndex((a) => a.id === selectedId);
    setSelectedId(visible[Math.min(Math.max(i + delta, 0), visible.length - 1)].id);
  }

  async function runAction(a: NewsArticle, action: PaperAction) {
    if (busy.current) return;
    const memo = draft.trim();
    if (action.to === null && !action.advance && !memo) return;
    busy.current = true;
    const i = visible.findIndex((x) => x.id === a.id);
    const leaves = action.to !== null && !inTab(tab, { ...a, status: action.to });
    try {
      if (action.to !== null || memo) {
        const before = snap(a);
        const st = await updateArticleAction(a.id, { status: action.to ?? undefined, memo });
        animateNext(leaves);
        setArticles(st.articles);
        const updated = st.articles.find((x) => x.id === a.id);
        if (action.to !== null && updated) {
          const undo = () => void undoChange(a, before, snap(updated));
          lastUndo.current = undo;
          toast(`「${STATUS_LABEL[action.to].label}」にしました`, {
            id: "news-status",
            description: a.title,
            action: { label: "元に戻す（z）", onClick: undo },
          });
        }
      }
      setDraft("");
      if (leaves) setSelectedId((visible[i + 1] ?? visible[i - 1])?.id ?? null);
      else if (action.advance && visible[i + 1]) setSelectedId(visible[i + 1].id);
    } catch (e) {
      setError(`保存できませんでした（${(e as Error).message}）`);
    } finally {
      setSettled((n) => n + 1);
    }
  }

  async function undoChange(a: NewsArticle, before: Snapshot, after: Snapshot) {
    if (busy.current) return;
    busy.current = true;
    lastUndo.current = null;
    toast.dismiss("news-status");
    try {
      const st = await restoreArticleAction(a.id, before, after);
      animateNext(true);
      setArticles(st.articles);
      setSelectedId(a.id);
      toast("元に戻しました", { id: "news-undone", description: a.title, duration: 2500 });
    } catch (e) {
      toast.error(`戻せませんでした（${(e as Error).message}）`, { id: "news-undone" });
    } finally {
      setSettled((n) => n + 1);
    }
  }

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const before = new Map(articles.map((a) => [a.id, a.status]));
      const st = await getNewsStateAction();
      setArticles(st.articles);
      toast(refreshMessage(st.articles, before), { id: "refresh", duration: 2500 });
    } catch (e) {
      toast.error(`読み込めませんでした（${(e as Error).message}）`, { id: "refresh" });
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape") {
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) t.blur();
        return;
      }
      if (isOwnedByControl(t)) return;
      if (e.key === "z" && !e.repeat && lastUndo.current) {
        e.preventDefault();
        lastUndo.current();
      } else if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        move(1);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        move(-1);
      } else if (!e.repeat && selected) {
        const action = actionsFor(selected.status).find((x) => x.key === e.key);
        if (action) {
          e.preventDefault();
          void runAction(selected, action);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <div className="mx-auto max-w-[1280px] px-5 pb-10">
      <PageHeader
        section="news"
        title="ニュース"
        lead={
          <span className="text-[0.8rem] text-ink3">
            {initialState.updatedAt ? `最終収集 ${fmtDate(initialState.updatedAt)}` : "まだ収集していません"} ・ 収集: <code>bun run news:collect</code>
          </span>
        }
        actions={
          <>
            <Button onClick={() => void refresh()} disabled={refreshing} aria-busy={refreshing}>
              <RotateCw aria-hidden className={refreshing ? "animate-spin" : undefined} />
              {refreshing ? "読み込み中" : "再読込"}
            </Button>
            <ExportMenu items={NEWS_EXPORTS} note="記事の抜粋は媒体の文なので入れません。見出し・媒体・URL・日付と、状態・メモを書き出します。" />
          </>
        }
      />

      <nav role="tablist" aria-label="状態" className="mt-4 flex gap-1 overflow-x-auto border-b border-border">
        {NEWS_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => {
              setTab(t.key);
              setShowDetail(false);
            }}
            className={`-mb-px min-h-11 shrink-0 cursor-pointer border-b-2 px-3.5 text-[0.9rem] font-semibold transition-colors ${
              tab === t.key ? "border-accent text-accent" : "border-transparent text-ink2 hover:text-accent"
            }`}
          >
            {t.label}
            <span className="ml-1.5 text-[0.78rem] font-normal tabular-nums opacity-80">{counts[t.key]}</span>
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap items-center gap-2 py-3">
        <SearchInput
          inputRef={searchRef}
          label="検索"
          shortcut="/"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="見出し・媒体・メモ・検索語で探す"
          className="w-full sm:w-auto sm:min-w-[220px] sm:flex-1"
        />
        <FilterSelect
          label="言語"
          prefix="言語"
          value={lang}
          onValueChange={(v) => setLang(v as "all" | "ja" | "en")}
          options={[
            { value: "all", label: "すべて" },
            { value: "ja", label: "日本語" },
            { value: "en", label: "英語" },
          ]}
        />
        <FilterSelect
          label="媒体"
          prefix="媒体"
          value={source}
          onValueChange={setSource}
          options={[{ value: "all", label: "すべて" }, ...sources.map(([name, n]) => ({ value: name, label: `${name}（${n}）` }))]}
        />
        <FilterSelect
          label="並び替え"
          prefix="並び"
          value={sort}
          onValueChange={(v) => setSort(v as SortKey)}
          options={[
            { value: "score", label: "関心に近い順" },
            { value: "date", label: "新しい順" },
          ]}
        />
        {filtered && (
          <Button
            variant="text"
            size="md"
            onClick={() => {
              setQuery("");
              setLang("all");
              setSource("all");
            }}
          >
            条件をクリア
          </Button>
        )}
      </div>

      {articles.length === 0 ? (
        <EmptyState title="まだ記事がありません" command="bun run news:collect">
          Google ニュースと媒体の RSS から、検索語（news.yaml）に合う記事を集めます。集めると、研究の関心に近い順にここへ並びます。
        </EmptyState>
      ) : (
      <div className="grid gap-5 lg:grid-cols-[minmax(300px,400px)_minmax(0,1fr)] lg:items-start">
        <section
          aria-label="記事一覧"
          className={`${showDetail ? "hidden lg:block" : ""} overflow-hidden rounded-card border border-border bg-surface shadow-card lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto`}
        >
          {visible.length === 0 ? (
            <p className="px-5 py-12 text-center text-[0.88rem] text-ink3">
              {articles.length === 0
                ? "まだ記事がありません。bun run news:collect を実行してください。"
                : filtered
                  ? "条件に合う記事がありません。"
                  : tab === "new"
                    ? inboxEmptyText(inbox, "ニュース")
                    : "該当する記事がありません。"}
            </p>
          ) : (
            <ul key={tab}>
              <AnimatePresence initial={false} custom={animateRows.current}>
              {visible.map((a) => {
                const isSelected = a.id === selectedId;
                const status = STATUS_LABEL[a.status];
                return (
                  <motion.li
                    key={a.id}
                    ref={(el) => {
                      if (el) rowRefs.current.set(a.id, el);
                      else rowRefs.current.delete(a.id);
                    }}
                    custom={animateRows.current}
                    variants={rowVariants}
                    initial="hidden"
                    animate="shown"
                    exit="gone"
                    className="overflow-hidden border-b border-border last:border-b-0"
                  >
                    <button
                      type="button"
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => open(a.id)}
                      className={`block w-full cursor-pointer px-4 py-3 text-left transition-colors ${
                        isSelected ? "bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]" : "hover:bg-surface2"
                      }`}
                    >
                      <span className="line-clamp-2 text-[0.9rem] leading-[1.45] font-semibold text-ink">{a.title}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.74rem] text-ink3">
                        {tab === "all" && <span className={`${BADGE} ${status.cls}`}>{status.label}</span>}
                        <span className={`${BADGE} bg-accent-soft text-accent`} title="研究の関心に近いほど高い点数">
                          {score(a)}点
                        </span>
                        <span className="max-w-[12em] truncate">{a.sourceName ?? a.sourceDomain ?? "媒体不明"}</span>
                        <span>{fmtDate(a.publishedAt)}</span>
                        {a.lang === "en" && <span>英語</span>}
                        {a.status === "new" && inboxLeft(inbox, "news", a.id) && <span>{inboxLeft(inbox, "news", a.id)}</span>}
                      </span>
                    </button>
                  </motion.li>
                );
              })}
              </AnimatePresence>
            </ul>
          )}
        </section>

        <section
          ref={detailRef}
          aria-label="記事の詳細"
          className={`${showDetail ? "" : "hidden lg:block"} lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto`}
        >
          <Button variant="text" size="lg" className="mb-2 px-0 font-semibold text-accent lg:hidden" onClick={() => setShowDetail(false)}>
            ← 一覧に戻る
          </Button>
          {selected ? (
            <motion.div key={selected.id} {...detailMotion}>
              <ArticleDetail
                a={selected}
                draft={draft}
                onDraft={setDraft}
                error={error}
                onAction={(action) => void runAction(selected, action)}
                snsDatasetId={snsDatasets[selected.id] ?? null}
              />
            </motion.div>
          ) : (
            <p className="rounded-card border border-dashed border-border px-5 py-12 text-center text-[0.88rem] text-ink3">
              {visible.length ? "一覧から記事を選んでください。" : "表示する記事がありません。"}
            </p>
          )}
        </section>
      </div>
      )}
    </div>
  );
}

function ArticleDetail({
  a,
  draft,
  onDraft,
  error,
  onAction,
  snsDatasetId,
}: {
  snsDatasetId: string | null;
  a: NewsArticle;
  draft: string;
  onDraft: (v: string) => void;
  error: string | null;
  onAction: (action: PaperAction) => void;
}) {
  const catLabel = useCategoryLabel();
  const status = STATUS_LABEL[a.status];
  const viaGoogleOnly = a.googleUrl !== null && a.url === a.googleUrl;

  return (
    <article className="rounded-card border border-border bg-surface p-5 shadow-card sm:p-6">
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        <span className={`${BADGE} ${status.cls}`}>{status.label}</span>
        <span className={`${BADGE} bg-bg text-ink2`}>{catLabel(a.category)}</span>
        <span className={`${BADGE} bg-bg text-ink2`}>{a.lang === "ja" ? "日本語" : "英語"}</span>
      </div>
      <h2 className="font-serif text-[1.3rem] leading-snug font-bold tracking-[-0.01em]">
        <a href={a.url} target="_blank" rel="noopener noreferrer" className="text-ink no-underline hover:text-accent hover:underline">
          {a.title}
        </a>
      </h2>
      <p className="mt-1.5 text-[0.84rem] text-ink2">
        {a.sourceName ?? a.sourceDomain ?? "媒体不明"} ・ {fmtDate(a.publishedAt)} ・ {a.feed === "google-news" ? "Google ニュース経由" : "媒体の RSS"}
      </p>
      {viaGoogleOnly && <p className="mt-1 text-[0.76rem] text-ink3">Google ニュースの中継リンクです（元記事の URL は取得できません）。</p>}
      {a.snippet && <p className="mt-3 text-[0.9rem] leading-[1.8] text-ink2">{a.snippet}</p>}

      <div className="mt-4 rounded-card bg-surface2 px-4 py-3">
        <p className="text-[0.76rem] font-bold text-ink3">
          なぜこの位置か（{a.priorityScore ?? 0}点）
        </p>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {(a.scoreReasons ?? []).length ? (
            (a.scoreReasons ?? []).map((r) => (
              <li key={r.label} className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-[0.76rem] text-ink2">
                {r.label}
                <span className="ml-1 font-semibold" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {r.points >= 0 ? `+${r.points}` : r.points}
                </span>
              </li>
            ))
          ) : (
            <li className="text-[0.76rem] text-ink3">加点の対象になる語がありません</li>
          )}
        </ul>
        {a.matchedQueries.length > 0 && <p className="mt-2 text-[0.74rem] text-ink3">拾った検索語: {a.matchedQueries.join("、")}</p>}
      </div>

      <div className="mt-5">
        <textarea
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          placeholder={a.status === "new" ? "気づいたこと・研究との関係（memo に保存）" : "メモを追記する"}
          rows={3}
          className="w-full resize-y rounded-card border border-border bg-surface px-3.5 py-2.5 text-[0.92rem] leading-[1.6] text-ink outline-none focus:border-accent"
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {actionsFor(a.status).map((action) => (
            <ActionButton key={action.label} a={action} onClick={() => onAction(action)} />
          ))}
          {a.status !== "new" && draft.trim() !== "" && <ActionButton a={MEMO_ONLY} onClick={() => onAction(MEMO_ONLY)} />}
        </div>
        {error && (
          <p role="alert" className="mt-2 text-[0.82rem] text-danger">
            {error}
          </p>
        )}
      </div>

      {a.memo && (
        <section className="mt-4">
          <h3 className="mb-1 text-[0.76rem] font-bold text-ink3">これまでのメモ</h3>
          <p className="text-[0.88rem] leading-[1.7] whitespace-pre-wrap text-ink2">{a.memo}</p>
        </section>
      )}

      <div className="mt-4 border-t border-dashed border-border pt-3 text-[0.82rem]">
        <a className="font-semibold text-accent" href={a.url} target="_blank" rel="noopener noreferrer">
          記事を開く ↗
        </a>
        {snsDatasetId ? (
          <a className="ml-4 font-semibold text-accent" href={`/sns/${encodeURIComponent(snsDatasetId)}`}>
            SNS の反応を見る
          </a>
        ) : null}
      </div>
    </article>
  );
}
