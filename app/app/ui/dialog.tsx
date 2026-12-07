"use client";

import { Dialog as D } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * 画面の上に出す窓（Radix Dialog）。開いている間はフォーカスを中に閉じ込め、Esc・外側のクリックで閉じる。
 * 閉じたら、開いたボタンにフォーカスを戻す。
 */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgba(26,24,20,0.42)] data-[state=open]:animate-[rd-fade_160ms_ease-out]" />
        <D.Content
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[88vh] w-[min(760px,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-card bg-surface p-5 shadow-[0_16px_48px_rgba(26,24,20,0.24)] outline-none data-[state=open]:animate-[rd-pop_180ms_ease-out] sm:p-[22px]",
            className,
          )}
          // 説明文が無い窓で Radix の警告を出さない
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <D.Title className="text-[1.05rem] font-bold">{title}</D.Title>
          {description && <D.Description className="mt-1 text-[0.84rem] text-ink2">{description}</D.Description>}
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
