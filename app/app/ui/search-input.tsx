import { Search } from "lucide-react";
import type { ComponentProps, Ref } from "react";
import { cn } from "./cn";

/** 虫眼鏡つきの検索欄。shortcut を渡すと右端にキーを出す（「/」で検索へ、など） */
export function SearchInput({
  label,
  shortcut,
  className,
  inputRef,
  ...props
}: ComponentProps<"input"> & { label: string; shortcut?: string; inputRef?: Ref<HTMLInputElement> }) {
  return (
    <label className={cn("relative block", className)}>
      <span className="sr-only">{label}</span>
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink3" />
      <input
        ref={inputRef}
        type="search"
        autoComplete="off"
        className="min-h-10 w-full rounded-full border border-border bg-surface py-2 pr-10 pl-10 text-[0.9rem] outline-none transition-colors focus:border-accent"
        {...props}
      />
      {shortcut && (
        <kbd className="pointer-events-none absolute top-1/2 right-3.5 hidden -translate-y-1/2 rounded border border-border px-1.5 font-sans text-[0.7rem] text-ink3 sm:block">
          {shortcut}
        </kbd>
      )}
    </label>
  );
}
