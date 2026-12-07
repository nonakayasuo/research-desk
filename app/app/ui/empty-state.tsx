"use client";

import { Check, Copy, Inbox, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "./button";
import { cn } from "./cn";

/**
 * まだ何も無いときの表示。何が無いか・どうすれば入るかを1か所で言い、入れるためのコマンドはコピーできるようにする。
 */
export function EmptyState({
  title,
  children,
  command,
  icon: Icon = Inbox,
  className,
}: {
  title: string;
  children?: ReactNode;
  /** ターミナルで打つコマンド（コピーのボタンを付ける） */
  command?: string;
  icon?: LucideIcon;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // クリップボードが使えない環境では、表示のコマンドを手で選んでもらう
    }
  }
  return (
    <div className={cn("flex flex-col items-center rounded-card border border-dashed border-border bg-surface px-6 py-12 text-center", className)}>
      <span className="grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
        <Icon className="size-6" aria-hidden />
      </span>
      <h2 className="mt-4 font-serif text-[1.15rem] font-bold">{title}</h2>
      {children && <div className="mt-1.5 max-w-[52ch] text-[0.88rem] leading-[1.75] text-ink2">{children}</div>}
      {command && (
        <div className="mt-5 inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-bg py-1 pr-1 pl-4">
          <code className="truncate font-mono text-[0.84rem] text-ink">{command}</code>
          <Button size="sm" onClick={() => void copy()} aria-label={`${command} をコピー`}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? "コピーしました" : "コピー"}
          </Button>
        </div>
      )}
    </div>
  );
}
