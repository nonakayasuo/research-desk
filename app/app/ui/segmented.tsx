"use client";

import { ToggleGroup } from "radix-ui";
import { cn } from "./cn";

/** 表示の切り替え（Radix ToggleGroup の単一選択）。どれか1つは必ず選ばれている */
export function Segmented<T extends string>({
  label,
  value,
  onValueChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onValueChange: (v: T) => void;
  options: { value: T; label: string }[];
  className?: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      // 選択中を押し直すと空になるので、空は無視する
      onValueChange={(v) => {
        if (v) onValueChange(v as T);
      }}
      className={cn("inline-flex rounded-full border border-border bg-surface p-0.5", className)}
    >
      {options.map((o) => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          className="min-h-9 cursor-pointer rounded-full px-3.5 text-[0.84rem] font-semibold text-ink2 outline-none transition-colors hover:text-accent focus-visible:ring-2 focus-visible:ring-accent/40 data-[state=on]:bg-accent data-[state=on]:text-on-accent"
        >
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
