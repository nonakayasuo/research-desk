"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { openCommandPalette } from "./CommandPalette";

/** 上のタブの「探す」。押しても ⌘K（Ctrl+K）でも同じ窓が開く */
export function CommandButton() {
  // キーの表示は描画のあとで決める（サーバの描画とずれないように）
  const [mac, setMac] = useState<boolean | null>(null);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.userAgent)), []);
  return (
    <button
      type="button"
      onClick={openCommandPalette}
      aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
      className="inline-flex min-h-9 cursor-pointer items-center gap-2 self-center rounded-full border border-border bg-surface pr-2 pl-3 text-[0.8rem] font-semibold text-ink2 transition-colors outline-none hover:border-accent hover:text-accent focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      <Search className="size-4" aria-hidden />
      <span className="hidden sm:inline">探す</span>
      {mac !== null && (
        <kbd className="hidden rounded border border-border px-1.5 font-sans text-[0.7rem] font-normal text-ink3 sm:inline">{mac ? "⌘K" : "Ctrl K"}</kbd>
      )}
    </button>
  );
}
