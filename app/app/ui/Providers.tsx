"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { Toaster } from "sonner";

/** 動き（Motion）と通知（sonner）の共通設定。OS で「視差効果を減らす」にしている人には動きを止める */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      {children}
      <Toaster
        position="bottom-center"
        duration={6000}
        toastOptions={{
          // 地が濃いので、説明（論文の題）は淡い罫線の色にして1行で切る
          classNames: { description: "text-border! line-clamp-1" },
          style: {
            background: "var(--ink)",
            color: "var(--surface)",
            border: "none",
            borderRadius: "var(--radius)",
            fontFamily: "var(--font-family-sans)",
          },
          actionButtonStyle: {
            background: "var(--surface)",
            color: "var(--ink)",
            fontWeight: 700,
            borderRadius: "999px",
          },
        }}
      />
    </MotionConfig>
  );
}
