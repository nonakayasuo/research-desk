import type { SnsPost, Window } from "../types.js";
import type { ObservationSummary } from "./observation.js";
import { SHORTENERS, domainOf, excludeSet, hashtagsOf, termsOf, topCounts, type TermCount } from "./text.js";

/**
 * 日本時間の 1 日の件数。count が null の日は観測していない（取れた期間の外）。0 は「観測して該当なし」。
 * partial は、その日の一部だけを観測した日（期間の端）
 */
export type DailyCount = { date: string; count: number | null; partial: boolean };

export type TopPost = { id: string; url: string; authorHandle: string; text: string; createdAt: string; score: number; metrics: SnsPost["metrics"] };

export type TrendsResult = {
  /** 検索で当たった投稿の数（展開で拾った投稿は含めない） */
  searchPosts: number;
  daily: DailyCount[];
  /** 取れた期間の外の日時の投稿（日別件数には入れない） */
  outsideWindows: number;
  topTerms: TermCount[];
  topHashtags: TermCount[];
  topDomains: TermCount[];
  /** 内部用。本文・ハンドルを含むので外には出さない */
  topPosts: TopPost[];
};

const JST_DATE = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" });
const DAY = 24 * 60 * 60 * 1000;
const JST_OFFSET = 9 * 60 * 60 * 1000;
/** 日別件数を出す最長の日数（長すぎる期間で表が膨らまないように） */
const MAX_DAYS = 800;

export function jstDate(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : JST_DATE.format(d);
}

/** 日本時間のその日の 0 時（UTC のミリ秒） */
const jstDayStart = (date: string) => new Date(`${date}T00:00:00Z`).getTime() - JST_OFFSET;

/** 反応の大きさ。いいねは軽い反応なので重みを下げる */
export function engagementScore(p: Pick<SnsPost, "metrics">): number {
  const m = p.metrics;
  return m.reposts + m.quotes + m.replies + m.likes * 0.2;
}

/** 検索で当たった投稿か。v1 から移して由来が分からない投稿は、移植元と同じく検索分とみなす */
export const isSearchHit = (p: Pick<SnsPost, "origins">) => p.origins.includes("search") || p.origins.length === 0;

export function dailyCounts(posts: SnsPost[], windows: Window[]): { daily: DailyCount[]; outside: number } {
  const counts = new Map<string, number>();
  for (const p of posts) {
    const d = jstDate(p.createdAt);
    if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const ranges = windows.map((w) => ({ since: new Date(w.since).getTime(), until: new Date(w.until).getTime() }));
  const dates = [...counts.keys(), ...windows.flatMap((w) => [jstDate(w.since)!, jstDate(new Date(new Date(w.until).getTime() - 1).toISOString())!])].sort();
  if (!dates.length) return { daily: [], outside: 0 };
  let first = jstDayStart(dates[0]);
  const last = jstDayStart(dates[dates.length - 1]);
  if ((last - first) / DAY > MAX_DAYS) first = last - MAX_DAYS * DAY;
  const daily: DailyCount[] = [];
  let outside = 0;
  for (let t = first; t <= last; t += DAY) {
    const date = JST_DATE.format(new Date(t));
    // その日のうち観測した長さ
    let covered = 0;
    for (const r of ranges) covered += Math.max(0, Math.min(r.until, t + DAY) - Math.max(r.since, t));
    if (covered === 0) {
      outside += counts.get(date) ?? 0;
      daily.push({ date, count: null, partial: false });
    } else daily.push({ date, count: counts.get(date) ?? 0, partial: covered < DAY });
  }
  return { daily, outside };
}

export function analyzeTrends(posts: SnsPost[], obs: ObservationSummary, queries: string[]): TrendsResult {
  const hits = posts.filter(isSearchHit);
  const { daily, outside } = dailyCounts(hits, obs.windows);
  const exclude = excludeSet(queries);
  return {
    searchPosts: hits.length,
    daily,
    outsideWindows: outside,
    topTerms: topCounts(hits.map((p) => termsOf(p.text, exclude)), 30),
    topHashtags: topCounts(hits.map((p) => hashtagsOf(p.text)), 20),
    topDomains: topCounts(
      hits.map((p) => [...new Set(p.links.map(domainOf).filter((d): d is string => Boolean(d) && !SHORTENERS.has(d!)))]),
      20,
    ),
    topPosts: [...hits]
      .sort((a, b) => engagementScore(b) - engagementScore(a) || a.id.localeCompare(b.id))
      .slice(0, 10)
      .map((p) => ({
        id: p.id,
        url: p.url,
        authorHandle: p.authorHandle,
        text: p.text.slice(0, 280),
        createdAt: p.createdAt,
        score: Math.round(engagementScore(p) * 10) / 10,
        metrics: p.metrics,
      })),
  };
}

