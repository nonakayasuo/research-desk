"use client";

import { Command } from "cmdk";
import {
  Folder,
  Database,
  FileText,
  Inbox,
  ListFilter,
  MessagesSquare,
  Monitor,
  Moon,
  Network,
  Newspaper,
  Search,
  Settings,
  Sprout,
  Sun,
  Tags,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import type { Modules } from "@research-desk/shared";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useCategoryLabel, useCategoryOrder } from "../CategoryLabels";
import { BADGE, STATUS_LABEL } from "../paper-view";
import { setThemeMode, THEME_LABEL, type ThemeMode } from "../ui/theme-toggle";
import { getCommandIndexAction, type CommandIndex } from "./actions";

const OPEN_EVENT = "rd-open-command";

/** 上のタブの「探す」ボタンから開く */
export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const PAGES: { href: string; label: string; icon: LucideIcon; keywords: string[]; module?: keyof Modules }[] = [
  { href: "/", label: "論文", icon: FileText, keywords: ["papers", "ronbun"] },
  { href: "/news", label: "ニュース", icon: Newspaper, keywords: ["news"], module: "news" },
  { href: "/network", label: "つながり（論文どうしの図）", icon: Network, keywords: ["network", "graph", "引用"] },
  { href: "/sns", label: "SNS のデータセット", icon: MessagesSquare, keywords: ["sns", "bluesky"], module: "sns" },
  { href: "/sns/label", label: "分類のラベル付け", icon: Tags, keywords: ["label", "codebook", "ラベル"], module: "sns" },
  { href: "/jobs", label: "仕事（収集・保守・予定）", icon: Timer, keywords: ["jobs", "schedule", "予定", "実行"] },
  { href: "/welcome", label: "はじめかた（見本のデータ・最初の手順）", icon: Sprout, keywords: ["welcome", "demo", "見本", "はじめ"] },
  { href: "/settings", label: "設定（鍵・研究テーマ・機能・データの置き場所）", icon: Settings, keywords: ["settings", "鍵", "api key", "テーマ", "設定"] },
];

const PAPER_TABS: { tab: string; label: string }[] = [
  { tab: "new", label: "未処理" },
  { tab: "queued", label: "採用" },
  { tab: "reviewed", label: "読了" },
  { tab: "rejected", label: "却下" },
];

const THEMES: { mode: ThemeMode; icon: LucideIcon }[] = [
  { mode: "system", icon: Monitor },
  { mode: "light", icon: Sun },
  { mode: "dark", icon: Moon },
];

/**
 * 絞り込み。打った語（空白で区切る）がすべて、見えている文字か別名（keywords）に含まれるものだけを残し、
 * 頭から一致するものを上に出す。cmdk 既定のあいまい一致は、長い英語の題や内部の ID に1文字でも当たって散らかるので使わない
 */
function filterItems(_value: string, search: string, keywords?: string[]): number {
  const hay = (keywords ?? []).join(" ").toLowerCase();
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.every((t) => hay.includes(t))) return 0;
  return hay.startsWith(terms[0]) ? 1 : 0.5;
}

/**
 * ⌘K（Windows・Linux は Ctrl+K）で開く、どの画面からでも使える移動と操作の窓。
 * 画面の移動・論文のタブ・分野で絞る・配色はいつでも出し、論文・記事・データセットの名前は何か打ったときだけ出す
 * （空のまま何百件も並べると、目当ての操作が埋もれるため）。
 */
export function CommandPalette({ modules }: { modules: Modules }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [index, setIndex] = useState<CommandIndex | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const catOrder = useCategoryOrder();
  const catLabel = useCategoryLabel();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  // 開くたびに読み直す（ほかの画面で採用・却下した結果や、CLI で集めた分を拾う）
  useEffect(() => {
    if (!open) return;
    setSearch("");
    let alive = true;
    getCommandIndexAction()
      .then((r) => {
        if (alive) setIndex(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);

  function run(f: () => void) {
    setOpen(false);
    f();
  }
  const go = (href: string) => run(() => router.push(href));

  /** 分野で絞る。論文の画面にいればそのタブのまま、ほかの画面からは「採用」（読む一覧）で開く */
  function filterCategory(cat: string) {
    const tab = pathname === "/" ? (new URLSearchParams(window.location.search).get("tab") ?? "") : "queued";
    go(`/?${tab ? `tab=${tab}&` : ""}cat=${encodeURIComponent(cat)}`);
  }

  const q = search.trim();

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay data-[state=open]:animate-[rd-fade_160ms_ease-out]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12vh] left-1/2 z-50 w-[min(640px,calc(100%-2rem))] -translate-x-1/2 overflow-hidden rounded-card border border-border bg-surface shadow-modal outline-none data-[state=open]:animate-[rd-pop_160ms_ease-out]"
        >
          <VisuallyHidden.Root>
            <Dialog.Title>移動と操作</Dialog.Title>
          </VisuallyHidden.Root>
          <Command
            label="移動と操作"
            loop
            filter={filterItems}
            className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[0.72rem] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:tracking-[0.06em] [&_[cmdk-group-heading]]:text-ink3"
          >
            <div className="flex items-center gap-2.5 border-b border-border px-4">
              <Search className="size-[18px] shrink-0 text-ink3" aria-hidden />
              <Command.Input
                value={search}
                onValueChange={setSearch}
                placeholder="論文・記事の題、画面、操作を探す"
                className="h-13 w-full bg-transparent text-[0.95rem] text-ink outline-none placeholder:text-ink3"
              />
              <kbd className="shrink-0 rounded border border-border px-1.5 font-sans text-[0.7rem] text-ink3">Esc</kbd>
            </div>
            <Command.List className="max-h-[min(440px,60vh)] overflow-y-auto overscroll-contain p-1.5">
              <Command.Empty className="px-3 py-8 text-center text-[0.86rem] text-ink3">見つかりません</Command.Empty>

              <Command.Group heading="画面">
                {PAGES.filter((p) => !p.module || modules[p.module]).map((p) => (
                  <Item key={p.href} value={`page ${p.label}`} keywords={[p.label, ...p.keywords]} icon={p.icon} onSelect={() => go(p.href)}>
                    {p.label}
                  </Item>
                ))}
              </Command.Group>

              <Command.Group heading="論文のタブ">
                {PAPER_TABS.map((t) => (
                  <Item key={t.tab} value={`tab ${t.label}`} keywords={[`論文の「${t.label}」を開く`, t.tab]} icon={Inbox} onSelect={() => go(t.tab === "new" ? "/" : `/?tab=${t.tab}`)}>
                    論文の「{t.label}」を開く
                  </Item>
                ))}
              </Command.Group>

              {catOrder.length > 0 && (
                <Command.Group heading="分野で絞る">
                  {catOrder.map((c) => (
                    <Item key={c} value={`cat ${catLabel(c)}`} keywords={[`分野「${catLabel(c)}」で絞る`, c]} icon={ListFilter} onSelect={() => filterCategory(c)}>
                      分野「{catLabel(c)}」で絞る
                    </Item>
                  ))}
                </Command.Group>
              )}

              <Command.Group heading="配色">
                {THEMES.map((t) => (
                  <Item key={t.mode} value={`theme ${THEME_LABEL[t.mode]}`} keywords={[`${THEME_LABEL[t.mode]}にする`, "配色", "テーマ", t.mode]} icon={t.icon} onSelect={() => run(() => setThemeMode(t.mode))}>
                    {THEME_LABEL[t.mode]}にする
                  </Item>
                ))}
              </Command.Group>

              {q && !index && <Command.Loading className="px-3 py-3 text-[0.84rem] text-ink3">論文と記事を読み込んでいます…</Command.Loading>}

              {q && index && index.papers.length > 0 && (
                <Command.Group heading="論文">
                  {index.papers.map((p) => (
                    <Item
                      key={p.id}
                      value={`paper ${p.id}`}
                      keywords={[p.title, String(p.year ?? "")]}
                      icon={FileText}
                      onSelect={() => go(`/?${p.tab === "new" ? "" : `tab=${p.tab}&`}id=${encodeURIComponent(p.id)}`)}
                      hint={<StatusBadge status={p.status} />}
                    >
                      {p.title}
                    </Item>
                  ))}
                </Command.Group>
              )}

              {q && index && index.news.length > 0 && (
                <Command.Group heading="ニュース">
                  {index.news.map((a) => (
                    <Item
                      key={a.id}
                      value={`news ${a.id}`}
                      keywords={[a.title, a.source]}
                      icon={Newspaper}
                      onSelect={() => go(`/news?${a.status === "new" ? "" : `tab=${a.status}&`}id=${encodeURIComponent(a.id)}`)}
                      hint={<StatusBadge status={a.status} />}
                    >
                      {a.title}
                    </Item>
                  ))}
                </Command.Group>
              )}

              {q && index && index.collections.length > 0 && (
                <Command.Group heading="コレクション">
                  {index.collections.map((c) => (
                    <Item key={c.id} value={`collection ${c.id}`} keywords={[c.name, "コレクション"]} icon={Folder} onSelect={() => go(`/?tab=all&col=${encodeURIComponent(c.id)}`)}>
                      {c.name}
                    </Item>
                  ))}
                </Command.Group>
              )}

              {q && index && index.datasets.length > 0 && (
                <Command.Group heading="SNS のデータセット">
                  {index.datasets.map((d) => (
                    <Item key={d.id} value={`dataset ${d.id}`} keywords={[d.label]} icon={Database} onSelect={() => go(`/sns/${encodeURIComponent(d.id)}`)}>
                      {d.label}
                    </Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-[0.74rem] text-ink3">
              <span>↑ ↓ で選ぶ</span>
              <span>Enter で開く</span>
              <span>Esc で閉じる</span>
            </div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Item({
  value,
  keywords,
  icon: Icon,
  onSelect,
  hint,
  children,
}: {
  value: string;
  keywords: string[];
  icon: LucideIcon;
  onSelect: () => void;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Command.Item
      value={value}
      keywords={keywords}
      onSelect={onSelect}
      className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-card-sm px-2.5 py-2 text-[0.88rem] text-ink select-none data-[selected=true]:bg-accent-soft data-[selected=true]:text-accent"
    >
      <Icon className="size-4 shrink-0 text-ink3" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint}
    </Command.Item>
  );
}

function StatusBadge({ status }: { status: string }) {
  const s = STATUS_LABEL[status as keyof typeof STATUS_LABEL];
  return s ? <span className={`${BADGE} shrink-0 ${s.cls}`}>{s.label}</span> : null;
}
