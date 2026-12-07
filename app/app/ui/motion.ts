import type { Variants } from "motion/react";

/**
 * 一覧の行の出入り。custom に true を渡したとき（採用・却下・元に戻す）だけ、高さを畳んで動かす。
 * 絞り込みや検索で何十行も入れ替わるときは動かさない（ちらついて読めないため）。
 */
export const rowVariants: Variants = {
  hidden: (animate: boolean) => (animate ? { opacity: 0, height: 0 } : { opacity: 1, height: "auto" }),
  shown: { opacity: 1, height: "auto", transition: { duration: 0.2, ease: "easeOut" } },
  gone: (animate: boolean) =>
    animate ? { opacity: 0, height: 0, transition: { duration: 0.22, ease: "easeIn" } } : { opacity: 0, transition: { duration: 0 } },
};

/** 詳細を開き替えたときの小さなフェード */
export const detailMotion = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.18, ease: "easeOut" },
} as const;
