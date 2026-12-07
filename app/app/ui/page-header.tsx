import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * 4つの画面（論文・ニュース・つながり・SNS）で共通の見出し。
 * 小見出し（research / ○○）→ 明朝の題 → 説明、の順にそろえ、右に操作（actions）か数字（aside）を置く。
 */
export function PageHeader({
  section,
  title,
  lead,
  actions,
  aside,
  className,
  children,
}: {
  /** 小見出しの右半分（papers・news など） */
  section: string;
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  aside?: ReactNode;
  className?: string;
  /** 見出しの下に重ねて出すもの（設定の窓など） */
  children?: ReactNode;
}) {
  return (
    <header className={cn("relative flex flex-wrap items-end gap-x-8 gap-y-4 pt-6", className)}>
      <div className="mr-auto min-w-0 max-w-[68ch]">
        <p className="text-[0.72rem] font-bold tracking-[0.12em] text-accent uppercase">research / {section}</p>
        <h1 className="mt-0.5 font-serif text-[1.75rem] leading-tight font-bold tracking-[-0.01em] [word-break:auto-phrase]">{title}</h1>
        {lead && <div className="mt-1.5 text-[0.88rem] leading-[1.75] text-ink2">{lead}</div>}
      </div>
      {aside}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      {children}
    </header>
  );
}
