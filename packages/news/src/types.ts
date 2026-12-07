export type NewsLang = "ja" | "en";

export type NewsStatus = "new" | "queued" | "reviewed" | "rejected";

export type NewsArticle = {
  id: string;
  title: string;
  /** 元記事の URL。Google ニュース経由で元 URL が取れないときは Google の中継 URL */
  url: string;
  /** Google ニュース経由のときの中継 URL。専門媒体 RSS 由来なら null */
  googleUrl: string | null;
  sourceName: string | null;
  /** 媒体のドメイン（例: www.nhk.or.jp）。SNS の拡散追跡で使う */
  sourceDomain: string | null;
  /** 取得経路。"google-news" または "outlet:<slug>" */
  feed: string;
  lang: NewsLang;
  category: string;
  /** どの検索語・キーワードで拾ったか（重複排除で統合するとき和集合をとる） */
  matchedQueries: string[];
  publishedAt: string | null;
  collectedAt: string;
  snippet: string;
  status: NewsStatus;
  readAt: string | null;
  memo: string | null;
  /** 並び順の点数（rank.ts）。研究の関心に近いほど高い */
  priorityScore?: number;
  /** 点数の内訳。画面に「なぜ上にあるか」として出す */
  scoreReasons?: ScoreReason[];
};

export type ScoreReason = { label: string; points: number };

export type ArticlesFile = { updatedAt: string; articles: NewsArticle[] };

// ---- ここから config.yaml の形 ----

export type QueryGroupConfig = {
  /** カテゴリ。記事の category に入る */
  category: string;
  ja: string[];
  en: string[];
};

export type OutletConfig = {
  slug: string;
  name: string;
  lang: NewsLang;
  category: string;
  /** true のとき outlet_keywords[lang] に当たる記事だけ残す（総合媒体は無関係な記事が大半のため） */
  keyword_filter: boolean;
  feed: string;
};

export type NewsConfig = {
  limits: {
    /** これより古い記事は取り込まない（日付不明は残す） */
    since_days: number;
    /** Google ニュースの1検索あたりの上限 */
    per_query: number;
    /** 専門媒体 RSS の1フィードあたりの上限 */
    per_outlet: number;
    snippet_max: number;
  };
  /** Google ニュースの RSS 検索。false で使わない（媒体の RSS だけで集める） */
  google_news?: { enabled?: boolean };
  queries: Record<string, QueryGroupConfig>;
  outlets: OutletConfig[];
  outlet_keywords: Record<NewsLang, string[]>;
  ranking?: RankingConfig;
};

export type RankingConfig = {
  /** 見出しとスニペットに語が1つでも含まれれば、そのテーマの重みを1回だけ足す */
  themes: { label: string; weight: number; terms: string[] }[];
  /** テーマの組み合わせへの加点。all のテーマすべてと、any のテーマのどれかに当たったときに足す（値はテーマの label） */
  combos?: { label: string; weight: number; all: string[]; any: string[] }[];
  sources: {
    boost: { weight: number; names: string[] };
    penalty: { weight: number; names: string[] };
  };
  recency: { within_3_days: number; within_7_days: number };
  /** 採用した記事の見出しによく出る語を学習して加点する */
  learn_from_adopted: { per_term: number; max: number; min_articles: number };
};
