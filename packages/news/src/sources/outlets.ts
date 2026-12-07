import { parseFeed, type ParsedFeedItem } from "../rss.js";

const USER_AGENT = "Mozilla/5.0 (research news-collector)";

/** 専門媒体の RSS/Atom フィードを取得して正規化した項目で返す */
export async function fetchOutletFeed(feedUrl: string, max: number): Promise<ParsedFeedItem[]> {
  // 応答の遅いフィードで収集全体が止まらないよう、20秒で打ち切る
  const res = await fetch(feedUrl, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`feed error ${res.status}: ${feedUrl}`);
  const xml = await res.text();
  return parseFeed(xml, max).items;
}
