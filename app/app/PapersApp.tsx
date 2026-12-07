"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Popover } from "radix-ui";
import { MessageSquareText, RotateCw, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import type {
  CollectorSettings,
  PaperView,
  PapersState,
} from "@research-desk/papers/store/inbox";
import { getPapersStateAction, restorePaperAction, updatePaperAction } from "./actions";
import { PaperDetail, actionsFor, type PaperAction } from "./PaperDetail";
import { SettingsPanel, SheetModal, type Sheet } from "./PapersOverlays";
import { useCategoryLabel } from "./CategoryLabels";
import { BADGE, STATUS_LABEL, TABS, TIER_CLS, inTab, type Tab } from "./paper-view";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { isOwnedByControl } from "./ui/keys";
import { detailMotion, rowVariants } from "./ui/motion";
import { PageHeader } from "./ui/page-header";
import { refreshMessage } from "./ui/refresh";
import { SearchInput } from "./ui/search-input";
import { FilterSelect } from "./ui/select";

type TierFilter = "all" | "reviewed" | "notable";
type SortKey = "priority" | "year" | "citations";

/** トリアージは5件で1セット。区切りで「本日の取材終了」を出す */
const SET_SIZE = 5;

const SORTERS: Record<SortKey, (a: PaperView, b: PaperView) => number> = {
  priority: (a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0),
  year: (a, b) => (b.year ?? 0) - (a.year ?? 0),
  citations: (a, b) => (b.citedByCount ?? 0) - (a.citedByCount ?? 0),
};

type Snapshot = Pick<PaperView, "status" | "readAt" | "memo">;
const snap = (p: Snapshot): Snapshot => ({ status: p.status, readAt: p.readAt, memo: p.memo });

function emptyMessage(tab: Tab, filtered: boolean): string {
  if (filtered) return "条件に合う論文がありません。";
  if (tab === "new") return "未処理はゼロです。候補は毎週月曜に Discord に届き、👍 を付けたものが「採用」に入ります。";
  if (tab === "check") return "要確認はありません。上流メタデータの破損は見つかっていません。";
  return "該当する論文がありません。";
}

/**
 * 論文の受信箱。上の状態タブで切り替え、左に一覧・右に選んだ論文の詳細を出す。
 * 候補は Discord で捌き（👍 で「採用」に入る）、ここでは「採用」タブで読む。「未処理」は手で登録した論文だけが入る。
 */
export function PapersApp({
  initialState,
  initialTab,
  initialId,
}: {
  initialState: PapersState;
  initialTab: Tab;
  initialId: string | null;
}) {
  const catLabel = useCategoryLabel();
  const [papers, setPapers] = useState<PaperView[]>(initialState.papers);
  const [settings, setSettings] = useState<CollectorSettings>(initialState.settings);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState<TierFilter>("all");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<SortKey>("priority");
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  // スマホは一覧と詳細を切り替えて出す（デスクトップは常に両方）
  const [showDetail, setShowDetail] = useState(initialId !== null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [ackedAt, setAckedAt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [startNew] = useState(() => initialState.papers.filter((p) => inTab("new", p)).length);

  const searchRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  // 保存の通信中にキーを連打すると、同じ論文に判定とメモが二重に書き込まれるので弾く。
  // 保存後の描画が終わってから解除する
  const busy = useRef(false);
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    busy.current = false;
  }, [settled]);
  // 一覧の行を動かすのは、採用・却下・元に戻すで出入りしたときだけ（rowVariants）。
  // 出入りの動きが終わるまで立てておき、そのあとの絞り込み・検索では動かさない
  const animateRows = useRef(false);
  const animateNext = (on: boolean) => {
    animateRows.current = on;
    if (on) setTimeout(() => (animateRows.current = false), 400);
  };
  /** 直前の状態の変更を取り消す（トーストのボタンと z キー）。取り消せるのは最後の1回だけ */
  const lastUndo = useRef<(() => void) | null>(null);

  const counts = useMemo(() => {
    const c = {} as Record<Tab, number>;
    for (const t of TABS) c[t.key] = papers.filter((p) => inTab(t.key, p)).length;
    return c;
  }, [papers]);

  const inCurrentTab = useMemo(() => papers.filter((p) => inTab(tab, p)), [papers, tab]);

  // 分野はいまのタブに実際にある分だけ、多い順に出す（9割が2分野に偏っているため）
  const categories = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of inCurrentTab) n.set(p.category, (n.get(p.category) ?? 0) + 1);
    if (category !== "all" && !n.has(category)) n.set(category, 0);
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  }, [inCurrentTab, category]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inCurrentTab
      .filter((p) => {
        if (category !== "all" && p.category !== category) return false;
        if (tier === "reviewed" && p.venueVerdict.tier === "preprint") return false;
        if (tier === "notable" && p.venueVerdict.tier !== "notable") return false;
        if (!q) return true;
        return [p.title, p.authors, p.venue, p.memo, p.abstract, p.abstractJa]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q);
      })
      .sort(SORTERS[sort]);
  }, [inCurrentTab, category, tier, query, sort]);

  const selected = visible.find((p) => p.id === selectedId) ?? null;
  const filtered = query.trim() !== "" || tier !== "all" || category !== "all";
  const setDone = tab === "new" && session > 0 && session % SET_SIZE === 0 && ackedAt !== session;
  const dots = session === 0 ? 0 : ((session - 1) % SET_SIZE) + 1;

  // 選択中の論文が一覧から消えたら（タブや絞り込みの変更）、先頭を選び直す
  useEffect(() => {
    if (!visible.some((p) => p.id === selectedId)) setSelectedId(visible[0]?.id ?? null);
  }, [visible, selectedId]);

  // 論文が変わったら、書きかけのメモとエラーを捨て、詳細を先頭から見せる
  useEffect(() => {
    setDraft("");
    setError(null);
    detailRef.current?.scrollTo({ top: 0 });
    if (selectedId) rowRefs.current.get(selectedId)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  // 再読み込みしても同じタブ・同じ論文に戻れるよう URL に残す
  useEffect(() => {
    const params = new URLSearchParams();
    if (tab !== "new") params.set("tab", tab);
    if (selectedId) params.set("id", selectedId);
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [tab, selectedId]);

  function changeTab(t: Tab) {
    setTab(t);
    setShowDetail(false);
  }

  function open(id: string) {
    setSelectedId(id);
    setShowDetail(true);
    // スマホは詳細に切り替わるので、ページの先頭から読ませる
    if (window.matchMedia("(max-width: 1023px)").matches) window.scrollTo({ top: 0 });
  }

  function move(delta: number) {
    if (!visible.length) return;
    const i = visible.findIndex((p) => p.id === selectedId);
    setSelectedId(visible[Math.min(Math.max(i + delta, 0), visible.length - 1)].id);
  }

  async function runAction(p: PaperView, a: PaperAction) {
    if (busy.current) return;
    const memo = draft.trim();
    if (a.to === null && !a.advance && !memo) return;
    busy.current = true;

    const i = visible.findIndex((x) => x.id === p.id);
    const leaves = a.to !== null && !inTab(tab, { ...p, status: a.to });
    try {
      const counted = p.status === "new" && (a.to !== null || a.advance === true);
      if (a.to !== null || memo) {
        const before = snap(p);
        const updated = await updatePaperAction(p.id, { status: a.to ?? undefined, memo });
        animateNext(leaves);
        setPapers((prev) => prev.map((x) => (x.id === p.id ? { ...x, ...snap(updated) } : x)));
        if (a.to !== null) {
          const undo = () => void undoChange(p, before, snap(updated), counted);
          lastUndo.current = undo;
          toast(`「${STATUS_LABEL[a.to].label}」にしました`, {
            id: "paper-status",
            description: p.title,
            action: { label: "元に戻す（z）", onClick: undo },
          });
        }
      }
      setDraft("");
      if (counted) setSession((n) => n + 1);
      // 今のタブから外れたら次（末尾なら前）の論文へ。保留は次へ進むだけ
      if (leaves) setSelectedId((visible[i + 1] ?? visible[i - 1])?.id ?? null);
      else if (a.advance && visible[i + 1]) setSelectedId(visible[i + 1].id);
    } catch (e) {
      setError(`保存できませんでした（${(e as Error).message}）`);
    } finally {
      setSettled((n) => n + 1);
    }
  }

  async function undoChange(p: PaperView, before: Snapshot, after: Snapshot, counted: boolean) {
    if (busy.current) return;
    busy.current = true;
    lastUndo.current = null;
    toast.dismiss("paper-status");
    try {
      const restored = await restorePaperAction(p.id, before, after);
      animateNext(true);
      setPapers((prev) => prev.map((x) => (x.id === p.id ? { ...x, ...snap(restored) } : x)));
      if (counted) setSession((n) => Math.max(0, n - 1));
      setSelectedId(p.id);
      toast("元に戻しました", { id: "paper-undone", description: p.title, duration: 2500 });
    } catch (e) {
      toast.error(`戻せませんでした（${(e as Error).message}）`, { id: "paper-undone" });
    } finally {
      setSettled((n) => n + 1);
    }
  }

  /** 採用済み（queued）の論文と自分のメモを、壁打ち用に書き出す。 */
  function openHandoff() {
    const rows = papers.filter((p) => p.status === "queued").sort(SORTERS.priority);
    setSheet({
      title: "壁打ちに出す",
      lead: "採用した論文と、そこに書いたあなたのメモをまとめました。コピーして Claude Code に貼ってください。",
      text: rows.length
        ? [
            "これらの論文について壁打ちしたいです。私のメモに赤を入れてください。",
            "",
            ...rows.map((p) => {
              const memo = (p.memo || "").trim();
              return `## ${p.title}\n- ${p.id} / ${p.url}\n- 私のメモ: ${memo || "（未記入）"}`;
            }),
          ].join("\n\n")
        : "採用（queued）にした論文がまだありません。「未処理」タブで「採用」を押すとここに溜まります。",
    });
  }

  /** 画面を保ったまま取り直す（CLI で収集した後・Discord から取り込んだ後の反映用） */
  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const before = new Map(papers.map((p) => [p.id, p.status]));
      const st = await getPapersStateAction();
      setPapers(st.papers);
      setSettings(st.settings);
      toast(refreshMessage(st.papers, before), { id: "refresh", duration: 2500 });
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
      // 窓・選択肢の Esc は Radix が閉じる。ここでは入力欄から抜けるだけ
      if (e.key === "Escape") {
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) t.blur();
        return;
      }
      // 入力中の数字や j / k は文字として打たせる。開いている選択肢・窓の中のキーもその部品に任せる
      if (isOwnedByControl(t) || sheet) return;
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
      } else if (!e.repeat && !setDone && selected) {
        const a = actionsFor(selected.status).find((x) => x.key === e.key);
        if (a) {
          e.preventDefault();
          void runAction(selected, a);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <div className="mx-auto max-w-[1280px] px-5 pb-10">
      <PageHeader
        section="papers"
        title="論文"
        actions={
          <>
            <Button onClick={openHandoff}>
              <MessageSquareText aria-hidden />
              壁打ちに出す
            </Button>
            <Button onClick={() => void refresh()} disabled={refreshing} aria-busy={refreshing}>
              <RotateCw aria-hidden className={refreshing ? "animate-spin" : undefined} />
              {refreshing ? "読み込み中" : "再読込"}
            </Button>
            <Popover.Root open={panelOpen} onOpenChange={setPanelOpen}>
              <Popover.Trigger asChild>
                <Button variant={panelOpen ? "active" : "outline"}>
                  <SlidersHorizontal aria-hidden />
                  設定
                </Button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  sideOffset={8}
                  aria-label="収集設定"
                  className="z-50 w-80 max-w-[calc(100vw-2rem)] rounded-card border border-border bg-surface p-[18px] shadow-card-lg outline-none data-[state=open]:animate-[rd-pop_140ms_ease-out]"
                >
                  <SettingsPanel initial={settings} onSaved={setSettings} />
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </>
        }
      />

      <nav role="tablist" aria-label="状態" className="mt-4 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.filter((t) => t.key !== "check" || counts.check > 0 || tab === "check").map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => changeTab(t.key)}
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
          placeholder="タイトル・著者・要約・メモで検索"
          className="w-full sm:w-auto sm:min-w-[220px] sm:flex-1"
        />
        <FilterSelect
          label="査読で絞り込む"
          prefix="査読"
          value={tier}
          onValueChange={(v) => setTier(v as TierFilter)}
          options={[
            { value: "all", label: "すべて" },
            { value: "reviewed", label: "査読ありのみ" },
            { value: "notable", label: "上位誌のみ" },
          ]}
        />
        <FilterSelect
          label="分野で絞り込む"
          prefix="分野"
          value={category}
          onValueChange={setCategory}
          options={[
            { value: "all", label: "すべて" },
            ...categories.map(([key, n]) => ({ value: key, label: `${catLabel(key)}（${n}）` })),
          ]}
        />
        <FilterSelect
          label="並び替え"
          prefix="並び"
          value={sort}
          onValueChange={(v) => setSort(v as SortKey)}
          options={[
            { value: "priority", label: "優先度" },
            { value: "year", label: "発行年" },
            { value: "citations", label: "被引用数" },
          ]}
        />
        {filtered && (
          <Button
            variant="text"
            size="md"
            onClick={() => {
              setQuery("");
              setTier("all");
              setCategory("all");
            }}
          >
            条件をクリア
          </Button>
        )}
        {tab === "new" && (
          <span className="ml-auto text-[0.84rem] font-semibold whitespace-nowrap text-ink2">
            本日 {session}件
            <span aria-hidden="true" className="ml-2 tracking-[0.2em]">
              {Array.from({ length: SET_SIZE }, (_, n) => (
                <span key={n} className={n < dots ? "text-accent" : "text-ink3"}>
                  {n < dots ? "●" : "○"}
                </span>
              ))}
            </span>
          </span>
        )}
      </div>

      {papers.length === 0 ? (
        <EmptyState title="まだ論文がありません" command="bun run papers:collect">
          OpenAlex と arXiv から、研究テーマ（papers.yaml）に合う論文を集めます。候補は Discord に届き、👍 を付けたものが「採用」に入ります。
        </EmptyState>
      ) : (
      <div className="grid gap-5 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)] lg:items-start">
        <section
          aria-label="論文一覧"
          className={`${showDetail ? "hidden lg:block" : ""} overflow-hidden rounded-card border border-border bg-surface shadow-card lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto`}
        >
          {visible.length === 0 ? (
            <p className="px-5 py-12 text-center text-[0.88rem] text-ink3">{emptyMessage(tab, filtered)}</p>
          ) : (
            // タブを替えたら一覧ごと作り直す（行の出入りの動きを出さない）
            <ul key={tab}>
              <AnimatePresence initial={false} custom={animateRows.current}>
                {visible.map((p) => (
                  <PaperRow
                    key={p.id}
                    p={p}
                    selected={p.id === selectedId}
                    showStatus={tab === "all"}
                    animate={animateRows.current}
                    onOpen={() => open(p.id)}
                    rowRef={(el) => {
                      if (el) rowRefs.current.set(p.id, el);
                      else rowRefs.current.delete(p.id);
                    }}
                  />
                ))}
              </AnimatePresence>
            </ul>
          )}
        </section>

        <section
          ref={detailRef}
          aria-label="論文の詳細"
          className={`${showDetail ? "" : "hidden lg:block"} lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto`}
        >
          <Button variant="text" size="lg" className="mb-2 px-0 font-semibold text-accent lg:hidden" onClick={() => setShowDetail(false)}>
            ← 一覧に戻る
          </Button>
          {setDone ? (
            <SetDone start={startNew} remaining={counts.new} onAgain={() => setAckedAt(session)} />
          ) : selected ? (
            <motion.div key={selected.id} {...detailMotion}>
              <PaperDetail
                p={selected}
                draft={draft}
                onDraft={setDraft}
                error={error}
                onAction={(a) => void runAction(selected, a)}
              />
            </motion.div>
          ) : (
            <p className="rounded-card border border-dashed border-border px-5 py-12 text-center text-[0.88rem] text-ink3">
              {visible.length ? "一覧から論文を選んでください。" : emptyMessage(tab, filtered)}
            </p>
          )}
        </section>
      </div>

      )}

      <footer className="mt-8 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-border pt-4 text-[0.78rem] text-ink3">
        <span className="hidden sm:inline">キーボード: j / k で移動 · 1 / 2 / 3 で操作 · z で元に戻す · / で検索</span>
        <span>
          収集: <code>bun run papers:collect</code> ・ 候補を Discord へ: <code>bun run candidates</code>
        </span>
      </footer>

      <SheetModal sheet={sheet} onClose={() => setSheet(null)} />
    </div>
  );
}

function PaperRow({
  p,
  selected,
  showStatus,
  animate,
  onOpen,
  rowRef,
}: {
  p: PaperView;
  selected: boolean;
  showStatus: boolean;
  animate: boolean;
  onOpen: () => void;
  rowRef: (el: HTMLLIElement | null) => void;
}) {
  const status = STATUS_LABEL[p.status];
  return (
    <motion.li
      ref={rowRef}
      custom={animate}
      variants={rowVariants}
      initial="hidden"
      animate="shown"
      exit="gone"
      className="overflow-hidden border-b border-border last:border-b-0"
    >
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onOpen}
        className={`block w-full cursor-pointer px-4 py-3 text-left transition-colors ${
          selected ? "bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]" : "hover:bg-surface2"
        }`}
      >
        <span className="line-clamp-2 text-[0.9rem] leading-[1.45] font-semibold text-ink">{p.title}</span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.74rem] text-ink3">
          {showStatus && <span className={`${BADGE} ${status.cls}`}>{status.label}</span>}
          <span className={`${BADGE} border ${TIER_CLS[p.venueVerdict.tier]}`}>{p.venueVerdict.label}</span>
          {p.year != null && <span>{p.year}</span>}
          {p.venue && <span className="max-w-[14em] truncate">{p.venue}</span>}
          <span>優先度 {p.priorityScore ?? "—"}</span>
          {p.memo && <span className="font-semibold text-accent">メモあり</span>}
        </span>
      </button>
    </motion.li>
  );
}

function SetDone({ start, remaining, onAgain }: { start: number; remaining: number; onAgain: () => void }) {
  return (
    <div className="rounded-card border border-border bg-surface px-6 py-12 text-center shadow-card">
      <h2 className="mb-3 text-[1.5rem] font-bold">本日の取材終了</h2>
      <p className="text-ink2">
        未処理 <span className="text-[2rem] font-bold text-accent">{start}</span> →{" "}
        <span className="text-[2rem] font-bold text-accent">{remaining}</span> 件
      </p>
      <p className="mt-1.5 text-[0.84rem] text-ink2">この調子なら残り {Math.ceil(remaining / SET_SIZE)} セット。</p>
      <Button variant="primary" size="lg" className="mt-6 px-7" onClick={onAgain}>
        もう5件やる
      </Button>
    </div>
  );
}
