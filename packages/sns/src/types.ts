// SNS の投稿・反応・データセットの形（形式 v2）。設計は docs/sns-design.md の §3。

export type Platform = "bluesky" | "x" | "youtube";

export const PLATFORMS: Platform[] = ["bluesky", "x", "youtube"];

export const PLATFORM_LABEL: Record<Platform, string> = { bluesky: "Bluesky", x: "X", youtube: "YouTube" };

/** 投稿が別の投稿に対して行ったこと。ネットワーク分析の辺になる */
export type PostRef = {
  type: "repost" | "quote" | "reply";
  targetId: string;
  /** 相手の投稿者。取れないときは null */
  targetAuthorId: string | null;
};

/** アダプタが返す投稿（保存する前の形）。3 つのサービスをこの形に揃える */
export type FetchedPost = {
  platform: Platform;
  /** "post"（Bluesky・X の投稿）/ "video"（YouTube の動画）/ "comment"（YouTube のコメント） */
  kind: "post" | "video" | "comment";
  /** サービス固有の ID（Bluesky は at:// URI） */
  id: string;
  url: string;
  authorId: string;
  authorHandle: string;
  authorName: string | null;
  text: string;
  createdAt: string;
  lang: string | null;
  metrics: { reposts: number; likes: number; replies: number; quotes: number; views: number | null };
  refs: PostRef[];
  links: string[];
};

/** 投稿を作らない反応（リポストした人など）。個別に ID で確かめられないので、展開で見えたときだけ期限を延ばす */
export type FetchedEngagement = {
  platform: Platform;
  type: "repost" | "like";
  actorId: string;
  actorHandle: string;
  targetId: string;
  targetAuthorId: string | null;
  createdAt: string | null;
};

export type ObservationMethod = "search" | "expand" | "lookup";
export type Observation = { runId: string; method: ObservationMethod; at: string };

/**
 * 保持の期限（§5）。期限はそのレコード自体を取り直せたときだけ延ばす。
 * lastFetchedAt が null のレコードは「隔離」（v1 から移したもの）で、分析にも外部送信にも使わない
 */
export type Lifecycle = { firstFetchedAt: string | null; lastFetchedAt: string | null; expiresAt: string | null };

export type SnsPost = FetchedPost &
  Lifecycle & {
    /** 検索と展開の両方で拾えば両方。推移は search を含む投稿だけで数える。v1 から移して分からないときは空 */
    origins: ("search" | "expand")[];
    observations: Observation[];
    /** 本文のハッシュ。分類が古い本文に対するものかを見分ける（§9） */
    textHash: string;
  };

export type SnsEngagement = FetchedEngagement & Lifecycle & { observations: Observation[] };

/** keyword = キーワード検索 / article = ニュース記事の広がりの追跡 / account = アカウントの投稿の広がり */
export type DatasetKind = "keyword" | "article" | "account";

/** 記事の追跡で、投稿をどう探したか。url 以外で集めた投稿は「関連する可能性のある投稿」として扱う */
export type MatchStrategy = "url" | "domain_terms" | "terms" | "keyword" | "account";

export type RunStatus = "success" | "success_empty" | "partial" | "skipped" | "retryable_error" | "permanent_error";

/** 期間（ISO 8601） */
export type Window = { since: string; until: string };

/** 打ち切った理由。limit = 件数の上限、page_limit = ログイン無しなどで次のページを取れない */
export type TruncateReason = "limit" | "page_limit";

export type PlatformRun = {
  status: RunStatus;
  reason?: string;
  /** 実際に投げた検索条件（人が読める形） */
  query?: string;
  matchStrategy?: MatchStrategy;
  /** 求めた期間と、実際に取れた期間。取れなかった部分が coverageGap */
  requested?: Window;
  effective?: Window | null;
  coverageGap: Window[];
  truncated: TruncateReason | null;
  /** 展開に失敗した起点の投稿 ID（次回にやり直す） */
  failedExpansions: string[];
  /** 展開で上限に当たった起点の数 */
  expansionsTruncated: number;
  /** この回に取った件数（保存されている件数とは別） */
  runCounts: { found: number; expanded: number; engagements: number };
};

export type Run = { runId: string; startedAt: string; finishedAt: string; platforms: Partial<Record<Platform, PlatformRun>> };

export type DatasetMeta = {
  schemaVersion: 2;
  id: string;
  kind: DatasetKind;
  /** 画面に出す名前（キーワード、記事の見出し、@handle）。@handle を含むので外には出さない */
  label: string;
  articleId: string | null;
  articleUrl: string | null;
  sourceDomain: string | null;
  lang: string | null;
  /** 投稿・反応が変わるたびに 1 上げる。分析などの派生物は、作ったときの版と合わなければ使わない */
  dataRevision: number;
  createdAt: string;
  updatedAt: string;
  /** v1 から移した日時。隔離したレコードは、ここから 30 日で消す */
  migratedAt: string | null;
  runs: Run[];
  /** 保存されている一意の件数（保存のたびに数え直す） */
  counts: Partial<Record<Platform, { posts: number; engagements: number }>>;
  /** v1 から移したときの元の検索条件など。参考のためだけに残す */
  legacy?: { since: string; until: string | null; collectedAt: string; queries: Partial<Record<Platform, string>> };
};

export const postKey = (p: Pick<FetchedPost, "platform" | "id">) => `${p.platform}:${p.id}`;
export const accountKey = (platform: Platform, accountId: string) => `${platform}:${accountId}`;
export const engagementKey = (e: Pick<FetchedEngagement, "platform" | "type" | "actorId" | "targetId">) =>
  `${e.platform}:${e.type}:${e.actorId}:${e.targetId}`;
