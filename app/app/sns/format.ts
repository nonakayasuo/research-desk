// SNS の画面で使う表記（クライアントでもサーバーでも使う。graphology を読み込まないよう、型だけを import する）

import type { MetricUnit } from "@research-desk/sns/analysis/metrics";
import type { DatasetKind, Platform, TruncateReason, Window } from "@research-desk/sns/types";

export const KIND_LABEL: Record<DatasetKind, string> = { keyword: "キーワード", article: "ニュース記事", account: "アカウント" };
export const PLATFORM_LABEL: Record<Platform, string> = { bluesky: "Bluesky", x: "X", youtube: "YouTube" };
export const RELATION_LABEL = { all: "反応すべて", repost: "リポスト", quote: "引用", reply: "返信" } as const;
export const TRUNCATE_LABEL: Record<TruncateReason, string> = { limit: "件数の上限", page_limit: "次のページを取れない" };

const dateFmt = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const fmtDate = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : "—");
export const fmtDateTime = (iso: string | null) => (iso ? dateTimeFmt.format(new Date(iso)) : "—");
export const fmtWindow = (w: Window) => `${fmtDate(w.since)} 〜 ${fmtDate(w.until)}`;

export function fmtMetric(v: number | null | undefined, unit: MetricUnit): string {
  if (v === null || v === undefined) return "—";
  if (unit === "count") return v.toLocaleString("ja-JP");
  if (unit === "hours") return `${v.toFixed(1)} 時間`;
  if (unit === "ratio") return v.toFixed(3);
  return v.toFixed(2);
}

/** 日別の件数の「MM/DD」（日本時間の日付文字列 YYYY-MM-DD から） */
export const shortDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** 分類の色（コミュニティの大きい順に固定で割り当て、8 つ目以降は灰色） */
export const hue = (rank: number) => (rank >= 0 && rank < 7 ? `var(--c${rank})` : "var(--cx)");
