"use client";

import { Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CommandButton } from "./command/CommandButton";
import { ThemeToggle } from "./ui/theme-toggle";

// 論文とニュースの受信箱、採用した論文どうしのつながりの図、SNS の投稿の分析、収集や保守を動かす仕事
const TABS = [
  { href: "/", label: "論文", match: (p: string) => p === "/" || p.startsWith("/card") },
  { href: "/news", label: "ニュース", match: (p: string) => p.startsWith("/news") },
  { href: "/network", label: "つながり", match: (p: string) => p.startsWith("/network") },
  { href: "/sns", label: "SNS", match: (p: string) => p.startsWith("/sns") },
  { href: "/jobs", label: "仕事", match: (p: string) => p.startsWith("/jobs") },
];

export function ResearchTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="研究" className="border-b border-border bg-surface">
      <div className="mx-auto flex max-w-[1280px] gap-1 px-5">
        {TABS.map((t) => {
          const active = t.match(pathname);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`-mb-px inline-flex min-h-11 items-center border-b-2 px-3.5 text-[0.88rem] font-semibold no-underline transition-colors ${
                active ? "border-accent text-accent" : "border-transparent text-ink2 hover:text-accent"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
        <span className="ml-auto flex items-center gap-1.5 self-center">
          <CommandButton />
          <Link
            href="/settings"
            aria-label="設定"
            title="設定"
            aria-current={pathname.startsWith("/settings") ? "page" : undefined}
            className={`grid size-9 place-items-center rounded-full border no-underline transition-colors hover:border-accent hover:text-accent ${
              pathname.startsWith("/settings") ? "border-accent text-accent" : "border-border text-ink2"
            }`}
          >
            <Settings className="size-4" aria-hidden />
          </Link>
          <ThemeToggle />
        </span>
      </div>
    </nav>
  );
}
