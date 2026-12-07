"use client";

import { Select as S } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

export type SelectOption = { value: string; label: ReactNode };

/**
 * 絞り込み・並び替えの選択（Radix Select）。ブラウザ標準の <select> と違い、どの OS でも同じ見た目になる。
 * prefix はボタンにだけ出す見出し（「分野: 」など）。一覧には選択肢の名前だけを出す。
 */
export function FilterSelect({
  label,
  prefix,
  value,
  onValueChange,
  options,
  className,
}: {
  label: string;
  prefix?: string;
  value: string;
  onValueChange: (v: string) => void;
  options: SelectOption[];
  className?: string;
}) {
  return (
    <S.Root value={value} onValueChange={onValueChange}>
      <S.Trigger
        aria-label={label}
        className={cn(
          "inline-flex min-h-10 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border bg-surface pr-2.5 pl-3.5 text-[0.82rem] font-semibold text-ink2 outline-none transition-colors hover:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 data-[state=open]:border-accent",
          className,
        )}
      >
        {prefix && <span className="font-normal text-ink3">{prefix}</span>}
        <span className="truncate">
          <S.Value />
        </span>
        <S.Icon className="text-ink3">
          <ChevronDown className="size-4" aria-hidden />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content
          position="popper"
          sideOffset={6}
          className="z-50 max-h-[min(var(--radix-select-content-available-height),360px)] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-card border border-border bg-surface shadow-card-lg data-[state=open]:animate-[rd-pop_140ms_ease-out]"
        >
          <S.Viewport className="p-1">
            {options.map((o) => (
              <S.Item
                key={o.value}
                value={o.value}
                className="relative flex min-h-9 cursor-pointer items-center rounded-card-sm py-1.5 pr-3 pl-8 text-[0.86rem] text-ink outline-none select-none data-[highlighted]:bg-accent-soft data-[highlighted]:text-accent data-[state=checked]:font-semibold"
              >
                <S.ItemIndicator className="absolute left-2.5 inline-flex">
                  <Check className="size-4 text-accent" aria-hidden />
                </S.ItemIndicator>
                <S.ItemText>{o.label}</S.ItemText>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
