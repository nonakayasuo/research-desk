/** ニュース画面のタブ。サーバ（page.tsx）とクライアントの両方から読むので "use client" を付けない */
import type { NewsStatus } from "@research-desk/news/types";

export type NewsTab = NewsStatus | "all";

export const NEWS_TABS: { key: NewsTab; label: string }[] = [
  { key: "new", label: "未処理" },
  { key: "queued", label: "採用" },
  { key: "reviewed", label: "読了" },
  { key: "rejected", label: "却下" },
  { key: "all", label: "すべて" },
];

export function parseNewsTab(v: string | undefined): NewsTab {
  return NEWS_TABS.some((t) => t.key === v) ? (v as NewsTab) : "new";
}
