import { parseFeed, type ParsedFeedItem } from "../rss.js";

const USER_AGENT = "Mozilla/5.0 (research news-collector)";

const LOCALE_PARAM: Record<"ja" | "en", string> = {
  ja: "&hl=ja&gl=JP&ceid=JP:ja",
  en: "&hl=en-US&gl=US&ceid=US:en",
};

/**
 * Google ニュースの RSS 検索。sinceDays 日以内の記事を max 件まで返す。
 * 各 item の url は Google の中継 URL。元の媒体は <source> 要素に入る。
 */
export async function fetchGoogleNews(
  query: string,
  lang: "ja" | "en",
  opts: { sinceDays: number; max: number },
): Promise<ParsedFeedItem[]> {
  const url =
    `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${opts.sinceDays}d`)}` +
    LOCALE_PARAM[lang];
  // 応答が返らないと収集全体が止まるので、20秒で打ち切る
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Google News error ${res.status}: ${query}`);
  const xml = await res.text();
  return parseFeed(xml, opts.max, { isGoogleNews: true }).items;
}
