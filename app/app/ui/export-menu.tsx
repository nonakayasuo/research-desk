"use client";

import { Download } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "./button";

export type ExportItem = { href: string; label: string; hint?: string };

/** 書き出し（docs/gui-design.md §2.6）。項目はファイルを落とすリンク */
export function ExportMenu({ items, note }: { items: ExportItem[]; note?: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button>
          <Download aria-hidden />
          書き出す
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          aria-label="書き出す"
          className="z-50 w-80 max-w-[calc(100vw-2rem)] rounded-card border border-border bg-surface p-2 shadow-card-lg outline-none data-[state=open]:animate-[rd-pop_140ms_ease-out]"
        >
          <ul className="grid gap-0.5">
            {items.map((it) => (
              <li key={it.href}>
                <a href={it.href} download className="block rounded-card-sm px-3 py-2 text-ink no-underline hover:bg-bg focus-visible:bg-bg focus-visible:outline-none">
                  <span className="block text-[0.88rem] font-semibold">{it.label}</span>
                  {it.hint ? <span className="block text-[0.78rem] text-ink3">{it.hint}</span> : null}
                </a>
              </li>
            ))}
          </ul>
          {note ? <p className="border-t border-border px-3 pt-2 pb-1 text-[0.76rem] leading-[1.6] text-ink3">{note}</p> : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export const PAPER_EXPORTS: ExportItem[] = [
  { href: "/export/papers?format=ris", label: "採用・読了の論文（RIS）", hint: "Zotero・EndNote・Mendeley に取り込める" },
  { href: "/export/papers?format=bibtex", label: "採用・読了の論文（BibTeX）", hint: "LaTeX の文献リストに使える" },
  { href: "/export/papers?format=ris&scope=all", label: "却下以外のすべて（RIS）" },
];

export const NEWS_EXPORTS: ExportItem[] = [
  { href: "/export/news", label: "採用・読了の記事（CSV）", hint: "Excel・R・SPSS で開ける" },
  { href: "/export/news?scope=all", label: "却下以外のすべて（CSV）" },
];
